// 운영 읽기 전용 (쓰기 0) — Irene «했어요» 뒤 확인 (2026-11-15): 브랜드 13 잠금·순서 · 매장 28 · 브랜드 2 멈춤
const { sequelize } = require('/var/www/production-backend/config/database');
const q = async (s, r) => (await sequelize.query(s, { replacements: r }))[0];
(async () => {
  try {
    console.log('1 브랜드13 메뉴 잠금(이름·가격·카테고리·순서/전체):', JSON.stringify(await q('SELECT SUM(lock_name=1) n, SUM(lock_price=1) p, SUM(lock_category=1) c, SUM(lock_sort_order=1) o, COUNT(*) t FROM brand_menus WHERE brand_id=13')));
    const ps = await q('SELECT id,name,price,image,category,display_order,CAST(brand_menu_locks_snapshot AS CHAR) s,brand_menu_id,brand_menu_link_status st FROM products WHERE restaurant_id=28');
    const bms = await q('SELECT m.id,m.name,m.recommended_price,m.image_url,m.sort_order,c.name cat FROM brand_menus m LEFT JOIN brand_menu_categories c ON c.id=m.category_id WHERE m.brand_id=13');
    const byId = new Map(bms.map(m => [m.id, m]));
    let snapOk = 0, linked = 0; const diff = [], ordDiff = [];
    for (const p of ps) {
      const m = p.brand_menu_id && byId.get(p.brand_menu_id); if (!m) continue; linked++;
      let s = {}; try { s = JSON.parse(p.s || '{}') || {}; } catch (_) {}
      if (s.name && s.price && s.category) snapOk++;
      const f = [];
      if (p.name !== m.name) f.push('name');
      if (Number(p.price) !== Number(m.recommended_price)) f.push('price');
      if (m.image_url && p.image !== m.image_url) f.push('image');
      if (m.cat && p.category !== m.cat) f.push('category');
      if (f.length) diff.push(m.name + ':' + f.join('/'));
      if (Number(m.sort_order) > 0 && Number(p.display_order) !== Number(m.sort_order)) ordDiff.push(`${m.name} ${p.display_order}≠${m.sort_order}`);
    }
    console.log('2 매장28 브랜드 연결 상품', linked, '· 잠금 스냅샷(이름·가격·카테고리) true', snapOk);
    console.log('3 내용 다른 칸', diff.length, JSON.stringify(diff.slice(0, 10)));
    console.log('4 메뉴 순서 다른 것', ordDiff.length, JSON.stringify(ordDiff.slice(0, 10)));
    const bc = await q('SELECT name,sort_order FROM brand_menu_categories WHERE brand_id=13 ORDER BY sort_order,id');
    const sc = await q('SELECT name,displayOrder FROM categories WHERE restaurant_id=28 AND parent_id IS NULL ORDER BY displayOrder,id');
    console.log('5 브랜드13 카테고리:', bc.map(x => `${x.name}=${x.sort_order}`).join(' · '));
    console.log('5 매장28 카테고리 :', sc.map(x => `${x.name}=${x.displayOrder}`).join(' · '));
    const removed = ps.filter(p => p.st === 'unlinked' && /Gochujang Bibimbap|Rice Combo/.test(p.name));
    console.log('6 «브랜드에서 삭제됨» 남은 것', removed.length, JSON.stringify(removed.map(p => p.name)));
    let s2 = (await q('SELECT menu_settings FROM brands WHERE id=2'))[0]?.menu_settings;
    if (typeof s2 === 'string') { try { s2 = JSON.parse(s2); } catch (_) { s2 = null; } }
    console.log('7 브랜드2 push_frozen', s2 && s2.push_frozen);
  } catch (e) { console.error('ERR', e.message); }
  process.exit(0);
})();
