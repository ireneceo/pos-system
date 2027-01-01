/**
 * 발주 오너 승인 라우터 (2026-06-21, with MIN Cafe 발주관리 추가요청 #2)
 *
 * 레스토랑 발주(pending_approval)를 연결된 Owner 가 승인/반려한다.
 * 별도 라우터인 이유: purchase-orders-{crud,workflow}.js 는 router.use(requireBuyerRole) 로
 * 일괄 가드되어 멀티매장 오너(restaurant_id 미할당)가 403 으로 막힌다. 여기서는 오너 scope를
 * RestaurantManager(ownership) join 으로 직접 해석한다. server.js 에서 purchaseOrdersRouter
 * "앞"에 마운트해야 /purchase-orders/:id/approve 등이 requireBuyerRole 을 건너뛴다.
 *
 * 브랜드 발주(2026-12-30 Fable 설계 .claude/fable-design-20261230-brand-po-approval.md) — 매니저가 보낸 브랜드 발주는
 * 그 브랜드의 Brand General 이 같은 라우트에서 승인한다(req.approverBrandIds). 예외 규칙은 매장 전용.
 *
 * Endpoints (authenticateToken + 오너 scope):
 *   GET  /purchase-orders/pending-approval        — 오너 승인 대기 큐
 *   POST /purchase-orders/:id/approve             — 승인 → submitted (판매자 통지)
 *   POST /purchase-orders/:id/reject              — 반려 → draft (사유) · discard:true 면 반려하고 삭제
 *   GET  /purchase-orders/rejected                — 지금 반려된 초안(draft + rejected_at) · POST /:id/discard-rejected 삭제
 *   POST /purchase-orders/merge-pending           — 같은 구매자·판매자의 승인 대기 합치기 (2027-01-01 Fable 설계 §G-10·11)
 *   POST /purchase-orders/:id/revoke-approval     — 승인취소 → pending_approval (2026-10-22 Fable 설계)
 *   GET/POST/DELETE /purchase-orders/approval-exemptions… — 오너 승인 예외 규칙 (2026-11-01 Fable 설계 §G-7-4 ②)
 */
const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const database = require('../config/database');
const { PurchaseOrder, PurchaseOrderItem, PurchaseOrderSchedule, Restaurant, Brand } = require('../models');
const { authenticateToken, checkRestaurantAccess } = require('../middleware/auth');
const { sanitizeString } = require('../middleware/validation');
const { appendTrackingEvent, actorFields, emitPoEvent } = require('../services/poRealtimeService');
const {
  resolveOwnerRestaurantIds, canRevokeApproval, isApprovalRequiredForRestaurant, restaurantHasOwner,
  approverLabel, resolveApproverScope, approverEntityWhere, brandHasManager
} = require('../utils/poOwnerApproval');
const { resolveSellers, getSeller, getSellerName, isExternalSeller } = require('../utils/sellerNames');
const { completeDirectPurchase } = require('../services/poDirectPurchase');
// 승인하면서 바로 결제 (2026-12-19 Fable 설계 po-approve-and-pay) — 결제·되돌리기는 기존 단일 함수 그대로
const { recordPayment, reversePayment, payableFrom, PAYMENT_METHODS } = require('../services/purchaseOrderPayment');
const { settlementModeForPo } = require('../services/purchaseOrderService');
// 선금 신고(결제만 · 아직 안 받음) — 2026-12-26 Fable 설계 po-prepaid
const { PREPAID, assertPrepayable } = require('../services/poPrepaid');
const {
  fireSellerSubmittedNotification,
  fireBuyerConfirmNotification,
  fireOwnerApprovalResultNotification,
  firePoMergedNotification,
  fireSellerApprovalRevokedNotification
} = require('../services/poNotifications');
const { referencedPoIds, discardBlockWith, discardDraftPo } = require('../utils/poDiscard');
const { MAX_MERGE, mergeBlockWith, mergeKeyOf, mergePendingInTx } = require('../utils/poPendingMerge');

/** 오너가 화면에서 본 판과 지금 판이 같은가 — 승인·합치기 공용. */
function sameVersion(po, expected) {
  const seen = new Date(expected).getTime();
  return Number.isFinite(seen) && seen === new Date(po.updated_at).getTime();
}

/** 사용자 이름 — 목록 한 번에 한 쿼리. */
async function userNamesOf(ids) {
  const uids = [...new Set(ids.filter(Boolean))];
  if (!uids.length) return {};
  const { User } = require('../models');
  const rows = await User.findAll({ where: { id: { [Op.in]: uids } }, attributes: ['id', 'full_name', 'username'] });
  return Object.fromEntries(rows.map(u => [u.id, u.full_name || u.username || null]));
}

/**
 * 승인자 scope 미들웨어 — ownership 으로 소유한 restaurant_id 집합을 req.ownerRestaurantIds 에,
 * Brand General 이 승인하는 brand_id 집합을 req.approverBrandIds 에.
 * 둘 다 없으면 403. (System Admin 은 전체 허용)
 */
async function requireOwnerScope(req, res, next) {
  try {
    const user = req.user;
    if (!user) return res.status(401).json({ success: false, message: 'Not authenticated' });
    if (user.role === 'System Admin') {
      req.ownerIsAdmin = true;
      req.ownerRestaurantIds = null; // null = 전체
      req.approverBrandIds = null;
      return next();
    }
    const { restaurantIds: ids, brandIds } = await resolveApproverScope(user);
    if (!ids.length && !brandIds.length) {
      return res.status(403).json({ success: false, message: 'Owner role with a connected restaurant required' });
    }
    req.ownerIsAdmin = false;
    req.ownerRestaurantIds = ids;
    req.approverBrandIds = brandIds;
    next();
  } catch (e) {
    console.error('[po-approval] requireOwnerScope error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to resolve owner scope' });
  }
}

/** 이 발주(또는 정기 발주 틀)가 이 승인자의 매장·브랜드 것인지 검증. */
function ownsPO(po, req) {
  if (!po || !['restaurant', 'brand'].includes(po.entity_type)) return false;
  if (req.ownerIsAdmin) return true;
  const ids = po.entity_type === 'brand' ? req.approverBrandIds : req.ownerRestaurantIds;
  return Array.isArray(ids) && ids.includes(parseInt(po.entity_id, 10));
}

/** 승인자가 볼 수 있는 구매자 조건 — 발주 목록·정기 발주 틀 목록 공용. */
function approverWhere(req) {
  return req.ownerIsAdmin
    ? { entity_type: { [Op.in]: ['restaurant', 'brand'] } }
    : approverEntityWhere(req.ownerRestaurantIds, req.approverBrandIds);
}

