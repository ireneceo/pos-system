// 일회성 · 운영 읽기 전용(SELECT 만) — 매장 28 세트 구성품 옵션그룹 안에 실제 옵션 줄이 있는지 (2026-11-10)
const { sequelize } = require('/var/www/production-backend/config/database');
const q = (s, r = []) => sequelize.query(s, { replacements: r, type: sequelize.QueryTypes.SELECT });
(async () => {
  const g = await q('SELECT g.id, g.name, g.required, g.multiple, g.isActive, COUNT(o.id) n, SUM(CASE WHEN o.isActive = 0 THEN 1 ELSE 0 END) off_n, GROUP_CONCAT(o.name ORDER BY o.id SEPARATOR " | ") names FROM option_groups g LEFT JOIN options o ON o.option_group_id = g.id WHERE g.restaurant_id = 28 GROUP BY g.id ORDER BY g.id');
  g.forEach((x) => console.log(`G${x.id} «${x.name}» req${x.required} multi${x.multiple} act${x.isActive} 옵션 ${x.n}개(꺼짐 ${x.off_n || 0}): ${x.names || '-'}`));
  const b = await q('SELECT g.id, g.name, COUNT(o.id) n FROM brand_menu_option_groups g LEFT JOIN brand_menu_options o ON o.group_id = g.id AND o.is_active = 1 WHERE g.brand_id = 13 GROUP BY g.id ORDER BY g.id');
  b.forEach((x) => console.log(`브랜드 G${x.id} «${x.name}» 옵션 ${x.n}개`));
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
