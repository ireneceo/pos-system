/**
 * services/costSync.js — 원가는 **공급업체 가격에서 나온다.** 사람이 따로 넣는 값이 아니다.
 *
 * ⚠ 예외(2026-12-26 Irene · D67): **외부 공급업체의 가격표 수정**은 여기로 원가를 퍼뜨리지 않는다 — 앞으로의 발주에만 쓰이고
 *   원가는 입고 때 바뀐다(`services/supplierPriceEdit.js` 가 onlyIfZero 로만 부름).
 *
 * ## 왜 (Irene 2026-09-05)
 * > "원가는 원래 공급업체 가격 아니야? 이걸 따로 따로 넣어야 해?"
 *
 * 맞다. `docs/TRADE_STRUCTURE.md`
 *   `:11` **재판매 프로덕트 → 공급업체가 가진 가격이 그대로 원가**
 *   `:13` **매장 원가 = GIT 판매가**
 * 그런데 코드는 `unit_cost` 를 행마다 사람이 채우게 두고 판매자 가격에서 끌어오는 길이 없었다.
 * 결과: 활성 재고아이템 308건 중 **251건이 원가 0**, 프로덕트 레시피 59줄의 원가가 실제보다 적게
 * 나왔고, Irene 이 프로덕트 가격을 바꿔도 브랜드 레시피에 닿지 않았다.
 *
 * ## 규칙 (단일 소스 — 이 함수 하나)
 *   1. **선호 판매자 매핑**이 있고 단위가 호환되면
 *      `unit_cost = 매핑.unit_price × (내 기준숫자 ÷ 판매자 포장량)` — 기준양(package_quantity)은 곱하지 않는다(아래 단위 주의)
 *   2. 없고 **프로덕트 출처 거울**이면 → 그 프로덕트 판매가로 같은 식(매핑의 특수경우)
 *   3. 둘 다 없으면 **건드리지 않는다** — 사람이 넣은 값·레거시를 덮지 않는다.
 *   비호환 단위(piece ↔ g 등)는 계수를 모르므로 **건너뛰고 사유를 돌려준다.**
 *
 * ⛔ 사람 값을 덮지 않는다는 것이 이 파일의 두 번째 규칙이다. 호출부가 `onlyIfZero` 로
 *   "비어 있을 때만" 을 고를 수 있고, 백필은 그 모드로 돈다. 판매자 가격이 **바뀐 순간**의
 *   호출만 덮어쓴다(그게 Irene 이 기대한 "자동으로 따라간다" 다).
 *
 * 단위 주의: 반환 `cost` 는 **기준양 전체의 가격** = `unit_cost` 칸의 뜻(docs/TRADE_STRUCTURE.md §2-2 "기준양의 가격").
 *   §2-2 `base_quantity` = «기준양 전체에 든 취급단위 양 = 가격이 사는 양» 이라 **기준숫자가 이미 기준양 전체**다.
 *   그래서 식에 기준양을 또 곱하지 않는다 — 6병 묶음(ml/1980 · 기준양 6 · RM 12)은 ml 당 12 ÷ 1980.
 *   ⚠ 2026-09-05~09-11 이 식은 `× package_quantity` 를 했고, 기준단위=취급단위 복사 행(g/1000 · 기준양 1000 g)에서
 *     원가가 ×1000 으로 부풀었다(운영 MSG 18.8 → 18,800 · 2026-09-11 사고, tests/cost-sync.test.js 가 반증).
 */
const { QueryTypes } = require('sequelize');

const FACTOR = { 'kg->g': 1000, 'g->kg': 0.001, 'l->ml': 1000, 'ml->l': 0.001 };

/**
 * 원가 변경 이력 1줄. **쓰는 지점은 이 파일 안 여기 한 곳뿐이다**
 * (설계: docs/PURCHASE_ORDER_SYSTEM.md §2 — 호출부마다 쓰면 반드시 빠지는 곳이 생긴다).
 *
 * ⛔ 이력 쓰기가 실패해도 원가 갱신 자체는 살린다. 기록은 원가보다 덜 중요하다.
 */