/** 구매자 이름 — (row) => 매장 이름 또는 브랜드 이름. */
async function buyerNamer(rows) {
  const idsOf = (type) => [...new Set(rows.filter(r => r.entity_type === type).map(r => Number(r.entity_id)))];
  const load = async (Model, ids) => (ids.length
    ? new Map((await Model.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'name'] })).map(x => [Number(x.id), x.name]))
    : new Map());
  const maps = { restaurant: await load(Restaurant, idsOf('restaurant')), brand: await load(Brand, idsOf('brand')) };
  return (row) => (maps[row.entity_type] && maps[row.entity_type].get(Number(row.entity_id))) || null;
}

// per-route 가드만 적용 — 블랭킷 router.use 금지(레스토랑 Admin 의 발주 생성/조회까지 403 으로
// 막아버린다). 매칭 안 되는 /purchase-orders/* 는 이 라우터를 통과해 purchaseOrdersRouter 로 폴스루.

// ============================================
// 오너 승인 예외 규칙 (2026-11-01 Fable 설계 docs/PURCHASE_ORDER_SYSTEM.md §G-7-4 ②)
//   읽기 = 그 매장에 접근 가능한 사람(RA·직원·오너·SA) · 쓰기 = 그 매장 ownership 오너·System Admin 만.
//   승인은 오너의 권한이고 예외는 그 권한을 넘기는 행위라 넘기는 사람이 정한다.
//   ⚠ /purchase-orders/:id/… 라우트보다 앞에 둔다(이 파일·purchaseOrdersRouter 둘 다).
// ============================================
const { PoApprovalExemption } = require('../models');
const exemptionsUtil = require('../utils/poApprovalExemptions');
const { logActivity } = require('../utils/activityLogger');

function parseRid(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function ownsRestaurantId(req, rid) {
  if (req.ownerIsAdmin) return true;
  return Array.isArray(req.ownerRestaurantIds) && req.ownerRestaurantIds.includes(rid);
}

// GET /purchase-orders/approval-exemptions?restaurant_id=N — 규칙 목록(표시 이름 포함)
router.get('/purchase-orders/approval-exemptions', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const rid = parseRid(req.query.restaurant_id);
    if (!rid) return res.status(400).json({ success: false, message: 'restaurant_id is required' });
    const rows = await PoApprovalExemption.findAll({ where: { restaurant_id: rid }, order: [['created_at', 'DESC']] });
    const data = await exemptionsUtil.describeRules(rows);
    const owned = req.user.role === 'System Admin' ? true : (await resolveOwnerRestaurantIds(req.user)).includes(rid);
    // 마스터(레스토랑별 «오너 승인») 상태 — 규칙은 마스터가 ON 일 때만 뜻이 있다(§G-7-1). 판정 함수와 같은 조건.
    const restaurant = await Restaurant.findByPk(rid, { attributes: ['id', 'operation_settings'] });
    const master_on = !!restaurant && (await isApprovalRequiredForRestaurant(restaurant));
    const has_owner = await restaurantHasOwner(rid);
    res.json({ success: true, data, can_edit: owned, master_on, has_owner });
  } catch (e) {
    console.error('[po-approval] GET exemptions error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to load approval exemptions' });
  }
});

// GET /purchase-orders/approval-exemptions/candidates?restaurant_id=N&scope=…&q= — 고를 후보
router.get('/purchase-orders/approval-exemptions/candidates', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const rid = parseRid(req.query.restaurant_id);
    const scope = String(req.query.scope || '');
    if (!rid) return res.status(400).json({ success: false, message: 'restaurant_id is required' });
    if (!exemptionsUtil.SCOPES.includes(scope)) return res.status(400).json({ success: false, message: 'Invalid scope' });
    const data = await exemptionsUtil.listCandidates(rid, scope, req.query.q);
    res.json({ success: true, data });
  } catch (e) {
    console.error('[po-approval] GET exemption candidates error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to load candidates' });
  }
});

// POST /purchase-orders/approval-exemptions — 규칙 추가(멱등: 같은 규칙이면 그 행)
router.post('/purchase-orders/approval-exemptions', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const body = req.body || {};
    const rid = parseRid(body.restaurant_id);
    const scope = String(body.scope || '');
    if (!rid) return res.status(400).json({ success: false, message: 'restaurant_id is required' });
    if (!ownsRestaurantId(req, rid)) return res.status(403).json({ success: false, message: 'Only the Owner of this restaurant can change approval rules' });
    if (!exemptionsUtil.SCOPES.includes(scope)) return res.status(400).json({ success: false, message: 'Invalid scope' });
    const sellerType = scope === 'seller' ? String(body.seller_type || '') : 'none';
    if (scope === 'seller' && !exemptionsUtil.SELLER_TYPES.includes(sellerType)) {
      return res.status(400).json({ success: false, message: 'Invalid seller_type' });
    }
    const targetId = scope === 'seller' && sellerType === 'system_admin' ? 0 : parseInt(body.target_id, 10);
    if (!Number.isFinite(targetId) || targetId < 0 || (targetId === 0 && sellerType !== 'system_admin')) {
      return res.status(400).json({ success: false, message: 'target_id is required' });
    }
    const cand = await exemptionsUtil.findCandidate(rid, scope, sellerType, targetId);
    if (!cand) return res.status(400).json({ success: false, code: 'TARGET_NOT_AVAILABLE', message: 'This item is not available for this restaurant' });
    const note = body.note != null ? (sanitizeString(String(body.note)) || '').slice(0, 255) || null : null;

    const where = { restaurant_id: rid, scope, seller_type: sellerType, target_id: targetId };
    const existing = await PoApprovalExemption.findOne({ where });
    if (existing) {
      const [described] = await exemptionsUtil.describeRules([existing]);
      return res.json({ success: true, data: described, existed: true });
    }
    let row;
    try {
      row = await PoApprovalExemption.create({ ...where, note, created_by_user_id: req.user.id });
    } catch (err) {
      if (err && err.name === 'SequelizeUniqueConstraintError') {
        row = await PoApprovalExemption.findOne({ where });
        const [described] = await exemptionsUtil.describeRules([row]);
        return res.json({ success: true, data: described, existed: true });
      }
      throw err;
    }
    await logActivity(req, {
      restaurant_id: rid, action_type: 'create', entity_type: 'po_approval_exemption', entity_id: row.id,
      entity_name: cand.name, changes: { scope, seller_type: sellerType, target_id: targetId, note },
      description: `Owner approval exemption added: ${scope} «${cand.name}»`
    });
    const [described] = await exemptionsUtil.describeRules([row]);
    res.status(201).json({ success: true, data: described });
  } catch (e) {
    console.error('[po-approval] POST exemption error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to save approval exemption' });
  }
});

