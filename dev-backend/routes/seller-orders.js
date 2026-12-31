/**
 * Seller Orders — Sprint 4 (Supply Chain Design 4)
 *
 * Seller-facing PO endpoints. Seller is one of:
 *   - Supplier (Supplier Admin)
 *   - Brand (Brand General / Manager)
 *   - Foodcourt (Foodcourt General / Manager)
 *   - System Admin (override via ?seller_type=&seller_entity_id=)
 *
 * 6 endpoints — all require: authenticateToken + requireSellerRole
 *
 * IDOR defense: every :id operation checks seller scope match.
 * Notifications: non-blocking, fired post-commit via try/catch.
 */

const express = require('express');
const stockLedger = require('../services/stockLedger');
const router = express.Router();
const { Op } = require('sequelize');
const {
  PurchaseOrder,
  PurchaseOrderItem,
  Ingredient,
  IngredientSellerProduct,
  SupplierProduct,
  SupplierInventoryTransaction,
  User,
  Restaurant,
  Brand,
  Foodcourt,
  SupplierContract,
  SupplierCompany
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireSellerRole , ownsPurchaseOrder } = require('../middleware/sellerScope');
const { sanitizeString } = require('../middleware/validation');
const { appendTrackingEvent, actorFields, decorateCarrier, emitPoEvent } = require('../services/poRealtimeService');
const { sendNotificationBatch, getRestaurantAdminAndOwnerIds, getBrandManagerIds, getFoodcourtManagerIds } = require('../utils/notificationService');
const { sequelize } = require('../config/database');

router.use(authenticateToken);
router.use(requireSellerRole);

// Attach the supplier's own sale-product identity (name + SKU) to each PO item so the
// seller sees THEIR product name/code, not just the buyer's internal item name. P0-3.
// (Design: docs/STOCK_ITEM_VS_SUPPLIER_PRODUCT_DESIGN.md.)
// 2026-08-27: 같은 조인이 구매자 상세·목록에도 필요해져 utils/sellerProductIdentity 로
// 단일화했다. 여기는 얇은 위임만 남긴다(호출부 4곳이 같은 이름을 보게).
const { attachSellerProductIdentity, attachSellerProductCategory } = require('../utils/sellerProductIdentity');
async function attachSellerProductInfo(pos) {
  return attachSellerProductIdentity(pos);
}

const { attachShortClaim, OPEN_CLAIM } = require('../services/poShortClaim');

// ============================================
// Helpers
// ============================================


/**
 * 판매자에게 **보이면 안 되는** 발주 상태.
 *   draft            — 구매자의 장바구니. 아직 보내지도 않았다.
 *   pending_approval — 오너 승인 대기. "승인 전엔 판매자에게 나가지 않는다"가 이 기능의 계약이다.
 * (Fable 2026-07-13: 상태 필터가 아예 없어 둘 다 판매자 포털에 그대로 보이고 있었다.)
 */
// 2026-11-17: 숨김 목록·판정은 utils/sellerVisibility 한 곳 — 이미 받은 주문이 다시 승인 대기로 간 것(hold)은 보인다.
const { SELLER_HIDDEN, sellerHoldOf, isVisibleToSeller, sellerBlockError, sendSellerBlock, sellerVisibleWhere } = require('../utils/sellerVisibility');

function buildSellerWhere(req) {
  // System Admin without override → return all (used for stats / list)
  if (req.sellerIsAdmin && !req.sellerEntity) return {};
  if (!req.sellerEntity) return null;
  const where = { seller_type: req.sellerEntity.type };
  // 브랜드는 여러 개일 수 있다 — `ids` 가 있으면 전부 본다(2026-09-07, sellerScope 주석 참조).
  const ids = req.sellerEntity.ids;
  if (Array.isArray(ids) && ids.length > 0) {
    where.seller_entity_id = { [Op.in]: ids };
  } else if (req.sellerEntity.id !== null && req.sellerEntity.id !== undefined) {
    where.seller_entity_id = req.sellerEntity.id;
  } else {
    where.seller_entity_id = null; // system_admin
  }
  return where;
}

// 소유권 판정은 `middleware/sellerScope.js` **한 곳**에 있다 — 여기서 다시 쓰지 않는다.
//   (세 벌 복제가 "목록엔 보이는데 반품은 404" 를 만들었다. 2026-09-07 Fable 적발)
const checkSellerOwnership = (po, req) => ownsPurchaseOrder(po, req);


/** Resolve buyer info for display (name + entity meta). */
async function resolveBuyerInfo(po) {
  try {
    if (po.entity_type === 'restaurant') {
      // 이름 = «매장명 (지점명)» — 구매자가 보내는 발주 메시지와 같은 이름(utils/poBuyerName · 2026-12-03)
      const r = await Restaurant.findByPk(po.entity_id, { attributes: ['id', 'name', 'branch_name', 'email'] });
      return r ? { id: r.id, type: 'restaurant', name: require('../utils/poBuyerName').restaurantDisplayName(r), email: r.email } : null;
    }
    if (po.entity_type === 'brand') {
      const b = await Brand.findByPk(po.entity_id, { attributes: ['id', 'name', 'owner_id'] });
      return b ? { id: b.id, type: 'brand', name: b.name, owner_id: b.owner_id } : null;
    }
    if (po.entity_type === 'foodcourt') {
      const f = await Foodcourt.findByPk(po.entity_id, { attributes: ['id', 'name', 'owner_id'] });
      return f ? { id: f.id, type: 'foodcourt', name: f.name, owner_id: f.owner_id } : null;
    }
  } catch (e) {
    console.error('[seller-orders] resolveBuyerInfo error:', e.message);
  }
  return null;
}

/** Get buyer recipient user IDs (Restaurant Admin/Owner OR Brand/Foodcourt General). */
async function getBuyerRecipientUserIds(po) {
  try {
    const ids = new Set();
    if (po.entity_type === 'restaurant') {
      (await getRestaurantAdminAndOwnerIds(po.entity_id)).forEach(id => ids.add(id));
    } else if (po.entity_type === 'brand') {
      const mgrs = await getBrandManagerIds(po.entity_id);
      mgrs.forEach(id => ids.add(id));
    } else if (po.entity_type === 'foodcourt') {
      const mgrs = await getFoodcourtManagerIds(po.entity_id);
      mgrs.forEach(id => ids.add(id));
    }
    return Array.from(ids);
  } catch (e) {
    console.error('[seller-orders] getBuyerRecipientUserIds error:', e.message);
    return [];
  }
}

/**
 * 판매자 → 구매자 알림 (2026-10-22 notification-addressee §5-2).
 *   수신자 집합 = 예전 getBuyerRecipientUserIds 와 같다(매장 = 관리자 전원 + 오너 · 브랜드/푸드코트 = 관리자).
 *   수신자마다 «받는 자격»(매장/오너/브랜드…) 꼬리표 + 그 자격으로 여는 버튼 주소.
 * mail = { subject, html: buyerMail(title, (link) => body), text, action }
 *   html 이 buyerMail 묶음이면 수신자별로 버튼 주소를 채워 공통 틀(wrapTemplate)로 그린다.
 */
function buyerMail(title, bodyFn) {
  return { __buyerMail: true, title, bodyFn };
}

async function buyerAddressees(po) {
  const { getRestaurantAddressees, getEntityAddressees } = require('../utils/notificationService');
  if (po.entity_type === 'restaurant') return getRestaurantAddressees(po.entity_id);
  if (po.entity_type === 'brand' || po.entity_type === 'foodcourt') return getEntityAddressees(po.entity_type, po.entity_id);
  return [];
}

async function fireBuyerNotification(po, category, mailOptions) {
  try {
    const list = await buyerAddressees(po);
    const userIds = list.map(r => r.id);
    if (userIds.length === 0) return;
    const spec = mailOptions.html && mailOptions.html.__buyerMail ? mailOptions.html : null;
    const { mailFor } = require('../utils/notificationAddressee');
    const { goLink } = require('../utils/notificationLinks');
    const { wrapTemplate, withRenderMeta, ctaButton } = require('../utils/notificationTemplates');
    await sendNotificationBatch(userIds, category, mailFor(list, (a) => {
      const link = goLink(a, 'po_detail', { poId: po.id });
      if (!spec) {
        // 옛 모양(맨 HTML) — 공통 틀로 감싸 자격 띠·할 일 칸이 붙게 한다
        const title = mailOptions.title || mailOptions.subject;
        const body = `${mailOptions.html || ''}${ctaButton('View Order', link)}`;
        return withRenderMeta({ subject: mailOptions.subject, html: wrapTemplate(title, body, 'en'), text: mailOptions.text },
          title, body, 'en', { action: mailOptions.action });
      }
      const body = spec.bodyFn(link);
      return withRenderMeta({ subject: mailOptions.subject, html: wrapTemplate(spec.title, body, 'en'), text: mailOptions.text },
        spec.title, body, 'en', { action: mailOptions.action });
    }));
  } catch (e) {
    console.error(`[seller-orders] notification (${category}) error:`, e.message);
  }
}

/** 제목에 쓸 판매자 표시 이름(단일 소스 utils/sellerNames). */
async function sellerNameOf(po) {
  try {
    const { resolveSellers, getSellerName } = require('../utils/sellerNames');
    const map = await resolveSellers([{ seller_type: po.seller_type, seller_entity_id: po.seller_entity_id }]);
    return getSellerName(map, po.seller_type, po.seller_entity_id) || '';
  } catch (_) { return ''; }
}

/**
 * 품목별 발송 표시 (2026-10-08) — 줄마다 `is_service`(배송 없음) 를 달고, 헤더에 `unshipped_count`
 * (= 배송 대상인데 아직 안 보낸 줄 수)를 붙인다. 서비스 판정은 수령·출고와 같은 함수(serviceLineIdsOf).
 * 화면은 이 숫자 하나로 «N품목 미발송 · 나머지 보내기» 와 «배송 완료» 단추를 정한다.
 */
const { attachAutoReceiveAt } = require('../services/poAutoReceiveService');

const poSplitLinks = (objs) => require('../services/poSplit').attachSplitLinks(objs, { withSeller: true });

async function attachShipmentState(obj) {
  const { serviceLineIdsOf } = require('../utils/orderFulfillment');
  const svc = await serviceLineIdsOf(sequelize, obj.id);
  const items = Array.isArray(obj.items) ? obj.items : [];
  let unshipped = 0;
  let unprepared = 0;   // 주문 준비 보드(2026-11-05) — 안 보낸 물건 줄 중 «준비함» 안 된 수
  for (const it of items) {
    it.is_service = svc.has(Number(it.id));
    if (!it.is_service && !it.shipped_at) {
      unshipped++;
      if (!it.prepared_at) unprepared++;
    }
  }
  // 백필 전 옛 전량 출고(헤더만 기록)는 «다 보냄» 으로 본다 — ship 라우트의 레거시 가드와 같은 판정
  if (obj.shipped_at && !items.some(it => it.shipped_at)) { unshipped = 0; unprepared = 0; }
  obj.unshipped_count = unshipped;
  obj.unprepared_count = unprepared;
  return obj;
}

/** 발주일 기간(from/to ISO) — 목록과 /stats 기간 합계가 같은 조건을 쓴다. where = sellerVisibleWhere 결과. */
function addOrderedAtRange(where, query) {
  if (!query.from && !query.to) return where;
  const { orderedAtLiteral } = require('../utils/poOrderedAt');
  const range = {};
  if (query.from) range[Op.gte] = new Date(query.from);
  if (query.to) range[Op.lte] = new Date(query.to);
  where[Op.and] = [...(where[Op.and] || []), sequelize.where(orderedAtLiteral(sequelize), range)];
  return where;
}

/**
 * 기간 합계 — 들어온 주문 **전부**, 취소만 뺀다 (2026-12-22 Irene «주문 들어온 거 모두 계산해야지. 취소된거 빼고»).
 *   탭·쪽과 무관. 오너 승인 대기로 되돌아간 주문(hold)도 이미 들어온 주문이라 넣는다.
 *   visibleWhere = sellerVisibleWhere(base, undefined).where — 장바구니·첫 승인 대기는 여기서 이미 빠진다.
 */
async function sellerPeriodTotals(visibleWhere, query) {
  const where = addOrderedAtRange({ [Op.and]: [...visibleWhere[Op.and], { status: { [Op.ne]: 'cancelled' } }] }, query);
  const lit = (q) => sequelize.literal(q);
  const row = await PurchaseOrder.findOne({
    where,
    attributes: [
      [lit('COUNT(*)'), 'order_count'],
      [lit('COALESCE(SUM(`PurchaseOrder`.`total_amount`), 0)'), 'total_revenue'],
      [lit('COALESCE(MAX(`PurchaseOrder`.`total_amount`), 0)'), 'max_order'],
      [lit('COUNT(DISTINCT `PurchaseOrder`.`entity_type`, `PurchaseOrder`.`entity_id`)'), 'active_buyers'],
      [lit('AVG(CASE WHEN `PurchaseOrder`.`confirmed_at` >= `PurchaseOrder`.`submitted_at` THEN TIMESTAMPDIFF(SECOND, `PurchaseOrder`.`submitted_at`, `PurchaseOrder`.`confirmed_at`) END)'), 'avg_confirm_seconds']
    ],
    raw: true
  });
  const orderCount = Number(row.order_count);
  const total = Number(row.total_revenue);
  return {
    total_revenue: total,
    order_count: orderCount,
    avg_order: orderCount ? total / orderCount : 0,
    max_order: Number(row.max_order),
    active_buyers: Number(row.active_buyers),
    avg_confirm_hours: row.avg_confirm_seconds == null ? null : Number(row.avg_confirm_seconds) / 3600
  };
}