async function logCostChange(sequelize, transaction, row) {
  try {
    await sequelize.query(
      `INSERT INTO cost_change_logs
         (subject_type, subject_id, entity_type, entity_id, seller_type, seller_entity_id,
          old_value, new_value, unit, source, purchase_order_id, batch_id,
          changed_by_user_id, changed_by_name, note, changed_at)
       VALUES (:subject_type, :subject_id, :entity_type, :entity_id, :seller_type, :seller_entity_id,
          :old_value, :new_value, :unit, :source, :purchase_order_id, :batch_id,
          :changed_by_user_id, :changed_by_name, :note, NOW())`,
      { replacements: {
          subject_type: row.subject_type, subject_id: row.subject_id,
          entity_type: row.entity_type ?? null, entity_id: row.entity_id ?? null,
          seller_type: row.seller_type ?? null, seller_entity_id: row.seller_entity_id ?? null,
          old_value: row.old_value ?? null, new_value: row.new_value,
          unit: row.unit ?? null, source: row.source || 'seller_edit',
          purchase_order_id: row.purchase_order_id ?? null, batch_id: row.batch_id ?? null,
          changed_by_user_id: row.changed_by_user_id ?? null,
          changed_by_name: row.changed_by_name ?? null, note: row.note ?? null
        }, transaction });
  } catch (e) {
    console.error('[cost] 변경 이력 기록 실패(원가 갱신은 유지):', e.message);
  }
}
const norm = (u) => String(u || '').toLowerCase();

/**
 * 원가를 고칠 행이 전파를 일으킨 **구매자의 것**인가 (§8-4 D-3).
 *   재료(ingredients)  : owner_type 과 그 소유 id 칸이 구매자와 같아야 한다.
 *   재고아이템(product_ingredients): 사용자(BG) 소유 — 구매자 브랜드의 소유자와 같아야 한다.
 */
async function isOwnedByActor(kind, me, actor, q) {
  const type = actor && actor.entity_type;
  const id = Number(actor && actor.entity_id);
  if (!type || !Number.isFinite(id)) return false;
  // 오너 공통 업체(§H-3) — 오너가 고친 값은 **소유 매장의 재고아이템**까지(브랜드 공유 재료·BG 재고아이템은 밖).
  //   예전엔 오너 실체가 어떤 행과도 안 맞아 오너가 가격을 고쳐도 매장 원가가 그대로였다(2026-10-29 오너 다매장 점검).
  if (type === 'owner') {
    if (kind !== 'ingredient' || me.owner_type !== 'restaurant' || !me.restaurant_id) return false;
    const [o] = await q(`SELECT id FROM restaurant_managers WHERE restaurant_id = :r AND manager_id = :u AND relationship_type = 'ownership' LIMIT 1`,
      { r: me.restaurant_id, u: id });
    return !!o;
  }
  if (kind === 'ingredient') {
    if (me.owner_type !== type) return false;
    const col = { restaurant: 'restaurant_id', brand: 'brand_id', foodcourt: 'foodcourt_id' }[type];
    return !!col && Number(me[col]) === id;
  }
  if (type !== 'brand' || !me.owner_user_id) return false;
  const [b] = await q('SELECT owner_id FROM brands WHERE id = :b', { b: id });
  return !!b && Number(b.owner_id) === Number(me.owner_user_id);
}
const numOr = (v, d = null) => (v == null || v === '' ? d : parseFloat(v));

/**
 * 판매자 1 포장의 값을 **내 기준양의 값**으로 옮긴다.
 * @returns {{cost:number}|{skip:string}}
 */
function convertPrice({ sellerPrice, sellerUnit, sellerBase, myUnit, myBase, myPackageQty }) {
  const price = numOr(sellerPrice);
  if (!(price > 0)) return { skip: '판매자 가격이 0' };
  const su = norm(sellerUnit), mu = norm(myUnit);
  const f = su === mu ? 1 : FACTOR[`${su}->${mu}`];
  if (f == null) return { skip: `단위 비호환 (판매자 ${sellerUnit} ↔ 취급 ${myUnit})` };
  const sBase = numOr(sellerBase, 1) || 1;          // 판매자 1 주문단위에 든 양
  const mBase = numOr(myBase, 1) || 1;              // 내 취급 기준숫자 = 기준양 전체에 든 양
  // myPackageQty(기준양)는 받기만 한다 — 기준숫자에 이미 들어 있어 곱하면 두 번 센다(머리 주석 «단위 주의»)
  const perMyUnit = price / (sBase * f);            // 내 취급단위 1 당 값
  return { cost: Math.round(perMyUnit * mBase * 10000) / 10000 };
}

