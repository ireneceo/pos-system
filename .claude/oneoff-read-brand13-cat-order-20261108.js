// 운영 읽기 전용 (쓰기 0) — 브랜드 13 카테고리 sort_order
const { sequelize } = require('/var/www/production-backend/config/database');
(async () => {
  try { console.log('R', JSON.stringify((await sequelize.query('SELECT id,name,sort_order,created_at FROM brand_menu_categories WHERE brand_id=13 ORDER BY sort_order,id'))[0])); }
  catch (e) { try { console.log('R', JSON.stringify((await sequelize.query('SELECT id,name,sort_order FROM brand_menu_categories WHERE brand_id=13 ORDER BY sort_order,id'))[0])); } catch (e2) { console.error('ERR', e2.message); } }
  process.exit(0);
})();
