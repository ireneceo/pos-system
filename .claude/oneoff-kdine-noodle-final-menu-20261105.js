// 일회성 · 운영 — 브랜드 13 «K-DINE Noodles» 메뉴를 Irene 최종 전체 메뉴(2026-11-04)에 맞춤
// ⚠ 브랜드 표만 쓴다(brand_menu_categories · brand_menus · brand_menu_option_groups · brand_menu_options · brand_menu_option_group_links).
//    매장 표(products · option_groups · options)는 읽기만 — 매장 메뉴는 이 스크립트로 안 바뀐다.
// 기본 = 미리보기(쓰기 없음). `--apply` 일 때만 트랜잭션으로 쓰고, 지금 값이 예상(2026-11-04 운영 읽기)과 하나라도 다르면 ROLLBACK.
// 쓰기 전 브랜드 13 표 전체를 /var/www/backups/kdine-noodle-brand13-<시각>.json 에 남긴다(되돌리기 원본).
const fs = require('fs');
const ROOT = process.env.PH_ROOT || '/var/www/production-backend';
const { sequelize } = require(`${ROOT}/config/database`);
const APPLY = process.argv.includes('--apply');
const BRAND = 13;
const q = (sql, r = [], t) => sequelize.query(sql, { replacements: r, type: sequelize.QueryTypes.SELECT, transaction: t });
const BEST = '★ Best with half-boiled egg. ';
const SIDE_DESC = 'Served with complimentary Japchae & Seokbakji.';

// [id, 지금 이름(확인용), 바꿀 칸]
const MENU_EDITS = [
  [390, 'Noodle Combo', { name: 'Combo SET', sort_order: 1, description: 'Choose 1 Main Dish (any Noodle or Rice dish) + Choose 1 Side. Additional toppings can be selected separately.' }],
  [389, 'Tteokbokki SET', { sort_order: 2 }],
  [391, 'Rice Combo', { is_active: 0 }],                       // Combo SET 하나로 합침
  [356, 'Sundubu-jjigae Noodles', { name: 'Sundubu Soup Noodles', description: BEST + SIDE_DESC }],
  [358, 'Doenjang-jjigae Noodles', { name: 'Doenjang Noodles' }],
  [360, 'Perilla Noodles', { name: 'Perilla Seed Noodles' }],
  [361, 'Jjajangmyeon', { description: 'Mee Suah (thin wheat noodles) only. ' + SIDE_DESC }],
  [363, 'Sundubu-jjigae with Rice', { name: 'Sundubu Soup with Rice', description: BEST + SIDE_DESC }],
  [365, 'Doenjang-jjigae with Rice', { name: 'Doenjang Soup with Rice' }],
  [367, 'Soy Sauce Bibimbap', { name: 'Bibimbap', description: 'Choose your sauce: Soy Sauce or Gochujang Sauce. ' + SIDE_DESC }],
  [368, 'Gochujang Bibimbap', { is_active: 0 }],               // Bibimbap 하나 + 소스 고르기로 합침
  [370, 'Sundubu-jjigae', { name: 'Sundubu Soup' }],
  [372, 'Doenjang-jjigae', { name: 'Doenjang Soup' }],
  [382, 'Yangnyeom Fried Dumplings', { name: 'Fried Dumplings' }],
  [383, 'Yangnyeom Fried Seaweed Rolls', { name: 'Fried Seaweed Rolls' }],
  [384, 'Yangnyeom Fried Fish Cake', { name: 'Fried Fish Cake' }],
];
const CAT_EDITS = [[69, 'Combo Set', 'Combo SET'], [70, 'Noodle Menu', 'Noodles'], [71, 'Rice Menu', 'Rice'], [73, 'Special Menu', 'Tteokbokki']];
// [옵션 id, 그룹, 지금 이름, 새 이름, 새 순서]
const OPT_EDITS = [
  [263, 57, 'Dakgalbi', 'Dakgalbi', 1], [264, 57, 'Bulgogi', 'Beef Bulgogi', 2], [262, 57, 'Stir-fried Kimchi', 'Stir-fried Kimchi', 3],
  [265, 58, 'Crispy', 'Yangnyeom', 1], [266, 58, 'Gochujang', 'Buldak', 2], [267, 58, 'Spicy Soy Sauce', 'Spicy Soy', 3], [268, 58, 'Sweet Soy Sauce', 'Sweet Soy', 4],
];
const NEW_GROUPS = [
  { key: 'bibimbap_sauce', name: 'Choose Your Sauce', min: 1, max: 1, req: 1, options: ['Soy Sauce', 'Gochujang Sauce'], menus: [367], sortFirst: true },
  { key: 'fried_sauce', name: 'Choose 1 Sauce', min: 1, max: 1, req: 1, options: ['Yangnyeom', 'Buldak'], menus: [382, 383, 384], sortFirst: true },
];
const NOODLES = [355, 356, 357, 358, 359, 360, 361];
const RICE = [362, 363, 364, 365, 366, 367];

