// 운영 읽기 전용 (쓰기 0) — 브랜드 카테고리·메뉴 순서 배포 전 4수치 (설계 2026-11-08d §5-0)
const { sequelize } = require('/var/www/production-backend/config/database');
const q = async (s, r) => (await sequelize.query(s, { replacements: r }))[0];
(async () => {
  try {
    const brands = await q('SELECT id,name,menu_settings FROM brands');
    const on = brands.filter(b => { let s = b.menu_settings; if (typeof s === 'string') { try { s = JSON.parse(s); } catch (_) { s = null; } } return s && s.enforce_menu_order === true; });
    console.log('① enforce_menu_order=true 브랜드:', JSON.stringify(on.map(b => [b.id, b.name])));
    const ids = [...new Set([13, ...on.map(b => b.id)])];
    console.log('② 브랜드 카테고리 sort_order 분포:', JSON.stringify(await q('SELECT brand_id, SUM(sort_order>0) ordered, COUNT(*) n FROM brand_menu_categories WHERE brand_id IN (?) GROUP BY brand_id', [ids])));
    const bc = (await q('SELECT name FROM brand_menu_categories WHERE brand_id=13')).map(x => x.name);
    const sc = await q('SELECT id,name,displayOrder,parent_id FROM categories WHERE restaurant_id=28 ORDER BY parent_id IS NOT NULL, displayOrder, id');
    console.log('③ 브랜드 13 카테고리:', JSON.stringify(bc));
    console.log('③ 매장 28 1단:', JSON.stringify(sc.filter(x => x.parent_id == null).map(x => `${x.name}=${x.displayOrder}${bc.includes(x.name) ? '' : '(매장 것)'}`)), '하위', sc.filter(x => x.parent_id != null).length);
    console.log('④ 매장 28 display_order>0 상품:', JSON.stringify(await q('SELECT SUM(display_order>0) set_n, COUNT(*) n FROM products WHERE restaurant_id=28')));
    console.log('참고 브랜드 13 메뉴 sort_order>0:', JSON.stringify(await q('SELECT SUM(sort_order>0) o, COUNT(*) n FROM brand_menus WHERE brand_id=13')));
  } catch (e) { console.error('ERR', e.message); }
  process.exit(0);
})();
