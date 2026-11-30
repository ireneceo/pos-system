// 일회성 · 운영 읽기 전용 — «K-DINE Noodle» 브랜드 메뉴 현재 상태 전체 출력 (2026-11-04 Irene «최종 전체 메뉴» 대조용)
// 쓰기 없음(SELECT 만). 출력: 브랜드 · 카테고리 · 메뉴(가격·활성·세트 구성) · 메뉴마다 연결 옵션그룹·옵션 · 연결 매장.
const { sequelize } = require('/var/www/production-backend/config/database');
const q = (sql, r = []) => sequelize.query(sql, { replacements: r, type: sequelize.QueryTypes.SELECT });
(async () => {
  const brands = await q("SELECT id, name, company_name FROM brands WHERE name LIKE '%DINE%' OR name LIKE '%Noodle%' ORDER BY id");
  console.log('BRANDS', JSON.stringify(brands));
  const target = brands.filter((b) => /noodle/i.test(b.name));
  if (!target.length) { console.log('«Noodle» 이름 브랜드 없음 — 위 목록에서 고르기'); process.exit(0); }
  for (const b of target) {
    console.log(`\n===== BRAND ${b.id} ${b.name} =====`);
    const cats = await q('SELECT id, name, sort_order, is_active FROM brand_menu_categories WHERE brand_id = ? ORDER BY sort_order, id', [b.id]);
    console.log('CATEGORIES', JSON.stringify(cats));
    const groups = await q('SELECT id, name, min_select, max_select, is_required, is_active FROM brand_menu_option_groups WHERE brand_id = ? ORDER BY id', [b.id]);
    const opts = await q('SELECT o.id, o.group_id, o.name, o.extra_price, o.sort_order, o.is_active FROM brand_menu_options o JOIN brand_menu_option_groups g ON g.id = o.group_id WHERE g.brand_id = ? ORDER BY o.group_id, o.sort_order, o.id', [b.id]);
    console.log('\nOPTION GROUPS');
    for (const g of groups) {
      console.log(`  G${g.id} «${g.name}» min${g.min_select} max${g.max_select} req${g.is_required} act${g.is_active}: ` +
        opts.filter((o) => o.group_id === g.id).map((o) => `${o.id}:${o.name}${Number(o.extra_price) ? ' +' + o.extra_price : ''}${o.is_active ? '' : '(off)'}`).join(' | '));
    }
    const menus = await q('SELECT id, category_id, name, description, recommended_price, is_active, sort_order, is_set_menu, set_items, set_groups, set_only, distribution_mode, scope_mode FROM brand_menus WHERE brand_id = ? ORDER BY category_id, sort_order, id', [b.id]);
    const links = await q('SELECT l.brand_menu_id, l.option_group_id, l.sort_order FROM brand_menu_option_group_links l JOIN brand_menus m ON m.id = l.brand_menu_id WHERE m.brand_id = ? ORDER BY l.brand_menu_id, l.sort_order', [b.id]);
    console.log('\nMENUS');
    for (const m of menus) {
      const cat = cats.find((c) => c.id === m.category_id);
      console.log(`  M${m.id} [${cat ? cat.name : m.category_id}] «${m.name}» RM${m.recommended_price} act${m.is_active} sort${m.sort_order}${m.is_set_menu ? ' SET' : ''}${m.set_only ? ' set_only' : ''} groups=[${links.filter((l) => l.brand_menu_id === m.id).map((l) => 'G' + l.option_group_id).join(',')}]`);
      if (m.description) console.log(`      desc: ${String(m.description).replace(/\n/g, ' / ')}`);
      if (m.is_set_menu) console.log(`      set_items: ${JSON.stringify(m.set_items)}\n      set_groups: ${JSON.stringify(m.set_groups)}`);
    }
    const rest = await q('SELECT DISTINCT r.id, r.name FROM brand_menu_restaurants x JOIN brand_menus m ON m.id = x.brand_menu_id JOIN restaurants r ON r.id = x.restaurant_id WHERE m.brand_id = ?', [b.id]);
    const rest2 = await q('SELECT id, name FROM restaurants WHERE brand_id = ? AND deleted_at IS NULL', [b.id]).catch(() => []);
    console.log('\nLINKED STORES (메뉴 배정)', JSON.stringify(rest), ' / brand_id 매장', JSON.stringify(rest2));
    const [[pc]] = await sequelize.query('SELECT COUNT(*) n FROM products WHERE brand_menu_id IN (SELECT id FROM brand_menus WHERE brand_id = ?)', { replacements: [b.id] });
    console.log('매장 메뉴로 내려간 줄 수', pc.n);
  }
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