/**
 * 한 행(재고아이템 또는 재료)의 원가를 규칙대로 다시 계산한다.
 *
 * @param {'product_ingredient'|'ingredient'} kind
 * @param {number} id
 * @param {{transaction?:any, onlyIfZero?:boolean, sequelize:any}} opts
 * @returns {Promise<{changed:boolean, from:number, to:number, source:string}|{skip:string}>}
 */
async function recomputeUnitCost(kind, id, { transaction, onlyIfZero = false, sequelize, ctx } = {}) {
  const q = (sql, r) => sequelize.query(sql, { type: QueryTypes.SELECT, replacements: r, transaction });
  const table = kind === 'product_ingredient' ? 'product_ingredients' : 'ingredients';
  const fk = kind === 'product_ingredient' ? 'product_ingredient_id' : 'ingredient_id';

  const [me] = await q(`SELECT id, name, unit, base_quantity, package_quantity, unit_cost
                          ${kind === 'ingredient' ? ', source_brand_product_id, owner_type, brand_id, restaurant_id, foodcourt_id' : ', owner_user_id'}
                          FROM ${table} WHERE id = :id`, { id });
  if (!me) return { skip: '행 없음' };

  // 🔴 구매자가 일으킨 전파는 **구매자 소유 행 밖으로** 나가지 않는다 (2026-09-11 §8-4 D-3).
  //   매장이 자기 외부 공급업체를 대조했더니 **브랜드 공유 재료행**이 바뀌어, 오버라이드 없는 다른 매장의
  //   레시피 원가가 남의 청구서로 움직였다(dev 실측 케이스 B). 매장의 구매가는 매장 원가행(D-1)에 앉는다.
  //   `ctx.actor` 가 없는 판매자 주도 전파(가입 공급업체·브랜드 프로덕트 가격 변경)는 지금처럼 모든 구매자 행으로 퍼진다.
  if (ctx && ctx.actor && !(await isOwnedByActor(kind, me, ctx.actor, q))) {
    return {
      skip: kind === 'ingredient' && me.owner_type === 'brand' && ctx.actor.entity_type === 'restaurant'
        ? '브랜드 공유 재료 — 매장 원가행에 반영됨'
        : '구매자 소유 행이 아님 — 구매자 원가행에만 반영'
    };
  }
  const from = numOr(me.unit_cost, 0);
  if (onlyIfZero && from > 0) return { skip: '이미 값 있음(사람 값 보존)' };

  // ① 선호 판매자 매핑 — 선호가 없으면 가장 최근 것 하나
  //   공용 연결만(buyer_restaurant_id IS NULL) — 매장이 브랜드 재료에 붙인 자기 거래처 가격이
  //   형제 매장 모두가 보는 브랜드 원가를 바꾸면 안 된다(2026-10-04).
  //   ⚠ **가격은 판매자 상품의 현재가에서 읽는다.** 매핑의 `unit_price` 는 연결할 때 복사된
  //     사본일 뿐이고, 판매자가 가격을 고쳐도 아무도 갱신하지 않아 그대로 굳는다
  //     (docs/TRADE_STRUCTURE.md §5-1 "매장마다 가격 복사본이 따로 산다 ⚠ 가장 큰 것").
  //     실측 2026-09-05: 공급업체 8→12 로 올려도 매핑 8·원가 8 그대로였다.
  //     판매자 상품 행이 없는 **솔루션 밖 외부 공급업체** 매핑만 사본을 그대로 쓴다.
  const [map] = await q(`
    SELECT isp.id map_id, isp.unit_price, isp.is_preferred, isp.seller_product_id,
           COALESCE(sp.unit, bp.unit, fp.unit) s_unit,
           COALESCE(sp.base_quantity, bp.base_quantity, fp.base_quantity) s_base,
           COALESCE(sp.unit_price, bp.unit_price, fp.unit_price) s_price
      FROM ingredient_seller_products isp
      LEFT JOIN supplier_products sp ON sp.id = isp.seller_product_id AND isp.seller_type = 'supplier'
      LEFT JOIN brand_products bp ON bp.id = isp.seller_product_id AND isp.seller_type = 'brand'
      LEFT JOIN foodcourt_products fp ON fp.id = isp.seller_product_id AND isp.seller_type = 'foodcourt'
     WHERE isp.${fk} = :id AND isp.is_active = 1
       AND isp.buyer_restaurant_id IS NULL
       AND (isp.unit_price > 0 OR sp.unit_price > 0 OR bp.unit_price > 0 OR fp.unit_price > 0)
     ORDER BY isp.is_preferred DESC, isp.id DESC LIMIT 1`, { id });

  let picked = null, source = null;
  if (map) {
    const live = numOr(map.s_price);
    // 판매자 현재가가 0/없음이면 사본을 쓴다 — 0 은 "아직 안 정함"이지 "공짜"가 아니다.
    const useLive = live > 0;
    const sellerPrice = useLive ? live : map.unit_price;
    picked = convertPrice({ sellerPrice, sellerUnit: map.s_unit, sellerBase: map.s_base,
      myUnit: me.unit, myBase: me.base_quantity, myPackageQty: me.package_quantity });
    source = map.is_preferred ? '선호 판매자' : '판매자';

    // 사본을 현재가로 맞춘다 — **발주가 이 값을 읽기 때문이다**
    //   (`routes/purchase-orders-crud.js :803/:808` `priceFallback = mapping.unit_price`).
    //   안 맞추면 "레시피 원가는 12 인데 발주서는 8" 이 되고 그게 다음 신고가 된다.
    if (useLive && Math.abs(live - numOr(map.unit_price, 0)) >= 0.0001) {
      await sequelize.query(`UPDATE ingredient_seller_products SET unit_price = :p WHERE id = :m`,
        { replacements: { p: live, m: map.map_id }, transaction });
    }
  }

  // ② 매핑이 없거나 비호환이면 — 프로덕트 출처 거울은 그 프로덕트 가격
  if ((!picked || picked.skip) && kind === 'ingredient' && me.source_brand_product_id) {
    const [bp] = await q(`SELECT unit_price, unit, base_quantity FROM brand_products WHERE id = :b`,
      { b: me.source_brand_product_id });
    if (bp) {
      picked = convertPrice({ sellerPrice: bp.unit_price, sellerUnit: bp.unit, sellerBase: bp.base_quantity,
        myUnit: me.unit, myBase: me.base_quantity, myPackageQty: me.package_quantity });
      source = '프로덕트';
    }
  }

  // ③ 아무 출처도 없으면 손대지 않는다
  if (!picked) return { skip: '판매자·프로덕트 출처 없음 — 사람이 넣는다' };
  if (picked.skip) return { skip: picked.skip };
  if (Math.abs(picked.cost - from) < 0.0001) return { changed: false, from, to: picked.cost, source };

  await sequelize.query(`UPDATE ${table} SET unit_cost = :c WHERE id = :id`,
    { replacements: { c: picked.cost, id }, transaction });

  // 이 UPDATE 가 old/new 를 둘 다 아는 유일한 지점이다 — 이력은 여기서만 남긴다.
  await logCostChange(sequelize, transaction, {
    subject_type: kind === 'product_ingredient' ? 'product_ingredient' : 'ingredient',
    subject_id: id,
    old_value: from,
    new_value: picked.cost,
    unit: me.unit,
    source: (ctx && ctx.source) || 'seller_edit',
    entity_type: ctx && ctx.entity_type,
    entity_id: ctx && ctx.entity_id,
    seller_type: ctx && ctx.seller_type,
    seller_entity_id: ctx && ctx.seller_entity_id,
    purchase_order_id: ctx && ctx.purchase_order_id,
    batch_id: ctx && ctx.batch_id,
    changed_by_user_id: ctx && ctx.changed_by_user_id,
    changed_by_name: ctx && ctx.changed_by_name,
    note: ctx && ctx.note
  });

  // 재고아이템 원가는 **거울까지 가야 레시피에 닿는다** — `routes/recipes.js :471` 이 거울 행의
  //   `unit_cost` 를 읽는다. raw UPDATE 는 모델 훅을 안 타므로 여기서 명시로 옮긴다.
  //   (동기화 규칙·0 예외는 `services/stockItemMirror.js` 가 정한다.)
  if (kind === 'product_ingredient') {
    try {
      const { ProductIngredient } = require('../models');
      const { syncMirrors } = require('./stockItemMirror');
      const item = await ProductIngredient.findByPk(id, { transaction });
      if (item) await syncMirrors(item, { transaction });
    } catch (e) {
      console.error(`[cost] 재고아이템 ${id} 원가를 거울로 옮기지 못함:`, e.message);
    }
  }
  return { changed: true, from, to: picked.cost, source, name: me.name };
}

