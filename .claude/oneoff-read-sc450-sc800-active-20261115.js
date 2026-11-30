// 읽기 전용 — 운영 SC-450·SC-800(product_ingredients 304·305, owner 23) 켜짐 여부 (2026-11-15 · 작업방 2fbb75b6)
const { sequelize } = require('/var/www/production-backend/config/database');
(async () => {
  const [r] = await sequelize.query("SELECT id,name,code,owner_user_id,is_active,current_stock,min_stock,updated_at FROM product_ingredients WHERE id IN (304,305)");
  console.log(JSON.stringify(r, null, 1));
  const [c] = await sequelize.query("SELECT is_active, COUNT(*) n, SUM(current_stock<=0) out0, SUM(current_stock>0 AND min_stock>0 AND current_stock<=min_stock) low FROM product_ingredients WHERE owner_user_id=23 GROUP BY is_active");
  console.log(JSON.stringify(c));
  const [m] = await sequelize.query("SELECT product_ingredient_id, COUNT(*) n FROM ingredient_seller_products WHERE product_ingredient_id IN (304,305) AND is_active=1 GROUP BY product_ingredient_id");
  console.log('seller links', JSON.stringify(m));
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
