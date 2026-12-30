/**
 * 외부 공급업체 상품 가격 수정 — 한 곳 (2026-12-26 Irene · docs/SUPPLIER_CONTRACT_SYSTEM.md §H-5)
 *
 * ① 가격 수정은 **앞으로의 발주에만** 적용한다. 지난 발주 줄·입고 로트·재고 장부는 그때 값을 갖고 있고,
 *    재료의 현재 원가(재고 금액·레시피 원가의 바탕)도 여기서 움직이지 않는다 — 원가는 **입고될 때** 실제 매입가로 바뀐다
 *    (services/purchaseOrderReceive · storeCost). 원가가 아직 없는(0) 재료만 이 가격으로 채운다.
 * ② 바꿀 때마다 기록(누가·어느 매장에서·언제·이전→새 값)을 **같은 트랜잭션**에 남긴다. 기록이 실패하면 가격도 안 바뀐다.
 *    자리는 이미 있던 원가 이력 표의 seller_product 줄 — 새 표 없음.
 * ③ 여러 매장이 같이 쓰는(오너 공통) 업체는 30% 이상 오르내리면 한 번 더 확인받고, 다른 매장에 영향이 가면 오너에게 알린다.
 */
const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const CONFIRM_PERCENT = 30;
const cents = (v) => Math.round((Number(v) || 0) * 100);

/** 이전 → 새 가격의 변화(%) — 이전이 0 이면 비율이 없다(null). */
function changePercent(from, to) {
  const a = cents(from); const b = cents(to);
  return a > 0 ? ((b - a) / a) * 100 : null;
}
/** 30% «이상» 이면 재확인. 경계 오차가 없게 센트 정수로 비교한다. */
function needsConfirm(from, to) {
  const a = cents(from); const b = cents(to);
  return a > 0 && Math.abs(b - a) * 100 >= a * CONFIRM_PERCENT;
}

/** 그 상품에 켜진 연결을 가진 매장들 — 가격이 바뀌면 다음 발주 가격이 달라지는 곳. */
async function storesUsingProduct(productId, transaction) {
  const rows = await sequelize.query(
    `SELECT DISTINCT r.id, r.name FROM ingredient_seller_products l
       LEFT JOIN ingredients i ON i.id = l.ingredient_id
       LEFT JOIN products p ON p.id = l.product_id
       JOIN restaurants r ON r.id = COALESCE(l.buyer_restaurant_id, i.restaurant_id, p.restaurant_id)
      WHERE l.seller_type = 'supplier' AND l.seller_product_id = :id AND l.is_active = 1 ORDER BY r.id`,
    { replacements: { id: productId }, type: QueryTypes.SELECT, transaction });
  return rows.map(r => ({ id: Number(r.id), name: r.name }));
}

/** 새 가격을 연결 줄(다음 발주가 읽는 값)에 옮긴다. 이미 있는 원가는 건드리지 않고, 0 인 원가만 채운다. */
async function applyToFutureOrders({ productId, price, actor, ctx, transaction }) {
  await sequelize.query("UPDATE ingredient_seller_products SET unit_price = :p WHERE seller_type = 'supplier' AND seller_product_id = :id",
    { replacements: { p: price, id: productId }, transaction });
  const { recomputeForSellerProduct } = require('./costSync');
  return recomputeForSellerProduct('supplier', productId, { transaction, sequelize, onlyIfZero: true, ctx: { source: 'seller_edit', ...(ctx || {}), actor } });
}

/** 가격 변경 1줄 — 실패하면 던진다(부르는 트랜잭션이 되돌아간다). */
async function recordPriceChange({ company, product, from, to, buyerEntity, user, note, source = 'seller_edit', transaction }) {
  const store = buyerEntity && buyerEntity.type !== 'owner' ? buyerEntity : null;   // 오너가 자기 이름으로 고치면 매장 칸은 비운다
  const [id] = await sequelize.query(
    `INSERT INTO cost_change_logs (subject_type, subject_id, entity_type, entity_id, seller_type, seller_entity_id, old_value, new_value, unit, source, changed_by_user_id, changed_by_name, note, changed_at)
     VALUES ('seller_product', :sid, :et, :eid, 'supplier', :sc, :from, :to, :unit, :source, :uid, :uname, :note, NOW())`,
    { replacements: { sid: product.id, et: store ? store.type : null, eid: store ? store.id : null, sc: company.id, from, to, unit: product.unit || null, source,
      uid: (user && user.id) || null, uname: (user && (user.full_name || user.name || user.username || user.email)) || null, note: note || null }, transaction });
  return id;
}

/** 공통 업체 상품의 가격 말고 다른 칸(이름·단위·최소 수량…)이 바뀐 것 — 활동 기록에 남긴다. 바뀐 칸이 없으면 아무것도 안 한다. */
async function recordDetailChange({ company, product, before, buyerEntity, user, req, transaction }) {
  const changes = {};
  for (const k of ['name', 'sku', 'unit', 'base_quantity', 'package_unit', 'order_mode', 'min_order_quantity', 'lead_time_days', 'order_url', 'category_id', 'is_active']) {
    const a = before[k] ?? ''; const b = product[k] ?? '';
    if (String(a) !== String(b) && !(a !== '' && b !== '' && Number(a) === Number(b))) changes[k] = { from: a, to: b };
  }
  if (!Object.keys(changes).length) return;
  await require('../models/ActivityLog').create({
    restaurant_id: buyerEntity && buyerEntity.type === 'restaurant' ? buyerEntity.id : null, user_id: user && user.id,
    username: (user && (user.username || user.email)) || 'user', full_name: (user && (user.full_name || user.name)) || null,
    action_type: 'update', entity_type: 'supplier_product', entity_id: String(product.id), entity_name: String(product.name).slice(0, 200), changes,
    description: `Shared supplier «${company.name}» (#${company.id}) product «${product.name}» details changed`,
    ip_address: (req && req.ip) || null, user_agent: (req && req.get && req.get('User-Agent')) || null,
  }, { transaction });
}