// ============================================
// 1. GET /api/seller-orders
// ============================================
router.get('/', async (req, res) => {
  try {
    const where = buildSellerWhere(req);
    if (!where && !req.sellerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Seller scope required' });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    // 숨김 상태는 쿼리로 요청해도 뚫리지 않는다 — 단 이미 받은 주문의 승인 대기(hold)는 «전체»·«새 주문» 에 선다
    const { where: filterWhere } = await sellerVisibleWhere(where || {}, req.query.status);
    // 발주일(보낸 시각) 기준 — 정렬·기간 필터·화면 시각 모두 (utils/poOrderedAt, 2026-09-21 Irene 「Submit 한 날 기준」)
    const { orderedAtLiteral, orderedAtOf } = require('../utils/poOrderedAt');
    const orderedAtExpr = orderedAtLiteral(sequelize);
    addOrderedAtRange(filterWhere, req.query);
    // 부족 신고 확인 대기만 — 건수(stats.short_claims)·할 일(short_claims)과 같은 조건 (2026-12-25 D63)
    if (req.query.short_claim === 'open') filterWhere[Op.and].push(OPEN_CLAIM);
    // «전체» 탭 — 취소는 서버에서 뺀다(화면이 받은 뒤 빼면 쪽마다 건수가 달라진다 · 2026-12-22)
    if (req.query.exclude_cancelled === '1') filterWhere[Op.and].push({ status: { [Op.ne]: 'cancelled' } });

    const { rows, count } = await PurchaseOrder.findAndCountAll({
      where: filterWhere,
      include: [
        { model: PurchaseOrderItem, as: 'items', include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'name', 'unit'] }] },
        { model: User, as: 'createdBy', attributes: ['id', 'username', 'full_name', 'email'] }
      ],
      order: [[orderedAtExpr, 'DESC'], ['id', 'DESC']],
      limit,
      offset,
      distinct: true
    });

    // Attach buyer info to each PO
    const { isServiceOnlyOrder } = require('../utils/orderFulfillment');
    const data = await Promise.all(rows.map(async (po) => {
      const obj = po.toJSON();
      obj.ordered_at = orderedAtOf(obj);
      obj.buyer = await resolveBuyerInfo(po);
      obj.seller_hold = sellerHoldOf(po);
      // 배송이 없는 주문인가 — 화면이 «배송 처리» 대신 «완료 처리» 를 띄우는 근거 (2026-09-13)
      obj.is_service_only = await isServiceOnlyOrder(sequelize, po.id);
      await attachShipmentState(obj);
      // 배송 완료 뒤 자동 완료 예정 시각 — 기한 계산은 서버 한 곳(po-auto-complete §2-5)
      attachAutoReceiveAt(obj);
      return obj;
    }));
    await attachSellerProductInfo(data);
    await attachPaymentMode(data);
    // 출고 뒤 수량 정정 가능 여부 — 판정 = utils/poAmend.sellerCorrectionBlock(POST 와 같은 함수 · 2026-11-07)
    try { await attachCorrectionState(data); } catch (e) { console.error('[correct-state] attach failed:', e.message); }
    try { await require('../services/poReturnDeduction').attachReturnState(data); } catch (e) { console.error('[return-state] attach failed:', e.message); }
    // 이어진 주문·나눌 수 있는지(can_split) — 판정 = utils/poAmend.splitBlock(POST 와 같은 함수 · 2026-12-25)
    try { await attachShortClaim(data); } catch (e) { console.error('[short-claim] attach failed:', e.message); }
    try { await poSplitLinks(data); } catch (e) { console.error('[split-links] attach failed:', e.message); }
    // 브랜드 재고 부족 — 줄별 short · 주문별 stock_short_count (utils/sellerStockPool · 2026-11-03 phase2 §5-2). 표시용 — 실패해도 목록은 준다.
    try { await require('../utils/sellerStockPool').attachStockShortage(data); } catch (e) { console.error('[stock-short] attach failed:', e.message); }

    res.json({
      success: true,
      data,
      pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
    });
  } catch (err) {
    console.error('GET /api/seller-orders error:', err);
    res.status(500).json({ success: false, message: 'Failed to load seller orders' });
  }
});

// ============================================
// 6. GET /api/seller-orders/stats
//    (defined BEFORE /:id to avoid collision)
// ============================================
router.get('/stats', async (req, res) => {
  try {
    const where = buildSellerWhere(req);
    if (!where && !req.sellerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Seller scope required' });
    }
    const baseWhere = where || {};

    const [pending, confirmed, shipped, received, cancelled] = await Promise.all([
      PurchaseOrder.count({ where: { ...baseWhere, status: 'submitted' } }),
      PurchaseOrder.count({ where: { ...baseWhere, status: 'confirmed' } }),
      PurchaseOrder.count({ where: { ...baseWhere, status: 'shipped' } }),
      PurchaseOrder.count({ where: { ...baseWhere, status: { [Op.in]: ['received', 'partial_received', 'closed'] } } }),
      PurchaseOrder.count({ where: { ...baseWhere, status: 'cancelled' } })
    ]);

    // 이미 받은 주문의 승인 대기(hold) — «새 주문» 탭 숫자에 포함, 할 일 수(pending)·배지에는 안 넣는다 (2026-11-17)
    const { where: visibleWhere, holdIds } = await sellerVisibleWhere(baseWhere, undefined);
    const awaitingOwner = holdIds.length;
    // «할 일»·«고객 확인 대기» 탭 숫자 — 목록과 **같은 함수**로 센다(2026-12-12 설계 §5-2 · 따로 계산 금지)
    const [todo, delivered, shortClaims] = await Promise.all([
      sellerVisibleWhere(baseWhere, 'todo').then(v => PurchaseOrder.count({ where: v.where })),
      PurchaseOrder.count({ where: { ...baseWhere, status: 'delivered' } }),
      PurchaseOrder.count({ where: { ...baseWhere, ...OPEN_CLAIM } })
    ]);

    // received_this_month: count POs received this month (KPI separate from counts)
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const receivedThisMonth = await PurchaseOrder.count({
      where: {
        ...baseWhere,
        status: { [Op.in]: ['received', 'partial_received', 'closed'] },
        received_at: { [Op.between]: [monthStart, monthEnd] }
      }
    });

    // 지금 재고로 다 못 보내는 열린 주문 수(브랜드 판매자만 · utils/sellerStockPool · phase2 §5-2)
    let stockShort = 0;
    if (req.sellerEntity && req.sellerEntity.type === 'brand') {
      const bids = Array.isArray(req.sellerEntity.ids) && req.sellerEntity.ids.length ? req.sellerEntity.ids : [req.sellerEntity.id];
      try { stockShort = await require('../utils/sellerStockPool').stockShortOrderCount(bids.filter(x => x != null)); }
      catch (e) { console.error('[stock-short] stats failed:', e.message); }
    }

    const period = await sellerPeriodTotals(visibleWhere, req.query);

    res.json({
      success: true,
      data: {
        period,
        pending,
        confirmed,
        shipped,
        stock_short: stockShort,
        short_claims: shortClaims,   // 구매자 부족 신고 — 확인 대기
        received_this_month: receivedThisMonth,
        cancelled,
        // Tab counts (used by incoming-orders TabBadge — submitted/confirmed/shipped/received total/cancelled)
        awaiting_owner: awaitingOwner,
        counts: {
          submitted: pending + awaitingOwner,
          confirmed,
          shipped,
          todo,
          delivered,
          received,
          cancelled
        }
      }
    });
  } catch (err) {
    console.error('GET /api/seller-orders/stats error:', err);
    res.status(500).json({ success: false, message: 'Failed to load stats' });
  }
});

// ============================================
// 12. GET  /api/seller-orders/buyers   — 내가 주문을 넣어 줄 수 있는 구매자 후보
// 13. POST /api/seller-orders          — 판매자가 구매자 대신 주문 생성
//     (Fable 권고 2026-09-24 · 상태 시작점 submitted · 오너 승인 매장은 pending_approval)
// ============================================
// ⚠ 후보 목록은 **편의**다. 진짜 문은 생성 경로의 `verifySellerRelation`(구매자 라우트와 같은 함수)이
//   지킨다 — 관계 규칙을 여기에 한 벌 더 적으면 두 곳이 갈린다.
//   목록에 조회 부수효과(계약 자동 생성)가 있는 함수는 쓰지 않는다: 조회가 데이터를 만들면 안 된다.
router.get('/buyers', async (req, res) => {
  try {
    if (!req.sellerEntity) {
      return res.status(400).json({ success: false, message: 'Seller scope required' });
    }
    const type = req.sellerEntity.type;
    const ids = Array.isArray(req.sellerEntity.ids) && req.sellerEntity.ids.length
      ? req.sellerEntity.ids
      : (req.sellerEntity.id != null ? [req.sellerEntity.id] : []);

    let restaurants = [];
    if (type === 'brand' && ids.length) {
      restaurants = await Restaurant.findAll({
        where: { brand_id: { [Op.in]: ids } },
        attributes: ['id', 'name', 'status', 'branch_name'], order: [['name', 'ASC']]
      });
    } else if (type === 'foodcourt' && ids.length) {
      restaurants = await Restaurant.findAll({
        where: { foodcourt_id: { [Op.in]: ids } },
        attributes: ['id', 'name', 'status', 'branch_name'], order: [['name', 'ASC']]
      });
    } else if (type === 'supplier' && ids.length) {
      // 공급업체는 «활성 계약» 이 거래 관계다.
      const contracts = await SupplierContract.findAll({
        where: { supplier_company_id: { [Op.in]: ids }, status: 'active' }
      });
      const restIds = [...new Set(contracts
        .filter(c => c.restaurant_id)
        .map(c => parseInt(c.restaurant_id, 10)))];
      if (restIds.length) {
        restaurants = await Restaurant.findAll({
          where: { id: { [Op.in]: restIds } },
          attributes: ['id', 'name', 'status', 'branch_name'], order: [['name', 'ASC']]
        });
      }
    }

    res.json({
      success: true,
      data: {
        // 상태로 거르지 않고 **함께 실어 보낸다** — 기존 매장 목록들과 같은 방식.
        // 문 닫은 매장에 주문을 넣을 일은 드물지만, 목록에서 조용히 사라지면 왜 없는지 알 수 없다.
        buyers: restaurants.map(r => ({
          entity_type: 'restaurant',
          entity_id: r.id,
          name: r.branch_name ? `${r.name} (${r.branch_name})` : r.name,
          status: r.status
        }))
      }
    });
  } catch (err) {
    console.error('GET /api/seller-orders/buyers error:', err);
    res.status(500).json({ success: false, message: 'Failed to load buyers' });
  }
});

/**
 * 이 구매 매장에게 **어느 판매자로** 파는가 — 주문 추가 화면(sellable-products)·주문 생성(POST /) 공용.
 *
 * 브랜드 제너럴은 브랜드를 여러 개 가질 수 있다(req.sellerEntity.ids). 예전엔 둘 다
 * `req.sellerEntity.id`(= users.brand_id, 기본 브랜드)로 고정해서, 두 번째 브랜드 소속 매장에
 * 주문을 넣으려 하면 «연결된 상품 없음» 이 나오고(2026-09-29 Irene · 운영: gitconsulting 기본 브랜드 1,
 * K-DINE IPC 는 브랜드 2, 매장 재료의 판매 연결 46건 전부 브랜드 2) 상품이 떠도 판매자가 브랜드 1로 기록될 상태였다.
 * → 브랜드 판매자는 **그 매장이 속한 브랜드**로 판다. 내 브랜드 목록에 없는 매장이면 null(= 내 구매처 아님).
 * 푸드코트·공급업체는 판매자가 하나라 종전 그대로.
 */
async function sellerIdForBuyer(req, restaurantId, transaction) {
  const se = req.sellerEntity;
  if (se.type === 'system_admin') return { id: null };
  if (se.type === 'brand') {
    const ids = (Array.isArray(se.ids) && se.ids.length ? se.ids : [se.id]).map(Number);
    const r = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'brand_id'], transaction });
    const bid = r && r.brand_id != null ? Number(r.brand_id) : null;
    if (bid == null || !ids.includes(bid)) return { id: null, notMine: true };
    return { id: bid };
  }
  return { id: se.id != null ? se.id : (se.ids || [])[0] };
}

// 주문 추가 화면용 — 이 구매자에게 팔 수 있는 내 상품.
// 기존 주문이 없으므로 판매자 정보만 담은 형태를 만들어 **amend 와 같은 판정 함수**에 넘긴다.
/**
 * 이 매장에 배포됐는데(보임) 아직 매장 재고와 연결되지 않은 브랜드 상품 — 판매자 주문 추가 목록용.
 * 배포 범위 판정은 매장 «카탈로그에서 담기» 와 같은 함수(services/restaurantCatalogLink).
 */
async function unlinkedBrandProductsFor(restaurantId, brandId, linkedProducts) {
  const { BrandProduct } = require('../models');
  const { brandOwnerUserIds } = require('../utils/managerBrandScope');
  const { brandProductVisibleToRestaurant } = require('../services/restaurantCatalogLink');
  const owners = await brandOwnerUserIds(brandId);
  if (!owners.length) return [];
  // 이미 목록에 있는(연결된) 브랜드 상품은 뺀다
  const linkedIds = new Set();
  const mapIds = linkedProducts.map(p => p.ingredient_seller_product_id).filter(Boolean);
  if (mapIds.length) {
    const rows = await IngredientSellerProduct.findAll({ where: { id: mapIds }, attributes: ['seller_product_id'] });
    rows.forEach(r => linkedIds.add(Number(r.seller_product_id)));
  }
  const candidates = await BrandProduct.findAll({
    where: { owner_user_id: owners, is_active: true },
    attributes: ['id', 'name', 'unit', 'package_unit', 'base_quantity', 'unit_price', 'min_order_quantity', 'product_kind', 'distribution_mode', 'owner_user_id']
  });
  const out = [];
  for (const bp of candidates) {
    if (linkedIds.has(Number(bp.id))) continue;
    if (!(await brandProductVisibleToRestaurant(bp, restaurantId))) continue;
    out.push({
      ingredient_seller_product_id: null,
      link_brand_product_id: bp.id,
      name: bp.name,
      unit_price: parseFloat(bp.unit_price) || 0,
      unit_conversion: 1,
      min_order_quantity: bp.min_order_quantity == null ? null : parseFloat(bp.min_order_quantity),
      unit: bp.package_unit || bp.unit || null,
      base_quantity: bp.base_quantity == null ? null : parseFloat(bp.base_quantity),
      base_unit: bp.unit || null,
      product_kind: bp.product_kind,
      needs_link: true
    });
  }
  return out;
}

/**
 * 판매자가 고른 «아직 매장에 안 담긴 배포 상품» 줄({brand_product_id})을 매장의 «카탈로그에서 담기»(같은 함수)로
 * 먼저 연결하고, 그 줄에 ingredient_seller_product_id 를 채운다 — 주문 추가·품목 수정 공용 (Fable A안 2026-10-01 S3).
 * 판매자 확인(그 매장의 내 브랜드)·상품 소유·배포 범위를 거친 뒤에만 담는다. 담기는 멱등이다.
 * 트랜잭션 **밖에서** 부른다(담기는 자기 트랜잭션으로 커밋). 실패면 { status, body }, 성공·할 일 없음이면 null.
 */
async function linkUnlinkedBrandItems(req, restaurantId, rawItems, expectedSellerId) {
  const needLink = (rawItems || []).filter(r => r && !r.ingredient_seller_product_id && r.brand_product_id);
  if (!needLink.length) return null;
  if (!req.sellerEntity || req.sellerEntity.type !== 'brand') {
    return { status: 400, body: { success: false, code: 'BAD_ITEM', message: 'Only brand sellers can add unlinked brand products' } };
  }
  const seller = Number.isFinite(restaurantId) ? await sellerIdForBuyer(req, restaurantId) : { notMine: true };
  if (seller.notMine || (expectedSellerId != null && Number(seller.id) !== Number(expectedSellerId))) {
    return { status: 404, body: { success: false, message: 'Buyer not found' } };
  }
  const { BrandProduct } = require('../models');
  const { brandOwnerUserIds } = require('../utils/managerBrandScope');
  const { linkCatalogProductToRestaurant } = require('../services/restaurantCatalogLink');
  const owners = await brandOwnerUserIds(seller.id);
  for (const raw of needLink) {
    const bp = await BrandProduct.findByPk(parseInt(raw.brand_product_id, 10), { attributes: ['id', 'owner_user_id', 'is_active'] });
    if (!bp || !bp.is_active || !owners.includes(Number(bp.owner_user_id))) {
      return { status: 400, body: { success: false, code: 'PRODUCT_NOT_YOURS', message: 'That product belongs to a different seller' } };
    }
    const linked = await linkCatalogProductToRestaurant(restaurantId, { brand_product_id: bp.id });
    const mappingId = linked.body?.data?.mapping?.id;
    if (linked.status >= 300 || !mappingId) {
      return { status: linked.status >= 300 ? linked.status : 400, body: linked.body };
    }
    raw.ingredient_seller_product_id = mappingId;
  }
  return null;
}

