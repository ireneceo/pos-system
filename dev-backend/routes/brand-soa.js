/**
 * Brand-side SOA (Statement of Account) endpoints — BG → Restaurant trade flow.
 *
 * Mirror of routes/supplier.js SOA flow but issuer_type='brand', issuer_id=brand.id.
 * Buyer (Restaurant) is identified by Restaurant.id (with brand_billing_terms set).
 *
 * Endpoints:
 *   GET  /api/brand/soa/current
 *     → Aggregate unpaid trade invoices issued by THIS brand to its restaurants
 *       whose brand_billing_terms.invoice_cycle === 'monthly_soa'.
 *       Grouped by restaurant.
 *
 *   POST /api/brand/soa/:restaurantId/remind
 *     → Send a reminder email to that restaurant's recipients (Admin + Owner).
 *       Uses 'monthly_soa' notification category.
 *
 * Auth: authenticateToken + requireBrandScope.
 *  - BG/Brand Manager → resolved to user's owned brand IDs.
 *  - System Admin → can override via ?brand_id=N (otherwise unfiltered).
 */

const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const {
  Invoice,
  InvoiceItem,
  Restaurant,
  Brand
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireBrandScope } = require('../middleware/brandScope');
const { currencySymbol } = require('../utils/currency');
const {
  sendNotificationBatch,
  getRestaurantAdminAndOwnerIds
} = require('../utils/notificationService');