(async () => {
  const t = await sequelize.transaction();
  const plan = [];
  try {
    const menus = await q('SELECT * FROM brand_menus WHERE brand_id = ? FOR UPDATE', [BRAND], t);
    const byId = new Map(menus.map((m) => [m.id, m]));
    const cats = await q('SELECT * FROM brand_menu_categories WHERE brand_id = ?', [BRAND], t);
    const groups = await q('SELECT * FROM brand_menu_option_groups WHERE brand_id = ?', [BRAND], t);
    const opts = await q('SELECT o.* FROM brand_menu_options o JOIN brand_menu_option_groups g ON g.id = o.group_id WHERE g.brand_id = ?', [BRAND], t);
    const links = await q('SELECT l.* FROM brand_menu_option_group_links l JOIN brand_menus m ON m.id = l.brand_menu_id WHERE m.brand_id = ?', [BRAND], t);

    // 매장으로 내려간 줄(읽기만) — 브랜드를 고쳐도 이 매장 메뉴는 그대로다
    const stores = await q('SELECT p.restaurant_id, r.name, COUNT(*) n FROM products p JOIN restaurants r ON r.id = p.restaurant_id WHERE p.brand_menu_id IN (SELECT id FROM brand_menus WHERE brand_id = ?) GROUP BY p.restaurant_id, r.name', [BRAND], t);
    console.log('STORES WITH THIS BRAND MENU (읽기만 · 안 바뀜):', JSON.stringify(stores));

    if (APPLY) {
      const snap = { at: new Date().toISOString(), brand: BRAND, menus, cats, groups, opts, links };
      const f = `/var/www/backups/kdine-noodle-brand13-${Date.now()}.json`;
      fs.writeFileSync(f, JSON.stringify(snap));
      console.log('SNAPSHOT', f);
    }
    const run = async (label, sql, r) => {
      plan.push(label);
      if (!APPLY) return;
      const [res] = await sequelize.query(sql, { replacements: r, transaction: t });
      const n = res && res.affectedRows !== undefined ? res.affectedRows : (res && res.insertId ? 1 : null);
      if (n === 0) throw new Error(`영향 0: ${label}`);
      return res;
    };

    for (const [id, was, now] of CAT_EDITS) {
      const c = cats.find((x) => x.id === id);
      if (!c || c.name !== was) throw new Error(`카테고리 ${id} 지금 «${c && c.name}» ≠ «${was}»`);
      await run(`카테고리 ${id} «${was}» → «${now}»`, 'UPDATE brand_menu_categories SET name = ?, updatedAt = NOW() WHERE id = ? AND brand_id = ?', [now, id, BRAND]);
    }

    for (const [id, was, patch] of MENU_EDITS) {
      const m = byId.get(id);
      if (!m || m.name !== was) throw new Error(`메뉴 ${id} 지금 «${m && m.name}» ≠ «${was}»`);
      const cols = Object.keys(patch);
      const desc = cols.map((k) => `${k}: ${JSON.stringify(m[k])} → ${JSON.stringify(patch[k])}`).join(' · ');
      await run(`메뉴 ${id} «${was}» ${desc}`,
        `UPDATE brand_menus SET ${cols.map((k) => `${k} = ?`).join(', ')}, version = version + 1, updatedAt = NOW() WHERE id = ? AND brand_id = ?`,
        [...cols.map((k) => patch[k]), id, BRAND]);
    }

    // Combo SET 본메뉴 = 국수 7 + 밥 6(비빔밥 하나) · 사이드는 그대로
    {
      const m = byId.get(390);
      const sg = typeof m.set_groups === 'string' ? JSON.parse(m.set_groups) : m.set_groups;
      const si = typeof m.set_items === 'string' ? JSON.parse(m.set_items) : m.set_items;
      const side = sg.find((g) => g.id === 'side');
      const sideIds = side.items.map((i) => i.product_id);
      if (JSON.stringify(sideIds) !== '[376,378,380]' || side.items.find((i) => i.product_id === 380).upcharge !== 2) throw new Error('Combo 사이드 구성이 예상과 다름');
      const mainIds = [...NOODLES, ...RICE];
      const nameOf = (id) => {
        const e = MENU_EDITS.find((x) => x[0] === id);
        return (e && e[2].name) || byId.get(id).name;
      };
      const newGroups = [
        { id: 'main', max: 1, min: 1, type: 'choice', items: mainIds.map((id) => ({ qty: 1, upcharge: 0, product_id: id })), label: 'Choose 1 Main Dish' },
        side
      ];
      const newItems = [...mainIds.map((id) => ({ name: nameOf(id), quantity: 1, brand_menu_id: id })), ...si.filter((x) => sideIds.includes(x.brand_menu_id))];
      await run(`Combo SET(390) 본메뉴 ${sg.find((g) => g.id === 'main').items.length}개 → ${mainIds.length}개(국수 7 + 밥 6) · 이름 «Choose 1 Main Dish»`,
        'UPDATE brand_menus SET set_groups = ?, set_items = ?, version = version + 1, updatedAt = NOW() WHERE id = 390 AND brand_id = ?',
        [JSON.stringify(newGroups), JSON.stringify(newItems), BRAND]);
    }
    // Tteokbokki SET 구성품 이름만 새 이름으로(구성은 그대로: 떡볶이 M 고정 + 튀김 1 고르기)
    {
      const m = byId.get(389);
      const si = typeof m.set_items === 'string' ? JSON.parse(m.set_items) : m.set_items;
      const rename = { 382: 'Fried Dumplings', 383: 'Fried Seaweed Rolls', 384: 'Fried Fish Cake' };
      const ni = si.map((x) => (rename[x.brand_menu_id] ? { ...x, name: rename[x.brand_menu_id] } : x));
      await run('Tteokbokki SET(389) 구성품 이름 Yangnyeom Fried … → Fried …', 'UPDATE brand_menus SET set_items = ?, updatedAt = NOW() WHERE id = 389 AND brand_id = ?', [JSON.stringify(ni), BRAND]);
    }

    for (const [id, gid, was, now, sort] of OPT_EDITS) {
      const o = opts.find((x) => x.id === id);
      if (!o || o.group_id !== gid || o.name !== was) throw new Error(`옵션 ${id} 지금 «${o && o.name}» ≠ «${was}»`);
      await run(`옵션 ${id}(G${gid}) «${was}» → «${now}» 순서 ${sort}`, 'UPDATE brand_menu_options SET name = ?, sort_order = ?, updatedAt = NOW() WHERE id = ? AND group_id = ?', [now, sort, id, gid]);
    }
    for (const gid of [57, 58]) await run(`옵션그룹 G${gid} 버전 +1`, 'UPDATE brand_menu_option_groups SET version = version + 1, updatedAt = NOW() WHERE id = ? AND brand_id = ?', [gid, BRAND]);

    for (const g of NEW_GROUPS) {
      if (groups.some((x) => x.name === g.name)) throw new Error(`옵션그룹 «${g.name}» 이미 있음 — 두 번 실행?`);
      let gid = `(새 ${g.key})`;
      const res = await run(`새 옵션그룹 «${g.name}» 필수 1개: ${g.options.join(' / ')}`,
        'INSERT INTO brand_menu_option_groups (brand_id, name, description, min_select, max_select, is_required, is_active, version, createdAt, updatedAt) VALUES (?, ?, NULL, ?, ?, ?, 1, 1, NOW(), NOW())',
        [BRAND, g.name, g.min, g.max, g.req]);
      if (APPLY) gid = res;
      for (let i = 0; i < g.options.length; i++) {
        await run(`  옵션 «${g.options[i]}»`, 'INSERT INTO brand_menu_options (group_id, name, extra_price, sort_order, is_active, createdAt, updatedAt) VALUES (?, ?, 0, ?, 1, NOW(), NOW())', [gid, g.options[i], i + 1]);
      }
      for (const mid of g.menus) {
        await run(`  메뉴 ${mid} 에 연결(맨 앞)`, 'INSERT INTO brand_menu_option_group_links (brand_menu_id, option_group_id, sort_order, createdAt, updatedAt) VALUES (?, ?, 0, NOW(), NOW())', [mid, gid]);
        if (!MENU_EDITS.some((x) => x[0] === mid)) await run(`  메뉴 ${mid} 버전 +1`, 'UPDATE brand_menus SET version = version + 1 WHERE id = ?', [mid]);
      }
    }

    if (APPLY) { await t.commit(); console.log('\nCOMMIT'); } else { await t.rollback(); console.log('\nDRY-RUN (아무것도 안 씀) — 바뀔 것:'); }
    plan.forEach((p, i) => console.log(`${String(i + 1).padStart(2)}. ${p}`));
  } catch (e) {
    await t.rollback();
    console.log('ROLLBACK (아무것도 안 바뀜):', e.message);
  }
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
