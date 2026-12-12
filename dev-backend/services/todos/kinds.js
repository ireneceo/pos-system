/**
 * services/todos/kinds.js — «할 일» 종류표 (설계 .claude/fable-design-20261209-all-todos.md §4).
 *
 * 한 종류 = { kind, group, roles, heavy?, applies(ctx), guard(ctx), run(ctx, g, { preview }) → { count, urgent, link, items } }
 *   - roles   : 이 종류를 볼 수 있는 역할
 *   - applies : 화면 메뉴와 같은 권한(직원 permissions · 매니저 permissions) — 서버가 판정(화면에서만 가리지 않는다)
 *   - guard   : 목적지 화면 API 의 가드를 그대로 돌린다(services/todos/guard.js). 막히면 이 종류는 안 내려간다.
 *   - run     : **같은 where 객체**로 건수와 미리보기를 낸다(숫자 = 목록 · 설계 원칙 2·6).
 * 링크는 목적지 화면(App.tsx 라우트)이다. 문구는 화면이 kind 키로 번역한다 — 서버는 영어 문장을 보내지 않는다.
 *
 * 🔒 인쇄·KDS 는 읽지도 고치지도 않는다: «새 주문» 은 숫자와 Live Orders 링크만, 인쇄 상태 종류는 없음.
 */
const { Op } = require('sequelize');
const models = require('../../models');
const C = require('./conditions');
const { passGuard } = require('./guard');
const { checkRestaurantAccess } = require('../../middleware/auth');

const PREVIEW_N = 5;

// ── 역할 묶음 ──────────────────────────────────────────────
const R = ['Restaurant Admin', 'Staff'];
const OWNER = ['Restaurant Owner'];
const BRAND = ['Brand General', 'Brand Manager'];
const FC = ['Foodcourt General', 'Foodcourt Manager'];
const SUP = ['Supplier Admin', 'Supplier Staff'];
const SA = ['System Admin'];

// 화면 메뉴와 같은 권한식 — MainLayout.hasMenuPermission / hasManagerPermission 과 같은 규칙
const staffPerm = (u, key) => u.role !== 'Staff' || (Array.isArray(u.permissions) && u.permissions.includes(key));
const mgrPerm = (u, key) => !['Brand Manager', 'Foodcourt Manager'].includes(u.role) || (Array.isArray(u.permissions) && u.permissions.includes(key));
// 직원 운영 화면 게이트 — AuthContext.STAFF_ROUTE_ACCESS 와 같은 키
const staffAccess = (u, keys) => u.role !== 'Staff' || keys.some(k => Array.isArray(u.permissions) && u.permissions.includes(k));

const rid = (ctx) => Number(ctx.user.restaurant_id) || null;
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const iso = (d) => (d ? new Date(d).toISOString() : null);

// 매장 시간대 오늘(YYYY-MM-DD) — 매장 행이 없으면 기본 시간대
async function storeToday(restaurantId) {
  const { getRestaurantTimezone } = require('../../utils/dateTimeHelper');
  const r = await models.Restaurant.findByPk(restaurantId, { attributes: ['id', 'operation_settings'] });
  const tz = getRestaurantTimezone(r);
  return { tz, today: new Date().toLocaleDateString('en-CA', { timeZone: tz }) };
}

// 매장 화면 API 공통 가드(로그인은 입구에서 · 매장 접근만)
const restaurantGuard = (ctx) => passGuard([checkRestaurantAccess], ctx.user, {
  url: `/api/restaurants/${rid(ctx)}`, params: { restaurantId: String(rid(ctx)), restaurant_id: String(rid(ctx)) },
});
// 구매자 가드(발주 화면 API) — requireBuyerRole 이 buyerEntity 를 푼다
const buyerGuard = (url) => (ctx) => passGuard([require('../../middleware/buyerScope').requireBuyerRole], ctx.user, { url });
// 판매자 가드(받은 주문 화면 API)
const sellerGuard = (ctx) => passGuard([require('../../middleware/sellerScope').requireSellerRole], ctx.user, { url: '/api/seller-orders' });
// 공급업체 가드(공급업체 화면 API)
const supplierGuard = (ctx) => passGuard([require('../../middleware/supplierScope').requireSupplierScope], ctx.user, { url: '/api/supplier/dashboard' });