// DELETE /purchase-orders/approval-exemptions/:exemptionId — 규칙 삭제(다음 제출부터 승인 대상 · 소급 없음)
router.delete('/purchase-orders/approval-exemptions/:exemptionId', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const row = await PoApprovalExemption.findByPk(parseInt(req.params.exemptionId, 10) || 0);
    if (!row) return res.status(404).json({ success: false, message: 'Rule not found' });
    if (!ownsRestaurantId(req, Number(row.restaurant_id))) return res.status(403).json({ success: false, message: 'Only the Owner of this restaurant can change approval rules' });
    const [described] = await exemptionsUtil.describeRules([row]);
    await row.destroy();
    await logActivity(req, {
      restaurant_id: Number(row.restaurant_id), action_type: 'delete', entity_type: 'po_approval_exemption', entity_id: row.id,
      entity_name: described.display_name || null, changes: { scope: row.scope, seller_type: row.seller_type, target_id: row.target_id },
      description: `Owner approval exemption removed: ${row.scope} «${described.display_name || row.target_id}»`
    });
    res.json({ success: true, data: { id: row.id } });
  } catch (e) {
    console.error('[po-approval] DELETE exemption error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to remove approval exemption' });
  }
});

// PUT /purchase-orders/approval-master {restaurant_id, on} — 발주 오너 승인 스위치(operation_settings.requirePoOwnerApproval)
//   2026-11-01 Irene «권고대로» · Fable §G-7-8 A안: 오너 연결 매장의 스위치는 그 매장 오너·SA 만 바꾼다.
//   operation_settings 의 이 키 하나만 고친다(나머지 설정 무접촉 — 행을 잠그고 읽은 값에 덮어쓴다).
router.put('/purchase-orders/approval-master', authenticateToken, requireOwnerScope, async (req, res) => {
  const t = await database.sequelize.transaction();
  try {
    const rid = parseRid(req.body?.restaurant_id);
    if (!rid) { await t.rollback(); return res.status(400).json({ success: false, message: 'restaurant_id is required' }); }
    if (!ownsRestaurantId(req, rid)) { await t.rollback(); return res.status(403).json({ success: false, message: 'Only the Owner of this restaurant can change this' }); }
    if (typeof req.body?.on !== 'boolean') { await t.rollback(); return res.status(400).json({ success: false, message: 'on must be true or false' }); }
    const restaurant = await Restaurant.findByPk(rid, { attributes: ['id', 'operation_settings'], transaction: t, lock: t.LOCK.UPDATE });
    if (!restaurant) { await t.rollback(); return res.status(404).json({ success: false, message: 'Restaurant not found' }); }
    let os = restaurant.getDataValue('operation_settings');
    if (typeof os === 'string') { try { os = JSON.parse(os); } catch (_) { os = {}; } }
    os = os && typeof os === 'object' ? { ...os } : {};
    const before = os.requirePoOwnerApproval;
    os.requirePoOwnerApproval = req.body.on;
    restaurant.operation_settings = os;
    restaurant.changed('operation_settings', true);
    await restaurant.save({ transaction: t });
    await t.commit();
    await logActivity(req, {
      restaurant_id: rid, action_type: 'update', entity_type: 'restaurant_settings', entity_id: rid,
      entity_name: 'requirePoOwnerApproval', changes: { requirePoOwnerApproval: { from: before === undefined ? null : before, to: req.body.on } },
      description: `Owner approval for purchase orders turned ${req.body.on ? 'on' : 'off'}`
    });
    res.json({ success: true, data: { restaurant_id: rid, on: req.body.on } });
  } catch (e) {
    try { await t.rollback(); } catch (_) {}
    console.error('[po-approval] PUT approval-master error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to update Owner approval setting' });
  }
});

// ============================================
// 브랜드 발주 승인 스위치 — brands.operation_settings.requirePoApproval (2026-12-30 Fable 설계 §2-3)
//   그 브랜드 승인자(Brand General)·System Admin 만. 매니저는 requireOwnerScope 에서 403.
//   GET /purchase-orders/approval-master/brands · PUT /purchase-orders/approval-master/brand {brand_id, on}
// ============================================
router.get('/purchase-orders/approval-master/brands', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    let ids = req.approverBrandIds;
    if (req.ownerIsAdmin) {
      const bid = parseRid(req.query.brand_id);
      if (!bid) return res.status(400).json({ success: false, message: 'brand_id is required' });
      ids = [bid];
    }
    const brands = ids.length
      ? await Brand.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id', 'name', 'operation_settings'], order: [['id', 'ASC']] })
      : [];
    const data = [];
    for (const b of brands) {
      data.push({
        brand_id: b.id, name: b.name,
        on: !(b.operation_settings && b.operation_settings.requirePoApproval === false),
        has_manager: await brandHasManager(b.id)
      });
    }
    res.json({ success: true, data });
  } catch (e) {
    console.error('[po-approval] GET approval-master/brands error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to load approval setting' });
  }
});

router.put('/purchase-orders/approval-master/brand', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const bid = parseRid(req.body?.brand_id);
    if (!bid) return res.status(400).json({ success: false, message: 'brand_id is required' });
    if (!req.ownerIsAdmin && !req.approverBrandIds.includes(bid)) {
      return res.status(403).json({ success: false, message: 'Only the Brand General of this brand can change this' });
    }
    if (typeof req.body?.on !== 'boolean') return res.status(400).json({ success: false, message: 'on must be true or false' });
    let found = true;
    let before;
    await database.sequelize.transaction(async (transaction) => {
      const [[row]] = await database.sequelize.query('SELECT operation_settings FROM brands WHERE id = :bid FOR UPDATE', { replacements: { bid }, transaction });
      if (!row) { found = false; return; }
      let os = {};
      if (row.operation_settings) {
        try { os = (typeof row.operation_settings === 'string' ? JSON.parse(row.operation_settings) : row.operation_settings) || {}; }
        catch { throw new Error('operation_settings parse error — refusing to overwrite'); }
      }
      before = os.requirePoApproval;
      os.requirePoApproval = req.body.on;
      await database.sequelize.query('UPDATE brands SET operation_settings = :v WHERE id = :bid', { replacements: { v: JSON.stringify(os), bid }, transaction });
    });
    if (!found) return res.status(404).json({ success: false, message: 'Brand not found' });
    await logActivity(req, {
      action_type: 'update', entity_type: 'brand_settings', entity_id: bid,
      entity_name: 'requirePoApproval', changes: { requirePoApproval: { from: before === undefined ? null : before, to: req.body.on } },
      description: `Brand General approval for purchase orders turned ${req.body.on ? 'on' : 'off'}`
    });
    res.json({ success: true, data: { brand_id: bid, on: req.body.on } });
  } catch (e) {
    console.error('[po-approval] PUT approval-master/brand error:', e.message);
    res.status(500).json({ success: false, message: 'Failed to update approval setting' });
  }
});