router.get('/sellable-products', async (req, res) => {
  try {
    if (!req.sellerEntity) {
      return res.status(400).json({ success: false, message: 'Seller scope required' });
    }
    const entityId = parseInt(req.query.entity_id, 10);
    if (req.query.entity_type !== 'restaurant' || !Number.isFinite(entityId)) {
      return res.status(400).json({ success: false, message: 'A buyer restaurant is required' });
    }
    const seller = await sellerIdForBuyer(req, entityId);
    if (seller.notMine) return res.status(404).json({ success: false, message: 'Buyer not found' });
    const sellerEntityId = seller.id;

    const { listAmendableProducts } = require('../utils/poAmend');
    const products = await listAmendableProducts(
      { seller_type: req.sellerEntity.type, seller_entity_id: sellerEntityId },
      { type: 'restaurant', id: entityId },
      undefined
    );
    // 브랜드가 이 매장에 배포했지만 매장이 아직 담지 않은 상품도 함께 보인다 (2026-09-30 Irene A안
    //   「배포한 상품은 연결 없이 바로 주문 · 서비스 상품도」). 고르면 주문 생성 때 매장의 «카탈로그에서 담기» 를
    //   대신 실행한다 — ingredient_seller_product_id 는 null, link_brand_product_id 로 구분한다.
    if (req.sellerEntity.type === 'brand') {
      products.push(...await unlinkedBrandProductsFor(entityId, sellerEntityId, products));
      products.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    const delivery = await deliveryPreviewFor(
      { seller_type: req.sellerEntity.type, seller_entity_id: sellerEntityId },
      { entity_type: 'restaurant', entity_id: entityId }
    );
    res.json({ success: true, data: { products, delivery } });
  } catch (err) {
    console.error('GET /api/seller-orders/sellable-products error:', err);
    res.status(500).json({ success: false, message: 'Failed to load products' });
  }
});

// ============================================
// 2. GET /api/seller-orders/:id
// ============================================
router.get('/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const po = await PurchaseOrder.findByPk(id, {
      include: [
        { model: PurchaseOrderItem, as: 'items', include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'name', 'unit'] }] },
        { model: User, as: 'createdBy', attributes: ['id', 'username', 'full_name', 'email'] },
        { model: SupplierContract, as: 'contract', required: false }
      ]
    });
    if (!po) return res.status(404).json({ success: false, message: 'Order not found' });
    if (!checkSellerOwnership(po, req)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    // 발신 전(draft)·첫 승인 대기는 판매자에게 존재하지 않는 주문 — 이미 받은 주문의 승인 대기(hold)는 읽기 전용으로 보인다
    if (!isVisibleToSeller(po)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const obj = po.toJSON();
    obj.buyer = await resolveBuyerInfo(po);
    obj.seller_hold = sellerHoldOf(po);
    await attachShipmentState(obj);
    attachAutoReceiveAt(obj);
    await attachSellerProductInfo(obj);
    await attachSellerProductCategory(obj); // 상세 품목을 판매자 카테고리별로 묶어 보이게(2026-09-29 Irene)
    await attachPaymentMode(obj);
    try { await attachCorrectionState(obj); } catch (e) { console.error('[correct-state] attach failed:', e.message); }
    try { await require('../services/poReturnDeduction').attachReturnState(obj); } catch (e) { console.error('[return-state] attach failed:', e.message); }
    try { await attachShortClaim(obj); } catch (e) { console.error('[short-claim] attach failed:', e.message); }
    try { await poSplitLinks(obj); } catch (e) { console.error('[split-links] attach failed:', e.message); }
    try { await require('../utils/sellerStockPool').attachStockShortage(obj); } catch (e) { console.error('[stock-short] attach failed:', e.message); }
    res.json({ success: true, data: obj });
  } catch (err) {
    console.error('GET /api/seller-orders/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to load order' });
  }
});

// ============================================
// 3-1. POST /api/seller-orders/:id/complete — 서비스 전용 발주 «완료 처리»
//   배송이 없는 주문(컨설팅 시간 등)은 배송·도착·입고 단계를 건너뛰고 바로 끝난다(2026-09-13 · Irene).
//   상태는 새로 만들지 않고 기존 `received`(구매자 화면 «완료»)를 쓴다 — 목록·통계·배지가 그대로 동작한다.
//   ⛔ 물건이 한 줄이라도 섞이면 거부한다 — 그건 배송 있는 주문이다(utils/orderFulfillment 단일 판정).
// ============================================
router.post('/:id/complete', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const note = sanitizeString(String(req.body?.note || '').trim()).slice(0, 500) || 'Service completed';
    po = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)

      const { isServiceOnlyOrder } = require('../utils/orderFulfillment');
      if (!(await isServiceOnlyOrder(sequelize, locked.id, t))) {
        const e = new Error('This order contains physical items — ship it instead of completing it');
        e.code = 'NOT_SERVICE_ONLY';
        throw e;
      }
      if (!['submitted', 'confirmed'].includes(locked.status)) {
        const e = new Error(`Cannot complete in status '${locked.status}'`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      const tracking = appendTrackingEvent(locked, 'received', note, null, actorFields(req.user));
      await locked.update({ status: 'received', received_at: new Date(), tracking_info: tracking }, { transaction: t });
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');
    sellerNameOf(po).then((sellerName) => fireBuyerNotification(po, 'purchase_order', {
      subject: `Service completed: ${po.po_number}${sellerName ? ` · ${sellerName}` : ''}`,
      title: 'Service Completed',
      html: `<p style="color:#374151;font-size:16px;margin:0 0 16px;">Order <strong>${po.po_number}</strong> has been completed.</p>`,
      action: { state: 'fyi', key: 'no_action' }
    }));
    res.json({ success: true, data: po });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'NOT_SERVICE_ONLY') return res.status(400).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/seller-orders/:id/complete error:', err);
    res.status(500).json({ success: false, message: 'Failed to complete order' });
  }
});

// ============================================
// 3. POST /api/seller-orders/:id/confirm
// ============================================
router.post('/:id/confirm', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    po = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)
      if (locked.status !== 'submitted') {
        const e = new Error(`Cannot confirm order in status '${locked.status}'`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      const newTracking = appendTrackingEvent(locked, 'confirmed', null, null, actorFields(req.user));
      await locked.update({ status: 'confirmed', confirmed_at: new Date(), tracking_info: newTracking }, { transaction: t });
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');

    // 청구서 발행 시점이 «주문 확정 시» 인 매장이면 **커밋 뒤** 청구서를 낸다 (2026-09-29 soa §추가 판정).
    //   수령 경로와 같은 발행 함수 — 확정 때 낸 청구서는 수령 때 다시 생기지 않는다(멱등).
    try {
      const { invoiceOnConfirm, issueTradeInvoiceAfterCommit } = require('../services/purchaseOrderService');
      if (await invoiceOnConfirm(po)) issueTradeInvoiceAfterCommit(po, { when: 'confirmed' });
    } catch (e) {
      console.error('[seller-orders] invoice-on-confirm check failed:', po.po_number, e.message);
    }

    // Fire notification (non-blocking)
    setImmediate(async () => {
      try {
        const buyer = await resolveBuyerInfo(po);
        // Reuse "order received" template flavor — buyer-facing variant: tell buyer it's confirmed
        const sellerName = await sellerNameOf(po);
        const mail = {
          subject: `Order confirmed: ${po.po_number}${sellerName ? ` · ${sellerName}` : ''}`,
          action: { state: 'fyi', key: 'dispatch_update_follows' },
          html: buyerMail(
            'Purchase Order Confirmed',
            (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">Your purchase order <strong>${po.po_number}</strong> has been confirmed by the seller.</p>
             <p style="color:#6B7280;font-size:14px;margin:0 0 16px;line-height:1.6;">You will receive a shipping update once the order is dispatched.</p>
             <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
          ),
          text: `Your purchase order ${po.po_number} has been confirmed.`
        };
        await fireBuyerNotification(po, 'seller_order_received', mail);
      } catch (e) {
        console.error('[seller-orders] confirm notification error:', e.message);
      }
    });

    res.json({ success: true, data: po, message: 'Order confirmed' });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    console.error('POST /api/seller-orders/:id/confirm error:', err);
    res.status(500).json({ success: false, message: 'Failed to confirm order' });
  }
});

// 주문 줄의 결제 표시 방식 (2026-12-12 설계 §6-1) — 표시용. 판정 = 청구서 발행이 쓰는 resolvePaymentTerms 그대로.
//   'internal'(직영 · 결제 없음) · 'monthly'(월 정산서로 받음) · 'per_order'(건별 결제 — 지금 표시 그대로)
//   구매자별로 한 번만 읽는다. 실패해도 목록은 준다(기본 per_order).
async function attachPaymentMode(objs) {
  const list = (Array.isArray(objs) ? objs : [objs]).filter(Boolean);
  if (!list.length) return objs;
  const { resolvePaymentTerms } = require('../services/purchaseOrderService');
  const { isInternalSettlement } = require('../utils/paymentTerms');
  const memo = new Map();
  for (const o of list) {
    try {
      const key = [o.seller_type, o.seller_entity_id, o.entity_type, o.entity_id, o.contract_id || ''].join(':');
      if (!memo.has(key)) memo.set(key, resolvePaymentTerms(o));
      const terms = await memo.get(key);
      o.payment_mode = (isInternalSettlement(terms) || o.payment_method === 'internal') ? 'internal'
        : (terms && terms.invoice_cycle === 'monthly_soa') ? 'monthly'
          : 'per_order';
    } catch (e) {
      o.payment_mode = o.payment_method === 'internal' ? 'internal' : 'per_order';
    }
  }
  return objs;
}