/** 가격을 바꾸고(상품·다음 발주) 기록한다 — 한 트랜잭션 안에서. 값이 같으면 아무것도 안 한다. */
async function changePrice({ company, product, to, buyerEntity, user, note, transaction, extra = {} }) {
  const from = Number(product.unit_price) || 0;
  const changed = cents(from) !== cents(to);
  await product.update({ ...extra, unit_price: to }, { transaction });
  if (!changed) return { changed: false };
  const actor = company.registered_by_entity_type === 'owner'
    ? { entity_type: 'owner', entity_id: Number(company.registered_by_entity_id) }   // 공통 업체 = 그 오너의 모든 소유 매장
    : { entity_type: company.registered_by_entity_type, entity_id: Number(company.registered_by_entity_id) };
  const changeId = await recordPriceChange({ company, product, from, to, buyerEntity, user, note, transaction });
  await applyToFutureOrders({ productId: product.id, price: to, actor, transaction,
    ctx: { entity_type: buyerEntity && buyerEntity.type !== 'owner' ? buyerEntity.type : null, entity_id: buyerEntity && buyerEntity.type !== 'owner' ? buyerEntity.id : null,
      seller_type: 'supplier', seller_entity_id: company.id, changed_by_user_id: user && user.id, changed_by_name: user && (user.name || user.email) } });
  return { changed: true, change_id: changeId, from, to };
}

/** 오너 알림 — 매장 쪽 사람이 공통 업체 가격을 바꿨고 **다른 매장**이 그 상품을 쓸 때만. 커밋 뒤에 부른다(실패해도 저장은 산다). */
async function notifyOwner({ company, product, change, buyerEntity, user }) {
  try {
    if (!change || !change.changed || company.registered_by_entity_type !== 'owner') return { notified: false };
    const ownerId = Number(company.registered_by_entity_id);
    if (user && Number(user.id) === ownerId) return { notified: false };
    const editorRid = buyerEntity && buyerEntity.type === 'restaurant' ? Number(buyerEntity.id) : null;
    const others = (await storesUsingProduct(product.id)).filter(s => s.id !== editorRid);
    if (!others.length) return { notified: false };
    const [store] = editorRid ? await sequelize.query('SELECT name FROM restaurants WHERE id = :id', { replacements: { id: editorRid }, type: QueryTypes.SELECT }) : [];
    const { sendNotificationBatch } = require('../utils/notificationService');
    const { sharedPriceChangedEmail } = require('../utils/notificationTemplates');
    const args = { supplierId: company.id, supplierName: company.name, productName: product.name, from: change.from, to: change.to, currency: company.currency || 'MYR',
      changedBy: (user && (user.full_name || user.name || user.username)) || '—', storeName: (store && store.name) || '—', otherStores: others.map(s => s.name) };
    await sendNotificationBatch([ownerId], 'shared_price_changed', (u) => Object.assign(
      sharedPriceChangedEmail(args, u.preferred_language || 'en'), { _addressee: { kind: 'owner', entity_type: 'owner', entity_id: ownerId, entity_name: company.name } }));
    return { notified: true, owner_id: ownerId, stores: others.map(s => s.id) };
  } catch (e) {
    console.error('[supplier-price] owner notification failed:', e.message);
    return { notified: false, error: e.message };
  }
}

/** 이 업체의 가격 변경 기록 — 최근 것부터. can_revert = 그 변경이 지금 값이고(뒤에 또 안 바뀜) 상품이 살아 있다. */
async function priceHistory(companyId, limit = 50) {
  const rows = await sequelize.query(
    `SELECT c.id, c.subject_id product_id, p.name product_name, c.old_value, c.new_value, c.changed_at, c.changed_by_name, c.note, c.entity_type, r.name restaurant_name,
            p.unit_price current_price, p.deleted_at,
            (SELECT MAX(x.id) FROM cost_change_logs x WHERE x.subject_type = 'seller_product' AND x.subject_id = c.subject_id AND x.seller_type = 'supplier') last_id
       FROM cost_change_logs c
       JOIN supplier_products p ON p.id = c.subject_id AND p.supplier_company_id = :c
       LEFT JOIN restaurants r ON c.entity_type = 'restaurant' AND r.id = c.entity_id
      WHERE c.subject_type = 'seller_product' AND c.seller_type = 'supplier' AND c.seller_entity_id = :c
      ORDER BY c.id DESC LIMIT :n`, { replacements: { c: companyId, n: limit }, type: QueryTypes.SELECT });
  return rows.map(r => ({
    id: r.id, product_id: r.product_id, product_name: r.product_name, from: r.old_value === null ? null : Number(r.old_value), to: Number(r.new_value), changed_at: r.changed_at,
    changed_by: r.changed_by_name, restaurant_name: r.restaurant_name, kind: r.note === 'revert' ? 'revert' : r.note === 'merge' ? 'merge' : r.old_value === null ? 'added' : 'edit',
    can_revert: r.old_value !== null && !r.deleted_at && Number(r.last_id) === Number(r.id) && cents(r.current_price) === cents(r.new_value),
  }));
}

module.exports = { CONFIRM_PERCENT, changePercent, needsConfirm, changePrice, recordPriceChange, recordDetailChange, notifyOwner, priceHistory, storesUsingProduct };
