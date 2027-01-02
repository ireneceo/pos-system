/**
 * suites/ingredient-unification.js — "재료는 목록 하나" 불변식 (같은 물건이 두 줄로 갈라지는 클래스를 박제).
 *
 * 배경 (2026-09-04 실측·Fable 판정 · docs/INGREDIENT_UNIFICATION_DESIGN.md):
 *   재료를 만드는 길이 셋이었다 — Stock Items / 브랜드 재료 수기 / **프로덕트 자동 복제**.
 *   프로덕트를 등록하면 `syncProductToIngredients` 가 브랜드 재료 행을 하나 더 만들었고,
 *   이미 레시피가 쓰던 `K-Gochujang`(g, 2026-01 생성) 옆에 `K-Gochujang Sauce 1kg`(piece)이 생겼다.
 *   생성일별 실측: 1~2월 재료 56건 중 53건이 레시피에 붙어 있고, 6/8 이후 만든 89건 중 붙은 것은 1건.
 *   레시피는 옛 줄을, 발주·재고는 새 줄을 쓰게 갈라져 **사서 넣어도 레시피 숫자가 안 움직였다.**
 *
 * 사람이 기억하는 규칙은 또 잊힌다. 그래서 게이트가 막는다 — 다음에 누가 같은 방식으로 지으면
 * 배포 전에 여기서 걸린다.
 *
 * 단위 주의: 이 스위트가 세는 것은 전부 **행 수(건)** 다. 가격·수량 비교 없음.
 *
 * 창(window) 원칙: 통합 마이그 적용 전에는 과거 부채(같은 물질 두 줄)가 남아 있다.
 * per-check baseline 으로 통째로 뮤트하면 게이트가 죽으므로, **CUTOFF 이후에 만들어진 행만**
 * 검사해 신규 분열을 살아있는 게이트로 잡는다. 마이그 완료 후 CUTOFF 를 낮춰 전수로 넓힌다.
 */

// **새 부채는 차단, 옛 부채는 드러낸다** (2026-09-05 Fable 판정).
//   `-001`/`-002` 는 CUTOFF 이후 행만 보고 **차단**한다 — 새로 생기는 중복·출처 없는 행을 막는 것이
//   이 검사의 목적이다.
//   `-001L`/`-002L` 는 **전수**를 세되 **차단하지 않고 목록**으로 낸다 — 옛 부채의 크기가 보여야
//   줄어드는지 알 수 있다.
//   왜 이렇게 가르나: 옛 행까지 FAIL 로 두면 dev·운영 어느 쪽도 배포가 못 나가고(실제로 오늘
//   전수 전환하자 dev 부채 2건에 게이트가 막혔다), baseline 에 넣으면 감추는 것이 된다.
//   ⚠ K-소스 7종의 "같은 이름 두 줄" 은 CUTOFF 이전이라 `-001` 이 **한 번도 검사한 적이 없었고**,
//     Irene 이 화면에서 먼저 발견했다. `-001L` 이 그런 것을 이제 숫자로 보여준다.
const CUTOFF = '2026-09-04';