// «배송 완료 · 확인해 주세요» 구매자 메일 — /ship(전량)·/deliver 가 같은 글을 쓴다(2026-12-12 설계 §3-1 · 복붙 금지)
//   extraHtml = 운송사·송장·도착 예정·나눠 보낸 품목 블록(/ship 에서만)
async function sendDeliveredMail(po, { extraHtml = '', byShip = false } = {}) {
  const { autoReceiveDeadlineOf, autoReceiveLabel } = require('../services/poAutoReceiveService');
  const autoAt = await autoReceiveLabel(po, autoReceiveDeadlineOf(po));
  const first = byShip
    ? `Your purchase order <strong>${po.po_number}</strong> has been delivered by the seller. Please confirm receipt once you have it.`
    : `Your purchase order <strong>${po.po_number}</strong> has been delivered.`;
  const html = buyerMail(
    'Order Delivered',
    (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">${first}</p>
     ${extraHtml}
     <p style="color:#6B7280;font-size:14px;margin:0 0 16px;">Please confirm receipt in your system.${autoAt ? ` If not confirmed by <strong>${autoAt}</strong>, the order will be completed automatically and the stock added.` : ''}</p>
     <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">Confirm Receipt</a></div>`
  );
  await fireBuyerNotification(po, 'seller_order_received', {
    subject: `Delivered: ${po.po_number} · confirm receipt`,
    action: { state: 'action', key: 'confirm_receipt_now' },
    html,
    text: byShip
      ? `Your purchase order ${po.po_number} has been delivered by the seller. Please confirm receipt once you have it.`
      : `Your purchase order ${po.po_number} has been delivered. Please confirm receipt.`
  });
}

// ============================================
// 4. POST /api/seller-orders/:id/ship
// ============================================
router.post('/:id/ship', async (req, res) => {
  let po, newTracking;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    // Sanitize tracking_info before transaction (no DB I/O)
    const raw = req.body?.tracking_info;
    let trackingPatch = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'events') continue; // server-managed only
        if (typeof v === 'string') trackingPatch[k] = sanitizeString(v).slice(0, 500);
        else if (typeof v === 'number' || typeof v === 'boolean') trackingPatch[k] = v;
      }
    }

    // 품목별 발송 (2026-10-08 Fable 판정 · Irene «배송했다 안했다 개별표시») — 선택 `item_ids`.
    //   없으면 미발송 줄 전부 = 예전 «한 번에 전부» 와 같다(기존 호출·health-check 하위 호환).
    let requestedIds = null;
    if (req.body && req.body.item_ids != null) {
      if (!Array.isArray(req.body.item_ids)) {
        return res.status(400).json({ success: false, message: 'item_ids must be an array' });
      }
      requestedIds = [...new Set(req.body.item_ids.map(v => parseInt(v, 10)))];
      if (requestedIds.some(v => !Number.isFinite(v))) {
        return res.status(400).json({ success: false, message: 'item_ids must be numbers' });
      }
    }

    // 일부 배송 — 남은 몫을 이어진 주문으로 떼거나(later) 이유를 적고 뺀다(drop) (2026-12-25 · services/poSplit)
    const poSplit = require('../services/poSplit');
    let splitReq = null, splitRootId = null;
    if (req.body && req.body.split != null) {
      if (requestedIds) return res.status(400).json({ success: false, code: 'BAD_SPLIT', message: 'split and item_ids cannot be combined' });
      splitReq = poSplit.parseSplitBody(req.body.split, sanitizeString);
      splitRootId = await poSplit.splitRootIdOf(id);
    }

    const result = await sequelize.transaction(async (t) => {
      if (splitRootId) await PurchaseOrder.findByPk(splitRootId, { lock: t.LOCK.UPDATE, transaction: t, paranoid: false });   // 잠금 순서 뿌리 → 이어진 주문
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)
      // 떼어 낸 뒤 이 주문엔 보내는 것만 남는다 → 아래는 «남은 줄 전부 보냄» 그대로(재고는 줄어든 줄 수량으로 빠진다)
      const split = splitReq ? await poSplit.splitRemainderInTx(locked, splitReq, { user: req.user, rootId: splitRootId }, t) : null;
      // 2026-09-01(Q6): 출고 기준은 상태가 아니라 **`shipped_at` 1회**다.
      //   운영 실측: 수령된 발주 8건이 전부 판매자 출고 없이 수령됐다(구매자가 먼저 받는 게
      //   예외가 아니라 유일한 경로였다). 차감이 'confirmed' 에서만 열려 있어서
      //   **판매자 재고가 한 번도 안 빠졌다.** 이제 어느 상태에서든 한 번은 출고할 수 있고,
      //   두 번째부터는 409 로 막는다(이중 차감 방지 = 이 가드가 유일한 방어선).
      //   2026-10-08: «한 번» 의 단위가 주문 → **줄**로 바뀌었다. 한 줄은 한 번만 보낸다(줄 shipped_at).
      //   이 PO 행 잠금이 그대로 동시 발송의 방어선이다 — 둘째 요청은 잠금 뒤 «미발송 줄» 을 다시 센다.
      const NOT_SHIPPABLE = ['draft', 'pending_approval', 'submitted', 'cancelled', 'rejected'];
      const allLines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, order: [['id', 'ASC']], transaction: t });
      const { serviceLineIdsOf } = require('../utils/orderFulfillment');
      const serviceIds = await serviceLineIdsOf(sequelize, locked.id, t);
      const goodsLines = allLines.filter(it => !serviceIds.has(Number(it.id)));
      // 레거시 가드: 헤더엔 출고 기록이 있는데 줄 표시가 하나도 없다 = 백필 전 옛 전량 출고 → 다시 못 보낸다
      if (locked.shipped_at && !allLines.some(it => it.shipped_at)) {
        const e = new Error('Already shipped');
        e.code = 'ALREADY_SHIPPED';
        throw e;
      }
      const unshippedLines = goodsLines.filter(it => !it.shipped_at);
      if (unshippedLines.length === 0) {
        const e = new Error('Already shipped');
        e.code = 'ALREADY_SHIPPED';
        throw e;
      }
      if (NOT_SHIPPABLE.includes(locked.status)) {
        const e = new Error(`Cannot ship order in status '${locked.status}'`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      let shipLines = unshippedLines;
      if (requestedIds) {
        const ownIds = new Set(allLines.map(it => Number(it.id)));
        if (requestedIds.some(v => !ownIds.has(v))) {
          const e = new Error('Unknown item for this order');
          e.code = 'BAD_ITEM';
          throw e;
        }
        // 이미 보낸 줄·서비스 줄은 조용히 뺀다
        const want = new Set(requestedIds);
        shipLines = unshippedLines.filter(it => want.has(Number(it.id)));
        if (shipLines.length === 0) {
          const e = new Error('Nothing to ship — the selected items were already dispatched');
          e.code = 'NOTHING_TO_SHIP';
          throw e;
        }
      }
      const shipSet = new Set(shipLines.map(it => Number(it.id)));
      const fullyShipped = shipLines.length === unshippedLines.length;
      const unshippedAfter = unshippedLines.length - shipLines.length;
      const shipmentNo = (Array.isArray(locked.tracking_info?.events)
        ? locked.tracking_info.events.filter(ev => ev && ev.status === 'shipped').length : 0) + 1;
      const now = new Date();

      // Resolve carrier name + tracking_url from catalog (Sprint 5)
      const merged = await decorateCarrier({ ...(locked.tracking_info || {}), ...trackingPatch });
      const partOf = fullyShipped && shipmentNo === 1 ? '' : ` (${shipLines.length} of ${goodsLines.length} items)`;
      const carrierNote = (merged.carrier_name
        ? `Out for delivery via ${merged.carrier_name}${merged.tracking_number ? ' (' + merged.tracking_number + ')' : ''}`
        : 'Order out for delivery') + partOf;
      // 이번 발송 건의 품목·운송 정보는 **이벤트 안**에 남긴다(발송마다 따로). 최상위 carrier 는 최근 발송 값.
      const tracking = appendTrackingEvent({ tracking_info: merged }, 'shipped', carrierNote, undefined, {
        ...actorFields(req.user),
        shipment_no: shipmentNo,
        items: shipLines.map(it => ({ item_id: it.id, description: it.description || null, quantity: parseFloat(it.quantity_ordered) || 0, unit: it.unit || null })),
        carrier_code: merged.carrier_code || null,
        carrier_name: merged.carrier_name || null,
        tracking_number: merged.tracking_number || null,
        tracking_url: merged.tracking_url || null,
        estimated_arrival: merged.estimated_arrival || merged.est_arrival || null,
        partial: !fullyShipped
      });

      // 한 번에 배송완료 (2026-12-12 Fable 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §3-1 ·
      //   Irene «우린 배송완료. 고객이 확인완료야») — 이번 발송으로 미발송 줄이 0 이 되면 곧바로 «고객 확인 대기»(delivered).
      //   shipped = 판매자 할 일이 남은 주문(일부 발송 · 옛 «배송 시작» 주문)만. 수령 이후 상태는 뒤로 돌리지 않는다.
      const becomesDelivered = unshippedAfter === 0 && ['confirmed', 'shipped'].includes(locked.status);
      const finalTracking = becomesDelivered
        ? appendTrackingEvent({ tracking_info: tracking }, 'delivered', 'Order delivered to buyer', null, actorFields(req.user))
        : tracking;
      await locked.update({
        // 이미 받은 발주를 뒤로 돌리지 않는다 — 수령 이후 상태면 그대로 두고 출고 시각만 남긴다
        ...(becomesDelivered ? { status: 'delivered' } : (locked.status === 'confirmed' ? { status: 'shipped' } : {})),
        // 헤더 shipped_at = **첫 발송** 시각(출고 유무·시작으로 읽는 곳들: foodCostReport · poNotifications · 화면 배지)
        ...(locked.shipped_at ? {} : { shipped_at: now }),
        tracking_info: finalTracking
      }, { transaction: t });
      await PurchaseOrderItem.update({ shipped_at: now },
        { where: { id: [...shipSet], purchase_order_id: locked.id }, transaction: t });
      // 주문 준비 보드(2026-11-05) — 보낸 줄은 준비된 줄이다. «준비함» 을 안 누르고 바로 보냈으면 같이 채운다.
      await PurchaseOrderItem.update({ prepared_at: now },
        { where: { id: [...shipSet], purchase_order_id: locked.id, prepared_at: null }, transaction: t });

      // Sprint 6: Decrement supplier stock + record inventory transaction — IN SAME TRANSACTION.
      // Only for seller_type='supplier'. Failure here rolls back the ship.
      if (locked.seller_type === 'supplier' && locked.seller_entity_id) {
        const items = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, transaction: t });
        for (const it of items) {
          if (!shipSet.has(Number(it.id))) continue;   // 이번 발송에 고른 줄만 (2026-10-08)
          let mapping = null;
          if (it.ingredient_seller_product_id) {
            mapping = await IngredientSellerProduct.findByPk(it.ingredient_seller_product_id, { transaction: t });
          }
          if (!mapping || !mapping.seller_product_id) continue;
          const sp = await SupplierProduct.findByPk(mapping.seller_product_id, { lock: t.LOCK.UPDATE, transaction: t });
          if (!sp) continue;
          // 주문제작·서비스는 재고를 세지 않는다 — 깎지 않는다(브랜드 분기와 같은 규칙 · docs/TRADE_STRUCTURE.md §2-4·§2-6)
          if (sp.product_kind && sp.product_kind !== 'stock') continue;
          const oldStock = parseFloat(sp.current_stock) || 0;
          const delta = -1 * (parseFloat(it.quantity_ordered) || 0);
          const newStockS = Math.round((oldStock + delta) * 100) / 100;
          await sp.update({ current_stock: newStockS }, { transaction: t });
          await SupplierInventoryTransaction.create({
            supplier_company_id: locked.seller_entity_id,
            supplier_product_id: sp.id,
            transaction_type: 'po_shipped',
            quantity_change: delta,
            unit: sp.unit || null,
            stock_after: newStockS,
            reference_type: 'purchase_order',
            reference_id: locked.id,
            unit_cost: parseFloat(it.unit_price) || null,
            notes: `Shipped on PO ${locked.po_number}`,
            created_by: req.user?.id || null
          }, { transaction: t });
        }
      }
      // BG (브랜드 판매자) 출고 — BrandProduct 레시피(BOM)로 ProductIngredient 차감 (RA 주문차감 미러).
      // 같은 트랜잭션. 레시피 없으면 차감 없음(RA 동일). supplier 분기와 별개·격리.
      if (locked.seller_type === 'brand' && locked.seller_entity_id) {
        const { BrandProduct, ProductRecipeIngredient, ProductIngredient, InventoryTransaction } = require('../models');
        const bItems = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, transaction: t });
        for (const it of bItems) {
          if (!shipSet.has(Number(it.id))) continue;   // 이번 발송에 고른 줄만 (2026-10-08)
          if (!it.ingredient_seller_product_id) continue;
          const mapping = await IngredientSellerProduct.findByPk(it.ingredient_seller_product_id, { transaction: t });
          if (!mapping || !mapping.seller_product_id) continue;
          const bp = await BrandProduct.findByPk(mapping.seller_product_id, { transaction: t });
          if (!bp) continue;

          // ── 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) ─────────────
          // 프로덕트 = 재고아이템: 차감 = 주문 수량 × 상품 규격(1 주문단위에 든 재고아이템 취급단위 양).
          //   «500 g/pack» 3 pack → −1500 g. 구매자 입고 환산과 같은 규칙(sellerLinkConversion) — 2026-10-22 Fable 판정.
          //   단위가 안 맞으면(개수↔g 등) 출고는 막지 않고 1 로 빼며 장부에 [unit_mismatch] 를 남긴다.
          // 우선순위는 레시피 > 다이렉트 > 프로덕트 자체 재고. 레시피 분기와 같은 방식으로
          // ProductIngredient 를 깎는다 — 새 차감 경로를 만들지 않는다.
          if (!bp.product_recipe_id && bp.product_ingredient_id) {
            const soldQtyD = parseFloat(it.quantity_ordered) || 0;
            if (soldQtyD > 0) {
              const pIngD = await ProductIngredient.findByPk(bp.product_ingredient_id, { lock: t.LOCK.UPDATE, transaction: t });
              if (pIngD) {
                const { directDeductConversion } = require('../services/sellerLinkConversion');
                const { conv, compatible } = directDeductConversion({ stock: pIngD, sellerProduct: bp });
                const takeD = Math.round(soldQtyD * conv * 10000) / 10000;
                // 재고 + 장부(금액 = 그 순간 재고아이템 원가) — services/stockLedger 단일 함수
                await stockLedger.record({
                  target: { kind: 'product_ingredient', row: pIngD }, entity: { type: 'brand', id: locked.seller_entity_id }, type: 'order_deduct', delta: -takeD,
                  refs: { purchase_order_id: locked.id },
                  notes: `Sold on PO ${locked.po_number} (${bp.name})` + (compatible ? '' : ` [unit_mismatch ${bp.unit}↔${pIngD.unit}]`),
                  userId: req.user?.id || null, transaction: t,
                });
              }
            }
            continue;
          }

          if (!bp.product_recipe_id) {
            // ── 레시피 없는 프로덕트는 **그 상품 자체가 재고 단위** ─────────────
            // 매장이 메뉴를 팔 때와 같은 규칙(2026-08-22 확정 모델). 그대로 파는 물건은
            // BOM 이 있을 수 없는데, 예전에는 여기서 그냥 건너뛰어 팔려도 재고가 안 줄었다.
            // 2026-09-01: `track_stock` 게이트 제거 — 항상 깎는다(매장 판매 차감과 같은 규칙).
            //   스위치가 꺼져 있으면 팔려도 조용히 안 깎였다.
            // 재고를 세지 않는 종류(주문제작·서비스)는 깎지 않는다(2026-09-13 · Irene).
            //   그냥 두면 0 에서 빼려다 실패해 «stock_shortfall» 문구만 이력에 쌓인다.
            //   반품 환원에는 이 «상품 자체 재고» 분기가 아예 없으므로, 여기만 건너뛰어도 짝이 맞는다.
            //   ⛔ `track_stock` 은 게이트로 쓰지 않는다 — 2026-09-01(Q5)에 일부러 뺀 스위치다.
            if (bp.product_kind && bp.product_kind !== 'stock') continue;
            const soldQtyDirect = parseFloat(it.quantity_ordered) || 0;
            if (soldQtyDirect <= 0) continue;
            const curBp = parseFloat(bp.current_stock) || 0;
            const takeBp = Math.min(soldQtyDirect, curBp);      // 음수 재고 금지
            const shortBp = Math.round((soldQtyDirect - takeBp) * 10000) / 10000;
            // 0 에서 0 을 빼는 원장 줄은 남기지 않는다(재고 이력이 빈 줄로 덮이지 않게 — stockLedger 가 변화 0 이면 안 남김)
            if (takeBp > 0) {
              await stockLedger.record({
                target: { kind: 'brand_product', row: bp }, entity: { type: 'brand', id: locked.seller_entity_id }, type: 'order_deduct', delta: -takeBp,
                unit: require('../utils/poLineSpec').selfStockUnit(bp, 'ea'),   // 자체 재고 = 주문 단위로 센다(§5-12 A)
                refs: { purchase_order_id: locked.id },
                notes: `Sold on PO ${locked.po_number} (${bp.name})`
                  + (shortBp > 0 ? ` [stock_shortfall ${shortBp}]` : ''),
                userId: req.user?.id || null, transaction: t,
              });
            }
            continue;
          }
          const recipeIngs = await ProductRecipeIngredient.findAll({ where: { recipe_id: bp.product_recipe_id }, transaction: t });
          const soldQty = parseFloat(it.quantity_ordered) || 0;
          for (const ri of recipeIngs) {
            const pIng = await ProductIngredient.findByPk(ri.ingredient_id, { lock: t.LOCK.UPDATE, transaction: t });
            if (!pIng) continue;
            const useQty = Math.round((parseFloat(ri.quantity) || 0) * soldQty * 10000) / 10000;
            if (useQty <= 0) continue;
            // 2026-09-01: 스위치 제거, 항상 추적 — 재고 + 장부 (services/stockLedger 단일 함수)
            await stockLedger.record({
              target: { kind: 'product_ingredient', row: pIng }, entity: { type: 'brand', id: locked.seller_entity_id }, type: 'order_deduct', delta: -useQty,
              refs: { purchase_order_id: locked.id }, notes: `Sold on PO ${locked.po_number} (${bp.name})`,
              userId: req.user?.id || null, transaction: t,
            });
          }
        }
      }

      // FG (푸드코트 판매자) 출고 — FoodcourtProduct.current_stock 직접 차감.
      // FG 는 BOM 이 없다(상품 자체가 재고) — BG 처럼 레시피를 거치지 않는다.
      // ⚠ 예전엔 이 분기가 **아예 없어서** 출고해도 재고가 안 줄었다. 그런데 반품 승인은
      //   FoodcourtProduct 를 늘렸다 → 깎은 적 없는 재고를 환원 = **FG 재고 인플레이션**
      //   (반대 방향 비대칭 — Fable 2026-07-13 적발). 이제 ship(−q) ↔ 반품(+q) 이 대칭이다.
      if (locked.seller_type === 'foodcourt' && locked.seller_entity_id) {
        const { FoodcourtProduct, InventoryTransaction } = require('../models');
        const fItems = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, transaction: t });
        for (const it of fItems) {
          if (!shipSet.has(Number(it.id))) continue;   // 이번 발송에 고른 줄만 (2026-10-08)
          if (!it.ingredient_seller_product_id) continue;
          const mapping = await IngredientSellerProduct.findByPk(it.ingredient_seller_product_id, { transaction: t });
          if (!mapping || !mapping.seller_product_id) continue;
          const fp = await FoodcourtProduct.findByPk(mapping.seller_product_id, { lock: t.LOCK.UPDATE, transaction: t });
          if (!fp) continue;
          const qty = parseFloat(it.quantity_ordered) || 0;
          if (qty <= 0) continue;
          // 음수 허용 = supplier 분기와 동일(과판매 가시화). 장부 대상 = 푸드코트 상품 자체
          //   (예전엔 ingredient_id 에 **구매자 재료 id** 를 적어 구매자 재료 장부에 판매자 출고가 섞였다).
          await stockLedger.record({
            target: { kind: 'foodcourt_product', row: fp }, entity: { type: 'foodcourt', id: locked.seller_entity_id },
            type: 'order_deduct', delta: -qty,
            unit: fp.unit || it.unit || 'unit',     // InventoryTransaction.unit 은 NOT NULL
            refs: { purchase_order_id: locked.id }, notes: `Sold on PO ${locked.po_number} (${fp.name})`,
            userId: req.user?.id || null, transaction: t,
          });
        }
      }

      return { po: locked, newTracking: finalTracking, shipIds: [...shipSet], fullyShipped, unshippedAfter, becomesDelivered, split };
    });
    po = result.po;
    newTracking = result.newTracking;
    const { shipIds, fullyShipped, unshippedAfter, becomesDelivered, split } = result;
    emitPoEvent(req, po, 'seller-order-updated');
    // 배송완료 = 청구서 발행 시점(/deliver 와 같은 한 줄 · 멱등 — 확정 때 낸 청구서와 겹치지 않는다)
    let rootInvoiced = Promise.resolve();
    if (becomesDelivered) {
      const { issueTradeInvoiceAfterCommit } = require('../services/purchaseOrderService');
      rootInvoiced = issueTradeInvoiceAfterCommit(po, { when: 'delivered' });
    }
    if (split) {
      await require('../services/tradeInvoiceRewrite').followRewriteToSoa(split.invoice, split.invOut, req.user, 'seller-split');
      // 이어진 주문도 «확정 때 발행» 매장이면 지금 낸다 — 아니면 자기 배송완료 때(판정·발행 함수는 /confirm 과 같다)
      if (split.child) {
        try {
          const { invoiceOnConfirm, issueTradeInvoiceAfterCommit } = require('../services/purchaseOrderService');
          if (await invoiceOnConfirm(split.child)) rootInvoiced.then(() => issueTradeInvoiceAfterCommit(split.child, { when: 'confirmed' }));   // 동시에 내면 번호가 겹친다
        } catch (e) { console.error('[seller-split] child invoice failed:', e.message); }
      }
    }

    setImmediate(async () => {
      try {
        const ti = newTracking || {};
        const carrierLine = ti.carrier_name || ti.carrier;
        const carrier = carrierLine ? `<p style="color:#374151;font-size:14px;margin:0 0 8px;"><strong>Carrier:</strong> ${carrierLine}</p>` : '';
        const trackingNo = ti.tracking_number ? `<p style="color:#374151;font-size:14px;margin:0 0 8px;"><strong>Tracking #:</strong> ${ti.tracking_number}</p>` : '';
        const eta = (ti.estimated_arrival || ti.est_arrival) ? `<p style="color:#374151;font-size:14px;margin:0 0 8px;"><strong>Estimated Arrival:</strong> ${ti.estimated_arrival || ti.est_arrival}</p>` : '';
        // 품목별 발송 (2026-10-08) — 나눠 보낸 경우에만 «이번 발송 / 아직 안 보낸 것» 을 적는다. 한 번에 전부면 예전 본문 그대로.
        let splitHtml = '';
        const isSplit = !fullyShipped || (Array.isArray(ti.events) && ti.events.filter(ev => ev && ev.status === 'shipped').length > 1);
        if (isSplit || split) {
          const { loadPoEmailItems } = require('../utils/poEmailItems');
          const lines = await loadPoEmailItems(po.id);
          const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
          const nowIds = new Set(shipIds.map(Number));
          const li = (arr) => arr.map(l => `<li>${esc(l.name)} — ${esc(l.qty_text || l.quantity_ordered)}</li>`).join('');
          const sentNow = lines.filter(l => nowIds.has(Number(l.id)));
          const svc = await require('../utils/orderFulfillment').serviceLineIdsOf(sequelize, po.id);
          const notYet = lines.filter(l => !l.shipped_at && !nowIds.has(Number(l.id)) && !svc.has(Number(l.id)));
          splitHtml = `<p style="color:#374151;font-size:14px;margin:12px 0 4px;"><strong>In this shipment:</strong></p><ul style="color:#374151;font-size:14px;margin:0 0 8px;">${li(sentNow)}</ul>`
            + (notYet.length ? `<p style="color:#B45309;font-size:14px;margin:12px 0 4px;"><strong>Not yet dispatched (${notYet.length}):</strong></p><ul style="color:#374151;font-size:14px;margin:0 0 8px;">${li(notYet)}</ul>` : '');
          if (split && split.child) {
            const rest = await loadPoEmailItems(split.child.id);
            const when = split.expectedDate
              ? new Date(`${split.expectedDate}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })
              : 'date to be confirmed';
            splitHtml += `<p style="color:#B45309;font-size:14px;margin:12px 0 4px;"><strong>Remaining items continue on ${esc(split.child.po_number)} · expected ${when}:</strong></p><ul style="color:#374151;font-size:14px;margin:0 0 8px;">${li(rest)}</ul>`;
          } else if (split) {
            const gone = split.changes.map(c => `<li>${esc(c.before.name || '-')} — ${Math.round((c.before.quantity - (c.after ? c.after.quantity : 0)) * 100) / 100} ${esc(c.before.unit || '')}</li>`).join('');
            splitHtml += `<p style="color:#B45309;font-size:14px;margin:12px 0 4px;"><strong>Not supplied — ${esc(split.reason)}:</strong></p><ul style="color:#374151;font-size:14px;margin:0 0 8px;">${gone}</ul>`;
          }
        }
        // 전부 보냈으면 «배송 완료 · 확인해 주세요» 한 통만(운송 정보·나눠 보낸 품목 블록을 본문에 끼움)
        if (becomesDelivered) {
          await sendDeliveredMail(po, { extraHtml: `${carrier}${trackingNo}${eta}${splitHtml}`, byShip: true });
          return;
        }
        const html = buyerMail(
          'Order Out for Delivery',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">Your purchase order <strong>${po.po_number}</strong> is out for delivery.</p>
           ${carrier}${trackingNo}${eta}${splitHtml}
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">Track Order</a></div>`
        );
        const mail = {
          subject: `Arriving: ${po.po_number} · confirm receipt on delivery`,
          action: { state: 'action', key: 'confirm_receipt' },
          html,
          text: `Your purchase order ${po.po_number} is out for delivery.${ti.tracking_number ? ' Tracking: ' + ti.tracking_number : ''}`
        };
        await fireBuyerNotification(po, 'seller_order_received', mail);
      } catch (e) {
        console.error('[seller-orders] ship notification error:', e.message);
      }
    });

    res.json({
      success: true,
      data: {
        ...po.toJSON(), fully_shipped: fullyShipped, unshipped_count: unshippedAfter,
        ...(split ? { split: { remainder: split.remainder, child: split.child ? { id: split.child.id, po_number: split.child.po_number } : null } } : {})
      },
      message: becomesDelivered ? 'Order marked delivered' : (fullyShipped ? 'Order out for delivery' : 'Selected items out for delivery')
    });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'ALREADY_SHIPPED') return res.status(409).json({ success: false, message: err.message, code: err.code });
    if (err.code === 'BAD_STATUS' || err.code === 'BAD_ITEM' || err.code === 'NOTHING_TO_SHIP') {
      return res.status(400).json({ success: false, message: err.message, code: err.code });
    }
    if (err.http) return res.status(err.http).json({ success: false, message: err.message, code: err.code });   // services/poSplit
    console.error('POST /api/seller-orders/:id/ship error:', err);
    res.status(500).json({ success: false, message: 'Failed to ship order' });
  }
});

