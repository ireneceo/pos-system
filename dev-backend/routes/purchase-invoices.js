/**
 * Purchase Invoices — Sprint 4 (Supply Chain Design 4)
 *
 * Buyer-facing trade invoice endpoints (Restaurant / Brand / Foodcourt).
 * Trade invoices are issued by sellers (Supplier / Brand / Foodcourt) on PO receive
 * (see services/purchaseOrderService.js).
 *
 * 3 endpoints — all require: authenticateToken + requireBuyerRole
 *
 * IDOR defense: payer match enforced on every :id operation.
 */

const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const {
  Invoice,
  InvoiceItem,
  PurchaseOrder,
  SupplierContract,
  SupplierCompany,
  Brand,
  Foodcourt,
  Restaurant
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { currencySymbol } = require('../utils/currency');
const { escapeHtml: esc, printDocCsp } = require('../utils/htmlEscape');

router.use('/purchase-invoices', authenticateToken, requireBuyerRole);

// ============================================
// Helpers
// ============================================

/**
 * Resolve payer filter (payer_type, payer_id) from buyer entity.
 *  - restaurant → ('restaurant', restaurant.id)
 *  - brand → ('brand_manager', brand.owner_id)
 *  - foodcourt → ('foodcourt_manager', foodcourt.owner_id)
 *
 * Returns null when the buyer entity has no resolvable payer.
 */
async function resolvePayerForBuyer(buyerEntity) {
  if (!buyerEntity) return null;
  if (buyerEntity.type === 'restaurant') {
    return { payer_type: 'restaurant', payer_id: buyerEntity.id };
  }
  if (buyerEntity.type === 'brand') {
    const b = await Brand.findByPk(buyerEntity.id, { attributes: ['id', 'owner_id'] });
    if (!b || !b.owner_id) return null;
    return { payer_type: 'brand_manager', payer_id: b.owner_id };
  }
  if (buyerEntity.type === 'foodcourt') {
    const f = await Foodcourt.findByPk(buyerEntity.id, { attributes: ['id', 'owner_id'] });
    if (!f || !f.owner_id) return null;
    return { payer_type: 'foodcourt_manager', payer_id: f.owner_id };
  }
  return null;
}

function checkPayerMatch(invoice, payer) {
  if (!payer) return false;
  return invoice.payer_type === payer.payer_type
    && parseInt(invoice.payer_id, 10) === parseInt(payer.payer_id, 10);
}

/** Resolve issuer info for display. */
async function resolveIssuerInfo(invoice) {
  try {
    const t = invoice.issuer_type;
    const id = invoice.issuer_id;
    if (!id) return { id: null, type: t || 'system_admin', name: 'System Admin' };
    if (t === 'supplier') {
      const c = await SupplierCompany.findByPk(id, { attributes: ['id', 'name', 'company_name', 'email'] });
      return c ? { id: c.id, type: 'supplier', name: c.company_name || c.name, email: c.email } : null;
    }
    if (t === 'brand') {
      const b = await Brand.findByPk(id, { attributes: ['id', 'name'] });
      return b ? { id: b.id, type: 'brand', name: b.name } : null;
    }
    if (t === 'foodcourt') {
      const f = await Foodcourt.findByPk(id, { attributes: ['id', 'name'] });
      return f ? { id: f.id, type: 'foodcourt', name: f.name } : null;
    }
    return { id, type: t || 'system_admin', name: 'System Admin' };
  } catch (e) {
    console.error('[purchase-invoices] resolveIssuerInfo error:', e.message);
    return null;
  }
}

// ============================================
// 7. GET /api/purchase-invoices
// ============================================
router.get('/purchase-invoices', async (req, res) => {
  try {
    if (!req.buyerEntity && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Buyer scope required' });
    }
    const payer = await resolvePayerForBuyer(req.buyerEntity);
    // System Admin without override → list all trade invoices (admin view)
    if (!payer && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Could not resolve payer for this buyer' });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    const where = { invoice_category: 'trade' };
    if (payer) {
      where.payer_type = payer.payer_type;
      where.payer_id = payer.payer_id;
    }
    if (req.query.status) where.status = req.query.status;

    const { rows, count } = await Invoice.findAndCountAll({
      where,
      include: [{ model: InvoiceItem, as: 'items' }],
      order: [['createdAt', 'DESC']],
      limit,
      offset,
      distinct: true
    });

    const data = await Promise.all(rows.map(async (inv) => {
      const obj = inv.toJSON();
      obj.issuer = await resolveIssuerInfo(inv);
      return obj;
    }));

    res.json({
      success: true,
      data,
      pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
    });
  } catch (err) {
    console.error('GET /api/purchase-invoices error:', err);
    res.status(500).json({ success: false, message: 'Failed to load purchase invoices' });
  }
});

// ============================================
// POST /api/purchase-invoices/soa/external/:supplierCompanyId/issue
//   외부(미가입) 공급업체 정산서 «지금 만들기» — 구매자가 누른다 (2026-10-07 Fable 판정 ⑩ A-3)
//   body { period_start?: 'YYYY-MM-DD', period_end?: 'YYYY-MM-DD' } — 없으면 지난달 1일~말일(매장 달력)
//   가입 공급업체 403 NOT_EXTERNAL · 월별 조건 아님 400 BAD_TERMS · 묶을 것 없음 200 issued:false
//   (defined BEFORE /:id to avoid collision)
// ============================================
router.post('/purchase-invoices/soa/external/:supplierCompanyId/issue', async (req, res) => {
  try {
    if (!req.buyerEntity) return res.status(400).json({ success: false, message: 'Buyer scope required' });
    if (!['restaurant', 'brand', 'foodcourt'].includes(req.buyerEntity.type)) {
      return res.status(400).json({ success: false, message: 'Pick a store first' });
    }
    const supplierId = parseInt(req.params.supplierCompanyId, 10);
    if (!Number.isFinite(supplierId)) return res.status(404).json({ success: false, message: 'Supplier not found' });
    const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const { period_start, period_end } = req.body || {};
    if ((period_start && !isDay(period_start)) || (period_end && !isDay(period_end))) {
      return res.status(400).json({ success: false, message: 'period_start / period_end must be YYYY-MM-DD' });
    }
    const { generateExternalSupplierSoaNow } = require('../services/soaScheduler');
    const r = await generateExternalSupplierSoaNow({
      supplierId,
      buyerEntityType: req.buyerEntity.type,
      buyerEntityId: req.buyerEntity.id,
      periodStartDay: period_start || null,
      periodEndDay: period_end || null,
    });
    if (r.reason === 'seller_not_found') return res.status(404).json({ success: false, message: 'Supplier not found' });
    if (r.reason === 'not_external') return res.status(403).json({ success: false, code: 'NOT_EXTERNAL', message: 'This supplier uses the app — they issue their own statements.' });
    if (r.reason === 'bad_terms') return res.status(400).json({ success: false, code: 'BAD_TERMS', message: 'Turn on monthly statements for this supplier first (supplier settings).' });
    if (r.reason === 'period_end_in_future' || r.reason === 'period_out_of_order') {
      return res.status(400).json({ success: false, code: r.reason.toUpperCase(), message: 'Check the statement period.' });
    }
    res.json({ success: true, data: { issued: !!r.issued, soa_id: r.soaId || null, reason: r.reason || null } });
  } catch (err) {
    console.error('POST /api/purchase-invoices/soa/external/:id/issue error:', err);
    res.status(500).json({ success: false, message: 'Failed to create statement' });
  }
});

// ============================================
// 9. GET /api/purchase-invoices/soa/current
//    (defined BEFORE /:id to avoid collision)
// ============================================
router.get('/purchase-invoices/soa/current', async (req, res) => {
  try {
    if (!req.buyerEntity && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Buyer scope required' });
    }
    const payer = await resolvePayerForBuyer(req.buyerEntity);
    if (!payer && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Could not resolve payer for this buyer' });
    }

    const where = {
      invoice_category: 'trade',
      // Include supplier/brand/foodcourt seller invoices — BG/FG trade billing parity
      issuer_type: { [Op.in]: ['supplier', 'brand', 'foodcourt'] },
      status: { [Op.in]: ['pending_payment', 'overdue', 'pending'] }
    };
    if (payer) {
      where.payer_type = payer.payer_type;
      where.payer_id = payer.payer_id;
    }

    const invoices = await Invoice.findAll({
      where,
      include: [{ model: InvoiceItem, as: 'items' }],
      order: [['issuer_type', 'ASC'], ['issuer_id', 'ASC'], ['createdAt', 'DESC']]
    });

    // Filter by monthly_soa terms only — terms source depends on issuer_type:
    //   supplier  → SupplierContract.payment_terms (buyer ↔ supplier)
    //   brand     → Restaurant.brand_billing_terms (only when payer_type='restaurant')
    //   foodcourt → Restaurant.foodcourt_billing_terms (only when payer_type='restaurant')
    // 월결제 판별은 utils/payViaSoa.monthlySoaTermsFor 한 곳 (2026-09-29 soa2 §5-B) —
    //   인보이스 목록의 pay_via_soa · 결제 라우트 가드와 **같은 함수**다.
    const { monthlySoaTermsFor } = require('../utils/payViaSoa');
    const grouped = new Map();
    for (const inv of invoices) {
      const sellerId = inv.issuer_id;
      if (!sellerId) continue;
      const m = await monthlySoaTermsFor(inv);
      if (!m) continue;

      const key = `${m.seller_type[0]}:${sellerId}`;
      if (!grouped.has(key)) {
        if (m.seller_type === 'supplier') {
          const supplier = await SupplierCompany.findByPk(sellerId, { attributes: ['id', 'name', 'company_name'] });
          const sellerInfo = supplier ? { id: supplier.id, name: supplier.company_name || supplier.name } : null;
          grouped.set(key, {
            seller_type: 'supplier',
            supplier_company_id: sellerId,
            seller: sellerInfo,
            // Legacy alias retained for backward compatibility with older UI consumers.
            supplier: sellerInfo,
            payment_terms: m.payment_terms || null,
            contract_id: m.contract_id,
            invoices: [], subtotal: 0, total: 0, count: 0,
            currency: inv.currency || 'MYR'
          });
        } else if (m.seller_type === 'brand') {
          const brand = await Brand.findByPk(sellerId, { attributes: ['id', 'name'] });
          grouped.set(key, {
            seller_type: 'brand',
            brand_id: sellerId,
            seller: brand ? { id: brand.id, name: brand.name } : null,
            payment_terms: m.payment_terms || null,
            invoices: [], subtotal: 0, total: 0, count: 0,
            currency: inv.currency || 'MYR'
          });
        } else {
          const fc = await Foodcourt.findByPk(sellerId, { attributes: ['id', 'name'] });
          grouped.set(key, {
            seller_type: 'foodcourt',
            foodcourt_id: sellerId,
            seller: fc ? { id: fc.id, name: fc.name } : null,
            payment_terms: m.payment_terms || null,
            invoices: [], subtotal: 0, total: 0, count: 0,
            currency: inv.currency || 'MYR'
          });
        }
      }
      const g = grouped.get(key);
      g.invoices.push(inv.toJSON());
      g.subtotal += Number(inv.subtotal || 0);
      g.total += Number(inv.total_amount || 0);
      g.count += 1;
    }

    // Round
    for (const g of grouped.values()) {
      g.subtotal = Math.round(g.subtotal * 100) / 100;
      g.total = Math.round(g.total * 100) / 100;
    }

    res.json({ success: true, data: { groups: Array.from(grouped.values()) } });
  } catch (err) {
    console.error('GET /api/purchase-invoices/soa/current error:', err);
    res.status(500).json({ success: false, message: 'Failed to load SOA' });
  }
});

// ============================================
// POST /api/purchase-invoices/soa/:supplierCompanyId/pay
// — supplier 의 모든 monthly_soa contract 미결 인보이스 일괄 payment_submitted
// ============================================
router.post('/purchase-invoices/soa/:supplierCompanyId/pay', async (req, res) => {
  try {
    if (!req.buyerEntity) {
      return res.status(400).json({ success: false, message: 'Buyer scope required' });
    }
    const supplierId = parseInt(req.params.supplierCompanyId, 10);
    if (!Number.isFinite(supplierId)) {
      return res.status(400).json({ success: false, message: 'Invalid supplier id' });
    }
    const payer = await resolvePayerForBuyer(req.buyerEntity);
    if (!payer) {
      return res.status(400).json({ success: false, message: 'Could not resolve payer' });
    }
    // monthly_soa contract 확인
    const contract = await SupplierContract.findOne({
      where: {
        supplier_company_id: supplierId,
        entity_type: req.buyerEntity.type,
        entity_id: req.buyerEntity.id,
        status: 'active'
      }
    });
    if (!contract || contract.payment_terms?.invoice_cycle !== 'monthly_soa') {
      return res.status(400).json({ success: false, message: 'No active monthly_soa contract with this supplier' });
    }

    const invoices = await Invoice.findAll({
      where: {
        invoice_category: 'trade',
        issuer_type: 'supplier',
        issuer_id: supplierId,
        payer_type: payer.payer_type,
        payer_id: payer.payer_id,
        status: { [Op.in]: ['pending_payment', 'overdue'] }
      }
    });
    const now = new Date();
    let count = 0;
    for (const inv of invoices) {
      await inv.update({ status: 'payment_submitted', payment_submitted_at: now });
      count++;
    }
    res.json({ success: true, data: { count, total_invoices: invoices.length } });
  } catch (err) {
    console.error('POST /api/purchase-invoices/soa/:supplierCompanyId/pay error:', err);
    res.status(500).json({ success: false, message: 'Failed to submit SOA payment' });
  }
});

// ============================================
// GET /api/purchase-invoices/soa/:supplierCompanyId/pdf
// — SOA 표지 + 포함 인보이스 한 PDF (HTML 응답, 브라우저 인쇄 → PDF)
// ============================================
router.get('/purchase-invoices/soa/:supplierCompanyId/pdf', async (req, res) => {
  try {
    if (!req.buyerEntity) {
      return res.status(400).json({ success: false, message: 'Buyer scope required' });
    }
    const supplierId = parseInt(req.params.supplierCompanyId, 10);
    const payer = await resolvePayerForBuyer(req.buyerEntity);
    if (!payer) {
      return res.status(400).json({ success: false, message: 'Could not resolve payer' });
    }
    const supplier = await SupplierCompany.findByPk(supplierId, { attributes: ['id', 'name', 'company_name', 'address', 'email', 'phone'] });
    const invoices = await Invoice.findAll({
      where: {
        invoice_category: 'trade',
        issuer_type: 'supplier',
        issuer_id: supplierId,
        payer_type: payer.payer_type,
        payer_id: payer.payer_id,
        status: { [Op.in]: ['pending_payment', 'overdue', 'payment_submitted'] }
      },
      include: [{ model: InvoiceItem, as: 'items' }],
      order: [['issued_at', 'ASC']]
    });
    if (invoices.length === 0) {
      return res.status(404).json({ success: false, message: 'No SOA invoices' });
    }

    const total = invoices.reduce((s, i) => s + Number(i.total_amount || 0), 0);
    const currency = invoices[0]?.currency || 'MYR';
    const supplierName = supplier?.company_name || supplier?.name || `Supplier #${supplierId}`;
    const now = new Date();
    const monthLabel = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });

    const cspNonce = require('crypto').randomBytes(16).toString('base64');
    const html = `<!doctype html><html><head><meta charset="utf-8">
<title>SOA - ${esc(supplierName)}</title>
<style>
  body { font-family: -apple-system, sans-serif; padding: 32px; color: #0A2540; }
  h1 { font-size: 26px; margin: 0 0 4px; }
  .sub { color: #6B7280; font-size: 13px; margin-bottom: 24px; }
  .cover { border: 1px solid #E6EBF1; padding: 20px; border-radius: 8px; margin-bottom: 32px; }
  .cover-row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px dashed #F1F5F9; }
  .cover-row:last-child { border-bottom: none; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 24px; }
  th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #F1F5F9; }
  th { background: #F8FAFC; font-weight: 600; color: #475569; }
  .num { text-align: right; }
  .total-row td { font-weight: 700; background: #F1F5F9; border-top: 2px solid #635BFF; }
  .invoice-block { margin-top: 32px; padding-top: 24px; border-top: 2px dashed #E6EBF1; page-break-before: always; }
  .invoice-header { display: flex; justify-content: space-between; margin-bottom: 12px; }
  h2 { font-size: 18px; margin: 0; }
</style></head><body>
<h1>Statement of Account</h1>
<div class="sub">${esc(supplierName)} · ${monthLabel}</div>

<div class="cover">
  <div class="cover-row"><span>Supplier</span><strong>${esc(supplierName)}</strong></div>
  <div class="cover-row"><span>Period</span><strong>${monthLabel}</strong></div>
  <div class="cover-row"><span>Invoice Count</span><strong>${invoices.length}</strong></div>
  <div class="cover-row"><span>Total Amount</span><strong>${currencySymbol(currency)} ${total.toFixed(2)}</strong></div>
</div>

<h2>Included Invoices</h2>
<table>
  <thead><tr><th>Invoice #</th><th>Issued</th><th>Due</th><th class="num">Subtotal</th><th class="num">Total</th><th>Status</th></tr></thead>
  <tbody>
    ${invoices.map(i => `<tr>
      <td>${esc(i.invoice_number) || '-'}</td>
      <td>${i.issued_at ? new Date(i.issued_at).toLocaleDateString() : '-'}</td>
      <td>${i.due_date ? new Date(i.due_date).toLocaleDateString() : '-'}</td>
      <td class="num">${Number(i.subtotal || 0).toFixed(2)}</td>
      <td class="num">${Number(i.total_amount || 0).toFixed(2)}</td>
      <td>${esc(i.status)}</td>
    </tr>`).join('')}
    <tr class="total-row"><td colspan="4" class="num">Grand Total (${currencySymbol(currency)})</td><td class="num">${total.toFixed(2)}</td><td></td></tr>
  </tbody>
</table>

${invoices.map(inv => `
  <div class="invoice-block">
    <div class="invoice-header">
      <h2>${esc(inv.invoice_number) || '-'}</h2>
      <span>${inv.issued_at ? new Date(inv.issued_at).toLocaleDateString() : ''}</span>
    </div>
    <table>
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Amount</th></tr></thead>
      <tbody>
        ${(inv.items || []).map(it => `<tr>
          <td>${esc(it.description || it.item_name) || '-'}</td>
          <td class="num">${esc(it.quantity || 1)}</td>
          <td class="num">${Number(it.unit_price || it.fixed_amount || 0).toFixed(2)}</td>
          <td class="num">${Number(it.calculated_amount || it.fixed_amount || 0).toFixed(2)}</td>
        </tr>`).join('')}
        <tr class="total-row"><td colspan="3" class="num">Total</td><td class="num">${Number(inv.total_amount || 0).toFixed(2)}</td></tr>
      </tbody>
    </table>
  </div>
`).join('')}
<script nonce="${cspNonce}">window.onload = function() { setTimeout(function(){ window.print(); }, 300); };</script>
</body></html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', printDocCsp(cspNonce));
    res.send(html);
  } catch (err) {
    console.error('GET /api/purchase-invoices/soa/:supplierCompanyId/pdf error:', err);
    res.status(500).json({ success: false, message: 'Failed to render SOA PDF' });
  }
});

// ============================================
// 8. GET /api/purchase-invoices/:id
// ============================================
router.get('/purchase-invoices/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }
    const payer = await resolvePayerForBuyer(req.buyerEntity);
    if (!payer && !req.buyerIsAdmin) {
      return res.status(400).json({ success: false, message: 'Could not resolve payer for this buyer' });
    }

    const inv = await Invoice.findByPk(id, {
      include: [{ model: InvoiceItem, as: 'items' }]
    });
    if (!inv || inv.invoice_category !== 'trade') {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }
    if (payer && !checkPayerMatch(inv, payer)) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    const obj = inv.toJSON();
    obj.issuer = await resolveIssuerInfo(inv);

    // Linked PO via Invoice.contract_id → SupplierContract → look up PO using trade_invoice_id back-link
    obj.linked_po = null;
    obj.linked_contract = null;
    if (inv.contract_id) {
      const contract = await SupplierContract.findByPk(inv.contract_id, {
        include: [{ model: SupplierCompany, as: 'supplierCompany', attributes: ['id', 'name', 'company_name'] }]
      });
      if (contract) obj.linked_contract = contract.toJSON();
    }
    // PO that was the source of this trade invoice
    const po = await PurchaseOrder.findOne({ where: { trade_invoice_id: inv.id } });
    if (po) obj.linked_po = po.toJSON();

    res.json({ success: true, data: obj });
  } catch (err) {
    console.error('GET /api/purchase-invoices/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to load invoice' });
  }
});

module.exports = router;