module.exports = {
  name: 'ingredient-unification',
  async run({ q }) {
    const checks = [];
    const add = (name, pass, detail, warn = false) => checks.push({ name, pass, detail, warn });
    const cnt = async (sql) => Number((await q(sql))[0].c);

    // ⚠ 재발을 실제로 막는 것은 아래 **002(브랜드 행은 Stock Item 출처 필수)** 다.
    //   재료를 만드는 길이 Stock Items 하나뿐이면 같은 물건이 두 줄로 생길 수 없고, 002 가 그 구조를 지킨다.
    //   001 은 그 위의 얇은 그물일 뿐이다.

    // 이름 정규화 = 대문자 + 공백·하이픈·언더바 제거. **완전일치만** 본다.
    // ⛔ 괄호 앞 본체만 비교(`SUBSTRING_INDEX(name,'(',1)`)하지 말 것 —
    //   `… Bowl (M)` 과 `… Bowl (L)` 을 같은 물질로 묶어 **실제로 다른 상품 때문에 배포를 막는다**(거짓 양성).
    //   반대로 이 분열의 진짜 형태였던 `K-Gochujang` vs `K-Gochujang Sauce 1kg` 은 어차피 본체가 달라 못 잡는다.
    //   즉 헛것은 잡고 진짜는 놓치는 열쇠였다. "같은 물질인데 이름이 다르다"는 판정은 사람 몫이고,
    //   기계는 **완전일치 중복**만 확실히 잡는다(거짓 양성 0).
    const NORM = `UPPER(REPLACE(REPLACE(REPLACE(TRIM(name),' ',''),'-',''),'_',''))`;

    // ING-UNI-001: 한 주인(브랜드) 안에 이름이 똑같은 활성 재료가 두 줄 이상 없을 것.
    const dupBrand = await cnt(`SELECT COUNT(*) c FROM (
      SELECT brand_id, ${NORM} nm
        FROM ingredients
       WHERE brand_id IS NOT NULL AND is_active = 1 AND created_at >= '${CUTOFF}'
         AND TRIM(name) <> ''
       GROUP BY brand_id, ${NORM}
      HAVING COUNT(*) > 1) x`);
    add(`ING-UNI-001 브랜드 안 같은 이름 활성 재료 1줄 (>=${CUTOFF})`,
      dupBrand === 0,
      dupBrand ? `${dupBrand}개 이름이 두 줄 이상 — 재료 생성 경로가 또 열렸는지 확인` : '');

    // ING-UNI-002: **이 검사가 재발을 막는 본체다.** 브랜드 재료 행은 반드시 출처(Stock Item)를 가질 것.
    // 재료를 만드는 길이 Stock Items 하나뿐이라면, 브랜드 행은 전부 그 거울이어야 한다.
    // 출처 없는 브랜드 행 = 다른 길로 만들어진 것(수기 또는 자동 복제 재도입).
    // 출처는 **셋 중 하나**다: **사는 것** → Stock Item(2026-09-04) / **파는 것** → 브랜드 프로덕트 /
    //   **만드는 것** → 레시피(`source_recipe_id`, 준비 재료 · 2026-09-17 v3.88).
    //   파는 물건에 Stock Item 을 또 만들면 2026-09-01 에 합쳐 놓은 것이 다시 갈라진다.
    // 🔴 2026-09-18: 이 검사가 `source_recipe_id` 를 출처로 치지 않아 **정상 준비 재료를 「출처 없음」으로
    //   세고 있었다.** 운영 재료 #1132 「Prepared Beef Brisket」(brand 2, 09-18 생성)이 그 경우여서
    //   다음 배포가 이 검사에서 막힐 상태였다. 셋째 출처를 더해 바로잡는다.
    // 덤으로 얻는 방어: 준비 레시피가 삭제 게이트를 우회해 지워지면(SQL 직접 삭제) FK 가
    //   `source_recipe_id` 를 NULL 로 풀고 재료는 활성으로 남는다 → 출처 셋 다 NULL → **이 검사가 잡는다.**
    // 한계(기록): 매장 소유 행은 RA 가 손으로 만든 재료가 정상적으로 출처가 없어 같은 방식으로 구분할 수 없다.
    const orphanMirror = await cnt(`SELECT COUNT(*) c FROM ingredients
       WHERE brand_id IS NOT NULL AND is_active = 1
         AND source_product_ingredient_id IS NULL
         AND source_brand_product_id IS NULL
         AND source_recipe_id IS NULL
         AND created_at >= '${CUTOFF}'`);
    add(`ING-UNI-002 브랜드 재료는 출처(Stock Item·프로덕트·레시피)를 가짐 (>=${CUTOFF})`,
      orphanMirror === 0,
      orphanMirror ? `${orphanMirror}건 출처 없음 — 정해진 세 경로 밖에서 만들어짐` : '');

    // ING-UNI-003: 거울이 가리키는 Stock Item 이 실제로 존재할 것(끊긴 참조 0).
    // 창 없이 전수 — 이 검사는 부채가 아니라 참조 무결성이라 지금도 0 이어야 한다.
    const brokenSource = await cnt(`SELECT COUNT(*) c FROM ingredients i
       LEFT JOIN product_ingredients pi ON pi.id = i.source_product_ingredient_id
       LEFT JOIN brand_products bp ON bp.id = i.source_brand_product_id
      WHERE (i.source_product_ingredient_id IS NOT NULL AND pi.id IS NULL)
         OR (i.source_brand_product_id IS NOT NULL AND bp.id IS NULL)`);
    add('ING-UNI-003 거울의 출처가 실제로 존재 (끊긴 참조 0)',
      brokenSource === 0, brokenSource ? `${brokenSource}건 출처가 사라짐` : '');

    // ING-UNI-004: 출처는 **정확히 하나**. 둘 다 채워진 행은 어느 쪽을 따라야 할지 알 수 없다.
    const bothSources = await cnt(`SELECT COUNT(*) c FROM ingredients
      WHERE source_product_ingredient_id IS NOT NULL AND source_brand_product_id IS NOT NULL`);
    add('ING-UNI-004 출처는 둘 중 하나만 (Stock Item · 프로덕트 동시 0)',
      bothSources === 0, bothSources ? `${bothSources}건이 두 출처를 다 가짐` : '');

    // ING-UNI-005: 프로덕트는 **재고아이템 또는 레시피** 중 하나에 연결돼 있을 것.
    // Irene 규칙 (2026-09-04, 2026-09-01 결정을 대체):
    //   "프로덕트=재고아이템 or 프로덕트=레시피=재고아이템 이렇게야."
    //   재고는 재고아이템에만 산다 — 프로덕트가 스스로 재고를 들면 판매 차감과 입고가 어긋난다.
    // 연결 수단은 프로덕트 폼의 **재고아이템 다이렉트**(`product_ingredient_id`, 1:1·환산 없음) 또는
    //   `Linked Product Recipe`(`product_recipe_id`) 둘 중 하나다.
    //   ⛔ 예전 `Ingredients (direct)` 는 뒤에서 `(auto)` 레시피를 만드는 **세 번째 길**이었고 없앴다 —
    //      되살리지 말 것(009 가 막는다). 어느 쪽인지는 물건마다 사람만 아는 것이라 기계가 만들지 않는다.
    // ⚠ 그래서 이 검사는 **차단이 아니라 목록**이다 — baseline 에 담아 두고(➖),
    //   Irene 이 화면에서 다 연결하면 자동으로 baseline 에서 빠져 초록으로 바뀐다.
    //   컷오프 없이 **전수**로 본다(과거 부채가 곧 지금 해야 할 일 그 자체라서).
    const unlinkedProducts = await cnt(`SELECT COUNT(*) c FROM brand_products
      WHERE is_active = 1 AND product_recipe_id IS NULL AND product_ingredient_id IS NULL`);
    add('ING-UNI-005 활성 프로덕트는 재고아이템(direct) 또는 레시피에 연결됨',
      unlinkedProducts === 0,
      unlinkedProducts ? `${unlinkedProducts}건 미연결 — 팔려도 재고가 안 빠진다. 프로덕트 폼에서 재고아이템 다이렉트 또는 Linked Product Recipe 로 연결` : '');

    // ING-UNI-006: 매장 메뉴(products)도 같은 규칙 — 메뉴 = 재고아이템(direct) 또는 메뉴 = 레시피 = 재고아이템.
    // 매장 쪽 연결 열쇠는 `products.recipe_id`(Recipe 계통)다. `product_recipe_id`(ProductRecipe 계통)는
    // 브랜드 프로덕트 전용이라 매장 메뉴에 걸리면 안 된다 — 2026-07-15 에 잘못 물려 있던 것을 떼어냈다
    // (memory: reference_two_recipe_systems). 그래서 아래 007 이 그 재발을 따로 지킨다.
    // 005 와 같은 이유로 **차단이 아니라 목록**(baseline 에 담아 두고, 다 연결되면 자동으로 초록).
    const unlinkedMenus = await cnt(`SELECT COUNT(*) c FROM products
      WHERE is_active = 1 AND recipe_id IS NULL AND product_recipe_id IS NULL AND ingredient_id IS NULL`);
    add('ING-UNI-006 활성 매장 메뉴는 재고아이템(direct) 또는 레시피에 연결됨',
      unlinkedMenus === 0,
      unlinkedMenus ? `${unlinkedMenus}건 미연결 — 팔려도 재고가 안 빠진다. 메뉴 폼에서 Linked Recipe 또는 재고아이템 다이렉트로 연결` : '');

    // ING-UNI-007: 매장 메뉴는 **브랜드 프로덕트 레시피(ProductRecipe)를 쓰지 않는다.**
    // 계통이 둘이라 헷갈리기 쉽고, 잘못 물리면 매장 재고차감이 통째로 엉뚱한 곳을 본다.
    // 이건 부채가 아니라 계통 오염이라 창 없이 전수 — 살아있는 메뉴는 지금도 0 이어야 한다.
    // ⚠ is_active=1 로 좁힌 이유(실측 2026-09-04 dev): 비활성 감사 잔재 `AUDIT-MENU-17` 2건
    //   (products 407·408 → product_recipe 16)이 걸렸다. 꺼진 메뉴는 팔리지 않아 재고를 움직이지 못하므로
    //   배포를 막을 일이 아니다. 되살아나 팔리는 순간 이 검사가 잡는다.
    const wrongSystem = await cnt(`SELECT COUNT(*) c FROM products WHERE is_active = 1 AND product_recipe_id IS NOT NULL`);
    add('ING-UNI-007 매장 메뉴에 브랜드 프로덕트 레시피가 물리지 않음',
      wrongSystem === 0, wrongSystem ? `${wrongSystem}건 — recipe_id(Recipe) 계통으로 옮겨야 함` : '');

    // ING-UNI-008 (차단): 레시피와 재고아이템을 **동시에** 건 행이 없을 것.
    // 둘 다 걸리면 어느 쪽으로 재고를 뺄지 알 수 없다 — 라우트가 400 으로 막지만(LINK_EXCLUSIVE),
    // 마이그·직접 SQL 로도 들어올 수 있으므로 상태 자체를 게이트가 지킨다.
    const bothLinks = await cnt(`SELECT
      (SELECT COUNT(*) FROM products WHERE recipe_id IS NOT NULL AND ingredient_id IS NOT NULL)
    + (SELECT COUNT(*) FROM brand_products WHERE product_recipe_id IS NOT NULL AND product_ingredient_id IS NOT NULL) c`);
    add('ING-UNI-008 레시피와 재고아이템을 동시에 건 행 0 (둘 중 하나만)',
      bothLinks === 0, bothLinks ? `${bothLinks}건 — 어느 쪽으로 뺄지 알 수 없다` : '');

    // ING-UNI-009 (차단): 이름이 ` (auto)` 로 끝나는 레시피가 없을 것.
    // 자동 레시피 = "둘 중 하나"에 없던 세 번째 길. 다시 생기면 여기서 걸린다.
    const autoNamed = await cnt(`SELECT
      (SELECT COUNT(*) FROM recipes WHERE name LIKE '% (auto)')
    + (SELECT COUNT(*) FROM product_recipes WHERE name LIKE '% (auto)') c`);
    add('ING-UNI-009 자동 생성 레시피(` (auto)`) 0건',
      autoNamed === 0, autoNamed ? `${autoNamed}건 — 자동 레시피 경로가 다시 열렸는지 확인` : '');

    // ING-UNI-010 (비차단·baseline): 재료 0줄 레시피에 연결된 활성 프로덕트/메뉴.
    // **연결돼 보이는데 차감은 0** 이다 — 005/006 은 이걸 초록으로 세므로, 010 이 없으면 거짓 통과다.
    // 자동으로 끊지 않는다(Fable 2026-09-04): 사람이 걸어둔 미완성 레시피일 수 있고,
    //   조용히 상태를 바꾸는 것은 없앤 "세 번째 길"과 같은 종류다. 연결은 사람이 화면에서 한다.
    const emptyRecipeLinked = await cnt(`SELECT
      (SELECT COUNT(*) FROM brand_products bp
        WHERE bp.is_active = 1 AND bp.product_recipe_id IS NOT NULL
          AND (SELECT COUNT(*) FROM product_recipe_ingredients pri WHERE pri.recipe_id = bp.product_recipe_id) = 0)
    + (SELECT COUNT(*) FROM products p
        WHERE p.is_active = 1 AND p.recipe_id IS NOT NULL
          AND (SELECT COUNT(*) FROM recipe_ingredients ri WHERE ri.recipe_id = p.recipe_id) = 0) c`);
    add('ING-UNI-010 재료 0줄 레시피에 연결된 활성 프로덕트/메뉴 0',
      emptyRecipeLinked === 0,
      emptyRecipeLinked ? `${emptyRecipeLinked}건 — 연결돼 보이지만 차감 0. 레시피에 재료를 넣거나 재고아이템 다이렉트로 바꿀 것` : '');

    // ─── 단위 불변식 (2026-09-05 P0, Fable 판정) ──────────────────────────────
    // 차감(`inventoryDeductionService.js:292`)은 `ri.quantity` 를 **환산 없이** 뺀다.
    // 그래서 "레시피 줄 단위 == 그 재료의 단위" 가 성립해야만 숫자가 맞는다.
    // 어긋나면 조용히 틀린다 — 예: 줄 `0.07 kg` 인데 재료가 g 이면 0.07 g 만 빠진다.
    // 운영 실측 2026-09-05: 위반 1건(ri 522 `Beef Miyeokguk` 0.07 kg ↔ 재료 26 g).
    // 단위 주의: 세는 것은 **행 수(건)** 다.

    // ING-UNI-011: 레시피 줄 단위 == 거울(브랜드 재료) 단위.
    const lineUnitMismatch = await cnt(`SELECT COUNT(*) c
      FROM recipe_ingredients ri
      JOIN ingredients i ON i.id = ri.ingredient_id
     WHERE ri.unit <> i.unit`);
    add('ING-UNI-011 레시피 줄 단위 = 재료 단위 (차감이 환산 없이 뺀다)',
      lineUnitMismatch === 0,
      lineUnitMismatch ? `${lineUnitMismatch}건 — 줄 단위와 재료 단위가 다르다. 차감·원가가 조용히 틀린다` : '');

    // ING-UNI-012: 프로덕트 레시피 줄 단위 == 재고아이템의 **레시피 단위**.
    // 레시피 단위 = `base_unit ?? unit` (P1 에서 base_unit 신설. 그전까지는 unit 하나).
    // ⚠ 컬럼이 아직 없을 수 있으므로 존재 여부를 보고 식을 고른다 — P0/P1 어느 쪽에서도 돈다.
    const hasBaseUnit = Number((await q(`SELECT COUNT(*) c FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = 'product_ingredients' AND column_name = 'base_unit'`))[0].c) > 0;
    const recipeUnitExpr = hasBaseUnit ? 'COALESCE(pi.base_unit, pi.unit)' : 'pi.unit';
    const prLineUnitMismatch = await cnt(`SELECT COUNT(*) c
      FROM product_recipe_ingredients pri
      JOIN product_ingredients pi ON pi.id = pri.ingredient_id
     WHERE pri.unit <> ${recipeUnitExpr}`);
    add('ING-UNI-012 프로덕트 레시피 줄 단위 = 재고아이템 레시피 단위',
      prLineUnitMismatch === 0,
      prLineUnitMismatch ? `${prLineUnitMismatch}건 — 줄 단위와 재고아이템 단위가 다르다` : '');

    // ING-UNI-013 (비차단·목록): 기준단위(package_unit)가 아직 안 채워진 행.
    //   "미결"의 뜻이다 — 수렴 규칙이 정할 수 없어 **사람이 정해야 하는 것**(이름이 애매하거나
    //   비식품이라 제외했거나 카테고리가 없는 것). 복사로 채워 버리면 재수렴이 영영 안 되므로
    //   NULL 로 남긴다(2026-09-05 Fable 결정). 목표는 0 이지만 **차단하지 않는다** — 감추지 않고 보이게.
    //   단위 주의: 세는 것은 행 수(건).
    const hasPkg = Number((await q(`SELECT COUNT(*) c FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = 'product_ingredients' AND column_name = 'package_unit'`))[0].c) > 0;
    if (hasPkg) {
      const pendingItems = await cnt(`SELECT COUNT(*) c FROM product_ingredients WHERE is_active = 1 AND package_unit IS NULL`);
      const pendingIngs = await cnt(`SELECT COUNT(*) c FROM ingredients WHERE is_active = 1 AND package_unit IS NULL`);
      const total = pendingItems + pendingIngs;
      add('ING-UNI-013 기준단위 미기입 0 (사람이 정할 것 — 비차단)',
        total === 0,
        total ? `재고아이템 ${pendingItems} · 재료 ${pendingIngs} — 화면에서 채우거나 카테고리·이름을 고치면 다음 배포가 자동 수렴` : '', true);
    }

    // ── 2026-09-05 H1 에서 나온 두 검사 ─────────────────────────────────────────
    // ING-UNI-014 (차단): 아이템 원가가 0 인데 **같은 기준**의 거울에는 값이 있다.
    //   수렴 스크립트가 `unit_cost := 거울 값` 규칙을 빠뜨려 프로덕트 레시피 59줄의 원가가
    //   실제보다 적게 나왔다. 기준(단위·기준숫자)이 같을 때만 센다 — 다르면 가격의 뜻도 다르다.
    const costGap = await cnt(`SELECT COUNT(*) c FROM product_ingredients pi
      JOIN ingredients i ON i.source_product_ingredient_id = pi.id
     WHERE pi.is_active = 1 AND (pi.unit_cost = 0 OR pi.unit_cost IS NULL) AND i.unit_cost > 0
       AND pi.unit = i.unit AND pi.base_quantity = i.base_quantity`);
    add('ING-UNI-014 아이템 원가 0 인데 같은 기준 거울엔 값 있음 = 0',
      costGap === 0, costGap ? `${costGap}건 — 레시피 원가가 실제보다 적게 나온다. 거울 값을 복사할 것` : '');

    // ING-UNI-015 (비차단·목록): 포장 이름 단위인데 기준숫자가 큰 행 = 뜻이 안 되는 값.
    //   실측: 액젓이 `bottle / 880`("1병 = 880병")이 됐다 — 옛 코드 동기화가 거울 단위를 덮은 결과.
    //   ⚠ `piece/pack` + 10·32 는 정상이다(1 봉지 = 10개). 그래서 **bottle·can 만**,
    //     그리고 기준숫자 100 이상만 의심한다 — 낱개로 100병을 한 묶음이라 부르는 일은 없다.
    if (hasPkg) {
      const nonsense = await cnt(`SELECT COUNT(*) c FROM (
        SELECT id FROM product_ingredients WHERE is_active = 1 AND unit IN ('bottle','can') AND base_quantity >= 100
        UNION ALL
        SELECT id FROM ingredients WHERE is_active = 1 AND unit IN ('bottle','can') AND base_quantity >= 100) x`);
      add('ING-UNI-015 병·캔 단위인데 기준숫자 100 이상 0 (뜻이 안 되는 값)',
        nonsense === 0, nonsense ? `${nonsense}건 — "1병 = N병" 형태. 취급단위가 소단위여야 하는데 포장 이름이 남아 있다` : '');
    }

    // ING-UNI-016 (차단): 아이템 단위 ≠ 거울 단위.
    //   이 상태에서 아이템을 저장하면 동기화가 거울을 덮고, 그 거울을 가리키는 레시피 줄의
    //   뜻이 말없이 바뀐다(`20 g` → `20 pack`). 코드에도 가드를 뒀지만 데이터도 어긋나 있으면 안 된다.
    //   ⚠ 이 검사가 있었으면 2026-09-05 P1 운영검증에서 PI-139 를 잡았다.
    const unitPairGap = await cnt(`SELECT COUNT(*) c FROM product_ingredients pi
      JOIN ingredients i ON i.source_product_ingredient_id = pi.id
     WHERE pi.is_active = 1 AND pi.unit <> i.unit`);
    add('ING-UNI-016 재고아이템 단위 = 거울 단위 (다르면 저장 한 번에 레시피가 틀어진다)',
      unitPairGap === 0, unitPairGap ? `${unitPairGap}쌍 — 화면에서 둘을 맞추거나 정합 마이그를 돌릴 것` : '');

    // ── K-소스 이중 거울 (2026-09-05 Irene 신고 · 병합 마이그와 한 세트) ──────────────
    // ING-UNI-018 (차단): 같은 물건이 **PI 거울 + BP 거울** 두 줄로 활성이면 안 된다.
    //   쌍은 이름이 아니라 **발주 매핑**으로 잇는다 — PI 거울의 매핑이 `seller_type='brand'` 로
    //   가리키는 프로덕트가, BP 거울의 `source_brand_product_id` 와 같으면 같은 물건이다(추측 0).
    //   이게 브랜드 레시피 재료 검색에 "같은 게 여러 개" 나오던 직접 원인이다.
    const twinMirrors = await cnt(`SELECT COUNT(*) c FROM ingredients pim
      JOIN ingredient_seller_products isp ON isp.ingredient_id = pim.id AND isp.seller_type = 'brand'
      JOIN ingredients bpm ON bpm.source_brand_product_id = isp.seller_product_id
                          AND bpm.brand_id = pim.brand_id AND bpm.is_active = 1
     WHERE pim.source_product_ingredient_id IS NOT NULL AND pim.is_active = 1`);
    add('ING-UNI-018 같은 물건이 재고아이템 거울·프로덕트 거울 두 줄로 활성 = 0',
      twinMirrors === 0,
      twinMirrors ? `${twinMirrors}건 — 레시피 재료 검색에 같은 게 두 줄로 뜬다. 병합 마이그를 돌릴 것` : '');

    // ING-UNI-019 (차단): 프로덕트 출처 거울의 가격이 비어 있으면 안 된다.
    //   Irene: "프로덕트에서 가격 바꾸면 브랜드레시피에서 … 반영되어야 하는데 이것도 연결이 안돼"
    //   프로덕트가 가격을 갖고 있는데 거울이 0 이면 레시피 원가가 그만큼 적게 나온다.
    const mirrorNoPrice = await cnt(`SELECT COUNT(*) c FROM ingredients i
      JOIN brand_products bp ON bp.id = i.source_brand_product_id
     WHERE i.is_active = 1 AND (i.unit_cost = 0 OR i.unit_cost IS NULL) AND bp.unit_price > 0`);
    add('ING-UNI-019 프로덕트 출처 거울에 가격 있음 (0 인 것 = 0)',
      mirrorNoPrice === 0,
      mirrorNoPrice ? `${mirrorNoPrice}건 — 프로덕트에는 판매가가 있는데 재료 가격이 0. 레시피 원가가 적게 나온다` : '');

    // ING-UNI-021 (비차단·목록): 거울 원가가 원본 원가와 다르다.
    //   2026-09-05 부터 `unit_cost` 도 아이템 → 거울로 따라간다(services/stockItemMirror.js).
    //   옛 행은 아직 갈라져 있을 수 있고 운영 건수를 모르므로 **목록만** 낸다.
    //   레시피는 거울 값을 읽으므로(routes/recipes.js :471) 이 차이가 곧 레시피 원가 오차다.
    const costDrift = await cnt(`SELECT COUNT(*) c FROM ingredients i
      JOIN product_ingredients pi ON pi.id = i.source_product_ingredient_id
     WHERE i.is_active = 1 AND pi.is_active = 1 AND pi.unit_cost > 0 AND i.unit_cost > 0
       AND i.unit = pi.unit AND i.base_quantity = pi.base_quantity
       AND ABS(i.unit_cost - pi.unit_cost) > 0.0001`);
    add('ING-UNI-021 거울 원가 = 원본 원가 (둘 다 >0 · 단위·기준 동일 · 목록)',
      costDrift === 0,
      costDrift ? `${costDrift}건 — 레시피가 읽는 값이 원본과 다르다` : '', true);

    // ING-UNI-020 (**알림만** · 2027-01-02 D86: 사람이 레시피를 보고 확인한 뒤 끌 수 있게 되어 0 이 아닐 수 있다 · 2026-09-17 에는 차단): 살아있는 레시피가 꺼진 재료를 가리키는 줄.
    //   ⚠ 옛 주석은 «원가·차감이 조용히 0 이 된다» 였는데 **코드 실측 결과 사실이 아니다** — 차감·원가
    //   어디에도 is_active 필터가 없다(운영 Tteokbokki 총원가 4.22 에 꺼진 떡 1.82 가 그대로 들어 있었다).
    //   진짜 피해는 그 재료가 **목록·발주 카탈로그·저재고에서 사라져 «살 수 없게»** 되는 것이다.
    //   생기는 길: Stock Item 을 끄면 거울도 꺼진다(stockItemMirror MIRRORED_FIELDS) — 라우트가 먼저 묻는다(409 → 확인).
    const deadRefs = await cnt(`SELECT COUNT(*) c FROM recipe_ingredients ri
      JOIN recipes r ON r.id = ri.recipe_id AND r.is_active = 1
      JOIN ingredients i ON i.id = ri.ingredient_id WHERE i.is_active = 0`);
    add('ING-UNI-020 살아있는 레시피가 꺼진 재료를 가리키는 줄 0',
      deadRefs === 0, deadRefs ? `${deadRefs}줄 — 레시피가 쓰는데 꺼 둔 재료(주문 목록에 안 나옴)` : '', true);

    // ── 2026-09-07 정리분 재발 감시 (Fable 판정 · Irene 승인) ────────────────────
    //   아래 셋은 `migrate-dedupe-2026-09.js` 가 지운 모양이 **다시 생기는지**를 본다.
    //   옛 부채가 아니라 신규 차단이다 — 정리 후에는 0 이 정상이고, 0 이 아니면 어딘가가
    //   다시 만들고 있다는 뜻이다(2026-08-28 일회성 스크립트가 그랬다).

    // ING-UNI-022 (차단): 같은 대상 ↔ 같은 판매자 상품 매핑이 두 줄.
    //   utils/catalogLink.js connectExisting 이 이미 같은 키를 막는다. 그래도 스크립트·수기
    //   INSERT 는 그 문을 안 지나므로 여기서 결과를 본다.
    const dupMap = await cnt(`SELECT COUNT(*) c FROM (
      SELECT 1 FROM ingredient_seller_products
       GROUP BY IFNULL(ingredient_id,0), IFNULL(product_ingredient_id,0), IFNULL(product_id,0),
                IFNULL(brand_product_id,0), seller_type, IFNULL(seller_entity_id,0), seller_product_id
       HAVING COUNT(*) > 1) x`);
    add('ING-UNI-022 같은 대상↔같은 판매자상품 매핑 중복 0',
      dupMap === 0,
      dupMap ? `${dupMap}조합 — 발주 화면에 같은 공급처가 두 줄로 뜬다` : '');

    // ING-UNI-023 (차단): 같은 소유 안에서 코드가 겹치면 안 된다.
    //   채번이 건수 기반(count+1)이던 시절 지운 번호를 다시 발급해 생긴 것.
    //   2026-09-06 에 원자 카운터(code_sequences)로 바꿨으므로 이후로는 0 이어야 한다.
    const dupIngCode = await cnt(`SELECT COUNT(*) c FROM (
      SELECT 1 FROM ingredients WHERE code IS NOT NULL AND code <> ''
       GROUP BY IFNULL(restaurant_id,0), IFNULL(brand_id,0), code HAVING COUNT(*) > 1) x`);
    const dupPiCode = await cnt(`SELECT COUNT(*) c FROM (
      SELECT 1 FROM product_ingredients WHERE code IS NOT NULL AND code <> ''
       GROUP BY owner_user_id, code HAVING COUNT(*) > 1) x`);
    add('ING-UNI-023 재료·재고아이템 코드 중복 0 (같은 소유 안)',
      dupIngCode === 0 && dupPiCode === 0,
      (dupIngCode || dupPiCode) ? `재료 ${dupIngCode}개 코드 · 재고아이템 ${dupPiCode}개 코드 — 서로 다른 물건이 같은 번호를 쓴다` : '');

    // ING-UNI-024 (차단): 발주 환산값이 물리적으로 불가능한 값.
    //   기준: 10만 이상. 실측(2026-09-07)에서 250,000 짜리 넉 줄이 있었고, 그 값에 규격 비율을
    //   곱한 마이그가 DECIMAL(10,4) 를 넘겨 **전 매장 배포를 세웠다**. 1kg→g(1000)·18L→ml(18000)
    //   같은 정상값을 잡지 않도록 문턱을 넉넉히 둔다.
    const badConv = await cnt(`SELECT COUNT(*) c FROM ingredient_seller_products
      WHERE unit_conversion >= 100000 OR unit_conversion <= 0`);
    add('ING-UNI-024 발주 환산값이 불가능한 값 0 (10만 이상·0 이하)',
      badConv === 0,
      badConv ? `${badConv}줄 — 곱셈이 컬럼 한계를 넘겨 마이그·배포를 세운다` : '');

    // ING-UNI-025 (차단): 활성 행의 원가가 **판매자 가격으로 계산한 값**과 3배 이상 어긋나지 않을 것.
    //   2026-09-11 운영 사고: 원가식이 기준양을 한 번 더 곱해 MSG 18.8 → 18,800 등 20행이 ×510~×3000 으로 부풀었다
    //   (원인 services/costSync.js convertPrice · 반증 tests/cost-sync.test.js). 원인이 무엇이든 부풀거나 쪼그라든 결과 자체를 잡는다(Fable 판정 ④-b).
    //   계산은 costSync 와 **같은 함수·같은 매핑 선택**(선호 → 최근 · 판매자 현재가 → 없으면 매핑 사본)을 쓴다 — 규칙이 둘로 갈라지지 않게.
    //   판매자 연결이 없거나 단위가 호환 안 되는 행은 비교할 수 없어 세지 않는다 — 몇 행을 비교했는지 detail 에 남긴다.
    //   단위 주의: 원가는 기준양 전체 가격(RM), 비교는 배수(무차원), 세는 것은 행 수(건).
    const { convertPrice } = require('../../../services/costSync');
    const driftRows = [];
    let compared = 0;
    for (const [table, fk] of [['product_ingredients', 'product_ingredient_id'], ['ingredients', 'ingredient_id']]) {
      const rows = await q(`SELECT t.id, t.name, t.unit, t.base_quantity, t.unit_cost,
          (SELECT CONCAT_WS('|', COALESCE(NULLIF(COALESCE(sp.unit_price, bp.unit_price, fp.unit_price), 0), isp.unit_price),
                                 COALESCE(sp.unit, bp.unit, fp.unit), COALESCE(sp.base_quantity, bp.base_quantity, fp.base_quantity))
             FROM ingredient_seller_products isp
             LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id AND isp.seller_type = 'supplier'
             LEFT JOIN brand_products bp ON bp.id = isp.seller_product_id AND isp.seller_type = 'brand'
             LEFT JOIN foodcourt_products fp ON fp.id = isp.seller_product_id AND isp.seller_type = 'foodcourt'
            WHERE isp.${fk} = t.id AND isp.is_active = 1
              AND (isp.unit_price > 0 OR sp.unit_price > 0 OR bp.unit_price > 0 OR fp.unit_price > 0)
            ORDER BY isp.is_preferred DESC, isp.id DESC LIMIT 1) AS seller
        FROM ${table} t WHERE t.is_active = 1 AND t.unit_cost > 0`);
      for (const r of rows) {
        if (!r.seller) continue;
        const [price, sellerUnit, sellerBase] = String(r.seller).split('|');
        const calc = convertPrice({ sellerPrice: price, sellerUnit, sellerBase, myUnit: r.unit, myBase: r.base_quantity });
        if (!(calc.cost > 0)) continue;
        compared += 1;
        const ratio = Number(r.unit_cost) / calc.cost;
        if (ratio >= 3 || ratio <= 1 / 3) driftRows.push(`${table}#${r.id} ${String(r.name).slice(0, 24)} ${Number(r.unit_cost)} ↔ 계산 ${calc.cost} (×${Math.round(ratio * 100) / 100})`);
      }
    }
    add('ING-UNI-025 원가 = 판매자 가격 계산값 (3배 이상 어긋난 활성 행 0)',
      driftRows.length === 0,
      driftRows.length
        ? `${driftRows.length}행 / 비교 ${compared}행 — 레시피 원가가 그만큼 틀린다. 예: ${driftRows.slice(0, 5).join(' · ')}`
        : `비교 ${compared}행`);

    // ING-UNI-026 (차단 · Fable 은 «006» 이라 불렀지만 그 번호는 이미 쓰고 있어 다음 빈 번호로 잡았다): 매장이 보는 재료 카테고리 목록에 **같은 이름이 두 번** 나오지 않을 것.
    //   매장 화면은 «매장 소유» + «브랜드 소유(읽기 전용)» 두 벌을 겹쳐 그린다. 2026-07-05 에 폐기된
    //   프로덕트→재료 미러가 브랜드 쪽 사본을 남겨 같은 이름이 두 줄로 보였다(Irene 「이중으로 생기네」).
    //   정본은 매장 소유 한 벌(2026-09-17 Fable 판정 ⑧) — 브랜드 소유 재료 카테고리는 쓰기 중단.
    //   세는 단위: 매장 × 이름 쌍(건).
    const NORM_IC = NORM.replace(/TRIM\(name\)/, 'TRIM(ic.name)');
    const dupCatRows = await q(`
      SELECT r.id rid, r.name rname, ${NORM_IC} nm, COUNT(*) c,
             SUM(ic.created_at >= '${CUTOFF}') has_new
        FROM restaurants r
        JOIN ingredient_categories ic
          ON ic.is_active = 1
         AND ( (ic.owner_type = 'restaurant' AND ic.restaurant_id = r.id)
            OR (ic.owner_type = 'brand' AND ic.brand_id = r.brand_id) )
       WHERE TRIM(ic.name) <> ''
       GROUP BY r.id, r.name, ${NORM_IC}
      HAVING COUNT(*) > 1`);
    //   per-check baseline 으로 뮤트하면 **새 중복까지 통과**한다(이름 단위라서) — 이 파일의 -001/-001L 과
    //   같은 방식으로 나눈다: 차단은 «CUTOFF 이후에 만들어진 카테고리가 낀 중복»만, 옛 부채는 목록으로.
    const newDupCatRows = dupCatRows.filter(r => Number(r.has_new) > 0);
    add(`ING-UNI-026 매장이 보는 재료 카테고리 이름 중복 0 (>=${CUTOFF} 생성분)`,
      newDupCatRows.length === 0,
      newDupCatRows.length
        ? `${newDupCatRows.length}쌍 — 두 벌을 만드는 길이 또 열렸는지 확인. 예: `
          + newDupCatRows.slice(0, 5).map(r => `매장 ${r.rid}(${String(r.rname).slice(0, 14)}) «${r.nm}» ${r.c}개`).join(' · ')
        : '');
    add(`ING-UNI-026L 매장이 보는 재료 카테고리 이름 중복 (전수 · 목록)`,
      dupCatRows.length === 0,
      dupCatRows.length
        ? `${dupCatRows.length}쌍 — 합치기 스크립트(scripts/migrate-ingredient-category-merge-20260917.js) 대상. 예: `
          + dupCatRows.slice(0, 5).map(r => `매장 ${r.rid}(${String(r.rname).slice(0, 14)}) «${r.nm}» ${r.c}개`).join(' · ')
        : '', true);

    // ING-UNI-035 (차단 · 2026-11-01 Fable 판정 ⑫): BG 재고아이템 카테고리(product_ingredient_categories)는
    //   같은 주인 안에 같은 이름 활성 줄이 하나뿐. 상품 창 «‹상품 카테고리› 로 새로 만들기» 가 이름으로
    //   찾아 다시 쓰고 없을 때만 만든다(utils/stockItemCategory.js) — 그 «찾기» 가 빠지면 같은 이름이 쌓인다.
    //   비교식은 그 함수와 같은 LOWER(TRIM(name)) — 검사와 수정이 같은 기준을 쓴다.
    //   표에 (주인, 이름) 유니크 인덱스가 없어 옛 중복이 있을 수 있다 → 차단은 이 기능 날짜 뒤 생성분이 낀 것만, 전수는 목록.
    const PIC_CUTOFF = '2026-11-01';
    const dupPicRows = await q(`
      SELECT owner_user_id o, LOWER(TRIM(name)) nm, COUNT(*) c, SUM(created_at >= '${PIC_CUTOFF}') has_new
        FROM product_ingredient_categories
       WHERE is_active = 1 AND TRIM(name) <> ''
       GROUP BY owner_user_id, LOWER(TRIM(name))
      HAVING COUNT(*) > 1`);
    const newDupPic = dupPicRows.filter(r => Number(r.has_new) > 0);
    add(`ING-UNI-035 재고아이템 카테고리 같은 주인 안 이름 중복 0 (>=${PIC_CUTOFF} 생성분)`,
      newDupPic.length === 0,
      newDupPic.length
        ? `${newDupPic.length}쌍 — 상품 창 «새로 만들기» 가 같은 이름을 또 만들었는지 확인(utils/stockItemCategory.js). 예: `
          + newDupPic.slice(0, 5).map(r => `주인 ${r.o} «${r.nm}» ${r.c}개`).join(' · ')
        : '');
    add(`ING-UNI-035L 재고아이템 카테고리 같은 주인 안 이름 중복 (전수 · 목록)`,
      dupPicRows.length === 0,
      dupPicRows.length
        ? `${dupPicRows.length}쌍. 예: ` + dupPicRows.slice(0, 5).map(r => `주인 ${r.o} «${r.nm}» ${r.c}개`).join(' · ')
        : '', true);

    // ── 준비된 재고(1차 가공) 불변식 (2026-09-17 Fable 판정) ────────────────────────
    //   Fable 은 017·018·019 라 불렀으나 그 번호는 이 파일에서 이미 쓰고 있어 다음 빈 번호로 잡았다.
    //   세는 단위: 행(건).

    // 출처는 **셋 중 정확히 하나** — 사는 것(Stock Item) · 파는 것(브랜드 프로덕트) · 만드는 것(레시피)
    const multiSrc = await cnt(`SELECT COUNT(*) c FROM ingredients
      WHERE is_active = 1 AND source_recipe_id IS NOT NULL
        AND (source_product_ingredient_id IS NOT NULL OR source_brand_product_id IS NOT NULL)`);
    add('ING-UNI-027 준비 재료가 다른 출처를 겸하지 않음 (출처는 셋 중 하나)',
      multiSrc === 0,
      multiSrc ? `${multiSrc}건 — 같은 물건이 «사는 것»이면서 «만드는 것»이 됐다. 원가·발주가 갈린다` : '');

    // 준비 재료의 단위는 레시피 수율 단위를 따른다(사람이 재료 쪽에서 못 고침 — 라우트 403)
    const unitDrift = await q(`SELECT i.id, i.name, i.unit, r.yield_unit
        FROM ingredients i JOIN recipes r ON r.id = i.source_recipe_id
       WHERE i.is_active = 1 AND i.unit <> r.yield_unit`);
    add('ING-UNI-028 준비 재료 단위 = 레시피 수율 단위',
      unitDrift.length === 0,
      unitDrift.length
        ? `${unitDrift.length}건 — 재고 숫자의 뜻이 레시피와 달라진다. 예: `
          + unitDrift.slice(0, 5).map(r => `#${r.id} ${String(r.name).slice(0, 18)} ${r.unit}≠${r.yield_unit}`).join(' · ')
        : '');

    // 준비 레시피는 메뉴에 붙을 수 없다 — 붙으면 «만들기» 에서 한 번, 팔릴 때 또 한 번 빠진다
    const prepOnMenu = await q(`SELECT p.id, p.name, p.recipe_id
        FROM products p JOIN ingredients i ON i.source_recipe_id = p.recipe_id AND i.is_active = 1
       WHERE p.recipe_id IS NOT NULL`);
    add('ING-UNI-029 준비 레시피가 메뉴에 연결되지 않음 (이중 차감 방지)',
      prepOnMenu.length === 0,
      prepOnMenu.length
        ? `${prepOnMenu.length}건 — 원재료가 두 번 빠진다. 예: `
          + prepOnMenu.slice(0, 5).map(r => `상품 ${r.id} ${String(r.name).slice(0, 18)}`).join(' · ')
        : '');

    // 준비 레시피 줄에 또 다른 준비 재료가 들어가면 중첩(순환) 이 된다 — 1단계로 제한
    const nested = await cnt(`SELECT COUNT(*) c
        FROM recipe_ingredients ri
        JOIN ingredients used ON used.id = ri.ingredient_id AND used.source_recipe_id IS NOT NULL
        JOIN ingredients made ON made.source_recipe_id = ri.recipe_id AND made.is_active = 1`);
    add('ING-UNI-030 준비 레시피 안에 다른 준비 재료 없음 (중첩 금지)',
      nested === 0,
      nested ? `${nested}줄 — 차감이 몇 단계 내려가야 하는지가 정해지지 않는다` : '');

    // ── 옛 부채 목록 (비차단) — CUTOFF **이전** 전수 ─────────────────────────────
    //   차단하지 않는 이유는 위 CUTOFF 주석에 있다. 건수가 줄어드는 것이 정리의 진행 지표다.
    const dupOld = await cnt(`SELECT COUNT(*) c FROM (
      SELECT brand_id, ${NORM} nm FROM ingredients
       WHERE brand_id IS NOT NULL AND is_active = 1 AND created_at < '${CUTOFF}' AND TRIM(name) <> ''
       GROUP BY brand_id, ${NORM} HAVING COUNT(*) > 1) x`);
    add(`ING-UNI-001L 옛 브랜드 재료 중 같은 이름 두 줄 (<${CUTOFF} · 목록)`,
      dupOld === 0, dupOld ? `${dupOld}개 이름 — 병합·정리 대상` : '', true);

    const noSrcOld = await cnt(`SELECT COUNT(*) c FROM ingredients
      WHERE brand_id IS NOT NULL AND is_active = 1 AND created_at < '${CUTOFF}'
        AND source_product_ingredient_id IS NULL AND source_brand_product_id IS NULL`);
    add(`ING-UNI-002L 옛 브랜드 재료 중 출처 없는 행 (<${CUTOFF} · 목록)`,
      noSrcOld === 0, noSrcOld ? `${noSrcOld}건 — 재고아이템·프로덕트 어디서도 안 온 행` : '', true);

    // ── 매장↔브랜드 갈라짐 목록 (비차단 · 2026-10-04 Fable 판정 2026-09-29 §2-2 게이트 3) ─────────
    //   운영 실측(2026-10-04 읽기): -031 28 · -032 77 · -033 2. 데이터 정리(병합·연결 채움) 뒤 0 이 되는 것이 진행 지표다.
    //   «옛 이름·새 이름» 처럼 이름이 다른 같은 물건은 기계가 못 가른다 — 사람 몫(표로 올림).

    // ING-UNI-031: 매장 소유 활성 재료 중 **부모 브랜드 활성 재료와 이름이 같은 것** — 같은 물건 두 줄.
    //   브랜드 줄은 레시피가 차감하고 매장 줄엔 발주가 쌓여 «사도 레시피 숫자가 안 움직인다».
    const storeBrandPair = await cnt(`SELECT COUNT(*) c FROM ingredients s
        JOIN restaurants r ON r.id = s.restaurant_id AND r.brand_id IS NOT NULL
        JOIN ingredients b ON b.owner_type = 'brand' AND b.brand_id = r.brand_id AND b.is_active = 1
         AND UPPER(REPLACE(REPLACE(REPLACE(TRIM(b.name),' ',''),'-',''),'_','')) = UPPER(REPLACE(REPLACE(REPLACE(TRIM(s.name),' ',''),'-',''),'_',''))
       WHERE s.owner_type = 'restaurant' AND s.is_active = 1 AND TRIM(s.name) <> ''`);
    add('ING-UNI-031 매장 재료가 부모 브랜드 재료와 같은 이름 (목록)',
      storeBrandPair === 0, storeBrandPair ? `${storeBrandPair}쌍 — 브랜드 줄로 합칠 대상(매장 줄은 끈다)` : '', true);

    // ING-UNI-032: 프로덕트 출처 거울인데 **출처 연결**(브랜드 자신이 판매자, 공용)이 없는 것 — 매장 발주가 MAPPING_REQUIRED.
    //   새로 생기는 거울은 services/stockItemMirror.ensureSourceSellerLink 가 연결을 같이 만든다.
    const mirrorNoSource = await cnt(`SELECT COUNT(*) c FROM ingredients i
       WHERE i.owner_type = 'brand' AND i.is_active = 1 AND i.source_brand_product_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM ingredient_seller_products s
                          WHERE s.ingredient_id = i.id AND s.is_active = 1 AND s.buyer_restaurant_id IS NULL
                            AND s.seller_type = 'brand' AND s.seller_entity_id = i.brand_id
                            AND s.seller_product_id = i.source_brand_product_id)`);
    add('ING-UNI-032 프로덕트 출처 거울에 출처 연결 있음 (목록)',
      mirrorNoSource === 0, mirrorNoSource ? `${mirrorNoSource}건 — 매장이 발주하지 못하고 자기 줄을 또 만든다` : '', true);

    // ING-UNI-033: 소유자가 **파는** 활성 프로덕트와 이름이 같은 활성 Stock Item — 파는 물건에 산 줄(9/4 규칙 전 잔재).
    //   ⚠ 프로덕트가 그 Stock Item 을 직접 가리키면(`brand_products.product_ingredient_id`) **정상**이다 —
    //     사서 되파는 물건(포장재·세제)은 재고아이템 다이렉트 구조(TRADE_STRUCTURE §2-1). 2026-10-04 운영 실측:
    //     이 조건 없이 세면 57건이 전부 GIT 되팔이 물건이라 거짓 양성이었다.
    const sellAsStock = await cnt(`SELECT COUNT(*) c FROM product_ingredients pi
        JOIN brand_products bp ON bp.owner_user_id = pi.owner_user_id AND bp.is_active = 1
         AND UPPER(REPLACE(REPLACE(REPLACE(TRIM(bp.name),' ',''),'-',''),'_','')) = UPPER(REPLACE(REPLACE(REPLACE(TRIM(pi.name),' ',''),'-',''),'_',''))
       WHERE pi.is_active = 1 AND TRIM(pi.name) <> ''
         AND (bp.product_ingredient_id IS NULL OR bp.product_ingredient_id <> pi.id)`);
    add('ING-UNI-033 파는 프로덕트와 같은 이름의 Stock Item (목록)',
      sellAsStock === 0, sellAsStock ? `${sellAsStock}건 — 파는 물건은 Stock Item 을 만들지 않는다(9/4)` : '', true);

    // ING-UNI-034: 재고아이템 다이렉트 상품 중 판매 단위 ↔ 재고아이템 단위가 **환산 안 되는** 행 (비차단 목록).
    //   출고·반품은 막지 않고 1 로 빼며 장부에 [unit_mismatch] 를 남긴다. 새 연결은 400(UNIT_INCOMPATIBLE)이 막고,
    //   이 목록은 옛 행을 드러낸다 — 판정은 출고 차감과 같은 함수(utils/directDeductAudit · 2026-10-22 Fable D4).
    const { listDirectDeductRows } = require('../../../utils/directDeductAudit');
    const mismatch = (await listDirectDeductRows(q)).filter((r) => !r.compatible);
    add('ING-UNI-034 재고아이템 다이렉트 상품 단위 환산 가능 (목록)',
      mismatch.length === 0,
      mismatch.length ? `${mismatch.length}건 — 상품 단위와 재고아이템 단위를 같은 계열로(g/kg·ml/L·개수). 예: `
        + mismatch.slice(0, 3).map((r) => `#${r.product_id} ${r.product_name} ${r.sell_unit}↔${r.stock_unit}`).join(' · ') : '', true);

    // ING-UNI-037: 나간 적 있는 재고 상품인데 뺄 재고가 아무 데도 없는 것 (비차단 목록 · 2026-12-30 Fable 판정 §2).
    //   판정은 상품 목록 화면 표시와 같은 함수(utils/unlinkedSoldProducts). 연결은 사람이 화면에서 한다.
    const { listSoldWithoutStock } = require('../../../utils/unlinkedSoldProducts');
    const quietSold = await listSoldWithoutStock(require('../../../config/database').sequelize);
    add('ING-UNI-037 팔린 재고 상품에 재고 연결 있음 (목록)',
      quietSold.length === 0,
      quietSold.length ? `${quietSold.length}건 — 팔려도 재고가 줄지 않음. 재고아이템이나 레시피를 연결. 예: `
        + quietSold.slice(0, 3).map((r) => `#${r.id} ${r.name}`).join(' · ') : '', true);

    return checks;
  },
};