// 구매자 실체 → 발주 where (화면 목록 GET /api/purchase-orders 와 같은 축: entity_type·entity_id)
function buyerWhere(g) {
  const be = g && g.buyerEntity;
  if (!be || !['restaurant', 'brand'].includes(be.type)) return null;
  return { entity_type: be.type, entity_id: be.id };
}

async function poPreview(where, n, linkOf) {
  const rows = await models.PurchaseOrder.findAll({
    where, attributes: ['id', 'po_number', 'status', 'total_amount', 'currency', 'entity_type', 'entity_id', 'seller_type', 'seller_entity_id', 'submitted_at', 'created_at'],
    order: [['created_at', 'DESC'], ['id', 'DESC']], limit: n,
  });
  const { resolveBuyerNames, buyerNameOf } = require('../../utils/poBuyerName');
  const names = await resolveBuyerNames(rows.map(r => r.get({ plain: true })));
  return rows.map(r => ({
    id: r.id, label: r.po_number || `PO #${r.id}`, sub: buyerNameOf(names, r) || null, status: r.status,
    at: iso(r.submitted_at || r.created_at), amount: num(r.total_amount), currency: r.currency || null, link: linkOf(r),
  }));
}

async function invoicePreview(where, n, link) {
  const rows = await models.Invoice.findAll({
    where, attributes: ['id', 'invoice_number', 'status', 'total_amount', 'currency', 'due_date'],
    order: [['due_date', 'ASC'], ['id', 'ASC']], limit: n,
  });
  return rows.map(r => ({
    id: r.id, label: r.invoice_number || `#${r.id}`, status: r.status, urgent: r.status === 'overdue',
    at: iso(r.due_date), amount: num(r.total_amount), currency: r.currency || null, link,
  }));
}