// ============================================
// GET /purchase-orders/pending-approval — 승인 대기 큐(오너 = 소유 매장 · 브랜드 제너럴 = 그 브랜드)
// ============================================
router.get('/purchase-orders/pending-approval', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const where = { ...approverWhere(req), status: 'pending_approval' };

    const rows = await PurchaseOrder.findAll({
      where,
      include: [{ model: PurchaseOrderItem, as: 'items' }],
      order: [['created_at', 'DESC']]
    });

    // 구매자 이름(매장·브랜드)
    const buyerName = await buyerNamer(rows);

    // Seller 이름 (supplier/brand/foodcourt/system_admin) — 목록·상세·제안과 동일 해석기
    const sellerMap = await resolveSellers(rows);

    // 신고자·결제자 이름 (2026-11-30 po-approval-paid-flag §2-4) — 승인 화면이 «누가 이미 결제했다고 했는지» 를 보인다
    const userNames = await userNamesOf(rows.flatMap(p => [p.direct_claim_by_user_id, p.paid_by_user_id, p.created_by_user_id]));
    const refs = await referencedPoIds(rows.map(p => p.id));   // 합치기 판정용 — 목록 전체에 한 번

    // 정산 방식 (2026-12-19 po-approve-and-pay §1-3) — 승인 창이 «지금 결제도 기록» 칸을 보일지 가른다.
    //   판매자↔구매자 쌍마다 한 번만 계산(같은 쌍의 발주는 같은 답).
    const modeByPair = new Map();
    for (const p of rows) {
      const key = `${p.seller_type}:${p.seller_entity_id}:${p.entity_type}:${p.entity_id}:${p.contract_id || ''}`;
      if (!modeByPair.has(key)) {
        let mode = 'per_order';
        try { mode = await settlementModeForPo(p); } catch (e) {
          console.error('[po-approval] settlementModeForPo error:', e.message);
          mode = null; // 모르면 화면이 결제 칸을 안 보인다(서버도 approve 때 다시 판정한다)
        }
        modeByPair.set(key, mode);
      }
      p._settlementKey = key;
    }

    const data = rows.map(p => {
      const o = p.toJSON();
      o.buyer_name = buyerName(p);
      o.restaurant_name = p.entity_type === 'restaurant' ? o.buyer_name : null;
      o.created_by_name = p.created_by_user_id ? (userNames[p.created_by_user_id] || null) : null;
      o.settlement_mode = modeByPair.get(p._settlementKey) ?? null;
      o.direct_claim_by_name = p.direct_claim_by_user_id ? (userNames[p.direct_claim_by_user_id] || null) : null;
      o.paid_by_name = p.paid_by_user_id ? (userNames[p.paid_by_user_id] || null) : null;
      o.seller_name = getSellerName(sellerMap, p.seller_type, p.seller_entity_id);
      // 외부(앱 미사용) 공급업체 여부 — 승인 문구·보내기 버튼을 가른다. 목록·상세와 같은 해석기(2026-10-04 §5).
      o.is_external = isExternalSeller(sellerMap, p.seller_type, p.seller_entity_id);
      // 낼 금액 — 결제 단일 소스(payableFrom) 그대로. 화면에서 다시 계산하지 않는다.
      o.payable_amount = payableFrom(p, o.is_external).amount;
      // 발주 마감 (2026-10-27 Fable M-4 ④) — 오너가 늦게 승인하면 마감을 넘긴다. 같은 해석기 값 그대로
      // 합치기 — 판정은 utils/poPendingMerge 하나(화면은 이 두 값만 본다)
      o.merge_block = mergeBlockWith(p, refs);
      o.merge_key = mergeKeyOf(p);
      o.seller_order_windows = (getSeller(sellerMap, p.seller_type, p.seller_entity_id) || {}).order_windows || null;
      return o;
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /api/purchase-orders/pending-approval error:', err);
    res.status(500).json({ success: false, message: 'Failed to load pending approvals' });
  }
});

// ============================================
// GET /purchase-orders/rejected — 지금 반려된 상태인 발주 (2027-01-01 §G-10)
//   «반려됨» = draft + rejected_at. 매장이 다시 보내면 초안이 아니므로 저절로 빠진다.
//   ⚠ /purchase-orders/:id 보다 먼저 잡혀야 한다(이 라우터가 앞에 마운트됨).
// ============================================
const isRejectedDraft = (po) => po.status === 'draft' && !!po.rejected_at;

router.get('/purchase-orders/rejected', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const rows = await PurchaseOrder.findAll({
      where: { ...approverWhere(req), status: 'draft', rejected_at: { [Op.ne]: null } },
      include: [{ model: PurchaseOrderItem, as: 'items' }],
      order: [['rejected_at', 'DESC']]
    });
    const buyerName = await buyerNamer(rows);
    const sellerMap = await resolveSellers(rows);
    const names = await userNamesOf(rows.flatMap(p => [p.created_by_user_id, p.rejected_by_user_id]));
    const refs = await referencedPoIds(rows.map(p => p.id));
    const data = rows.map(p => {
      const o = p.toJSON();
      o.buyer_name = buyerName(p);
      o.restaurant_name = p.entity_type === 'restaurant' ? o.buyer_name : null;
      o.seller_name = getSellerName(sellerMap, p.seller_type, p.seller_entity_id);
      o.created_by_name = names[p.created_by_user_id] || null;
      o.rejected_by_name = names[p.rejected_by_user_id] || null;
      const block = discardBlockWith(p, refs);
      o.discard_block = block ? block.code : null;
      return o;
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('GET /api/purchase-orders/rejected error:', err);
    res.status(500).json({ success: false, message: 'Failed to load rejected orders' });
  }
});

// POST /purchase-orders/:id/discard-rejected — 승인자가 반려된 초안을 지운다.
//   보통 초안(직원이 담는 중인 것)은 이 문으로 못 지운다. 기존 DELETE 는 «그 매장으로 행동» 전환이 필요해
//   브랜드 승인자(배정·모자)가 자기가 반려한 것을 못 지운다 — 그래서 따로 둔다.
router.post('/purchase-orders/:id/discard-rejected', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const po = await database.sequelize.transaction(async (t) => {
      const locked = Number.isFinite(id) ? await PurchaseOrder.findByPk(id, {
        lock: t.LOCK.UPDATE, include: [{ model: PurchaseOrderItem, as: 'items' }], transaction: t
      }) : null;
      if (!ownsPO(locked, req)) throw Object.assign(new Error('Purchase order not found'), { statusCode: 404 });
      if (!isRejectedDraft(locked)) throw Object.assign(new Error('Only rejected orders can be deleted here'), { statusCode: 400, code: 'NOT_REJECTED' });
      await discardDraftPo(locked, t, { actor: req.user, note: `Removed by ${approverLabel(locked.entity_type)} after rejection` });
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');
    res.json({ success: true, data: { id: po.id, po_number: po.po_number } });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, ...(err.code ? { code: err.code } : {}), message: err.message });
    console.error('POST /api/purchase-orders/:id/discard-rejected error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete purchase order' });
  }
});