// ============================================
// 4-1. POST /api/seller-orders/:id/prepare — 주문 준비 보드: 품목 «준비함» / «준비 취소»
//   (2026-11-05 Fable 판정 .claude/fable-verdict-20261105-bg-order-kds.md Ⅱ-2 · Irene «항목별로 준비했다 배송하면 된다»)
//   body { item_ids: number[], prepared?: boolean(기본 true) }
//   - 확인된 주문부터(새 주문은 먼저 «확인») · 보낸 줄은 못 바꿈(준비 취소도 불가) · 서비스 줄은 조용히 뺌
//   - 재고·금액·운송 기록 무접촉 · 추적 이력 안 남김(준비는 내부 작업 — 이력은 발송부터)
// ============================================
router.post('/:id/prepare', async (req, res) => {
  let po, out;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const rawIds = req.body?.item_ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ success: false, code: 'BAD_ITEM', message: 'item_ids must be a non-empty array' });
    }
    const wantIds = [...new Set(rawIds.map(v => parseInt(v, 10)))];
    if (wantIds.some(v => !Number.isFinite(v))) {
      return res.status(400).json({ success: false, code: 'BAD_ITEM', message: 'item_ids must be numbers' });
    }
    const prepared = req.body?.prepared === undefined ? true : req.body.prepared === true;

    out = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)
      const NOT_PREPARABLE = ['draft', 'pending_approval', 'submitted', 'cancelled', 'rejected'];
      if (NOT_PREPARABLE.includes(locked.status)) {
        const e = new Error(locked.status === 'submitted' ? 'Confirm the order first' : `Cannot prepare order in status '${locked.status}'`);
        e.code = 'BAD_STATUS'; throw e;
      }
      const allLines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, order: [['id', 'ASC']], transaction: t });
      const ownIds = new Set(allLines.map(it => Number(it.id)));
      if (wantIds.some(v => !ownIds.has(v))) {
        const e = new Error('Unknown item for this order'); e.code = 'BAD_ITEM'; throw e;
      }
      const { serviceLineIdsOf } = require('../utils/orderFulfillment');
      const serviceIds = await serviceLineIdsOf(sequelize, locked.id, t);
      // 백필 전 옛 전량 출고(헤더만 기록) = 전부 보낸 주문
      const legacyAllShipped = !!locked.shipped_at && !allLines.some(it => it.shipped_at);
      const want = new Set(wantIds);
      const target = allLines.filter(it => want.has(Number(it.id)) && !serviceIds.has(Number(it.id)));
      if (target.some(it => it.shipped_at) || (legacyAllShipped && target.length > 0)) {
        const e = new Error('This item was already dispatched'); e.code = 'ALREADY_SHIPPED_LINE'; throw e;
      }
      const now = new Date();
      if (target.length > 0) {
        await PurchaseOrderItem.update({ prepared_at: prepared ? now : null },
          { where: { id: target.map(it => it.id), purchase_order_id: locked.id }, transaction: t });
      }
      const fresh = await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, order: [['id', 'ASC']], transaction: t });
      const unprepared = legacyAllShipped ? 0
        : fresh.filter(it => !serviceIds.has(Number(it.id)) && !it.shipped_at && !it.prepared_at).length;
      po = locked;
      return { id: locked.id, unprepared_count: unprepared, items: fresh.map(it => ({ id: it.id, prepared_at: it.prepared_at })) };
    });

    emitPoEvent(req, po, 'seller-order-updated');
    res.json({ success: true, data: out });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'BAD_STATUS') return res.status(409).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_ITEM' || err.code === 'ALREADY_SHIPPED_LINE') {
      return res.status(400).json({ success: false, code: err.code, message: err.message });
    }
    console.error('POST /api/seller-orders/:id/prepare error:', err);
    res.status(500).json({ success: false, message: 'Failed to update preparation' });
  }
});

// ============================================
// 5. POST /api/seller-orders/:id/reject
// ============================================
router.post('/:id/reject', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const reason = sanitizeString(String(req.body?.reason || '').trim());
    if (!reason) {
      return res.status(400).json({ success: false, message: 'Reason is required' });
    }
    po = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)
      if (locked.status !== 'submitted') {
        const e = new Error(`Cannot reject order in status '${locked.status}'`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      const tracking = appendTrackingEvent(locked, 'cancelled', `Rejected by seller: ${reason.slice(0, 200)}`, null, actorFields(req.user));
      await locked.update({
        status: 'cancelled',
        cancelled_at: new Date(),
        cancelled_reason: reason.slice(0, 1000),
        tracking_info: tracking
      }, { transaction: t });
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const html = buyerMail(
          'Purchase Order Rejected',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">Your purchase order <strong>${po.po_number}</strong> has been rejected by the seller.</p>
           <div style="background:#FEF2F2;border-left:4px solid #DC2626;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
             <p style="color:#991B1B;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
             <p style="color:#374151;font-size:14px;margin:0;">${reason.slice(0, 600)}</p>
           </div>
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
        );
        const sellerName = await sellerNameOf(po);
        const mail = {
          subject: `Rejected: ${po.po_number}${sellerName ? ` · ${sellerName}` : ''}`,
          action: { state: 'result', tone: 'bad', key: 'review_reason_reorder' },
          html,
          text: `Your purchase order ${po.po_number} was rejected. Reason: ${reason}`
        };
        await fireBuyerNotification(po, 'seller_order_received', mail);
      } catch (e) {
        console.error('[seller-orders] reject notification error:', e.message);
      }
    });

    res.json({ success: true, data: po, message: 'Order rejected' });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    console.error('POST /api/seller-orders/:id/reject error:', err);
    res.status(500).json({ success: false, message: 'Failed to reject order' });
  }
});

// ============================================
// Sprint 6 — POST /api/seller-orders/:id/deliver
// shipped → delivered (seller 능동 알림)
// ============================================
router.post('/:id/deliver', async (req, res) => {
  let po;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const note = sanitizeString(String(req.body?.note || '').trim()).slice(0, 500) || 'Order delivered to buyer';
    po = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(locked, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409 (utils/sellerVisibility)
      if (locked.status !== 'shipped') {
        const e = new Error(`Cannot mark delivered in status '${locked.status}'`);
        e.code = 'BAD_STATUS';
        throw e;
      }
      // 품목별 발송 (2026-10-08) — 일부만 보낸 주문은 «배송 완료» 로 못 둔다(메일이 «다 왔다» 로 읽힌다)
      const state = await attachShipmentState({
        id: locked.id, shipped_at: locked.shipped_at,
        items: (await PurchaseOrderItem.findAll({ where: { purchase_order_id: locked.id }, transaction: t })).map(r => r.toJSON())
      });
      if (state.unshipped_count > 0) {
        const e = new Error('Some items have not been dispatched yet');
        e.code = 'NOT_FULLY_SHIPPED';
        throw e;
      }
      const tracking = appendTrackingEvent(locked, 'delivered', note, null, actorFields(req.user));
      await locked.update({ status: 'delivered', tracking_info: tracking }, { transaction: t });
      return locked;
    });
    emitPoEvent(req, po, 'seller-order-updated');
    // 배송 완료 = 청구서 발행 시점 (2026-10-30 Fable 설계 po-auto-complete §2-1) — 멱등이라 확정 때·수령 때와 겹쳐도 1장
    const { issueTradeInvoiceAfterCommit } = require('../services/purchaseOrderService');
    issueTradeInvoiceAfterCommit(po, { when: 'delivered' });

    setImmediate(async () => {
      try { await sendDeliveredMail(po); } catch (e) { console.error('[seller-orders] deliver notification error:', e.message); }
    });

    res.json({ success: true, data: po, message: 'Order marked delivered' });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'NOT_FULLY_SHIPPED') return res.status(400).json({ success: false, code: err.code, message: err.message });
    if (err.code === 'BAD_STATUS') return res.status(400).json({ success: false, message: err.message });
    console.error('POST /api/seller-orders/:id/deliver error:', err);
    res.status(500).json({ success: false, message: 'Failed to mark delivered' });
  }
});

// ============================================
// Sprint 6 — PUT /api/seller-orders/:id/tracking
// Update carrier/tracking after ship (status='shipped' or 'delivered')
// ============================================
router.put('/:id/tracking', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const po = await PurchaseOrder.findByPk(id);
    if (!po) return res.status(404).json({ success: false, message: 'Order not found' });
    if (!checkSellerOwnership(po, req)) return res.status(404).json({ success: false, message: 'Order not found' });
    { const blk = sellerBlockError(po); if (blk) return sendSellerBlock(res, blk); }
    if (!['shipped', 'delivered'].includes(po.status)) {
      return res.status(400).json({ success: false, message: `Tracking can only be updated when status is shipped or delivered (current: ${po.status})` });
    }

    const raw = req.body?.tracking_info;
    if (!raw || typeof raw !== 'object') {
      return res.status(400).json({ success: false, message: 'tracking_info is required' });
    }

    let trackingPatch = { ...(po.tracking_info || {}) };
    for (const [k, v] of Object.entries(raw)) {
      if (k === 'events') continue; // server-managed
      if (typeof v === 'string') trackingPatch[k] = sanitizeString(v).slice(0, 500);
      else if (typeof v === 'number' || typeof v === 'boolean') trackingPatch[k] = v;
      else if (v == null) delete trackingPatch[k];
    }
    // Re-derive carrier_name + tracking_url from catalog if carrier_code changed
    trackingPatch = await decorateCarrier(trackingPatch);
    // Append a tracking_updated event to history
    const eventNote = trackingPatch.carrier_name
      ? `Tracking updated: ${trackingPatch.carrier_name}${trackingPatch.tracking_number ? ' (' + trackingPatch.tracking_number + ')' : ''}`
      : 'Tracking updated';
    const newTracking = appendTrackingEvent({ tracking_info: trackingPatch }, po.status, eventNote, null, actorFields(req.user));

    await po.update({ tracking_info: newTracking });
    emitPoEvent(req, po, 'seller-order-updated');
    res.json({ success: true, data: po, message: 'Tracking updated' });
  } catch (err) {
    console.error('PUT /api/seller-orders/:id/tracking error:', err);
    res.status(500).json({ success: false, message: 'Failed to update tracking' });
  }
});