// ── 종류표 ─────────────────────────────────────────────────
const KINDS = [
  // ===== 주문·예약 =====
  {
    kind: 'new_orders', group: 'orders', roles: R,
    applies: (ctx) => staffAccess(ctx.user, ['access_pos']),
    guard: restaurantGuard,
    async run(ctx, g, { preview }) {
      const where = C.pendingOrdersWhere(rid(ctx));          // 빨간 점과 같은 함수
      const count = await models.Order.count({ where });
      const link = `/restaurant/${rid(ctx)}/live-orders`;
      let items = [];
      if (preview && count) {
        const rows = await models.Order.findAll({ where, attributes: ['id', 'order_number', 'customer_name', 'total_amount', 'status', 'createdAt'], order: [['createdAt', 'DESC']], limit: PREVIEW_N });
        items = rows.map(o => ({ id: o.id, label: `#${o.order_number || o.id}`, sub: o.customer_name || null, status: o.status, at: iso(o.createdAt), amount: num(o.total_amount), link }));
      }
      return { count, urgent: count, link, items };
    },
  },
  {
    kind: 'reservations_pending', group: 'orders', roles: R,
    applies: () => true,                                     // 예약 메뉴는 매장 사람 모두에게 보인다(MainLayout)
    guard: (ctx) => passGuard([checkRestaurantAccess], ctx.user, { url: `/api/reservations/restaurant/${rid(ctx)}/pending`, params: { restaurant_id: String(rid(ctx)) } }),
    async run(ctx, g, { preview }) {
      const where = { restaurant_id: rid(ctx), status: 'pending' };   // = GET /api/reservations/restaurant/:id/pending
      const count = await models.Reservation.count({ where });
      const link = `/restaurant/${rid(ctx)}/reservations`;
      let urgent = 0; let items = [];
      if (count) {
        const { tz, today } = await storeToday(rid(ctx));
        const rows = await models.Reservation.findAll({ where, attributes: ['id', 'guest_name', 'party_size', 'reserved_at', 'status'], order: [['reserved_at', 'ASC']] });
        const isToday = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz }) === today;
        urgent = rows.filter(r => isToday(r.reserved_at)).length;
        if (preview) items = rows.slice(0, PREVIEW_N).map(r => ({ id: r.id, label: r.guest_name, sub: null, party_size: r.party_size, at: iso(r.reserved_at), urgent: isToday(r.reserved_at), link }));
      }
      return { count, urgent, link, items };
    },
  },

  // ===== 발주·재고 =====
  {
    kind: 'reorder_needed', group: 'stock', roles: [...R, ...BRAND], heavy: true,
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'purchasing') : mgrPerm(ctx.user, 'products')),
    guard: buyerGuard('/api/purchase-orders/suggestions'),
    async run(ctx, g, { preview }) {
      const be = g.buyerEntity;
      if (!be || !['restaurant', 'brand'].includes(be.type)) return null;
      const crud = require('../../routes/purchase-orders-crud');
      // 발주 화면 제안 패널(GET /api/purchase-orders/suggestions)과 같은 함수
      const data = be.type === 'brand' ? await crud.brandStockItemSuggestionsFor(be.id) : await crud.restaurantSuggestionsFor(be);
      const s = (data && data.summary) || {};
      const count = (s.out || 0) + (s.order_now || 0);
      const link = '/pos/purchase-orders';
      let items = [];
      if (preview && count) {
        const all = [];
        for (const grp of data.groups || []) for (const it of grp.items || []) if (['out', 'order_now'].includes(it.status)) all.push(it);
        all.sort((a, b) => (a.status === b.status ? 0 : a.status === 'out' ? -1 : 1));
        items = all.slice(0, PREVIEW_N).map(it => ({ id: it.ingredient && it.ingredient.id, label: it.ingredient && it.ingredient.name, status: it.status, urgent: it.status === 'out', link }));
      }
      return { count, urgent: s.out || 0, link, items };
    },
  },
  {
    kind: 'po_drafts', group: 'stock', roles: [...R, ...BRAND],
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'purchasing') : mgrPerm(ctx.user, 'products')),
    guard: buyerGuard('/api/purchase-orders'),
    async run(ctx, g, { preview }) {
      const bw = buyerWhere(g); if (!bw) return null;
      const where = { ...bw, status: 'draft' };              // = 발주 대기 화면(GET /api/purchase-orders?status=draft)
      const count = await models.PurchaseOrder.count({ where });
      const link = '/pos/purchase-orders/staging';
      const items = preview && count ? await poPreview(where, PREVIEW_N, () => link) : [];
      return { count, urgent: 0, link, items };
    },
  },
  {
    kind: 'po_arriving', group: 'stock', roles: [...R, ...BRAND],
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'purchasing') : mgrPerm(ctx.user, 'products')),
    guard: buyerGuard('/api/purchase-orders'),
    async run(ctx, g, { preview }) {
      const bw = buyerWhere(g); if (!bw) return null;
      const { ARRIVING_STATUSES } = require('../../utils/poStatuses');
      const where = { ...bw, status: { [Op.in]: ARRIVING_STATUSES } };
      const count = await models.PurchaseOrder.count({ where });
      const urgent = count ? await models.PurchaseOrder.count({ where: { ...bw, status: 'delivered' } }) : 0;
      const link = '/pos/purchase-orders/history';             // 발주 대기(staging)는 안 보낸 것만 보임 — 받을 배송은 발주 기록 화면(Fable 판정 2026-12-09)
      const items = preview && count ? (await poPreview(where, PREVIEW_N, (r) => `/pos/purchase-orders/${r.id}`)).map(i => ({ ...i, urgent: i.status === 'delivered' })) : [];
      return { count, urgent, link, items };
    },
  },
  {
    kind: 'brand_menu_updates', group: 'stock', roles: R,
    applies: (ctx) => staffPerm(ctx.user, 'menu_management'),
    guard: restaurantGuard,
    async run(ctx) {
      const r = await C.brandMenuPending(rid(ctx));            // 빨간 점과 같은 함수
      return { count: r.count, urgent: 0, link: `/restaurant/${rid(ctx)}/brand-menu-updates`, items: [] };
    },
  },
  {
    kind: 'po_approvals', group: 'stock', roles: OWNER,
    applies: () => true,
    guard: (ctx) => passGuard([ownerScopeMw], ctx.user, { url: '/api/purchase-orders/pending-approval' }),
    async run(ctx, g, { preview }) {
      const ids = g.ownerRestaurantIds || [];
      if (!ids.length) return { count: 0, urgent: 0, link: '/pos/owner/po-approvals', items: [] };
      const where = C.poApprovalWhere(ids);                    // = 승인 화면 · 빨간 점
      const swhere = { entity_type: 'restaurant', entity_id: { [Op.in]: ids }, status: 'pending_approval' };  // 정기 발주 승인 대기(같은 화면 두 번째 목록)
      const [one, standing] = await Promise.all([models.PurchaseOrder.count({ where }), models.PurchaseOrderSchedule.count({ where: swhere })]);
      const link = '/pos/owner/po-approvals';
      const items = preview && one ? await poPreview(where, PREVIEW_N, () => link) : [];
      return { count: one + standing, urgent: 0, link, items, extra: { standing } };
    },
  },

  // ===== 판매자(받은 주문) =====
  {
    kind: 'incoming_orders', group: 'orders', roles: [...BRAND, ...FC, 'Supplier Admin'],
    applies: (ctx) => mgrPerm(ctx.user, 'operations'),
    guard: sellerGuard,
    async run(ctx, g, { preview }) {
      const sw = await C.livePoSellerWhere(ctx.user); if (!sw) return null;   // 빨간 점과 같은 범위
      const where = { ...sw, status: 'submitted' };
      const count = await models.PurchaseOrder.count({ where });
      const link = sellerOrdersLink(ctx.user.role);
      const items = preview && count ? await poPreview(where, PREVIEW_N, () => link) : [];
      return { count, urgent: count, link, items };
    },
  },
  {
    kind: 'orders_to_ship', group: 'orders', roles: [...BRAND, ...FC, 'Supplier Admin'],
    applies: (ctx) => mgrPerm(ctx.user, 'operations'),
    guard: sellerGuard,
    async run(ctx, g, { preview }) {
      const sw = await C.livePoSellerWhere(ctx.user); if (!sw) return null;
      // 보낼 주문 = 판매자 «할 일» 상태에서 새 주문(submitted — incoming_orders 가 센다)을 뺀 것: confirmed + shipped(일부 발송·옛 주문)
      //   (2026-12-12 설계 .claude/fable-design-20261212-seller-delivery-one-step.md §5-4 · = stats.confirmed + stats.shipped)
      const { SELLER_TODO_STATUSES } = require('../../utils/poStatuses');
      const where = { ...sw, status: { [Op.in]: SELLER_TODO_STATUSES.filter(st => st !== 'submitted') } };
      const count = await models.PurchaseOrder.count({ where });
      const link = sellerOrdersLink(ctx.user.role);             // 기본 탭이 «할 일»
      const items = preview && count ? await poPreview(where, PREVIEW_N, () => link) : [];
      return { count, urgent: 0, link, items };
    },
  },
  {
    kind: 'stock_short', group: 'orders', roles: BRAND,
    applies: (ctx) => mgrPerm(ctx.user, 'operations'),
    guard: sellerGuard,
    async run(ctx, g) {
      const se = g.sellerEntity;
      if (!se || se.type !== 'brand') return null;
      const bids = (Array.isArray(se.ids) && se.ids.length ? se.ids : [se.id]).filter(x => x != null);
      const count = await require('../../utils/sellerStockPool').stockShortOrderCount(bids);   // = 판매자 stats.stock_short
      return { count, urgent: count, link: sellerOrdersLink(ctx.user.role), items: [] };
    },
  },

  // ===== 공급업체 =====
  {
    kind: 'supplier_low_stock', group: 'stock', roles: SUP,
    applies: () => true,
    guard: supplierGuard,
    async run(ctx, g, { preview }) {
      const company = g.supplierCompany; if (!company) return null;
      const { isLowStockProduct } = require('../../utils/supplierTodoSignals');
      const rows = await models.SupplierProduct.findAll({
        where: { supplier_company_id: company.id, is_active: true },
        attributes: ['id', 'name', 'is_active', 'current_stock', 'low_stock_threshold', 'unit', 'product_kind'], order: [['name', 'ASC']],
      });
      const low = rows.filter(isLowStockProduct);                // = 공급업체 대시보드 low_stock_count
      const link = '/pos/supplier/inventory';
      const items = preview ? low.slice(0, PREVIEW_N).map(p => ({ id: p.id, label: p.name, urgent: (parseFloat(p.current_stock) || 0) <= 0, stock: num(p.current_stock), unit: p.unit || null, link })) : [];
      return { count: low.length, urgent: low.filter(p => (parseFloat(p.current_stock) || 0) <= 0).length, link, items };
    },
  },
  {
    kind: 'contract_requests', group: 'people', roles: SUP,
    applies: () => true,
    guard: supplierGuard,
    async run(ctx, g) {
      const company = g.supplierCompany; if (!company) return null;
      const count = await models.SupplierContract.count({ where: { supplier_company_id: company.id, status: 'requested' } });
      return { count, urgent: 0, link: '/pos/supplier/customers', items: [] };
    },
  },
  {
    kind: 'receivables_overdue', group: 'money', roles: SUP,
    applies: () => true,
    guard: supplierGuard,
    async run(ctx, g, { preview }) {
      const company = g.supplierCompany; if (!company) return null;
      const { isOverdueReceivable } = require('../../utils/supplierTodoSignals');
      const rows = await models.Invoice.findAll({
        where: { invoice_category: 'trade', issuer_type: 'supplier', issuer_id: company.id, status: 'pending_payment', due_date: { [Op.ne]: null } },
        attributes: ['id', 'invoice_number', 'status', 'total_amount', 'currency', 'due_date'], order: [['due_date', 'ASC']],
      });
      const now = new Date();
      const over = rows.filter(r => isOverdueReceivable(r, now));   // = 공급업체 대시보드 overdue_invoices_count
      const link = '/pos/supplier/trade-invoices?status=pending_payment';
      const items = preview ? over.slice(0, PREVIEW_N).map(r => ({ id: r.id, label: r.invoice_number || `#${r.id}`, urgent: true, at: iso(r.due_date), amount: num(r.total_amount), currency: r.currency || null, link })) : [];
      return { count: over.length, urgent: over.length, link, items };
    },
  },

  // ===== 돈 =====
  {
    kind: 'invoices_to_pay', group: 'money', roles: [...R, ...OWNER, ...BRAND, ...FC],
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'support') : mgrPerm(ctx.user, 'operations')),
    guard: async (ctx) => (R.includes(ctx.user.role) ? restaurantGuard(ctx) : { user: ctx.user }),
    async run(ctx, g, { preview }) {
      const where = await C.payableInvoicesWhere(ctx.user);   // 빨간 점과 같은 함수
      if (!where) return null;
      const count = await models.Invoice.count({ where });
      const urgent = count ? await models.Invoice.count({ where: { [Op.and]: [where, { status: 'overdue' }] } }) : 0;
      const link = invoicesLink(ctx);
      const items = preview && count ? await invoicePreview(where, PREVIEW_N, link) : [];
      return { count, urgent, link, items };
    },
  },

  // ===== 사람 =====
  {
    kind: 'leave_requests', group: 'people', roles: ['Restaurant Admin'],
    applies: () => true,
    guard: (ctx) => passGuard([require('../../routes/attendance-shared').admin], ctx.user, { url: `/api/restaurants/${rid(ctx)}/attendance/leave/requests`, params: { restaurantId: String(rid(ctx)) } }),
    async run(ctx, g, { preview }) {
      const where = { restaurant_id: rid(ctx), status: 'pending' };   // = GET .../attendance/leave/requests?status=pending (관리자)
      const count = await models.LeaveRequest.count({ where });
      const link = `/restaurant/${rid(ctx)}/attendance?tab=leave`;
      let urgent = 0; let items = [];
      if (count) {
        const { today } = await storeToday(rid(ctx));
        const soon = new Date(`${today}T00:00:00Z`); soon.setUTCDate(soon.getUTCDate() + 3);
        const soonStr = soon.toISOString().slice(0, 10);
        const rows = await models.LeaveRequest.findAll({
          where, include: [{ model: models.User, as: 'user', attributes: ['id', 'full_name', 'username'] }, { model: models.LeaveType, as: 'leaveType', attributes: ['id', 'name'] }],
          order: [['start_date', 'ASC'], ['id', 'ASC']],
        });
        urgent = rows.filter(r => String(r.start_date) <= soonStr).length;
        if (preview) items = rows.slice(0, PREVIEW_N).map(r => ({ id: r.id, label: (r.user && (r.user.full_name || r.user.username)) || `#${r.user_id}`, sub: r.leaveType ? r.leaveType.name : null, at: String(r.start_date), end: r.end_date ? String(r.end_date) : null, urgent: String(r.start_date) <= soonStr, link }));
      }
      return { count, urgent, link, items };
    },
  },
  {
    kind: 'payroll_issues', group: 'people', roles: ['Restaurant Admin'], heavy: true,
    applies: () => true,
    guard: (ctx) => passGuard([require('../../routes/payroll-shared').payrollAdmin], ctx.user, { url: `/api/restaurants/${rid(ctx)}/payroll/issues/count`, params: { restaurantId: String(rid(ctx)) } }),
    async run(ctx) {
      // = GET .../payroll/issues/count (급여 탭 배지와 같은 달 고르기 · 같은 계산 함수 utils/payrollFacts.buildMonth)
      const S = require('../../routes/payroll-shared');
      const F = require('../../utils/payrollFacts');
      const r = rid(ctx);
      const any = await S.StaffPaySetting.count({ where: { restaurant_id: r, is_active: true } });
      const link = `/restaurant/${r}/attendance?tab=payroll`;
      if (!any) return { count: 0, urgent: 0, link, items: [] };
      const store = await S.loadStore(r);
      const cur = new Date().toLocaleDateString('en-CA', { timeZone: store.tz }).slice(0, 7);
      const prev = F.prevMonth(cur);
      const prevRow = await models.PayrollMonth.findOne({ where: { restaurant_id: r, month: prev } });
      const target = prevRow?.status === 'finalized' ? cur : prev;
      const m = await F.buildMonth(r, target);
      return { count: m.red_count || 0, urgent: m.red_count || 0, link, items: [], extra: { month: target } };
    },
  },
  {
    kind: 'staff_requests', group: 'people', roles: ['Restaurant Admin', 'System Admin'],
    applies: () => true,
    guard: async (ctx) => ({ user: ctx.user }),
    async run(ctx, g, { preview }) {
      const { visibleRequestScope } = require('../../routes/context-requests');
      const scope = visibleRequestScope(ctx.user);             // = GET /api/context-requests/pending-count
      if (!scope) return null;
      const [[row]] = await require('../../config/database').sequelize.query(
        `SELECT COUNT(*) AS c FROM user_context_requests ucr WHERE ucr.status = 'pending' AND (${scope.sql})`,
        { replacements: scope.replacements });
      const count = Number(row.c) || 0;
      const link = ctx.user.role === 'System Admin' ? '/pos/admin/staff' : `/restaurant/${rid(ctx)}/staff`;
      return { count, urgent: 0, link, items: [] };
    },
  },

  // ===== 시스템 관리자 =====
  {
    kind: 'support_open', group: 'news', roles: SA,
    applies: () => true,
    guard: async (ctx) => ({ user: ctx.user }),
    async run(ctx, g, { preview }) {
      const where = { status: 'open' };                        // = 빨간 점 systemInquiry
      const count = await models.SupportTicket.count({ where });
      const link = '/pos/admin/support';
      let items = [];
      if (preview && count) {
        const rows = await models.SupportTicket.findAll({ where, attributes: ['id', 'ticketNumber', 'subject', 'restaurantName', 'createdAt'], order: [['createdAt', 'DESC']], limit: PREVIEW_N });
        items = rows.map(t => ({ id: t.id, label: t.subject || t.ticketNumber, sub: t.restaurantName || null, at: iso(t.createdAt), link }));
      }
      return { count, urgent: 0, link, items };
    },
  },
  {
    kind: 'overdue_invoices_all', group: 'money', roles: SA,
    applies: () => true,
    guard: async (ctx) => ({ user: ctx.user }),
    async run(ctx, g, { preview }) {
      // = GET /api/admin-reports/overdue-invoices (데모 매장 제외)
      const demo = (await models.Restaurant.findAll({ where: { is_demo: true }, attributes: ['id'], raw: true })).map(r => r.id);
      const where = { status: 'overdue', ...(demo.length ? { restaurant_id: { [Op.notIn]: demo } } : {}) };
      const count = await models.Invoice.count({ where });
      const link = '/pos/admin/invoices';
      const items = preview && count ? await invoicePreview(where, PREVIEW_N, link) : [];
      return { count, urgent: count, link, items };
    },
  },
  {
    kind: 'system_alerts', group: 'news', roles: SA,
    applies: () => true,
    guard: async (ctx) => ({ user: ctx.user }),
    async run() {
      // = GET /api/system-logs/alerts-summary 의 criticalCount (지난 24시간 · 오류(error)는 할 일이 아니라 세지 않는다)
      const h24 = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const count = await models.SystemLog.count({ where: { timestamp: { [Op.gte]: h24 }, level: 'critical' } });
      return { count, urgent: count, link: '/pos/admin/logs', items: [] };
    },
  },

  // ===== 소식(공지·문의) — 빨간 점 계산(computeBadgeCounts) 그대로 =====
  {
    kind: 'notices_unread', group: 'news', roles: [...R, ...OWNER, ...BRAND, ...FC, ...SUP, ...SA],
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'support') : mgrPerm(ctx.user, 'communication')),
    guard: async (ctx) => ({ user: ctx.user }),
    async run(ctx) {
      const b = await ctx.badges();
      return { count: (b.notices || 0) + ((b.unreadComments && b.unreadComments.notices) || 0), urgent: 0, link: noticesLink(ctx), items: [] };
    },
  },
  {
    kind: 'inquiries', group: 'news', roles: [...R, ...OWNER, ...BRAND, ...FC, ...SUP],
    applies: (ctx) => (R.includes(ctx.user.role) ? staffPerm(ctx.user, 'support') : mgrPerm(ctx.user, 'communication')),
    guard: async (ctx) => ({ user: ctx.user }),
    async run(ctx) {
      const b = await ctx.badges();
      const uc = b.unreadComments || {};
      // 열린 운영 문의(오너·브랜드·푸드코트가 답할 것) + 내 문의에 온 안 읽은 답
      const count = (b.operationInquiry || 0) + (uc.systemInquiry || 0) + (uc.operationInquiry || 0);
      return { count, urgent: 0, link: inquiriesLink(ctx, b), items: [] };
    },
  },
];

