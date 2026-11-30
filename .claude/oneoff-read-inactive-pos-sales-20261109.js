// 운영 읽기 전용 (쓰기 0) — 꺼진 메뉴(is_active=0)가 매장별 몇 개 · 최근 30일 그 이름으로 팔린 줄 수
const { sequelize } = require('/var/www/production-backend/config/database');
const q = async (label, sql) => { try { console.log(label, JSON.stringify((await sequelize.query(sql))[0])); } catch (e) { console.log(label, 'ERR', e.message); } };
(async () => {
  await q('COLS', "SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='order_items'");
  await q('INACTIVE', "SELECT p.restaurant_id,r.name,SUM(p.brand_menu_id IS NOT NULL) from_brand,COUNT(*) n FROM products p JOIN restaurants r ON r.id=p.restaurant_id WHERE p.is_active=0 AND p.brand_scope_active=1 AND r.status='active' GROUP BY p.restaurant_id,r.name");
  const [ps] = await sequelize.query("SELECT p.id,p.restaurant_id,p.name,p.updatedAt FROM products p JOIN restaurants r ON r.id=p.restaurant_id WHERE p.is_active=0 AND p.brand_scope_active=1 AND r.status='active'");
  const out = [];
  for (const p of ps) {
    const [[c]] = await sequelize.query("SELECT COUNT(*) n, MAX(createdAt) last FROM orders WHERE restaurant_id=? AND createdAt>NOW()-INTERVAL 60 DAY AND (JSON_SEARCH(items,'one',?) IS NOT NULL OR items LIKE ?)", { replacements: [p.restaurant_id, p.name, `%"id":${p.id},%`] });
    out.push({ r: p.restaurant_id, name: p.name, 꺼진때: p.updatedAt, 주문60일: c.n, 마지막: c.last });
  }
  console.log('SOLD', JSON.stringify(out));
  process.exit(0);
})();