// ============================================
// POST /purchase-orders/merge-pending {ids, expected:{id:updated_at}} — 승인 대기 합치기 (2027-01-01 §G-11)
//   승인은 따로 — 합치면 updated_at 이 바뀌어 옛 화면의 승인은 PO_CHANGED 로 막힌다.
// ============================================
router.post('/purchase-orders/merge-pending', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const raw = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
    const ids = [...new Set(raw)].sort((a, b) => a - b);
    if (ids.length < 2 || ids.length > MAX_MERGE || ids.some(n => !Number.isInteger(n) || n <= 0)) {
      return res.status(400).json({ success: false, message: `Choose 2 to ${MAX_MERGE} orders to merge` });
    }
    const expected = req.body.expected && typeof req.body.expected === 'object' ? req.body.expected : {};
    const { kept, removed } = await database.sequelize.transaction(async (t) => {
      const pos = await PurchaseOrder.findAll({
        where: { id: { [Op.in]: ids } }, order: [['id', 'ASC']],
        lock: t.LOCK.UPDATE, include: [{ model: PurchaseOrderItem, as: 'items' }], transaction: t
      });
      if (pos.length !== ids.length || pos.some(p => !ownsPO(p, req))) {
        throw Object.assign(new Error('Purchase order not found'), { statusCode: 404 });
      }
      if (pos.some(p => !sameVersion(p, expected[p.id]))) {
        throw Object.assign(new Error('An order was changed after you opened it — review the latest version before merging'), { statusCode: 409, code: 'PO_CHANGED' });
      }
      return mergePendingInTx(pos, t, { actorFields: actorFields(req.user), approverLabel: approverLabel(pos[0].entity_type) });
    });
    emitPoEvent(req, kept, 'seller-order-updated');
    setImmediate(() => firePoMergedNotification(kept, removed, req.user.id));
    res.json({ success: true, data: { id: kept.id, po_number: kept.po_number, total_amount: kept.total_amount, merged_ids: removed.map(p => p.id) } });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, ...(err.code ? { code: err.code } : {}), message: err.message, ...(err.meta ? { data: err.meta } : {}) });
    console.error('POST /api/purchase-orders/merge-pending error:', err);
    res.status(500).json({ success: false, message: 'Failed to merge orders' });
  }
});