/** 판매자 상품 하나의 가격이 바뀌었을 때 — 그 상품을 파는 모든 매핑의 타깃을 다시 계산한다. */
// onlyIfZero: 이미 있는 원가는 두고 0 인 것만 채운다 — 외부 공급업체 가격 수정(앞으로의 발주에만, services/supplierPriceEdit)
async function recomputeForSellerProduct(sellerType, sellerProductId, { transaction, sequelize, ctx, onlyIfZero = false } = {}) {
  const rows = await sequelize.query(
    `SELECT product_ingredient_id, ingredient_id FROM ingredient_seller_products
      WHERE seller_type = :st AND seller_product_id = :sp AND is_active = 1`,
    { type: QueryTypes.SELECT, replacements: { st: sellerType, sp: sellerProductId }, transaction });
  const out = [];
  for (const r of rows) {
    if (r.product_ingredient_id) out.push(await recomputeUnitCost('product_ingredient', r.product_ingredient_id, { transaction, sequelize, ctx, onlyIfZero }));
    if (r.ingredient_id) out.push(await recomputeUnitCost('ingredient', r.ingredient_id, { transaction, sequelize, ctx, onlyIfZero }));
  }
  return out;
}

/** 브랜드 프로덕트 가격이 바뀌었을 때 — 그 프로덕트를 출처로 하는 거울도 함께. */
async function recomputeForBrandProduct(brandProductId, { transaction, sequelize, ctx } = {}) {
  const out = await recomputeForSellerProduct('brand', brandProductId, { transaction, sequelize, ctx });
  const mirrors = await sequelize.query(
    `SELECT id FROM ingredients WHERE source_brand_product_id = :b AND is_active = 1`,
    { type: QueryTypes.SELECT, replacements: { b: brandProductId }, transaction });
  for (const m of mirrors) out.push(await recomputeUnitCost('ingredient', m.id, { transaction, sequelize, ctx }));
  return out;
}

