// 일회성 · 운영 읽기 전용 — 매장 28 «K-DINE Noodles Pavilion» 메뉴·브랜드 연결 상태 (2026-11-05 · 쓰기 없음)
const { sequelize } = require('/var/www/production-backend/config/database');
const q = (sql, r = []) => sequelize.query(sql, { replacements: r, type: sequelize.QueryTypes.SELECT });
(async () => {
  const [r] = await q('SELECT id, name, brand_id, foodcourt_id, status, is_real_customer FROM restaurants WHERE id = 28');
  console.log('STORE', JSON.stringify(r));
  if (r && r.brand_id) console.log('STORE BRAND', JSON.stringify(await q('SELECT id, name FROM brands WHERE id = ?', [r.brand_id])));
  const ps = await q('SELECT id, name, price, category, is_active, soldOut, brand_menu_id, brand_menu_synced_version, brand_menu_link_status, brand_scope_active, is_set_menu, set_groups, optionGroups, display_order FROM products WHERE restaurant_id = 28 ORDER BY category, display_order, id');
  const bm = await q('SELECT id, name, version FROM brand_menus WHERE brand_id = 13');
  const bmv = new Map(bm.map((b) => [b.id, b]));
  console.log(`\nPRODUCTS (${ps.length})`);
  for (const p of ps) {
    const b = p.brand_menu_id ? bmv.get(p.brand_menu_id) : null;
    console.log(`  P${p.id} [${p.category}] «${p.name}» RM${p.price} act${p.is_active}${p.soldOut ? ' SOLDOUT' : ''} bm=${p.brand_menu_id || '-'}${b ? `(v${p.brand_menu_synced_version}/${b.version} ${p.brand_menu_link_status})` : ''} og=${JSON.stringify(p.optionGroups)}`);
    if (p.is_set_menu) console.log(`      set_groups: ${JSON.stringify(p.set_groups)}`);
  }
  const gs = await q('SELECT id, name, required, multiple, isActive, brand_menu_option_group_id FROM option_groups WHERE restaurant_id = 28 ORDER BY id');
  const os = await q('SELECT o.id, o.option_group_id, o.name, o.price, o.isActive FROM options o JOIN option_groups g ON g.id = o.option_group_id WHERE g.restaurant_id = 28 ORDER BY o.option_group_id, o.displayOrder, o.id');
  console.log('\nSTORE OPTION GROUPS');
  for (const g of gs) console.log(`  OG${g.id} «${g.name}» req${g.required} multi${g.multiple} act${g.isActive} brandG=${g.brand_menu_option_group_id || '-'}: ` + os.filter((o) => o.option_group_id === g.id).map((o) => `${o.id}:${o.name}${Number(o.price) ? ' +' + o.price : ''}${o.isActive ? '' : '(off)'}`).join(' | '));
  const [[oc]] = await sequelize.query("SELECT COUNT(*) n, MAX(createdAt) last FROM orders WHERE restaurant_id = 28 AND createdAt > NOW() - INTERVAL 30 DAY");
  console.log('\nORDERS 30d', JSON.stringify(oc));
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
