// 운영 읽기 전용 (쓰기 0) — 브랜드 메뉴 사진 미반영 vs 새 메뉴 매장 유입 실측
const { sequelize } = require('/var/www/production-backend/config/database');
const q = async (label, sql) => { try { console.log(label, JSON.stringify((await sequelize.query(sql))[0])); } catch (e) { console.log(label, 'ERR', e.message); } };
(async () => {
  await q('BRANDS', "SELECT b.id,b.name,JSON_EXTRACT(b.menu_settings,'$.default_distribution_mode') dist,JSON_EXTRACT(b.menu_settings,'$.default_scope') scope,JSON_EXTRACT(b.menu_settings,'$.push_frozen') frozen,(SELECT COUNT(*) FROM brand_menus m WHERE m.brand_id=b.id) menus FROM brands b WHERE EXISTS(SELECT 1 FROM brand_menus m WHERE m.brand_id=b.id)");
  await q('BM_SUMMARY', "SELECT brand_id,distribution_mode,scope_mode,is_active,COUNT(*) n,SUM(image_url IS NOT NULL AND image_url<>'') with_img,MIN(createdAt) first_c,MAX(createdAt) last_c,MAX(updatedAt) last_u FROM brand_menus GROUP BY brand_id,distribution_mode,scope_mode,is_active");
  await q('PROD_SUMMARY', "SELECT p.restaurant_id,m.brand_id,p.is_active,p.brand_scope_active,p.brand_menu_link_status,COUNT(*) n,SUM(m.image_url IS NOT NULL AND m.image_url<>'') bm_img,SUM(m.image_url IS NOT NULL AND m.image_url<>'' AND (p.image IS NULL OR p.image COLLATE utf8mb4_unicode_ci<>m.image_url COLLATE utf8mb4_unicode_ci)) img_diff,SUM(p.brand_menu_synced_version<m.version) behind FROM products p JOIN brand_menus m ON m.id=p.brand_menu_id GROUP BY p.restaurant_id,m.brand_id,p.is_active,p.brand_scope_active,p.brand_menu_link_status");
  await q('RECENT_NEW', "SELECT p.id,p.restaurant_id,p.name,p.is_active,p.brand_scope_active,p.createdAt,m.id bm,m.createdAt bm_c FROM products p JOIN brand_menus m ON m.id=p.brand_menu_id WHERE m.createdAt>NOW()-INTERVAL 14 DAY ORDER BY p.createdAt DESC LIMIT 40");
  process.exit(0);
})();