// 오너 범위 가드 — 승인 화면(routes/purchase-orders-approval.js requireOwnerScope)과 같은 함수로 범위를 푼다.
//   (그 미들웨어는 라우트 파일 안에만 있고 내보내지 않아, 같은 판정 함수 resolveOwnerRestaurantIds 로 같은 모양을 만든다.)
async function ownerScopeMw(req, res, next) {
  const { resolveOwnerRestaurantIds } = require('../../utils/poOwnerApproval');
  const ids = await resolveOwnerRestaurantIds(req.user);
  if (!ids.length) return res.status(403).json({ success: false });
  req.ownerRestaurantIds = ids;
  return next();
}

function sellerOrdersLink(role) {
  if (role === 'Supplier Admin' || role === 'Supplier Staff') return '/pos/supplier/orders';
  if (role === 'Foodcourt General' || role === 'Foodcourt Manager') return '/pos/foodcourt/general/incoming-orders';
  return '/pos/brand/general/incoming-orders';
}
function invoicesLink(ctx) {
  const role = ctx.user.role;
  if (R.includes(role)) return `/restaurant/${rid(ctx)}/invoices`;
  if (role === 'Restaurant Owner') return '/pos/owner/invoices';
  if (BRAND.includes(role)) return '/pos/brand/invoices';
  if (FC.includes(role)) return '/pos/foodcourt/invoices';
  return null;
}
function noticesLink(ctx) {
  const role = ctx.user.role;
  if (R.includes(role)) return `/restaurant/${rid(ctx)}/notices`;
  if (role === 'Restaurant Owner') return '/pos/owner/notices';
  if (BRAND.includes(role)) return '/pos/brand/general/notices';
  if (FC.includes(role)) return '/pos/foodcourt/general/notices';
  if (SUP.includes(role)) return '/pos/supplier/notices';
  return '/pos/admin/notices';
}
function inquiriesLink(ctx, b) {
  const role = ctx.user.role;
  const uc = (b && b.unreadComments) || {};
  const sys = !(b && b.operationInquiry) && !uc.operationInquiry && uc.systemInquiry;   // 시스템 문의 답만 있으면 그쪽으로
  if (R.includes(role)) return `/restaurant/${rid(ctx)}/${sys ? 'support' : 'operation-inquiry'}`;
  if (role === 'Restaurant Owner') return `/pos/owner/${sys ? 'system-inquiry' : 'operation-inquiry'}`;
  if (BRAND.includes(role)) return `/pos/brand/general/${sys ? 'system-inquiry' : 'operation-inquiry'}`;
  if (FC.includes(role)) return `/pos/foodcourt/general/${sys ? 'system-inquiry' : 'operation-inquiry'}`;
  return '/pos/supplier/system-inquiry';
}

const GROUPS = ['orders', 'stock', 'money', 'people', 'news'];

module.exports = { KINDS, GROUPS };