// ============================================
// 10. GET /api/seller-orders/:id/amendable-products
// 11. POST /api/seller-orders/:id/amend   (Fable 판정 2026-09-24)
// ============================================
// 판매자가 받은 주문의 품목을 고친다. 원칙은 utils/poAmend.js 머리글 참조 —
// 총액을 **늘릴 때는 확인(confirm_increase)** 을 받고, 오너 승인 매장이면 승인을 다시 받는다(2026-10-15).
// 이유는 선택, 변경 내역(diff)은 서버가 항상 만든다.
const {
  AMENDABLE_STATUSES, buyerEntityOf, mappingUsableBy,
  listAmendableProducts, buildAmendedLine, diffLines
} = require('../utils/poAmend');
const { carriedOptionsFor } = require('../utils/poLineOptions');
const { isApprovalRequiredForPo, applyAmendRaiseGate } = require('../utils/poOwnerApproval');
const { computeTotalsWithDelivery, resolveSellerDeliveryTerms } = require('../utils/purchaseOrderTotals');
const { currencySymbol } = require('../utils/currency');

/**
 * 판매자 창(주문 추가·품목 수정) 미리보기용 유효 배송 조건 — 장바구니와 같은 방식(2026-11-20 Fable 설계 D7).
 * 서버가 지역 적용 뒤 조건을 주고 화면은 utils/deliveryFee.ts 로 계산한다. 조회 실패는 null(화면은 «미설정»).
 */
async function deliveryPreviewFor(seller, buyer) {
  try {
    const r = await resolveSellerDeliveryTerms(seller, buyer);
    if (!r || !r.terms) return { terms: null, zone_name: null };
    return {
      terms: {
        min_order_amount: r.terms.min_order_amount != null ? Number(r.terms.min_order_amount) : null,
        delivery_fee: r.terms.delivery_fee != null ? Number(r.terms.delivery_fee) : null,
        currency: r.terms.currency || null
      },
      zone_name: (r.zoneInfo && r.zoneInfo.zone && r.zoneInfo.zone.name) || null
    };
  } catch (e) {
    console.error('[seller-orders] 배송 조건 미리보기 실패:', e.message);
    return { terms: null, zone_name: null };
  }
}

/** 구매자 메일의 변경 표(Item · Change · Before · After) — amend·출고 뒤 정정이 같이 쓴다(2026-11-07). */
function changesTableHtml(changes, money) {
  const label = { added: 'Added', removed: 'Removed', changed: 'Changed' };
  const rows = (changes || []).map((c) => {
    const name = (c.after || c.before).name || '-';
    const was = c.before ? `${c.before.quantity} ${c.before.unit || ''} × ${money(c.before.unit_price)}` : '—';
    const now = c.after ? `${c.after.quantity} ${c.after.unit || ''} × ${money(c.after.unit_price)}` : '—';
    return `<tr>
            <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;font-size:13px;color:#374151;">${name}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;font-size:12px;color:#6B7280;">${label[c.type] || c.type}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;font-size:13px;color:#9CA3AF;">${was}</td>
            <td style="padding:8px 10px;border-bottom:1px solid #E5E7EB;font-size:13px;color:#111827;font-weight:600;">${now}</td>
          </tr>`;
  }).join('');
  return `<table style="width:100%;border-collapse:collapse;margin:0 0 20px;">
             <thead><tr>
               <th style="text-align:left;padding:8px 10px;border-bottom:2px solid #D1D5DB;font-size:12px;color:#6B7280;">Item</th>
               <th style="text-align:left;padding:8px 10px;border-bottom:2px solid #D1D5DB;font-size:12px;color:#6B7280;">Change</th>
               <th style="text-align:left;padding:8px 10px;border-bottom:2px solid #D1D5DB;font-size:12px;color:#6B7280;">Before</th>
               <th style="text-align:left;padding:8px 10px;border-bottom:2px solid #D1D5DB;font-size:12px;color:#6B7280;">After</th>
             </tr></thead>
             <tbody>${rows}</tbody>
           </table>`;
}

router.post('/', async (req, res) => {
  // 아직 연결 안 된 배포 상품 줄({brand_product_id})은 **트랜잭션 전에** 매장의 «카탈로그에서 담기» 로 연결한다
  //   (2026-09-30 A안). 담기는 자기 트랜잭션으로 커밋되므로 아래 주문 트랜잭션보다 먼저 끝나야 새 연결이 보인다.
  try {
    const raws = Array.isArray(req.body?.items) ? req.body.items : [];
    if (raws.some(r => r && !r.ingredient_seller_product_id && r.brand_product_id)
        && req.body?.entity_type !== 'restaurant') {
      return res.status(400).json({ success: false, code: 'BAD_ITEM', message: 'Only brand sellers can add unlinked brand products' });
    }
    const fail = await linkUnlinkedBrandItems(req, parseInt(req.body?.entity_id, 10), raws);
    if (fail) return res.status(fail.status).json(fail.body);
  } catch (e) {
    console.error('POST /api/seller-orders auto-link error:', e);
    return res.status(500).json({ success: false, message: 'Failed to link product' });
  }

  const t = await sequelize.transaction();
  try {
    if (!req.sellerEntity) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'Seller scope required' });
    }
    const { entity_type, entity_id, items, expected_delivery_date, notes } = req.body || {};
    if (entity_type !== 'restaurant' || !Number.isFinite(parseInt(entity_id, 10))) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'A buyer restaurant is required' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    const buyerEntity = { type: 'restaurant', id: parseInt(entity_id, 10) };
    // 판매자는 **자기 자신으로만** 주문을 만든다 — 남의 이름으로 주문을 넣을 수 없다.
    //   브랜드는 «그 매장이 속한 내 브랜드» (sellerIdForBuyer). 내 구매처가 아니면 404.
    const seller = await sellerIdForBuyer(req, buyerEntity.id, t);
    if (seller.notMine) {
      await t.rollback();
      return res.status(404).json({ success: false, message: 'Buyer not found' });
    }
    const sellerEntityId = seller.id;

    // 줄은 **판매자 상품 id 만** 받고 재고 대상·단가는 서버가 카탈로그에서 해석한다.
    // (클라이언트가 ingredient_id 나 단가를 직접 지정하면 남의 재고행에 꽂거나 값을 속일 수 있다.
    //  amend 와 같은 판정 함수를 써서 두 경로가 갈리지 않게 한다.)
    const { mappingUsableBy } = require('../utils/poAmend');
    const resolvedItems = [];
    for (const raw of items) {
      const mappingId = parseInt(raw.ingredient_seller_product_id, 10);
      const qty = parseFloat(raw.quantity_ordered);
      if (!Number.isFinite(mappingId) || !(qty > 0)) {
        await t.rollback();
        return res.status(400).json({
          success: false, code: 'BAD_ITEM',
          message: 'Each item requires ingredient_seller_product_id and quantity_ordered > 0'
        });
      }
      const mapping = await IngredientSellerProduct.findByPk(mappingId, { transaction: t });
      const check = await mappingUsableBy(
        mapping,
        { seller_type: req.sellerEntity.type, seller_entity_id: sellerEntityId },
        buyerEntity, t
      );
      if (!check.ok) {
        await t.rollback();
        return res.status(400).json({ success: false, code: check.code, message: check.message });
      }
      resolvedItems.push({
        ingredient_id: check.target.kind === 'ingredient' ? check.target.id : undefined,
        product_id: check.target.kind === 'product' ? check.target.id : undefined,
        ingredient_seller_product_id: mapping.id,
        quantity_ordered: qty,
        unit_price: parseFloat(mapping.unit_price) || 0,
        unit_conversion: parseFloat(mapping.unit_conversion) || 1,
        notes: raw.notes
      });
    }

    const { createPurchaseOrderCore } = require('./purchase-orders-crud');
    const result = await createPurchaseOrderCore({
      buyerEntity,
      userId: req.user.id,
      payload: {
        seller_type: req.sellerEntity.type,
        seller_entity_id: sellerEntityId,
        items: resolvedItems,
        expected_delivery_date,
        notes
      },
      transaction: t,
      // 판매자 대리주문은 최소주문을 강제하지 않는다 — 판매자가 규칙의 주인(2026-10-05 Fable 설계 §4-A ③)
      enforceMinOrder: false,
      // «이 주문은 배송비 없이» — 판매자만 켠다(2026-11-20 Fable 설계 D4)
      deliveryFeeWaived: req.body?.waive_delivery_fee === true
    });
    if (!result.ok) {
      await t.rollback();
      return res.status(result.status).json(result.body);
    }

    // 「판매처에서 추가함」 을 이력에 남긴다 — 구매자 화면·메일이 이 표시를 읽는다.
    const po = result.po;
    const created = appendTrackingEvent(po, 'created', 'Added by the seller on your behalf', null, {
      created_by_seller: true,
      ...actorFields(req.user),
      ...(po.delivery_fee_waived ? { delivery_fee_waived: true } : {})
    });
    await po.update({ tracking_info: created }, { transaction: t });

    // 상태 시작점 — 오너 승인이 켜진 매장이면 pending_approval, 아니면 submitted.
    // 구매자 쪽 제출과 **같은 함수**를 쓴다(승인 우회 금지, 2026-09-18 선례).
    const { applySubmitGate } = require('../utils/poOwnerApproval');
    const needsApproval = await applySubmitGate(po, t, appendTrackingEvent);

    await t.commit();

    emitPoEvent(req, po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const sym = currencySymbol(po.currency);
        const total = `${sym} ${(parseFloat(po.total_amount) || 0).toFixed(2)}`;
        const html = buyerMail(
          'Order Added by Seller',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">Your seller has added purchase order <strong>${po.po_number}</strong> on your behalf.</p>
           <p style="color:#374151;font-size:14px;margin:0 0 20px;">Order total: <strong>${total}</strong></p>
           ${needsApproval
             ? '<div style="background:#FFFBEB;border-left:4px solid #F59E0B;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;"><p style="color:#92400E;font-size:14px;margin:0;">This order is waiting for Owner approval before it is confirmed.</p></div>'
             : ''}
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
        );
        const sellerName = await sellerNameOf(po);
        await fireBuyerNotification(po, 'seller_order_received', {
          subject: `Items added: ${po.po_number}${sellerName ? ` · by ${sellerName}` : ''}`,
          action: { state: 'action', key: 'review_added_items' },
          html,
          text: `Your seller added purchase order ${po.po_number} (${total}) on your behalf.`
        });
      } catch (e) {
        console.error('[seller-orders] create notification error:', e.message);
      }
    });

    const fresh = await PurchaseOrder.findByPk(po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }]
    });
    res.status(201).json({
      success: true,
      data: fresh,
      message: needsApproval ? 'Order created — awaiting buyer Owner approval' : 'Order created'
    });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/seller-orders error:', err);
    res.status(500).json({ success: false, message: 'Failed to create order' });
  }
});

router.get('/:id/amendable-products', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const po = await PurchaseOrder.findByPk(id);
    if (!po || !checkSellerOwnership(po, req) || !isVisibleToSeller(po)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, attributes: ['ingredient_seller_product_id'] });
    const products = await listAmendableProducts(po, buyerEntityOf(po), undefined, {
      keepMappingIds: lines.map(l => l.ingredient_seller_product_id).filter(Boolean)
    });
    // 주문 추가와 같은 답 — 배포됐지만 매장이 아직 안 담은 상품도 고를 수 있다(Fable A안 S3, Irene Q3 «허용»).
    if (po.seller_type === 'brand' && po.entity_type === 'restaurant') {
      products.push(...await unlinkedBrandProductsFor(po.entity_id, po.seller_entity_id, products));
      products.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    }
    // 인상 시 오너 재승인 여부 — 저장 게이트(applyAmendRaiseGate)와 같은 판정이라 화면 말과 서버 행동이 같다.
    const preview = await deliveryPreviewFor(po, { entity_type: po.entity_type, entity_id: po.entity_id });
    res.json({ success: true, data: {
      products,
      amendable: AMENDABLE_STATUSES.includes(po.status) && !po.trade_invoice_id,
      raise_requires_approval: await isApprovalRequiredForPo(po),
      // 수정 창 3줄(품목·배송비·총액) 미리보기 — 2026-11-20 Fable 설계 §3-3
      delivery: {
        ...preview,
        method: po.delivery_method || 'delivery',
        fee_waived: !!po.delivery_fee_waived,
        fee_now: Number(po.delivery_fee) || 0,
        subtotal_now: Number(po.subtotal) || 0
      }
    } });
  } catch (err) {
    console.error('GET /api/seller-orders/:id/amendable-products error:', err);
    res.status(500).json({ success: false, message: 'Failed to load products' });
  }
});