/**
 * 기준양(또는 취급단위)만 고쳤을 때 원가를 새 기준에 맞춘다 — **취급단위당 원가 보존** (2026-12-30 Fable 판정
 *   `.claude/fable-design-20261230-product-vs-stock-unit.md` §1).
 *
 * 왜: `unit_cost` 는 «기준양 전체의 값» 이라 기준양만 1 → 14 kg 로 바꾸면 kg 당 원가가 말없이 14분의 1 이 된다
 *   (운영 당면: 10.7143/kg → 0.7653/kg · 그 뒤 입고 장부 금액까지 틀림).
 * ⛔ 판매자 가격으로 다시 계산하지 않는다 — 기준양 고치기는 포장 표기를 바꾸는 일이지 값을 새로 매기는 일이 아니다(D67).
 * 요청에 `unit_cost` 가 있으면 사람 값이 이긴다. 단위가 다른 차원으로 바뀌면 계수를 모르므로 건드리지 않는다.
 * 옛 행 백필 없음 · 현재고·장부·연결 환산 무접촉.
 *
 * @param {object} before      저장 전 행 {unit, base_quantity, unit_cost}
 * @param {object} updateData  저장할 칸 — unit_cost 가 있으면 아무것도 안 한다
 * @returns {number|null} 새 unit_cost(4자리) · 바꿀 것이 없으면 null
 */
function costForNewSpec(before, updateData) {
  if (updateData.unit_cost !== undefined) return null;
  const cost = numOr(before.unit_cost, 0);
  const ratio = specRatio(before, updateData);
  if (!(cost > 0) || ratio === null) return null;
  const next = Math.round(cost * ratio * 10000) / 10000;
  return Math.abs(next - cost) < 0.00005 ? null : next;
}

/** 규격이 바뀐 배수(새 기준양 ÷ 옛 기준양 × 단위 계수) — 안 바뀌었거나 계수를 모르면 null */
function specRatio(before, after) {
  const oldBase = numOr(before.base_quantity, 1) || 1;
  const newBase = after.base_quantity === undefined ? oldBase : numOr(after.base_quantity);
  if (!(newBase > 0)) return null;
  const oldUnit = norm(before.unit);
  const newUnit = after.unit === undefined ? oldUnit : norm(after.unit);
  const f = oldUnit === newUnit ? 1 : FACTOR[`${newUnit}->${oldUnit}`];   // 새 단위 1 = 옛 단위 f
  if (f == null) return null;
  const ratio = (newBase * f) / oldBase;
  return Math.abs(ratio - 1) < 1e-9 ? null : ratio;
}

const MAX_COST = 999999.9999;   // DECIMAL(10,4)
const tooLargeError = () => Object.assign(new Error('SPEC_COST_TOO_LARGE'), { specCostTooLarge: true });