const FRONTEND_BASE_URL = process.env.FRONTEND_URL ||
  (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');

/**
 * Resolve which brand id(s) this request operates on.
 * Returns array of brand ids (length 1 for BG with explicit brand, or all owned).
 */
function brandIdsFromScope(req) {
  const scope = req.brandScope;
  if (scope.isAdmin) {
    return scope.brandId != null ? [scope.brandId] : null; // null = all brands
  }
  return scope.brandId != null ? [scope.brandId] : scope.ownedBrandIds;
}

// ──────────────────────────────────────────────────────────────────────────────
// GET /api/brand/soa/current
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/brand/soa/current',
  authenticateToken,
  requireBrandScope(),
  async (req, res) => {
    try {
      const brandIds = brandIdsFromScope(req);

      // 1. Find this brand's restaurants whose brand_billing_terms.invoice_cycle === 'monthly_soa'
      const restaurantWhere = {};
      if (brandIds) restaurantWhere.brand_id = brandIds;
      const restaurants = await Restaurant.findAll({
        where: restaurantWhere,
        attributes: ['id', 'name', 'brand_id', 'brand_billing_terms']
      });

      const monthlyRestaurants = restaurants.filter(r =>
        r.brand_billing_terms?.invoice_cycle === 'monthly_soa'
      );
      if (monthlyRestaurants.length === 0) {
        return res.json({ success: true, data: { groups: [] } });
      }

      const restaurantIds = monthlyRestaurants.map(r => r.id);
      const brandIdsInUse = [...new Set(monthlyRestaurants.map(r => r.brand_id))];

      // 2. Fetch unpaid trade invoices issued by these brands to these restaurants
      const invoices = await Invoice.findAll({
        where: {
          invoice_category: 'trade',
          issuer_type: 'brand',
          issuer_id: brandIdsInUse,
          payer_type: 'restaurant',
          payer_id: restaurantIds,
          status: { [Op.in]: ['pending_payment', 'overdue', 'pending'] }
        },
        include: [{ model: InvoiceItem, as: 'items' }],
        order: [['payer_id', 'ASC'], ['createdAt', 'DESC']]
      });

      // 3. Group by restaurant (payer_id)
      const restaurantById = new Map(monthlyRestaurants.map(r => [r.id, r]));
      const grouped = new Map();
      for (const inv of invoices) {
        const restaurant = restaurantById.get(inv.payer_id);
        if (!restaurant) continue;
        // Ensure invoice issuer matches the restaurant's brand
        if (inv.issuer_id !== restaurant.brand_id) continue;

        const key = `r:${restaurant.id}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            seller_type: 'brand',
            seller_id: restaurant.brand_id,
            buyer: {
              entity_type: 'restaurant',
              entity_id: restaurant.id,
              name: restaurant.name
            },
            payment_terms: restaurant.brand_billing_terms || null,
            invoices: [],
            subtotal: 0,
            total: 0,
            count: 0,
            currency: inv.currency || restaurant.brand_billing_terms?.currency || 'MYR'
          });
        }
        const g = grouped.get(key);
        g.invoices.push(inv.toJSON());
        g.subtotal += Number(inv.subtotal || 0);
        g.total += Number(inv.total_amount || 0);
        g.count += 1;
      }

      for (const g of grouped.values()) {
        g.subtotal = Math.round(g.subtotal * 100) / 100;
        g.total = Math.round(g.total * 100) / 100;
      }

      res.json({ success: true, data: { groups: Array.from(grouped.values()) } });
    } catch (err) {
      console.error('GET /api/brand/soa/current error:', err);
      res.status(500).json({ success: false, message: 'Failed to load SOA' });
    }
  }
);

// ──────────────────────────────────────────────────────────────────────────────
// POST /api/brand/soa/:restaurantId/remind
// ──────────────────────────────────────────────────────────────────────────────
router.post(
  '/brand/soa/:restaurantId/remind',
  authenticateToken,
  requireBrandScope(),
  async (req, res) => {
    try {
      const restaurantId = parseInt(req.params.restaurantId, 10);
      if (!Number.isFinite(restaurantId)) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }
      const brandIds = brandIdsFromScope(req);

      const restaurant = await Restaurant.findByPk(restaurantId, {
        attributes: ['id', 'name', 'brand_id', 'admin_id', 'brand_billing_terms']
      });
      if (!restaurant || !restaurant.brand_id) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }
      if (brandIds && !brandIds.includes(restaurant.brand_id)) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }

      // Fetch unpaid invoices
      const invoices = await Invoice.findAll({
        where: {
          invoice_category: 'trade',
          issuer_type: 'brand',
          issuer_id: restaurant.brand_id,
          payer_type: 'restaurant',
          payer_id: restaurant.id,
          status: { [Op.in]: ['pending_payment', 'overdue', 'pending'] }
        }
      });
      if (invoices.length === 0) {
        return res.status(400).json({ success: false, message: 'No unpaid invoices to remind' });
      }

      const totalDue = invoices.reduce((s, i) => s + Number(i.total_amount || 0), 0);
      const currency = invoices[0]?.currency || 'MYR';

      // Recipients = Restaurant Admin + Restaurant Owner
      const recipients = new Set(await getRestaurantAdminAndOwnerIds(restaurant.id));

      if (recipients.size === 0) {
        return res.status(400).json({ success: false, message: 'No recipients found' });
      }

      const brand = await Brand.findByPk(restaurant.brand_id, { attributes: ['name'] });
      const sellerName = brand?.name || 'Brand';
      // 2026-10-22 notification-addressee: 공통 틀 + 수신자마다 자격(매장/오너) + 그 자격 청구서 화면 버튼
      const { getRestaurantAddressees } = require('../utils/notificationService');
      const { mailFor } = require('../utils/notificationAddressee');
      const { goLink } = require('../utils/notificationLinks');
      const { unpaidReminderEmail } = require('../utils/notificationTemplates');
      const addressees = await getRestaurantAddressees(restaurant.id);
      await sendNotificationBatch(Array.from(recipients), 'monthly_soa', mailFor(addressees, (a) =>
        unpaidReminderEmail({ sellerName, count: invoices.length, totalDue, currency, link: goLink(a, 'trade_invoices_buyer') })));

      res.json({
        success: true,
        data: { recipientCount: recipients.size, invoiceCount: invoices.length }
      });
    } catch (err) {
      console.error('POST /api/brand/soa/:id/remind error:', err);
      res.status(500).json({ success: false, message: 'Failed to send reminder' });
    }
  }
);

// ──────────────────────────────────────────────────────────────────────────────
// POST /api/brand/soa/:restaurantId/generate
// On-demand monthly statement — bundle this restaurant's currently-unbundled brand
// trade invoices into a SOA NOW (instead of waiting for the 1st-of-month cron).
// Idempotent: only unbundled invoices are picked. (2026-06-15)
// ──────────────────────────────────────────────────────────────────────────────
router.post(
  '/brand/soa/:restaurantId/generate',
  authenticateToken,
  requireBrandScope(),
  async (req, res) => {
    try {
      const restaurantId = parseInt(req.params.restaurantId, 10);
      if (!Number.isFinite(restaurantId)) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }
      const brandIds = brandIdsFromScope(req);
      const restaurant = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'brand_id'] });
      if (!restaurant || !restaurant.brand_id) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }
      if (brandIds && !brandIds.includes(restaurant.brand_id)) {
        return res.status(404).json({ success: false, message: 'Restaurant not found' });
      }

      // 기간은 사람이 고를 수 있다(안 고르면 지난달). **날짜 문자열 그대로 넘긴다** —
      // 시각으로 바꾸는 것도, 「미래인가」 판정도 구매 매장 타임존을 아는 서비스가 한 곳에서 한다.
      const { period_start, period_end } = req.body || {};
      const bad = (v) => v !== undefined && v !== null && v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v));
      if (bad(period_start) || bad(period_end)) {
        return res.status(400).json({ success: false, message: 'period_start / period_end must be YYYY-MM-DD' });
      }
      const periodStartDay = period_start || null;
      const periodEndDay = period_end || null;
      if ((periodStartDay && !periodEndDay) || (!periodStartDay && periodEndDay)) {
        return res.status(400).json({ success: false, message: 'Provide both period_start and period_end, or neither' });
      }
      // «이번 달(오늘까지)» 은 날짜 대신 뜻만 받는다 — 오늘은 매장 달력으로 서비스가 정한다 (2026-10-30)
      const { period } = req.body || {};
      if (period !== undefined && period !== null && period !== '' && period !== 'this_month') {
        return res.status(400).json({ success: false, message: 'period must be this_month' });
      }
      if (period === 'this_month' && (periodStartDay || periodEndDay)) {
        return res.status(400).json({ success: false, message: 'Send either period or period_start/period_end' });
      }
      const periodPreset = period === 'this_month' ? 'this_month' : null;

      const { generateSoaNow } = require('../services/soaScheduler');
      const result = await generateSoaNow({ issuerType: 'brand', issuerId: restaurant.brand_id, restaurantId, periodStartDay, periodEndDay, periodPreset });
      if (!result.issued) {
        if (result.reason === 'period_end_in_future') {
          return res.status(400).json({ success: false, code: result.reason, message: 'period_end cannot be in the future' });
        }
        if (result.reason === 'period_out_of_order') {
          return res.status(400).json({ success: false, code: result.reason, message: 'period_start must be on or before period_end' });
        }
        const msg = result.reason === 'no_invoices'
          ? 'No unbilled invoices to statement (nothing outstanding to bundle).'
          : 'Could not generate statement.';
        return res.status(400).json({ success: false, code: result.reason, message: msg });
      }
      // 받는 사람이 없으면 정산서는 만들고 메일만 건너뛴다 — 화면이 «관리자 이메일을 넣으세요» 를 띄운다 (2026-09-29 soa2 §5-A)
      res.json({ success: true, data: { soa_invoice_id: result.soaId, mailed: result.mailed !== false, warning: result.mailed === false ? 'no_recipients' : null } });
    } catch (err) {
      console.error('POST /api/brand/soa/:id/generate error:', err);
      res.status(500).json({ success: false, message: 'Failed to generate statement' });
    }
  }
);

// ──────────────────────────────────────────────────────────────────────────────
// GET /api/brand/trade-invoices
// List trade invoices issued by this brand (across all its restaurants).
// Used by BG/Brand Manager TradeInvoicesPage. Mirrors supplier trade invoice list.
// ──────────────────────────────────────────────────────────────────────────────
router.get(
  '/brand/trade-invoices',
  authenticateToken,
  requireBrandScope(),
  async (req, res) => {
    try {
      const brandIds = brandIdsFromScope(req);
      const where = {
        // 정산서에 묶인 손 청구서(서비스 등)도 보여야 정산서 총액 = 보이는 줄 합 (2026-11-29 Fable 설계 §3-⑤)
        [Op.or]: [
          { invoice_category: { [Op.in]: ['trade', 'soa'] } },
          { parent_soa_invoice_id: { [Op.ne]: null } }
        ],
        issuer_type: 'brand'
      };
      if (brandIds) where.issuer_id = brandIds;
      if (req.query.status && req.query.status !== 'all') where.status = req.query.status;
      if (req.query.from || req.query.to) {
        where.createdAt = {};
        if (req.query.from) where.createdAt[Op.gte] = new Date(req.query.from);
        if (req.query.to) where.createdAt[Op.lte] = new Date(req.query.to + 'T23:59:59.999Z');
      }

      const invoices = await Invoice.findAll({
        where,
        include: [{ model: InvoiceItem, as: 'items' }],
        order: [['createdAt', 'DESC']],
        limit: 500
      });

      // Resolve buyer name (Restaurant) for each invoice
      const restaurantIds = [...new Set(invoices
        .filter(i => i.payer_type === 'restaurant' && i.payer_id)
        .map(i => i.payer_id))];
      const restaurants = restaurantIds.length > 0
        ? await Restaurant.findAll({ where: { id: restaurantIds }, attributes: ['id', 'name', 'brand_id', 'brand_billing_terms'] })
        : [];
      const restaurantById = new Map(restaurants.map(r => [r.id, r]));
      const { collectModeOf } = require('../utils/payViaSoa');

      const data = invoices.map(inv => {
        const obj = inv.toJSON();
        const r = inv.payer_type === 'restaurant' ? restaurantById.get(inv.payer_id) : null;
        obj.buyer_name = r?.name || null;
        obj.buyer_entity_type = inv.payer_type === 'restaurant' ? 'restaurant' : null;
        // «받을 돈» 보기 구분 — 월 정산 고객의 건별 청구서·직영은 빠진다(2026-12-12 설계 §6-2)
        obj.collect_mode = collectModeOf(obj, r);
        return obj;
      });

      res.json({ success: true, data });
    } catch (err) {
      console.error('GET /api/brand/trade-invoices error:', err);
      res.status(500).json({ success: false, message: 'Failed to load trade invoices' });
    }
  }
);

module.exports = router;