router.post('/:id/amend', async (req, res) => {
  let result;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });

    const reason = sanitizeString(String(req.body?.reason || '').trim()).slice(0, 1000);
    const confirmIncrease = req.body?.confirm_increase === true;
    // 판매자 «이 주문은 배송비 없이» — boolean 이 왔을 때만 바꾼다(옛 번들은 안 보냄 → 현재 값 유지 · D10)
    const waiveGiven = typeof req.body?.waive_delivery_fee === 'boolean';
    const items = req.body?.items;
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'At least one item is required' });
    }

    // 미연결 배포 상품 줄은 트랜잭션 전에 담는다(주문 추가와 같은 함수). 남의 주문이면 담기 전에 404.
    if (items.some(r => r && !r.ingredient_seller_product_id && r.brand_product_id)) {
      const pre = await PurchaseOrder.findByPk(id);
      if (!pre || !checkSellerOwnership(pre, req)) return res.status(404).json({ success: false, message: 'Order not found' });
      { const blk = sellerBlockError(pre); if (blk) return sendSellerBlock(res, blk); }
      if (pre.entity_type !== 'restaurant') {
        return res.status(400).json({ success: false, code: 'BAD_ITEM', message: 'Only brand sellers can add unlinked brand products' });
      }
      const fail = await linkUnlinkedBrandItems(req, Number(pre.entity_id), items, pre.seller_entity_id);
      if (fail) return res.status(fail.status).json(fail.body);
    }

    result = await sequelize.transaction(async (t) => {
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      if (!checkSellerOwnership(po, req)) { const e = new Error('NOT_FOUND'); e.code = 'NOT_FOUND'; throw e; }
      { const blk = sellerBlockError(po); if (blk) throw blk; }   // 숨김 404 · hold 409
      if (!AMENDABLE_STATUSES.includes(po.status)) {
        const e = new Error(`Cannot amend an order in status '${po.status}'`);
        e.code = 'BAD_STATUS'; throw e;
      }
      // 청구서가 이미 붙은 주문은 고치지 않는다 — 금액이 바뀌면 청구서·정산서와 어긋난다
      //   («주문 확정 시» 청구서 발행이 켜진 매장에서 생기는 경우, 2026-09-29).
      if (po.trade_invoice_id) {
        const e = new Error('Cannot amend an order that already has an invoice');
        e.code = 'ALREADY_INVOICED'; throw e;
      }

      const beforeRows = await PurchaseOrderItem.findAll({
        where: { purchase_order_id: po.id }, transaction: t
      });
      // 이미 받은 줄이 하나라도 있으면 손대지 않는다 — 재고·원가가 이미 움직였다.
      if (beforeRows.some(r => (parseFloat(r.quantity_received) || 0) > 0)) {
        const e = new Error('Cannot amend an order that already has received quantities');
        e.code = 'ALREADY_RECEIVED'; throw e;
      }
      // 보낸 줄이 있으면 손대지 않는다 — 판매자 재고가 이미 빠졌다(2026-10-08 품목별 발송 · 상태 가드의 이중 방어)
      if (beforeRows.some(r => r.shipped_at)) {
        const e = new Error('Cannot amend an order that already has dispatched items');
        e.code = 'ALREADY_SHIPPED'; throw e;
      }

      const buyerEntity = buyerEntityOf(po);
      const validated = [];
      for (const raw of items) {
        const mappingId = parseInt(raw.ingredient_seller_product_id, 10);
        const qty = parseFloat(raw.quantity_ordered);
        if (!Number.isFinite(mappingId) || !(qty > 0)) {
          const e = new Error('Each item requires ingredient_seller_product_id and quantity_ordered > 0');
          e.code = 'BAD_ITEM'; throw e;
        }
        const mapping = await IngredientSellerProduct.findByPk(mappingId, { transaction: t });
        const check = await mappingUsableBy(mapping, po, buyerEntity, t);
        if (!check.ok) { const e = new Error(check.message); e.code = check.code; throw e; }
        validated.push(await buildAmendedLine(po, raw, mapping, check.stockRow, check.target, t,
          carriedOptionsFor(raw, mappingId, beforeRows)));
      }

      const waivedAfter = waiveGiven ? req.body.waive_delivery_fee : !!po.delivery_fee_waived;
      const feeBefore = parseFloat(po.delivery_fee) || 0;
      const totals = await computeTotalsWithDelivery(validated, po,
        { orderCurrency: po.currency, delivery_fee_waived: waivedAfter });
      const totalBefore = parseFloat(po.total_amount) || 0;
      const totalAfter = parseFloat(totals.total_amount) || 0;
      // 🔒 돈 게이트 — 총액을 올리려면 판매자 확인(confirm_increase)이 꼭 있어야 한다
      //    (옛 번들·직접 호출이 모르고 올리지 못하게). 반올림 1 센트 오차는 인상으로 보지 않는다.
      //    오너 승인 매장이면 아래 applyAmendRaiseGate 가 승인 대기로 되돌린다(2026-10-15 Fable 설계).
      const totalIncreased = totalAfter - totalBefore > 0.005;
      if (totalIncreased && !confirmIncrease) {
        const e = new Error('Amended total exceeds the current total — confirm the increase to proceed');
        e.code = 'TOTAL_EXCEEDS';
        e.meta = {
          requires_confirmation: true,
          approval_required: await isApprovalRequiredForPo(po, t),
          total_before: totalBefore, total_after: totalAfter
        };
        throw e;
      }

      const changes = diffLines(beforeRows, validated);
      await PurchaseOrderItem.destroy({ where: { purchase_order_id: po.id }, transaction: t });
      await PurchaseOrderItem.bulkCreate(validated, { transaction: t });

      const tracking = appendTrackingEvent(
        po, 'amended',
        `Amended by seller${reason ? `: ${reason.slice(0, 200)}` : ''}`,
        null,
        {
          changes,
          reason: reason || null,
          by_user_id: req.user?.id || req.user?.userId || null,
          ...actorFields(req.user),
          total_before: totalBefore,
          total_after: totalAfter,
          total_increased: totalIncreased,
          delivery_fee_before: feeBefore,
          delivery_fee_after: totals.delivery_fee,
          delivery_fee_waived: waivedAfter
        }
      );
      // ⚠ status 는 바꾸지 않는다 — 'amended' 는 이력 이벤트 이름일 뿐이다.
      await po.update({
        subtotal: totals.subtotal,
        tax_amount: totals.tax_amount,
        delivery_fee: totals.delivery_fee,
        delivery_fee_basis: totals.delivery_fee_basis,
        delivery_fee_waived: waivedAfter,
        total_amount: totals.total_amount,
        tracking_info: tracking
      }, { transaction: t });

      // 올렸으면 오너 승인 매장은 새 주문과 같은 승인을 다시 받는다(아니면 상태 불변).
      const needsApproval = totalIncreased
        ? await applyAmendRaiseGate(po, t, appendTrackingEvent, {
          totalBefore, totalAfter, byUserId: req.user?.id || req.user?.userId || null
        })
        : false;

      return { po, changes, reason, totalBefore, totalAfter, needsApproval,
        feeBefore, feeAfter: totals.delivery_fee, waivedAfter };
    });

    emitPoEvent(req, result.po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const sym = currencySymbol(result.po.currency);
        const money = (n) => `${sym} ${(parseFloat(n) || 0).toFixed(2)}`;
        const html = buyerMail(
          'Order Amended',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">The seller has amended your purchase order <strong>${result.po.po_number}</strong>.</p>
           ${changesTableHtml(result.changes, money)}
           ${Math.abs((result.feeBefore || 0) - (result.feeAfter || 0)) > 0.005
             ? `<p style="color:#374151;font-size:14px;margin:0 0 8px;">Delivery fee: <span style="color:#9CA3AF;">${money(result.feeBefore)}</span> → <strong>${money(result.feeAfter)}</strong>${result.waivedAfter ? ' (not charged by seller)' : ''}</p>`
             : ''}
           <p style="color:#374151;font-size:14px;margin:0 0 20px;">Order total: <span style="color:#9CA3AF;">${money(result.totalBefore)}</span> → <strong>${money(result.totalAfter)}</strong></p>
           ${result.needsApproval
             ? '<div style="background:#FFFBEB;border-left:4px solid #F59E0B;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;"><p style="color:#92400E;font-size:14px;margin:0;">This change is waiting for Owner approval before it is confirmed.</p></div>'
             : ''}
           ${result.reason ? `<div style="background:#F9FAFB;border-left:4px solid #635BFF;padding:16px;margin:0 0 24px;border-radius:0 8px 8px 0;">
             <p style="color:#4B5563;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
             <p style="color:#374151;font-size:14px;margin:0;">${result.reason.slice(0, 600)}</p>
           </div>` : ''}
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
        );
        const sellerName = await sellerNameOf(result.po);
        await fireBuyerNotification(result.po, 'seller_order_received', {
          subject: `Order amended: ${result.po.po_number}${sellerName ? ` · by ${sellerName}` : ''}`,
          action: { state: 'action', key: 'review_changes' },
          html,
          text: `Your purchase order ${result.po.po_number} was amended by the seller.${result.reason ? ` Reason: ${result.reason}` : ''}`
        });
      } catch (e) {
        console.error('[seller-orders] amend notification error:', e.message);
      }
    });
    if (result.needsApproval) {
      const { fireOwnerApprovalPendingNotification } = require('../services/poNotifications');
      setImmediate(() => fireOwnerApprovalPendingNotification(result.po));
    }

    const updated = await PurchaseOrder.findByPk(result.po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items' }]
    });
    res.json({
      success: true, data: updated,
      message: result.needsApproval ? 'Order amended — awaiting buyer Owner approval' : 'Order amended'
    });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.code === 'TOTAL_EXCEEDS') {
      return res.status(400).json({ success: false, code: err.code, message: err.message, ...err.meta });
    }
    if (err.code === 'ALREADY_SHIPPED') return res.status(409).json({ success: false, code: err.code, message: err.message });
    if (['BAD_STATUS', 'ALREADY_RECEIVED', 'ALREADY_INVOICED', 'BAD_ITEM', 'PRODUCT_NOT_FOUND', 'PRODUCT_INACTIVE',
         'PRODUCT_NOT_YOURS', 'NOT_LINKED_TO_BUYER', 'MENU_NOT_STOCK_ITEM', 'UNSUPPORTED_STOCK_TARGET',
         'STOCK_TARGET_INVALID'].includes(err.code)) {
      return res.status(400).json({ success: false, code: err.code, message: err.message });
    }
    console.error('POST /api/seller-orders/:id/amend error:', err);
    res.status(500).json({ success: false, message: 'Failed to amend order' });
  }
});

// ============================================
// 12. POST /api/seller-orders/:id/correct-delivery — 출고 뒤 «실제 보낸 양으로 정정» (2026-11-07)
//   Fable 설계 .claude/fable-design-20261107-post-delivery-amend.md · Irene «배송하고 나면 안되네. 그럼 미스했을 때 해결을 못하잖아»
//   amend(출고 전 · 지우고 다시 만듦)와 다른 길: 출고 뒤 · **줄이기만** · 제자리 UPDATE(shipped_at·불량·반품 참조 보존) ·
//   한 트랜잭션으로 ①주문 줄·총액(배송비 그대로) ②판매자 재고 되돌림 ③구매자 재고 차감(이미 받은 양 > 새 양) ④청구서 다시 쓰기.
//   커밋 뒤 ⑤정산서 합계 따라가기 · 구매자 메일. 판정은 utils/poAmend.sellerCorrectionBlock 하나(목록·상세 can_correct 와 같다).
// ============================================
const { sellerCorrectionBlock } = require('../utils/poAmend');

/** 목록·상세 행에 can_correct · correct_blocked · trade_invoice 를 단다 — 청구서는 한 쿼리로 모은다. */
async function attachCorrectionState(objs) {
  const list = Array.isArray(objs) ? objs : [objs];
  const { Invoice } = require('../models');
  const ids = [...new Set(list.map(o => o && o.trade_invoice_id).filter(Boolean))];
  const invs = ids.length ? await Invoice.findAll({
    where: { id: ids }, attributes: ['id', 'status', 'invoice_number', 'total_amount', 'parent_soa_invoice_id']
  }) : [];
  const byId = new Map(invs.map(i => [i.id, i]));
  for (const o of list) {
    if (!o) continue;
    const inv = o.trade_invoice_id ? byId.get(o.trade_invoice_id) || null : null;
    const block = sellerCorrectionBlock(o, o.items, inv);
    o.can_correct = !block;
    o.correct_blocked = block ? { code: block.code, message: block.message } : null;
    o.trade_invoice = inv ? { id: inv.id, invoice_number: inv.invoice_number, status: inv.status, total_amount: inv.total_amount } : null;
  }
  return objs;
}

router.post('/:id/correct-delivery', async (req, res) => {
  let result;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const fail = (code, message, http = 400) => { const e = new Error(message); e.code = code; e.http = http; return e; };

    const reason = sanitizeString(String(req.body?.reason || '').trim()).slice(0, 1000);
    const reqItems = Array.isArray(req.body?.items) ? req.body.items : [];

    result = await sequelize.transaction(async (t) => {
      const { Invoice } = require('../models');
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po || !checkSellerOwnership(po, req)) throw fail('NOT_FOUND', 'Order not found', 404);
      { const blk = sellerBlockError(po); if (blk) throw blk; }   // 숨김 404 · hold 409

      const invoice = po.trade_invoice_id
        ? await Invoice.findByPk(po.trade_invoice_id, { lock: t.LOCK.UPDATE, transaction: t })
        : null;
      const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
      const block = sellerCorrectionBlock(po, lines, invoice);
      if (block) throw fail(block.code, block.message, block.http);

      // ── 본문 검증 (§2-3) ─────────────────────────────
      if (reason.length < 3) throw fail('REASON_REQUIRED', 'Please give a reason for the correction');
      const byId = new Map(lines.map(l => [Number(l.id), l]));
      const wanted = new Map();
      for (const r of reqItems) {
        const itemId = parseInt(r && r.item_id, 10);
        const q = Number(r && r.quantity);
        if (!byId.has(itemId) || !Number.isFinite(q) || q < 0) throw fail('BAD_ITEM', 'Each line needs an item of this order and a quantity of 0 or more');
        const ordered = parseFloat(byId.get(itemId).quantity_ordered) || 0;
        if (q > ordered + 0.005) throw fail('QTY_INCREASE', 'Post-dispatch corrections can only lower quantities — add a new order for extra items');
        if (Math.abs(q - ordered) <= 0.005) continue;   // 변경 없음
        wanted.set(itemId, Math.round(q * 1000) / 1000);
      }
      if (wanted.size === 0) throw fail('NO_CHANGE', 'No quantity was changed');
      // 줄·재고·총액·청구서 — 부족 신고 «신고대로 반영» 과 공용 (services/poCorrection · 2026-12-25)
      return require('../services/poCorrection').correctDeliveredInTx({ po, invoice, lines, wanted, reason, user: req.user }, t);
    });

    // ── 커밋 뒤: 정산서 합계 따라가기 (자기 트랜잭션 — 안에서 부르지 않는다) ──
    const { followRewriteToSoa } = require('../services/tradeInvoiceRewrite');
    const soa = await followRewriteToSoa(result.invoice, result.invOut, req.user, 'correct-delivery');

    emitPoEvent(req, result.po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const sym = currencySymbol(result.po.currency);
        const money = (n) => `${sym} ${(parseFloat(n) || 0).toFixed(2)}`;
        const html = buyerMail(
          'Order Corrected',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">The seller corrected the delivered quantities of your purchase order <strong>${result.po.po_number}</strong>.</p>
           ${changesTableHtml(result.changes, money)}
           <p style="color:#374151;font-size:14px;margin:0 0 12px;">Order total: <span style="color:#9CA3AF;">${money(result.totalBefore)}</span> → <strong>${money(result.totalAfter)}</strong></p>
           ${result.invOut ? `<p style="color:#374151;font-size:14px;margin:0 0 12px;">Invoice <strong>${result.invOut.invoice_number}</strong> has been updated to <strong>${money(result.invOut.total_after)}</strong>.</p>` : ''}
           ${result.buyerReversed.length ? '<p style="color:#374151;font-size:14px;margin:0 0 12px;">Your stock has been adjusted by the difference.</p>' : ''}
           <div style="background:#F9FAFB;border-left:4px solid #635BFF;padding:16px;margin:12px 0 24px;border-radius:0 8px 8px 0;">
             <p style="color:#4B5563;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
             <p style="color:#374151;font-size:14px;margin:0;">${result.reason.slice(0, 600)}</p>
           </div>
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
        );
        const sellerName = await sellerNameOf(result.po);
        await fireBuyerNotification(result.po, 'seller_order_received', {
          subject: `Order Corrected: ${result.po.po_number}${sellerName ? ` · by ${sellerName}` : ''}`,
          action: { state: 'action', key: 'review_changes' },
          html,
          text: `The seller corrected the delivered quantities of your purchase order ${result.po.po_number}. Reason: ${result.reason}`
        });
      } catch (e) {
        console.error('[seller-orders] correct-delivery notification error:', e.message);
      }
    });

    // 응답 = 상세와 같은 장식
    const updated = await PurchaseOrder.findByPk(result.po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items', include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'name', 'unit'] }] }]
    });
    const obj = updated.toJSON();
    obj.buyer = await resolveBuyerInfo(updated);
    await attachShipmentState(obj);
    attachAutoReceiveAt(obj);
    await attachSellerProductInfo(obj);
    await attachCorrectionState(obj);
    try { await require('../services/poReturnDeduction').attachReturnState(obj); } catch (e) { console.error('[return-state] attach failed:', e.message); }
    res.json({
      success: true, data: obj, message: 'Quantities corrected',
      correction: {
        changes: result.changes, total_before: result.totalBefore, total_after: result.totalAfter, reason: result.reason,
        invoice: result.invOut, seller_stock_restored: result.sellerRestored.length,
        buyer_stock_reversed: result.buyerReversed.length, soa
      }
    });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.http) return res.status(err.http).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/seller-orders/:id/correct-delivery error:', err);
    res.status(500).json({ success: false, message: 'Failed to correct quantities' });
  }
});