/** 매장별 원가(restaurant_ingredient_costs)도 «그 재료 기준양의 값» — 같은 배수로. @returns 고친 줄 수 */
async function scaleStoreCosts(db, ingredientId, ratio, transaction) {
  const [m] = await db.query('SELECT MAX(unit_cost) mx, COUNT(*) n FROM restaurant_ingredient_costs WHERE ingredient_id = :id',
    { type: QueryTypes.SELECT, replacements: { id: ingredientId }, transaction });
  if (!Number(m.n)) return 0;
  if (Number(m.mx) * ratio > MAX_COST) throw tooLargeError();
  await db.query('UPDATE restaurant_ingredient_costs SET unit_cost = ROUND(unit_cost * :ratio, 4), updated_at = UTC_TIMESTAMP() WHERE ingredient_id = :id',
    { replacements: { id: ingredientId, ratio }, transaction });
  return Number(m.n);
}

/**
 * 재고아이템·재료 PUT 3곳의 저장 — 위 규칙으로 원가를 같이 고쳐 **한 번에** 저장하고 이력 1줄을 남긴다.
 *   매장별 원가도 따라간다 — 본행 원가를 사람이 넣었거나 0 이어도(그 값들은 옛 기준 그대로라서).
 *   재고아이템이면 거울 재료를 같은 트랜잭션에서 먼저 맞추고, **거울마다 실제로 바뀐 규격만큼** 곱한다
 *   (레시피가 붙어 단위 동기화가 막힌 거울은 규격이 안 바뀌므로 곱하지 않는다 — stockItemMirror 영구 방어).
 *   출처 칸은 ENUM 이라 새 값을 넣지 않고 'manual' + note 로 구분한다(없는 값이면 이력이 조용히 사라진다).
 * @returns {Promise<{tooLarge?:true}>} 새 원가가 칸(DECIMAL 10,4)을 넘으면 아무것도 저장하지 않는다 — 부르는 쪽이 400
 */
async function saveWithSpecCost(kind, row, updateData, user) {
  const before = { unit: row.unit, base_quantity: row.base_quantity, unit_cost: row.unit_cost };
  const ratio = specRatio(before, updateData);
  if (ratio === null) { await row.update(updateData); return {}; }
  const next = costForNewSpec(before, updateData);
  if (next !== null && next > MAX_COST) return { tooLarge: true };
  const db = row.sequelize || row.constructor.sequelize;
  try {
    await db.transaction(async (t) => {
      await row.update(next === null ? updateData : { ...updateData, unit_cost: next }, { transaction: t });
      let stores = 0;
      if (kind === 'ingredient') {
        stores = await scaleStoreCosts(db, row.id, ratio, t);
      } else {
        const { Ingredient } = require('../models');
        const find = () => Ingredient.findAll({ where: { source_product_ingredient_id: row.id }, attributes: ['id', 'unit', 'base_quantity'], transaction: t });
        const old = new Map((await find()).map((m) => [m.id, { unit: m.unit, base_quantity: m.base_quantity }]));
        if (old.size) {
          await require('./stockItemMirror').syncMirrors(row, { transaction: t });
          for (const m of await find()) {
            const r = old.has(m.id) ? specRatio(old.get(m.id), m) : null;
            if (r !== null) stores += await scaleStoreCosts(db, m.id, r, t);
          }
        }
      }
      if (next === null && !stores) return;
      await logCostChange(db, t, {
        subject_type: kind, subject_id: row.id, old_value: numOr(before.unit_cost, 0), new_value: numOr(row.unit_cost, 0),
        unit: row.unit, source: 'manual',
        changed_by_user_id: user && user.id, changed_by_name: user && (user.name || user.email),
        note: `spec_change: base ${numOr(before.base_quantity, 1)} ${before.unit} → ${numOr(row.base_quantity, 1)} ${row.unit}${stores ? ` · store costs ${stores}` : ''}`
      });
    });
  } catch (e) {
    if (e.specCostTooLarge) return { tooLarge: true };
    throw e;
  }
  return {};
}
const SPEC_COST_TOO_LARGE = 'Cost is too large';   // utils/stockInput 과 같은 문장 — 화면이 4개 언어로 바꾼다

module.exports = { specRatio, costForNewSpec, saveWithSpecCost, SPEC_COST_TOO_LARGE, recomputeUnitCost, recomputeForSellerProduct, recomputeForBrandProduct, convertPrice, logCostChange, FACTOR };