// ============================================
// POST /purchase-orders/:id/approve — 승인 → submitted
// ============================================
router.post('/purchase-orders/:id/approve', authenticateToken, requireOwnerScope, async (req, res) => {
  let po;
  let scheduleForDispatch = null;
  let isClaim = false;
  let isPrepaidClaim = false;
  let claimResult = null;
  let payResult = null;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });

    // 승인하면서 바로 결제 (2026-12-19 Fable 설계 po-approve-and-pay §1-1) — 칸이 없으면 지금과 100% 같다.
    const payIn = req.body && req.body.payment && typeof req.body.payment === 'object' ? req.body.payment : null;
    let payment = null;
    if (payIn) {
      if (!PAYMENT_METHODS.includes(payIn.method)) {
        return res.status(400).json({ success: false, code: 'INVALID_PAYMENT_METHOD', message: `payment_method must be one of: ${PAYMENT_METHODS.join(', ')}` });
      }
      payment = {
        method: payIn.method,
        paidAt: payIn.paid_at || null,
        reason: payIn.reason ? sanitizeString(String(payIn.reason)).slice(0, 255) : null,
      };
    }

    po = await database.sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, {
        lock: t.LOCK.UPDATE,
        include: [{ model: PurchaseOrderItem, as: 'items' }],
        transaction: t
      });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!ownsPO(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (locked.status !== 'pending_approval') {
        const e = new Error('Only orders awaiting approval can be approved');
        e.code = 'BAD_STATUS'; throw e;
      }
      // 오너가 본 발주와 지금 발주가 같은가 (2026-11-04) — 오너가 화면을 연 뒤 매장이 품목을 고쳤으면
      //   그 바뀐 발주를 오너가 못 본 채 승인하지 않게 막는다. 화면이 본 updated_at 을 보낸다(안 보내면 예전처럼 승인).
      const expected = req.body && req.body.expected_updated_at;
      if (expected) {
        if (!sameVersion(locked, expected)) {
          const e = new Error('This order was changed after you opened it — review the latest version before approving');
          e.code = 'PO_CHANGED'; throw e;
        }
      }
      const now = new Date();
      // 직원이 «이미 사 왔고 결제함» 으로 신고한 발주인가 (2026-11-30 Fable 설계 po-approval-paid-flag §2-2)
      //   선금 신고('prepaid')는 결제만 — 받음은 안 적고 발주는 평소처럼 공급업체로 나간다 (2026-12-26 Fable 설계 po-prepaid §1-3)
      const hasClaim = !!locked.direct_claim_method;
      isPrepaidClaim = hasClaim && locked.direct_claim_kind === PREPAID;
      isClaim = hasClaim && !isPrepaidClaim;
      if (isPrepaidClaim && !payment) await assertPrepayable(locked);   // 신고 뒤 월결제·직영으로 바뀐 거래
      if (payment) {
        // 신고 발주는 승인이 결제를 닫는다 — 여기서 또 적으면 두 번 결제다.
        if (hasClaim) {
          const e = new Error('This order is already marked as paid by the store — approve it without recording a payment');
          e.code = 'PAYMENT_NOT_ALLOWED'; e.statusCode = 400; throw e;
        }
        // 청구서가 아직 없어 recordPayment 의 월결제 검사가 돌지 않는다 — 발주로 미리 판정(§1-2)
        const mode = await settlementModeForPo(locked);
        if (mode === 'internal') {
          const e = new Error('Brand-operated store — no payment is needed for this order');
          e.code = 'INTERNAL_SETTLEMENT'; e.statusCode = 400; throw e;
        }
        if (mode === 'monthly_soa') {
          const e = new Error('This order is billed monthly. Pay it through the Statement of Account (SOA).');
          e.code = 'PAY_VIA_SOA'; e.statusCode = 400; throw e;
        }
      }
      const L = approverLabel(locked.entity_type);
      const tracking = appendTrackingEvent(locked, 'submitted',
        isClaim ? `Approved by ${L} (already bought and paid)`
          : isPrepaidClaim ? `Approved by ${L} (paid in advance · ${locked.direct_claim_method})`
          : payment ? `Approved by ${L} (paid · ${payment.method})` : `Approved by ${L}`,
        null, { owner_signed: true, ...actorFields(req.user) });
      await locked.update({
        status: 'submitted',
        submitted_at: now,
        // 예상 배송일 — 승인 순간이 판매자에게 가는 순간(2026-10-27 Fable M-3 ④). 비어 있을 때만.
        ...(await require('../utils/orderSchedule').expectedDeliveryPatch(locked, now)),
        approved_by_user_id: req.user.id,
        approved_at: now,
        tracking_info: tracking
      }, { transaction: t });
      // 정기 발주에서 나온 발주 — 오너가 본 이 총액이 새 기준선(«다시 1번 승인» · 2026-10-22 recurring-po §3-5).
      // 틀이 아직 오너 승인을 거친 적이 없으면(오너가 나중에 연결된 매장) 이 승인으로 틀도 승인된다(§4-2 ①).
      if (locked.schedule_id) {
        const sched = await PurchaseOrderSchedule.findByPk(locked.schedule_id, { lock: t.LOCK.UPDATE, transaction: t });
        if (sched) {
          await sched.update({
            approved_total: locked.total_amount,
            ...(sched.approved_at ? {} : { approved_by_user_id: req.user.id, approved_at: now })
          }, { transaction: t });
          scheduleForDispatch = sched;
        }
      }
      if (isClaim) {
        // 승인 = 받음 + 결제 기록(직접 구매와 같은 함수 · 복제 금지). 신고자가 결제한 사람, 신고 시각이 결제일.
        //   하나라도 실패하면(예: 열린 시프트 2개) 승인 전체가 롤백되고 그 코드·문구를 그대로 돌려준다.
        claimResult = await completeDirectPurchase(locked, {
          method: locked.direct_claim_method,
          userId: locked.direct_claim_by_user_id || req.user.id,
          reason: locked.direct_claim_note || null,
          paidAt: locked.direct_claim_at || null,
          note: `PO ${locked.po_number} direct-purchase (owner approved)`,
          trackingSource: 'direct_purchase',
        }, t);
      }
      if (isPrepaidClaim) {
        // 선금 — 결제만(재고·받음 무접촉). 낸 사람 = 신고한 직원, 낸 날 = 신고할 때 고른 날.
        payResult = await recordPayment(locked, {
          method: locked.direct_claim_method,
          userId: locked.direct_claim_by_user_id || req.user.id,
          reason: locked.direct_claim_note || null,
          paidAt: locked.direct_claim_at || null,
        }, t);
        // 신고는 여기서 끝난다(결제 칸 + 이력 메모가 기록). 남겨 두면 나중에 결제를 되돌리거나 금액이 바뀌어
        //   다시 승인 대기로 왔을 때 낡은 신고가 결제를 한 번 더 적거나(refunded) 승인을 409 로 막는다(paid).
        await locked.update({
          direct_claim_method: null, direct_claim_at: null, direct_claim_by_user_id: null,
          direct_claim_note: null, direct_claim_kind: null,
        }, { transaction: t });
      }
      if (payment) {
        // 결제는 기존 단일 함수 그대로(금고·낼 금액·결제일 검사). 던지면 승인 전체가 롤백된다.
        payResult = await recordPayment(locked, {
          method: payment.method,
          userId: req.user.id,
          reason: payment.reason,
          paidAt: payment.paidAt,
        }, t);
      }
      return locked;
    });

    if (isClaim) {
      // 이미 받은 주문 — 판매자에겐 «받았다» 만, «확인해 주세요»(fireSellerSubmitted·fireBuyerConfirm)는 보내지 않는다(§H-1 과 같은 이유).
      const { fireBuyerReceivedNotification } = require('../services/poNotifications');
      const { issueTradeInvoiceAfterCommit } = require('../services/purchaseOrderService');
      setImmediate(() => fireBuyerReceivedNotification(po));
      issueTradeInvoiceAfterCommit(po);
      emitPoEvent(req, po, 'seller-order-created');
      setImmediate(() => fireOwnerApprovalResultNotification(po, { approved: true }));
      return res.json({
        success: true,
        data: po,
        direct_claim_recorded: true,
        ...(claimResult && claimResult.movement ? { cash_movement_id: claimResult.movement.id } : {}),
        ...(claimResult && claimResult.drawerSkipped ? { drawerSkipped: true } : {}),
      });
    }

    emitPoEvent(req, po, 'seller-order-created');
    // 승인 후 판매자 통지 + 작성자 결과 통지
    setImmediate(() => fireSellerSubmittedNotification(po));
    if (scheduleForDispatch) {
      // 정기 발주 — 작성자 쪽엔 «정기 발주 나감/기록됨» 한 통(외부 구독 업체에 «보내 주세요» 를 쓰지 않는다 · Irene 10-22)
      const { notePlaced } = require('../services/poScheduleService');
      await notePlaced(scheduleForDispatch, po);
    } else {
      setImmediate(() => fireBuyerConfirmNotification(po));
      setImmediate(() => fireOwnerApprovalResultNotification(po, { approved: true }));
    }

    res.json({
      success: true,
      data: po,
      ...(payResult ? { payment_recorded: true } : {}),
      ...(isPrepaidClaim ? { prepaid_claim: true } : {}),
      ...(payResult && payResult.movement ? { cash_movement_id: payResult.movement.id } : {}),
      ...(payResult && payResult.drawerSkipped ? { drawerSkipped: true } : {}),
    });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    if (err.code === 'PO_CHANGED') return res.status(409).json({ success: false, code: 'PO_CHANGED', message: err.message });
    // 신고 발주 승인 중 받음·결제가 거절됨(열린 시프트 2개·이미 결제 등) — 승인은 롤백됐다, 문구 그대로
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/approve error:', err);
    res.status(500).json({ success: false, message: 'Failed to approve purchase order' });
  }
});