// ============================================
// 구매자 부족 신고 확인 — POST /api/seller-orders/:id/short-claim (2026-12-25 D63)
//   설계 .claude/fable-design-20261225-po-short-seller-confirm.md §3-3
//   { action:'accept'|'decline', restore_seller_stock?:boolean, reason?:string }
//   accept: 결제 전 = 주문 줄·청구서·정산서를 받은 양으로 / 결제 후 = 청구서 그대로 + 돌려줄 돈. decline: 사유만.
// ============================================
router.post('/:id/short-claim', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const { action } = req.body || {};
    if (!['accept', 'decline'].includes(action)) return res.status(400).json({ success: false, code: 'BAD_ACTION', message: 'action must be accept or decline' });
    const reason = sanitizeString(String(req.body.reason || '').trim()).slice(0, 1000);
    const claim = require('../services/poShortClaim');

    const { po, out } = await sequelize.transaction(async (t) => {
      const locked = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!locked || !checkSellerOwnership(locked, req)) { const e = new Error('Order not found'); e.code = 'NOT_FOUND'; e.http = 404; throw e; }
      { const blk = sellerBlockError(locked); if (blk) throw blk; }   // 숨김 404 · hold 409
      const r = action === 'accept'
        ? await claim.acceptClaimInTx(locked, { restoreStock: req.body.restore_seller_stock, reason, user: req.user }, t)
        : await claim.declineClaimInTx(locked, { reason, user: req.user }, t);
      return { po: locked, out: r || null };
    });

    const { followRewriteToSoa } = require('../services/tradeInvoiceRewrite');
    const soa = out && out.invOut ? await followRewriteToSoa(out.invoice, out.invOut, req.user, 'short-claim') : null;
    emitPoEvent(req, po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const sym = currencySymbol(po.currency);
        const money = (n) => `${sym} ${(parseFloat(n) || 0).toFixed(2)}`;
        const p = (html) => `<p style="color:#374151;font-size:14px;margin:0 0 12px;">${html}</p>`;
        const say = !out
          ? { title: 'Shortage Not Accepted', line: `The seller reviewed the shortage you reported on purchase order <strong>${po.po_number}</strong> and kept the amount as it is.` }
          : { title: 'Shortage Confirmed', line: `The seller confirmed the shortage you reported on purchase order <strong>${po.po_number}</strong>.` };
        const detail = !out ? ''
          : out.settlement === 'refund' ? p(`Refund due to you: <strong>${money(out.amount)}</strong>. The invoice stays as it is — the seller will send the refund.`)
            : p(`Order total: <span style="color:#9CA3AF;">${money(out.totalBefore)}</span> → <strong>${money(out.totalAfter)}</strong>`)
              + (out.invOut ? p(`Invoice <strong>${out.invOut.invoice_number}</strong> has been updated to <strong>${money(out.invOut.total_after)}</strong>.`) : '');
        const html = buyerMail(say.title, (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">${say.line}</p>${detail}
          ${reason ? `<div style="background:#F9FAFB;border-left:4px solid #635BFF;padding:16px;margin:12px 0 24px;border-radius:0 8px 8px 0;"><p style="color:#4B5563;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p><p style="color:#374151;font-size:14px;margin:0;">${reason.slice(0, 600)}</p></div>` : ''}
          <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`);
        const sellerName = await sellerNameOf(po);
        await fireBuyerNotification(po, 'seller_order_received', {
          subject: `${say.title}: ${po.po_number}${sellerName ? ` · by ${sellerName}` : ''}`,
          action: { state: 'fyi', key: 'no_action' },
          html,
          text: `${say.title}: ${po.po_number}.${reason ? ` Reason: ${reason}` : ''}`
        });
      } catch (e) {
        console.error('[seller-orders] short-claim notification error:', e.message);
      }
    });

    res.json({
      success: true, message: out ? 'Shortage confirmed' : 'Order kept as it is',
      data: {
        id: po.id, state: out ? 'accepted' : 'declined', settlement: out ? out.settlement : null, amount: out ? out.amount : null,
        total_amount: po.total_amount, refund_id: out && out.refund ? out.refund.id : null, invoice: out ? out.invOut : null,
        seller_stock_restored: out ? out.restored : 0, soa
      }
    });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;
    if (err.http) return res.status(err.http).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/seller-orders/:id/short-claim error:', err);
    res.status(500).json({ success: false, message: 'Failed to answer the shortage report' });
  }
});

// ============================================
// 판매자 주문 취소 — POST /api/seller-orders/:id/cancel (2026-11-23)
//   설계 .claude/fable-design-20261123-seller-order-cancel-edit-refund.md §2
//   Irene «주문 삭제하는 게 없어. 배송완료해도 수정이나 삭제가 필요한 경우 해야 해. 인보이스도 같이 바뀌어야 하고 결제 안된 건.»
//   «삭제» = 기록을 지우지 않고 취소로 남긴다(청구서 번호·재고 장부가 끊기지 않게). 확정 뒤 어느 단계든 결제 전이면.
//   한 트랜잭션: 판매자 재고 복귀(출고된 줄) · 구매자 재고 차감(받은 줄) · 청구서 cancelled(번호 유지) · 발주 cancelled.
//   커밋 뒤: 정산서 합계 재계산 → 비면 닫음 · 구매자 메일. 판정은 utils/poAmend.sellerCancelBlock 하나(목록 can_cancel 과 같다).
//   되살리기는 없다 — 잘못 취소했으면 «Add order» 로 다시 넣는다.
// ============================================
router.post('/:id/cancel', async (req, res) => {
  let result;
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(404).json({ success: false, message: 'Order not found' });
    const fail = (code, message, http = 400) => { const e = new Error(message); e.code = code; e.http = http; return e; };
    const reason = sanitizeString(String(req.body?.reason || '').trim()).slice(0, 1000);
    const userId = req.user?.id || null;
    const userName = req.user?.full_name || req.user?.username || null;

    result = await sequelize.transaction(async (t) => {
      const { Invoice, PurchaseOrderReturn } = require('../models');
      const { sellerCancelBlock } = require('../utils/poAmend');
      const po = await PurchaseOrder.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
      if (!po || !checkSellerOwnership(po, req)) throw fail('NOT_FOUND', 'Order not found', 404);
      { const blk = sellerBlockError(po); if (blk) throw blk; }   // 숨김 404 · hold 409

      const invoice = po.trade_invoice_id
        ? await Invoice.findByPk(po.trade_invoice_id, { lock: t.LOCK.UPDATE, transaction: t })
        : null;
      const soa = invoice && invoice.parent_soa_invoice_id
        ? await Invoice.findByPk(invoice.parent_soa_invoice_id, { attributes: ['id', 'status'], transaction: t })
        : null;
      const rets = await PurchaseOrderReturn.findAll({ where: { purchase_order_id: po.id }, attributes: ['id', 'status'], transaction: t });
      const block = sellerCancelBlock(po, invoice, soa, rets);
      if (block) throw fail(block.code, block.message, block.http);
      if (reason.length < 3) throw fail('REASON_REQUIRED', 'Please give a reason for cancelling this order');

      // ── 재고 — 줄마다 (서비스 줄 제외 · poStockReversal 호출만) ──
      const { serviceLineIdsOf } = require('../utils/orderFulfillment');
      const { reverseBuyerStock, restoreSellerStock } = require('../services/poStockReversal');
      const lines = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, order: [['id', 'ASC']], transaction: t });
      const svc = await serviceLineIdsOf(sequelize, po.id, t);
      const legacyAllShipped = !!po.shipped_at && !lines.some(l => l.shipped_at);
      const note = `Order ${po.po_number} cancelled by seller: ${reason.slice(0, 200)}`;
      const sellerRestored = [];
      const buyerReversed = [];
      for (const item of lines) {
        if (svc.has(Number(item.id))) continue;
        const recv = parseFloat(item.quantity_received) || 0;
        if (recv > 0) {
          const r = await reverseBuyerStock({
            po, item, qty: recv, unitPrice: item.unit_price, t, userId, note,
            ledgerType: 'adjustment', reasonCode: 'seller_cancel'
          });
          if (r) buyerReversed.push({ item_id: item.id, qty: recv, moved: r.moved });
          await item.update({ quantity_received: 0 }, { transaction: t });
        }
        const shipped = !!item.shipped_at || legacyAllShipped;
        const ordered = parseFloat(item.quantity_ordered) || 0;
        if (shipped && ordered > 0) {
          const ok = await restoreSellerStock({
            po, item, qty: ordered, t, userId, note,
            ledgerType: 'adjustment', reasonCode: 'seller_cancel', supplierReason: 'po_cancel'
          });
          if (ok) sellerRestored.push({ item_id: item.id, qty: ordered });
        }
      }

      // ── 청구서 — 취소 상태로(번호·줄·총액은 그대로). 정산서에서 풀고 번호를 기억한다 ──
      let invOut = null;
      let soaId = null;
      if (invoice && invoice.status !== 'cancelled') {
        soaId = invoice.parent_soa_invoice_id || null;
        let history = invoice.modification_history;
        if (typeof history === 'string') { try { history = JSON.parse(history); } catch { history = []; } }
        history = Array.isArray(history) ? [...history] : [];
        history.push({
          modified_at: new Date().toISOString(), modified_by: userId, modified_by_name: userName,
          changes: { status: { from: invoice.status, to: 'cancelled' } },
          reason: `Order cancelled by seller — PO ${po.po_number}: ${reason.slice(0, 300)}`,
          source: 'seller_cancel'
        });
        const isInternal = invoice.payment_method === 'internal';
        await invoice.update({
          status: 'cancelled', parent_soa_invoice_id: null,
          ...(isInternal ? { paid_amount: 0 } : {}),
          modification_history: history, is_modified: true
        }, { transaction: t });
        invOut = { id: invoice.id, invoice_number: invoice.invoice_number, total: parseFloat(invoice.total_amount) || 0 };
      }

      const fromStatus = po.status;
      const tracking = appendTrackingEvent(po, 'cancelled', `Cancelled by seller: ${reason.slice(0, 200)}`, null, {
        source: 'seller_cancel', from_status: fromStatus, by_user_id: userId, ...actorFields(req.user), reason,
        seller_stock_restored: sellerRestored, buyer_stock_reversed: buyerReversed,
        invoice_id: invOut ? invOut.id : null, invoice_number: invOut ? invOut.invoice_number : null,
        invoice_total: invOut ? invOut.total : null
      });
      await po.update({
        status: 'cancelled', cancelled_at: new Date(), cancelled_reason: reason, tracking_info: tracking
      }, { transaction: t });
      return { po, invOut, soaId, reason, fromStatus, sellerRestored, buyerReversed };
    });

    // ── 커밋 뒤: 정산서 합계 재계산 → 비면 닫음 (자기 트랜잭션) ──
    let soa = null;
    if (result.soaId && result.invOut) {
      try {
        const { followChildToSoa, closeSoaIfEmpty } = require('../services/externalSoa');
        const actor = { actorId: req.user?.id || null, actorName: req.user?.full_name || req.user?.username || null };
        const f = await followChildToSoa(
          { parent_soa_invoice_id: result.soaId, invoice_number: result.invOut.invoice_number, total_amount: 0 },
          { prevChildTotal: result.invOut.total, ...actor }
        );
        const c = await closeSoaIfEmpty(result.soaId, { ...actor, reason: `Last invoice ${result.invOut.invoice_number} cancelled with PO ${result.po.po_number}` });
        soa = { soa_id: result.soaId, total: f && f.followed ? f.total : null, soa_locked: !!(f && f.soa_locked), closed: !!c.closed };
      } catch (e) {
        console.error('[seller-cancel] SOA follow failed:', e.message);
        soa = { soa_id: result.soaId, error: e.message };
      }
    }

    emitPoEvent(req, result.po, 'seller-order-updated');

    setImmediate(async () => {
      try {
        const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        const html = buyerMail(
          'Order Cancelled by Seller',
          (link) => `<p style="color:#374151;font-size:16px;margin:0 0 16px;">The seller cancelled your purchase order <strong>${esc(result.po.po_number)}</strong>.</p>
           ${result.invOut ? `<p style="color:#374151;font-size:14px;margin:0 0 12px;">Invoice <strong>${esc(result.invOut.invoice_number)}</strong> was cancelled — nothing to pay for this order.</p>` : ''}
           ${result.buyerReversed.length ? '<p style="color:#374151;font-size:14px;margin:0 0 12px;">You had already received this order — your stock has been adjusted.</p>' : ''}
           <div style="background:#FEF2F2;border-left:4px solid #DC2626;padding:16px;margin:12px 0 24px;border-radius:0 8px 8px 0;">
             <p style="color:#991B1B;font-size:13px;font-weight:600;margin:0 0 6px;">Reason</p>
             <p style="color:#374151;font-size:14px;margin:0;">${esc(result.reason).slice(0, 600)}</p>
           </div>
           <div style="text-align:center;margin:24px 0;"><a href="${link}" style="display:inline-block;background:#635BFF;color:#ffffff;padding:12px 32px;border-radius:6px;text-decoration:none;font-weight:600;font-size:15px;">View Order</a></div>`
        );
        const sellerName = await sellerNameOf(result.po);
        await fireBuyerNotification(result.po, 'seller_order_received', {
          subject: `Cancelled: ${result.po.po_number}${sellerName ? ` · by ${sellerName}` : ''}`,
          action: { state: 'result', tone: 'bad', key: 'review_changes' },
          html,
          text: `The seller cancelled your purchase order ${result.po.po_number}. Reason: ${result.reason}`
        });
      } catch (e) {
        console.error('[seller-orders] cancel notification error:', e.message);
      }
    });

    const updated = await PurchaseOrder.findByPk(result.po.id, {
      include: [{ model: PurchaseOrderItem, as: 'items', include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'name', 'unit'] }] }]
    });
    const obj = updated.toJSON();
    obj.buyer = await resolveBuyerInfo(updated);
    await attachShipmentState(obj);
    attachAutoReceiveAt(obj);
    await attachSellerProductInfo(obj);
    await attachCorrectionState(obj);
    try { await require('../services/poReturnDeduction').attachReturnState(obj); } catch (e) { console.error('[return-state] attach failed:', e.message); }
    res.json({
      success: true, data: obj, message: 'Order cancelled',
      cancellation: {
        from_status: result.fromStatus, reason: result.reason, invoice: result.invOut,
        seller_stock_restored: result.sellerRestored.length, buyer_stock_reversed: result.buyerReversed.length, soa
      }
    });
  } catch (err) {
    if (sendSellerBlock(res, err)) return;   // 숨김 404 · hold 409 AWAITING_OWNER_APPROVAL
    if (err.code === 'NOT_FOUND') return res.status(404).json({ success: false, message: 'Order not found' });
    if (err.http) return res.status(err.http).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/seller-orders/:id/cancel error:', err);
    res.status(500).json({ success: false, message: 'Failed to cancel order' });
  }
});

module.exports = router;

// 시험 하니스용(렌더 확인) — 라우트 아님
router._notifyForTest = { fireBuyerNotification, buyerMail, sellerNameOf };
// 반품 처리(routes/po-returns.js)가 같은 구매자 메일 틀을 쓴다 — 새 메일 틀 금지 (2026-11-17)
module.exports.buyerNotify = { buyerMail, fireBuyerNotification, sellerNameOf };
