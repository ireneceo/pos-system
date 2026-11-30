// 운영 읽기 전용 (쓰기 0) — 브랜드 13 잠금·순서가 왜 안 바뀌었는지 (2026-11-15 · 작업방 1bba5f14)
const { sequelize } = require('/var/www/production-backend/config/database');
const q = async (s, r) => (await sequelize.query(s, { replacements: r }))[0];
(async () => {
  try {
    const b = (await q('SELECT updated_at, CAST(menu_settings AS CHAR) s FROM brands WHERE id=13'))[0];
    console.log('A brand13 updated_at', b && b.updated_at, 'settings', b && b.s);
    console.log('B brand_menus 13 updated', JSON.stringify(await q('SELECT MAX(updated_at) mx, MIN(updated_at) mn FROM brand_menus WHERE brand_id=13')));
    console.log('C cats', JSON.stringify(await q('SELECT id,name,sort_order,updated_at FROM brand_menu_categories WHERE brand_id=13 ORDER BY sort_order,id')));
    console.log('D store28 products updated', JSON.stringify(await q('SELECT MAX(updated_at) u FROM products WHERE restaurant_id=28')));
    console.log('D store28 restaurant locks', JSON.stringify(await q("SELECT id, CAST(brand_menu_locks AS CHAR) l FROM restaurants WHERE id=28").catch(e => 'n/a ' + e.message)));
  } catch (e) { console.error('ERR', e.message); }
  process.exit(0);
})();