// ============================================
// POST /purchase-orders/:id/reject — 반려 → draft
// ============================================
router.post('/purchase-orders/:id/reject', authenticateToken, requireOwnerScope, async (req, res) => {
  let po;
  let mailItems = null;          // 없애기 — 품목이 지워지기 전에 읽어 메일에 싣는다
  const discard = req.body?.discard === true;   // 반려하고 삭제까지 (2027-01-01 §G-10)
  let sellerSawBefore = false;   // 판매자가 «오너 승인 대기»(hold) 로 보고 있던 주문인가 — update 전에 잰다 (2026-11-17 seller hold)
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });

    const reason = sanitizeString(req.body && req.body.reason ? String(req.body.reason) : '').trim();
    if (!reason) {
      return res.status(400).json({ success: false, message: 'Rejection reason is required' });
    }

    po = await database.sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, {
        lock: t.LOCK.UPDATE,
        include: [{ model: PurchaseOrderItem, as: 'items' }],
        transaction: t
      });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!ownsPO(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (locked.status !== 'pending_approval') {
        const e = new Error('Only orders awaiting approval can be rejected');
        e.code = 'BAD_STATUS'; throw e;
      }
      sellerSawBefore = !!require('../utils/sellerVisibility').sellerHoldOf(locked);
      const now = new Date();
      const tracking = appendTrackingEvent(locked, 'draft', `Rejected by ${approverLabel(locked.entity_type)}: ${reason}`.slice(0, 240), null, actorFields(req.user));
      await locked.update({
        status: 'draft',
        rejected_by_user_id: req.user.id,
        rejected_at: now,
        rejected_reason: reason.slice(0, 1000),
        // 직접 구매 신고는 반려와 함께 끊는다 — 초안이 나중에 일반 보냄으로 다시 나가도 낡은 신고가 따라가지 않게(§2-3).
        direct_claim_method: null,
        direct_claim_at: null,
        direct_claim_by_user_id: null,
        direct_claim_note: null,
        direct_claim_kind: null,
        tracking_info: tracking
      }, { transaction: t });
      // 정기 발주에서 나온 발주를 반려 → 틀 일시정지(매주 같은 반려가 반복되지 않게 · recurring-po §4-4)
      if (locked.schedule_id) {
        await PurchaseOrderSchedule.update(
          { status: 'paused', paused_reason: `${approverLabel(locked.entity_type)} rejected PO ${locked.po_number}: ${reason}`.slice(0, 255) },
          { where: { id: locked.schedule_id, status: { [Op.in]: ['active', 'pending_approval'] } }, transaction: t });
      }
      if (discard) {
        mailItems = await require('../utils/poEmailItems').loadPoEmailItems(locked.id);
        await discardDraftPo(locked, t, { actor: req.user, note: `Rejected and removed by ${approverLabel(locked.entity_type)}` });
      }
      return locked;
    });

    emitPoEvent(req, po, 'seller-order-updated', { sellerSawBefore });
    setImmediate(() => fireOwnerApprovalResultNotification(po, { approved: false, reason, ...(discard ? { discarded: true, items: mailItems } : {}) }));

    if (discard) return res.json({ success: true, data: { id: po.id, po_number: po.po_number }, discarded: true });
    res.json({ success: true, data: po });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/reject error:', err);
    res.status(500).json({ success: false, message: 'Failed to reject purchase order' });
  }
});

// ============================================
// POST /purchase-orders/:id/revoke-approval — 승인취소 → pending_approval
// 발주를 죽이지 않고 «승인 전» 으로 되돌린다(취소는 기존 cancel). 판정은 canRevokeApproval 하나 —
// 외부 = 받기 전 전부 · 가입 = 판매자 확인 전 · 결제·수령된 발주 불가. 재고·돈 이동 0.
// 되돌린 발주는 기존 approve/reject 로 그대로 이어진다. (2026-10-22 Fable 설계 owner-po-approval-revoke)
// ============================================
const REVOKE_MESSAGES = {
  NOT_APPROVED: 'This order did not go through owner approval',
  PAID: 'Already paid — reverse the payment first',
  RECEIVED: 'Goods already received — use the returns flow',
  SELLER_CONFIRMED: 'The supplier has already confirmed this order',
  BAD_STATUS: 'Approval cannot be revoked in this status'
};

router.post('/purchase-orders/:id/revoke-approval', authenticateToken, requireOwnerScope, async (req, res) => {
  let po;
  let isExternal = false;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Purchase order not found' });

    const reason = sanitizeString(req.body && req.body.reason ? String(req.body.reason) : '').trim().slice(0, 1000);
    // 승인·결제 되돌리기 (2026-12-19 po-approve-and-pay §1-4) — 다매장 오너는 구매자 쪽 «결제 되돌리기» 가 403 이라 여기서 같이.
    const reversePay = !!(req.body && req.body.reverse_payment === true);

    po = await database.sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, {
        lock: t.LOCK.UPDATE,
        include: [{ model: PurchaseOrderItem, as: 'items' }],
        transaction: t
      });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!ownsPO(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }

      const sellerMap = await resolveSellers([locked]);
      isExternal = isExternalSeller(sellerMap, locked.seller_type, locked.seller_entity_id);
      if (reversePay && locked.payment_status === 'paid') {
        // 본인이 적은 결제만 되돌린다(남이 적은 결제·판매자 확인 결제는 그 흐름으로)
        if (!req.ownerIsAdmin && locked.paid_by_user_id !== req.user.id) {
          const e = new Error(REVOKE_MESSAGES.PAID); e.code = 'NOT_REVOKABLE'; e.reasonCode = 'PAID'; throw e;
        }
        // 결제 되돌리기 먼저 → 그 다음 승인취소 판정. 판정이 거절하면 되돌리기까지 같이 롤백된다.
        await reversePayment(locked, { userId: req.user.id, reason: reason ? reason.slice(0, 255) : null }, t);
      }
      const verdict = canRevokeApproval(locked, isExternal);
      if (!verdict.ok) {
        const e = new Error(REVOKE_MESSAGES[verdict.code] || REVOKE_MESSAGES.BAD_STATUS);
        e.code = 'NOT_REVOKABLE'; e.reasonCode = verdict.code; throw e;
      }

      const tracking = appendTrackingEvent(locked, 'pending_approval',
        `Approval revoked by ${approverLabel(locked.entity_type)}${reason ? ': ' + reason.slice(0, 200) : ''}`, null,
        {
          ...actorFields(req.user),
          approval_revoked: true,
          status_before: locked.status,
          approved_at_before: locked.approved_at,
          approved_by_before: locked.approved_by_user_id,
          by_user_id: req.user.id
        });
      await locked.update({
        status: 'pending_approval',
        approval_required: true,
        approved_at: null,
        approved_by_user_id: null,
        tracking_info: tracking
      }, { transaction: t });
      return locked;
    });

    emitPoEvent(req, po, 'seller-order-updated');
    if (!isExternal) setImmediate(() => fireSellerApprovalRevokedNotification(po));
    setImmediate(() => fireOwnerApprovalResultNotification(po, { approved: false, revoked: true, reason }));

    res.json({ success: true, data: po });
  } catch (err) {
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Purchase order not found' });
    if (err.code === 'NOT_REVOKABLE') return res.status(400).json({ success: false, code: err.reasonCode, message: err.message });
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/purchase-orders/:id/revoke-approval error:', err);
    res.status(500).json({ success: false, message: 'Failed to revoke approval' });
  }
});

// ============================================
// 정기 발주(Standing order) — 오너 (2026-10-22 Fable 설계 recurring-po §3-5 · §4-1)
//   GET  /purchase-orders/schedules/pending-approval   승인 대기 틀 + 지금 가격 미리보기
//   GET  /purchase-orders/schedules/owned              소유 매장의 모든 틀
//   POST /purchase-orders/schedules/:id/approve        승인 → active (기준선 = 지금 총액)
//   POST /purchase-orders/schedules/:id/reject         반려(사유 필수) → paused
//   POST /purchase-orders/schedules/:id/owner-pause    일시정지 · /owner-end 종료
//   (구매자 쪽 pause/end 와 경로를 나눈 이유: 이 라우터가 앞에 마운트돼 같은 경로면 매장 관리자가 오너 가드 403 에 막힌다)
// ============================================
const ownsSchedule = ownsPO;   // 틀도 entity_type·entity_id 로 같은 판정

async function ownerSchedulesWhere(req, extra = {}) {
  return { ...approverWhere(req), ...extra };
}

/** restaurant_name = 구매자 이름(브랜드 틀이면 브랜드 이름 — 화면이 같은 칸에 보인다). */
async function withRestaurantNames(list) {
  const nameOf = await buyerNamer(list);
  return list.map(s => ({ ...s, restaurant_name: nameOf(s) }));
}

router.get('/purchase-orders/schedules/pending-approval', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const { decorateSchedules } = require('./purchase-orders-recurring');
    const { previewSchedule } = require('../services/poScheduleService');
    const rows = await PurchaseOrderSchedule.findAll({ where: await ownerSchedulesWhere(req, { status: 'pending_approval' }), order: [['created_at', 'DESC']] });
    const list = await withRestaurantNames(await decorateSchedules(rows));
    for (const s of list) {
      const p = await previewSchedule(s);
      s.preview = p.ok ? { total: p.total, subtotal: p.subtotal, delivery_fee: p.delivery_fee, currency: p.currency, lines: p.lines } : null;
      s.preview_error = p.ok ? null : p.error.message;
    }
    res.json({ success: true, data: list });
  } catch (err) {
    console.error('GET /purchase-orders/schedules/pending-approval error:', err);
    res.status(500).json({ success: false, message: 'Failed to load standing orders' });
  }
});

router.get('/purchase-orders/schedules/owned', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const { decorateSchedules } = require('./purchase-orders-recurring');
    const rows = await PurchaseOrderSchedule.findAll({ where: await ownerSchedulesWhere(req), order: [['created_at', 'DESC']] });
    res.json({ success: true, data: await withRestaurantNames(await decorateSchedules(rows)) });
  } catch (err) {
    console.error('GET /purchase-orders/schedules/owned error:', err);
    res.status(500).json({ success: false, message: 'Failed to load standing orders' });
  }
});

async function loadOwnerSchedule(req, res) {
  const id = parseInt(req.params.id, 10);
  const s = Number.isFinite(id) ? await PurchaseOrderSchedule.findByPk(id) : null;
  if (!ownsSchedule(s, req)) { res.status(404).json({ success: false, message: 'Standing order not found' }); return null; }
  return s;
}

router.post('/purchase-orders/schedules/:id/approve', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const s = await loadOwnerSchedule(req, res); if (!s) return;
    if (s.status !== 'pending_approval') return res.status(400).json({ success: false, message: 'Only standing orders awaiting approval can be approved' });
    const { previewSchedule, computeFirstRunDate } = require('../services/poScheduleService');
    // 오너가 승인하는 금액 = 지금 가격 총액(화면 미리보기와 같은 계산)
    const p = await previewSchedule(s);
    if (!p.ok) return res.status(400).json({ success: false, code: p.error.code, message: `This standing order cannot be placed now: ${p.error.message}` });
    await s.update({
      status: 'active',
      approved_by_user_id: req.user.id,
      approved_at: new Date(),
      approved_total: p.total,
      rejected_by_user_id: null, rejected_at: null, rejected_reason: null,
      paused_reason: null,
      next_run_date: await computeFirstRunDate(s)
    });
    const { fireScheduleApprovalResultNotification } = require('../services/poScheduleNotifications');
    setImmediate(() => fireScheduleApprovalResultNotification(s, { approved: true }));
    const [out] = await require('./purchase-orders-recurring').decorateSchedules([s]);
    res.json({ success: true, data: out });
  } catch (err) {
    console.error('POST /purchase-orders/schedules/:id/approve error:', err);
    res.status(500).json({ success: false, message: 'Failed to approve standing order' });
  }
});

router.post('/purchase-orders/schedules/:id/reject', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const reason = sanitizeString(req.body && req.body.reason ? String(req.body.reason) : '').trim();
    if (!reason) return res.status(400).json({ success: false, message: 'Rejection reason is required' });
    const s = await loadOwnerSchedule(req, res); if (!s) return;
    if (s.status !== 'pending_approval') return res.status(400).json({ success: false, message: 'Only standing orders awaiting approval can be rejected' });
    await s.update({
      status: 'paused',
      paused_reason: `Rejected by ${approverLabel(s.entity_type)}: ${reason}`.slice(0, 255),
      rejected_by_user_id: req.user.id, rejected_at: new Date(), rejected_reason: reason.slice(0, 1000)
    });
    const { fireScheduleApprovalResultNotification } = require('../services/poScheduleNotifications');
    setImmediate(() => fireScheduleApprovalResultNotification(s, { approved: false, reason }));
    const [out] = await require('./purchase-orders-recurring').decorateSchedules([s]);
    res.json({ success: true, data: out });
  } catch (err) {
    console.error('POST /purchase-orders/schedules/:id/reject error:', err);
    res.status(500).json({ success: false, message: 'Failed to reject standing order' });
  }
});

router.post('/purchase-orders/schedules/:id/owner-pause', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const s = await loadOwnerSchedule(req, res); if (!s) return;
    if (s.status !== 'active' && s.status !== 'pending_approval') return res.status(400).json({ success: false, message: 'Only active standing orders can be paused' });
    await s.update({ status: 'paused', paused_reason: `Paused by ${approverLabel(s.entity_type)}` });
    const [out] = await require('./purchase-orders-recurring').decorateSchedules([s]);
    res.json({ success: true, data: out });
  } catch (err) {
    console.error('owner-pause error:', err);
    res.status(500).json({ success: false, message: 'Failed to pause' });
  }
});

router.post('/purchase-orders/schedules/:id/owner-end', authenticateToken, requireOwnerScope, async (req, res) => {
  try {
    const s = await loadOwnerSchedule(req, res); if (!s) return;
    if (s.status === 'ended') return res.status(400).json({ success: false, message: 'Already ended' });
    await s.update({ status: 'ended', paused_reason: `Ended by ${approverLabel(s.entity_type)}` });
    const [out] = await require('./purchase-orders-recurring').decorateSchedules([s]);
    res.json({ success: true, data: out });
  } catch (err) {
    console.error('owner-end error:', err);
    res.status(500).json({ success: false, message: 'Failed to end' });
  }
});

module.exports = router;
