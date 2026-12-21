// list/get only — split from invoices-main.js (2026-05-03)
// 마운트: routes/invoices.js barrel via app.use('/api/invoices', ...)
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
require('../models'); // Load associations
const Invoice = require('../models/Invoice');
const InvoiceItem = require('../models/InvoiceItem');
const InvoiceSettings = require('../models/InvoiceSettings');
const Restaurant = require('../models/Restaurant');
const User = require('../models/User');
const CompanySettings = require('../models/CompanySettings');
const SystemSettings = require('../models/SystemSettings');
const PlanPrice = require('../models/PlanPrice');
const PlanTemplate = require('../models/PlanTemplate');
const Brand = require('../models/Brand');
const Foodcourt = require('../models/Foodcourt');
const RestaurantManager = require('../models/RestaurantManager');
const { Op } = require('sequelize');
const invoiceScheduler = require('../services/invoiceScheduler');
const subscriptionScheduler = require('../services/subscriptionScheduler');

const PAYMENT_SETTINGS_KEY = 'payment_settings';

const { authenticateToken, checkRestaurantAccess, getManagerScope, userCanAccessRestaurant, userCanAccessEntity } = require('../middleware/auth');
const InvoiceCategory = require('../models/InvoiceCategory');
const { normalizeAdditionalCharges, getAvailablePaymentMethods } = require('../utils/paymentSettingsHelper');
const { sendNotification, sendNotificationBatch, getSystemAdminIds, getBrandManagerIds, getFoodcourtManagerIds } = require('../utils/notificationService');
const { invoicePaidEmail } = require('../utils/notificationTemplates');
const { logActivity } = require('../utils/activityLogger');
const {
  generateInvoiceNumber,
  getAdditionalCharges,
  calculateAdditionalCharges,
  getBankInfoByCurrency,
  getIssuerCompanyInfo,
  getPayerCompanyInfo,
  formatBillingPeriod,
  getInvoiceTimezone,
  getCategoryDisplayName,
  checkPaymentPermission,
  checkConfirmPermission,
} = require('./invoices-helpers');
const { invoiceInBranch, DETAIL_ITEM_TYPE, isDetailItem, cleanDetailLines } = require('./invoices-helpers');
const { currencySymbol } = require('../utils/currency');
const { lockedInLiveSoa } = require('../utils/payViaSoa');
// 정산서에 묶인 손 청구서 낱개 변경 거절 글 — 바로잡는 길: 정산서 취소 → 수정 → 다시 발행 (2026-11-29 Fable 설계 §2-3)
const IN_SOA_BODY = {
  success: false,
  code: 'in_soa',
  message: 'This invoice is in a statement (SOA). Cancel the statement first, then change the invoice.',
  // 발행자 화면(Brand·Foodcourt InvoicesPage)의 실패 창은 `error` 글자만 읽는다 — 없으면 «Unknown error» 로 뜬다 (2026-11-29 Fable 게이트)
  error: 'This invoice is in a statement (SOA). Cancel the statement first, then change the invoice.'
};

router.post('/categories', authenticateToken, async (req, res) => {
  try {
    const { name, code, description, display_order, is_active } = req.body;

    const fieldErrors = {};
    if (!name) fieldErrors.name = 'Name is required';
    if (!code) fieldErrors.code = 'Code is required';
    // 'line_detail' = 세부 줄 예약 코드(2026-11-28 Fable 설계 §2-4a)
    else if (code === DETAIL_ITEM_TYPE) fieldErrors.code = 'Reserved code';
    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({
        success: false,
        error: {
          message: 'Some fields are invalid. Please check the highlighted fields.',
          code: 'VALIDATION_ERROR',
          fieldErrors,
          hint: 'Both Name and Code are required to create a category.'
        }
      });
    }

    const existing = await InvoiceCategory.findOne({ where: { code } });
    if (existing) {
      return res.status(409).json({
        success: false,
        error: {
          message: `Category code "${code}" already exists`,
          code: 'DUPLICATE',
          fieldErrors: { code: 'Already used by another category' },
          hint: 'Pick a different code, or edit the existing category instead.'
        }
      });
    }

    const category = await InvoiceCategory.create({
      name,
      code,
      description,
      display_order: display_order || 0,
      is_active: is_active !== false,
      is_system: false
    });

    res.status(201).json({ success: true, data: category });
  } catch (error) {
    console.error('Error creating invoice category:', error);
    res.status(500).json({
      success: false,
      error: {
        message: 'Failed to create invoice category',
        code: 'INTERNAL_ERROR',
        hint: 'Please try again. If this persists, refresh the page or contact support.'
      }
    });
  }
});

// Update invoice category
router.put('/categories/:categoryId', authenticateToken, async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { name, code, description, display_order, is_active } = req.body;

    const category = await InvoiceCategory.findByPk(categoryId);
    if (!category) {
      return res.status(404).json({ success: false, error: { message: 'Category not found', code: 'NOT_FOUND' } });
    }

    if (code === DETAIL_ITEM_TYPE) {
      return res.status(400).json({ success: false, error: { message: 'Reserved code', code: 'VALIDATION_ERROR', fieldErrors: { code: 'Reserved code' } } });
    }

    // Check for duplicate code if changing
    if (code && code !== category.code) {
      const existing = await InvoiceCategory.findOne({ where: { code } });
      if (existing) {
        return res.status(400).json({ success: false, error: { message: 'Category code already exists', code: 'VALIDATION_ERROR' } });
      }
    }

    // Don't allow changing system category code
    if (category.is_system && code && code !== category.code) {
      return res.status(400).json({ success: false, error: { message: 'Cannot change system category code', code: 'VALIDATION_ERROR' } });
    }

    await category.update({
      name: name || category.name,
      code: code || category.code,
      description: description !== undefined ? description : category.description,
      display_order: display_order !== undefined ? display_order : category.display_order,
      is_active: is_active !== undefined ? is_active : category.is_active
    });

    res.json({ success: true, data: category });
  } catch (error) {
    console.error('Error updating invoice category:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update invoice category', code: 'INTERNAL_ERROR' } });
  }
});

// Delete invoice category (soft delete by setting is_active = false, or hard delete)
router.delete('/categories/:categoryId', authenticateToken, async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { force } = req.query;

    const category = await InvoiceCategory.findByPk(categoryId);
    if (!category) {
      return res.status(404).json({ success: false, error: { message: 'Category not found', code: 'NOT_FOUND' } });
    }

    if (force === 'true') {
      await category.destroy();
      res.json({ success: true, message: 'Category permanently deleted' });
    } else {
      await category.update({ is_active: false });
      res.json({ success: true, message: 'Category deactivated' });
    }
  } catch (error) {
    console.error('Error deleting invoice category:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete invoice category', code: 'INTERNAL_ERROR' } });
  }
});

// Initialize default invoice categories
router.post('/categories/init', authenticateToken, async (req, res) => {
  try {
    const defaultCategories = [
      { name: 'Subscription', code: 'subscription', description: 'Monthly/Annual subscription fees', display_order: 1, is_system: true },
      { name: 'Service', code: 'service', description: 'One-time service fees', display_order: 2, is_system: true },
      { name: 'Consulting', code: 'consulting', description: 'Consulting and support services', display_order: 3, is_system: true },
      { name: 'Hardware', code: 'hardware', description: 'Hardware and equipment', display_order: 4, is_system: false },
      { name: 'Training', code: 'training', description: 'Training and onboarding', display_order: 5, is_system: false },
      { name: 'Others', code: 'others', description: 'Other miscellaneous charges', display_order: 99, is_system: true }
    ];

    const created = [];
    const skipped = [];

    for (const cat of defaultCategories) {
      const existing = await InvoiceCategory.findOne({ where: { code: cat.code } });
      if (existing) {
        skipped.push(cat.code);
      } else {
        await InvoiceCategory.create({ ...cat, is_active: true });
        created.push(cat.code);
      }
    }

    res.json({
      success: true,
      message: `Created ${created.length} categories, skipped ${skipped.length} existing`,
      created,
      skipped
    });
  } catch (error) {
    console.error('Error initializing invoice categories:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to initialize invoice categories', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Invoice Detail and Management APIs
// ============================================

// Get invoices to pay (for payer view) - MUST be before /:id route
router.post('/', authenticateToken, async (req, res) => {
  const { sequelize } = require('../config/database');
  const transaction = await sequelize.transaction();

  try {
    const { invoice_data, items } = req.body;
    const { recomputeInvoiceTotals } = require('../utils/invoiceCalculation');

    // Auto-fill issued_by from authenticated user if not provided
    if (!invoice_data.issued_by) {
      invoice_data.issued_by = req.user.id;
    }
    if (!invoice_data.issued_at) {
      invoice_data.issued_at = new Date();
    }

    // Validate: issuer has payment methods for invoice currency
    const { hasPaymentMethodForCurrency } = require('../utils/paymentSettingsHelper');
    const issuerType = invoice_data.issuer_type || 'system_admin';
    const issuerId = invoice_data.issuer_id || null;
    const invoiceCurrency = invoice_data.currency || 'MYR';

    let issuerPaymentSettings = null;
    if (issuerType === 'system_admin') {
      const sysSettings = await SystemSettings.findOne({ where: { setting_key: 'payment_settings' } });
      issuerPaymentSettings = sysSettings?.setting_value || {};
    } else if (issuerType === 'brand' && issuerId) {
      const brand = await Brand.findByPk(issuerId);
      issuerPaymentSettings = brand?.payment_settings || {};
    } else if (issuerType === 'foodcourt' && issuerId) {
      const foodcourt = await Foodcourt.findByPk(issuerId);
      issuerPaymentSettings = foodcourt?.payment_settings || {};
    }

    if (!hasPaymentMethodForCurrency(issuerPaymentSettings, invoiceCurrency)) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        error: `No payment methods configured for currency ${invoiceCurrency}. Please configure payment settings first.`
      });
    }

    // Map subtotal_before_discount → subtotal (DB column name)
    if (invoice_data.subtotal_before_discount != null && !invoice_data.subtotal) {
      invoice_data.subtotal = invoice_data.subtotal_before_discount;
      delete invoice_data.subtotal_before_discount;
    }

    // Single source of truth: items + additional_charges + discount drive
    // header.subtotal, .discount_amount, .total_amount. Caller-supplied values
    // are overwritten so the email/UI never disagrees with the DB rows.
    const recomputed = recomputeInvoiceTotals(invoice_data, items);
    Object.assign(invoice_data, recomputed.header);
    const normalizedItems = recomputed.items;

    // Generate invoice number using standardized format
    invoice_data.invoice_number = await generateInvoiceNumber(issuerType, issuerId, transaction);

    // Create invoice within transaction
    const invoice = await Invoice.create(invoice_data, { transaction });

    // Create invoice items within same transaction
    if (normalizedItems.length > 0) {
      const invoiceItems = normalizedItems.map(item => ({
        ...item,
        invoice_id: invoice.id
      }));
      await InvoiceItem.bulkCreate(invoiceItems, { transaction });
    }

    await transaction.commit();

    logActivity(req, {
      action_type: 'create',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_name: invoice.invoice_number,
      description: `Created invoice ${invoice.invoice_number} (${currencySymbol(invoiceCurrency)} ${invoice.total_amount})`,
      restaurant_id: invoice.restaurant_id
    });

    res.status(201).json({ success: true, invoice });
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating invoice:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to create invoice', code: 'INTERNAL_ERROR' } });
  }
});

// Update invoice (full update)
router.put('/:id', authenticateToken, async (req, res) => {
  const { sequelize } = require('../config/database');
  const transaction = await sequelize.transaction();

  try {
    const invoiceId = req.params.id;
    const {
      amount,
      tax,
      total,
      dueDate,
      status,
      payerType,
      payerId,
      items,
      invoiceCategory,
      customDescription,
      serviceDescription,
      notes
    } = req.body;

    // Find existing invoice
    const invoice = await Invoice.findByPk(invoiceId, { transaction });
    if (!invoice) {
      await transaction.rollback();
      return res.status(404).json({ success: false, error: { message: 'Invoice not found', code: 'NOT_FOUND' } });
    }

    // Authorization: only the issuer or payer (restaurant) or System Admin can edit
    const userRole = req.user.role;
    const userBrandId = req.user.brand_id;
    const userFoodcourtId = req.user.foodcourt_id;
    const sameId = (a, b) => a != null && b != null && Number(a) === Number(b);
    let allowed = false;
    if (userRole === 'System Admin') allowed = true;
    else if (invoice.issuer_type === 'brand' && sameId(invoice.issuer_id, userBrandId)) allowed = true;
    else if (invoice.issuer_type === 'foodcourt' && sameId(invoice.issuer_id, userFoodcourtId)) allowed = true;
    // 2026-10-07 (Fable 위험 A): 낼 매장(RA·Staff) 수정 분기 삭제 — 금액·품목·낼 사람을 고쳐 0원 확정까지 갈 수 있었다.
    //   낼 쪽 화면은 PUT 을 부르지 않는다(Restaurant·Owner·Manager 호출 0). 수정은 발행자·관리자만.
    if (!allowed) {
      await transaction.rollback();
      return res.status(403).json({ success: false, error: { message: 'Access denied: you cannot edit this invoice', code: 'FORBIDDEN' } });
    }

    // Branch-scoped Foodcourt Manager: limit edits to their branch's invoices
    const mgrScope = getManagerScope(req.user);
    if (mgrScope.scoped && mgrScope.branch_id) {
      const inBranch = await invoiceInBranch(invoice, mgrScope.branch_id);
      if (!inBranch) {
        await transaction.rollback();
        return res.status(403).json({ success: false, error: { message: 'No access to this invoice', code: 'FORBIDDEN' } });
      }
    }

    // Prevent editing invoices that are paid, cancelled, or have payment submitted
    if (invoice.status === 'paid' || invoice.status === 'cancelled' || invoice.status === 'payment_submitted') {
      await transaction.rollback();
      return res.status(400).json({ error: `Cannot edit invoice with status: ${invoice.status}` });
    }

    // 살아 있는 정산서에 묶인 손 청구서는 낱개로 못 바꾼다 — 정산서 합계가 따라가지 않는다 (2026-11-29 Fable 설계 §2-3)
    if (await lockedInLiveSoa(invoice)) {
      await transaction.rollback();
      return res.status(400).json(IN_SOA_BODY);
    }

    // For automatic invoices, modification reason is required
    const { modificationReason } = req.body;
    if (invoice.type === 'automatic' && !modificationReason) {
      await transaction.rollback();
      return res.status(400).json({ success: false, error: { message: 'Modification reason is required for automatic invoices', code: 'VALIDATION_ERROR' } });
    }

    // Build modification history record
    const changes = {};
    if (amount !== undefined && parseFloat(amount) !== parseFloat(invoice.total_amount)) {
      changes.total_amount = { from: parseFloat(invoice.total_amount), to: parseFloat(total || amount) };
    }
    if (dueDate !== undefined && dueDate !== invoice.due_date?.toISOString?.()?.split('T')[0]) {
      changes.due_date = { from: invoice.due_date, to: dueDate };
    }
    if (notes !== undefined && notes !== invoice.notes) {
      changes.notes = { from: invoice.notes, to: notes };
    }

    // Update invoice fields (status is managed by PATCH /:id/status, not here)
    const updateData = {};
    if (amount !== undefined) updateData.total_amount = (total !== undefined && total !== null) ? total : amount;
    if (dueDate !== undefined) updateData.due_date = dueDate;
    if (payerType !== undefined) updateData.payer_type = payerType;
    if (payerId !== undefined) updateData.payer_id = payerId || null;
    const { restaurantId } = req.body;
    if (restaurantId !== undefined) updateData.restaurant_id = restaurantId || null;
    if (invoiceCategory !== undefined) updateData.invoice_category = invoiceCategory;
    const { contractId } = req.body;
    if (contractId !== undefined) updateData.contract_id = contractId || null;
    if (customDescription !== undefined) updateData.custom_description = customDescription;
    if (serviceDescription !== undefined) updateData.service_description = serviceDescription;
    if (notes !== undefined) updateData.notes = notes;

    // Track discount changes
    const { discountType, discountValue, discountAmount, discountReason, subtotal } = req.body;
    if (discountType !== undefined) {
      if (discountType !== invoice.discount_type) changes.discount_type = { from: invoice.discount_type, to: discountType };
      updateData.discount_type = discountType;
    }
    if (discountValue !== undefined) {
      if (parseFloat(discountValue) !== parseFloat(invoice.discount_value)) changes.discount_value = { from: parseFloat(invoice.discount_value), to: parseFloat(discountValue) };
      updateData.discount_value = discountValue;
    }
    if (discountAmount !== undefined) updateData.discount_amount = discountAmount;
    if (discountReason !== undefined) updateData.discount_reason = discountReason;
    if (subtotal !== undefined) updateData.subtotal = subtotal;

    // Update additional charges if provided
    const { additionalCharges } = req.body;
    if (additionalCharges !== undefined) {
      updateData.additional_charges = additionalCharges;
    }

    // Save modification history if there are actual changes
    if (Object.keys(changes).length > 0 || modificationReason) {
      const history = Array.isArray(invoice.modification_history) ? [...invoice.modification_history] : [];
      history.push({
        modified_at: new Date().toISOString(),
        modified_by: req.user.id,
        modified_by_name: req.user.full_name || req.user.username,
        changes,
        reason: modificationReason || ''
      });
      updateData.is_modified = true;
      updateData.modification_history = history;
    }

    // Determine items to use for recalculation: incoming `items` if provided,
    // else existing rows (so an additional_charges/discount edit alone still
    // recomputes header against the items already on disk).
    // 세부 줄(내용만 · item_type 'line_detail') 규칙 — 2026-11-28 Fable 설계 §2-4b
    //   .claude/fable-design-20261128-invoice-detail-lines.md
    //   · 금액 줄이 여러 개인 청구서는 «수정» 화면이 되돌려 보낸 items 를 무시(줄이 바뀌지 않음) — replaceItems:true 만 통째 교체
    //   · details(문자열 배열) = 세부 줄 교체 · 안 오면 기존 세부 줄 보존
    //   · 설명은 rawDescription(접두 없는 원문) 우선 — «Service: » 중복 방지
    const { details, replaceItems } = req.body;
    const replaceAll = replaceItems === true;
    const prevRows = await InvoiceItem.findAll({
      where: { invoice_id: invoiceId }, order: [['id', 'ASC']], transaction
    });
    const prevAmount = prevRows.filter(r => !isDetailItem(r));
    const prevDetail = prevRows.filter(r => isDetailItem(r));
    const badRequest = async (message, fieldErrors) => {
      await transaction.rollback();
      return res.status(400).json({ success: false, message, error: { message, code: 'VALIDATION_ERROR', fieldErrors } });
    };
    // 통째 교체는 금액 줄이 1개 이상이어야 한다(2026-11-28 Fable 설계 §7-3 ④)
    if (replaceAll && (!Array.isArray(items) || items.filter(it => !isDetailItem(it)).length === 0)) {
      return badRequest('With replaceItems, send at least one priced line in items.', { items: 'At least one priced line' });
    }
    let detailLines;
    if (details !== undefined) {
      const cleaned = cleanDetailLines(details);
      if (cleaned.error) return badRequest(cleaned.error, { details: cleaned.error });
      detailLines = cleaned.lines;
      if (prevAmount.length > 1 && !replaceAll) {
        return badRequest('This invoice has several priced lines, so its details cannot be changed here.', { details: 'Several priced lines' });
      }
      if (replaceAll && Array.isArray(items)) {
        return badRequest('With replaceItems, send detail lines inside items.', { details: 'Send inside items' });
      }
    }
    const detailRow = (description, extra = {}) => ({
      invoice_id: invoiceId, item_type: DETAIL_ITEM_TYPE, description, quantity: 1, unit: null,
      unit_price: null, fixed_amount: null, calculation_method: 'fixed',
      calculated_amount: 0, tax_rate: 0, tax_amount: 0, total_amount: 0, ...extra
    });
    // 기존 줄을 새 줄로 다시 쓸 때 — id·시각을 빼야 새 id 가 순서대로 붙는다(세부 줄 소속 = 순서)
    const asNewRow = (r) => { const { id, createdAt, updatedAt, created_at, updated_at, ...rest } = r.toJSON(); return rest; };
    const ignoreIncoming = prevAmount.length > 1 && !replaceAll;
    const incoming = (!ignoreIncoming && items && Array.isArray(items)) ? items : null;

    // Determine items to use for recalculation: incoming `items` if provided,
    // else existing rows (so an additional_charges/discount edit alone still
    // recomputes header against the items already on disk).
    let itemsForRecalc;
    let rewriteItems = false;
    if (incoming) {
      // 관리자 «수정» 화면은 목록 응답의 줄(종류 없음)을 그대로 돌려보낸다 — 종류가 없으면 'service' 로 바뀌어
      //   구독 청구서가 «서비스» 로 보였다(2026-11-08 Irene). 종류가 안 오면 같은 자리의 기존 줄 종류,
      //   그것도 없으면 청구서 분류(invoice_category)를 쓴다.
      const typeSource = replaceAll ? prevRows : prevAmount;
      const fallbackType = (idx) => typeSource[idx]?.item_type
        || (invoiceCategory !== undefined ? invoiceCategory : invoice.invoice_category)
        || 'service';
      // 교체 모드가 아니면 되돌아온 세부 줄은 버리고(아래에서 details 또는 기존 세부 줄로 다시 붙인다)
      const incomingRows = replaceAll ? incoming : incoming.filter(it => !isDetailItem(it));
      const mapped = incomingRows.map((item, idx) => {
        const itemType = item.itemType || item.item_type || fallbackType(idx);
        const description = item.rawDescription ?? item.description ?? '';
        if (itemType === DETAIL_ITEM_TYPE) {
          return detailRow(description, { quantity: Number(item.quantity ?? 1), unit: item.unit || null });
        }
        return {
          invoice_id: invoiceId,
          item_type: itemType,
          description,
          quantity: Number(item.quantity ?? 1),
          unit: item.unit || null,
          unit_price: item.unitPrice || item.unit_price || 0,
          calculation_method: item.calculationMethod || 'fixed',
          calculated_amount: item.unitPrice || item.unit_price || item.calculatedAmount || 0,
          tax_rate: item.taxRate || item.tax_rate || 0,
          tax_amount: item.taxAmount || item.tax_amount || 0,
          total_amount: item.total || item.total_amount || 0
        };
      });
      const detailsAfter = replaceAll ? []
        : detailLines !== undefined ? detailLines.map(d => detailRow(d))
        : prevDetail.map(asNewRow);
      itemsForRecalc = [...mapped, ...detailsAfter];
      rewriteItems = true;
    } else if (detailLines !== undefined) {
      // details 만 — 금액 줄은 그대로, 세부 줄만 교체
      itemsForRecalc = [...prevAmount.map(asNewRow), ...detailLines.map(d => detailRow(d))];
      rewriteItems = true;
    } else {
      itemsForRecalc = prevRows.map(r => r.toJSON());
    }

    // Single source of truth recalculation. Merge incoming partial updates
    // with the existing invoice row so unspecified fields (e.g. existing
    // additional_charges or discount) are still considered.
    const { recomputeInvoiceTotals } = require('../utils/invoiceCalculation');
    const mergedHeader = {
      subtotal: updateData.subtotal !== undefined ? updateData.subtotal : invoice.subtotal,
      additional_charges: updateData.additional_charges !== undefined ? updateData.additional_charges : invoice.additional_charges,
      discount_type: updateData.discount_type !== undefined ? updateData.discount_type : invoice.discount_type,
      discount_value: updateData.discount_value !== undefined ? updateData.discount_value : invoice.discount_value
    };
    let recomputed = recomputeInvoiceTotals(mergedHeader, itemsForRecalc);
    // 할인만 바꾸고 세금 줄을 안 보낸 저장 — 기존 세금 금액은 할인 전 금액으로 매겨져 있어 100% 할인에도
    //   세금만 남았다(2026-11-08 «100% 할인 적용해도 안돼»). 세율이 있는 줄은 할인 뒤 금액으로 다시 매긴다.
    if ((discountType !== undefined || discountValue !== undefined) && additionalCharges === undefined
        && Array.isArray(mergedHeader.additional_charges) && mergedHeader.additional_charges.length) {
      const base = Math.max(0, recomputed.header.subtotal - recomputed.header.discount_amount);
      const rerated = mergedHeader.additional_charges.map(c => {
        const rate = parseFloat(c?.rate);
        return Number.isFinite(rate) ? { ...c, amount: Math.round(base * rate / 100 * 100) / 100 } : c;
      });
      mergedHeader.additional_charges = rerated;
      updateData.additional_charges = rerated;
      recomputed = recomputeInvoiceTotals(mergedHeader, itemsForRecalc);
    }
    updateData.subtotal = recomputed.header.subtotal;
    updateData.discount_amount = recomputed.header.discount_amount;
    updateData.total_amount = recomputed.header.total_amount;

    await invoice.update(updateData, { transaction });

    // Update items if provided (replace) or normalize existing rows so each
    // row's total_amount = calculated_amount + tax_amount.
    if (rewriteItems) {
      await InvoiceItem.destroy({
        where: { invoice_id: invoiceId },
        transaction
      });
      if (recomputed.items.length > 0) {
        await InvoiceItem.bulkCreate(
          recomputed.items.map(it => ({ ...it, invoice_id: invoiceId })),
          { transaction }
        );
      }
    } else if (recomputed.items.length > 0) {
      for (const it of recomputed.items) {
        await InvoiceItem.update(
          { calculated_amount: it.calculated_amount, tax_amount: it.tax_amount, total_amount: it.total_amount },
          { where: { id: it.id }, transaction }
        );
      }
    }

    await transaction.commit();

    // Fetch updated invoice with items
    const updatedInvoice = await Invoice.findByPk(invoiceId, {
      include: [{
        model: InvoiceItem,
        as: 'items'
      }]
    });

    // Optional: resend invoice email after update so the recipient sees the
    // current totals/items. Caller passes `resend_email: true` (or `resendEmail`).
    let emailResendStatus = null;
    if (req.body.resend_email === true || req.body.resendEmail === true) {
      try {
        const baseUrl = `${req.protocol}://${req.get('host')}`;
        const resp = await fetch(`${baseUrl}/api/invoices/${invoiceId}/send-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': req.headers.authorization || ''
          },
          body: JSON.stringify({})
        });
        emailResendStatus = resp.ok ? 'sent' : `failed_${resp.status}`;
      } catch (e) {
        console.error('Resend email after update failed:', e.message);
        emailResendStatus = 'error';
      }
    }

    res.json({ success: true, invoice: updatedInvoice, emailResendStatus });
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating invoice:', error.message, error.sql || '');
    res.status(500).json({ error: 'Failed to update invoice', details: error.message });
  }
});

// Update invoice status
router.patch('/:id/status', authenticateToken, async (req, res) => {
  try {
    const { status, paid_amount, paid_at, payment_notes } = req.body;

    const invoice = await Invoice.findByPk(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: { message: 'Invoice not found', code: 'NOT_FOUND' } });
    }

    // Authorization: only the payer (invoice's restaurant), the issuer entity, or a
    // System Admin may change an invoice's status (incl. marking it paid). Without
    // this, any authenticated user could tamper with any invoice cross-tenant.
    // 2026-10-07 (Fable 위험 A): «매장 접근» 분기 삭제 — 낼 매장의 관리자·직원·오너가 금액 있는 자기 청구서(정산서면
    //   묶인 청구서 전부)를 paid·cancelled·draft 로 바꿀 수 있었다. 낼 쪽은 아래 0원 확정만, 그 밖은 발행자·관리자만.
    let canModify = req.user.role === 'System Admin';
    if (!canModify && invoice.issuer_type && invoice.issuer_id) {
      const issuerEntity = invoice.issuer_type === 'system_admin' ? 'system' : invoice.issuer_type;
      canModify = await userCanAccessEntity(req.user, issuerEntity, invoice.issuer_id);
    }
    // 2026-09-14 (Irene 신고): 「브랜드제너럴 가격이 프리가 되었는데 컨펌 버튼이 안 눌려」
    //   구독 청구서는 `restaurant_id` 가 비고 발행자가 system_admin 이라 위 두 검사 어디에도 안 걸린다.
    //   **낼 사람**은 `payer_type`/`payer_id` 에 있는데 여기서는 보지 않아, 정작 확정해야 할 본인이 403 이었다
    //   (운영 실측: 0원인데 확정 못 한 청구서 10건 · payer_type brand_manager 25건 중 0원 21건).
    //   범위를 최소로 둔다 — **0원 청구서를 그 청구서의 낼 사람 본인이 paid 로 바꾸는 경우만**.
    //   금액이 있는 청구서는 종전대로 막힌다(돈이 오가는 확정은 결제 경로로만).
    //   ⚠ `payer_id` 는 **종류마다 뜻이 다르다** — 'restaurant' 면 매장 id, 'brand_manager'/'foodcourt_manager' 면
    //   사용자 id. 한 칸으로 비교하면 번호가 우연히 같을 때 남의 청구서를 건드릴 수 있어 종류별로 나눈다.
    //   2026-10-07: 'restaurant' 는 매장 칸 우선·없으면 낼 사람 번호(payer_id 가 빈 0원 매장 청구서도 확정되게),
    //   'restaurant_owner' 도 사람 번호 비교에 넣는다.
    if (!canModify && status === 'paid' && Number(invoice.total_amount) === 0) {
      if (invoice.payer_type === 'restaurant') {
        const storeId = invoice.restaurant_id || invoice.payer_id;
        canModify = storeId ? await userCanAccessRestaurant(req.user, storeId) : false;
      } else if (['brand_manager', 'foodcourt_manager', 'restaurant_owner'].includes(invoice.payer_type)) {
        canModify = !!invoice.payer_id && Number(invoice.payer_id) === Number(req.user.id);
      }
    }
    if (!canModify) {
      return res.status(403).json({ success: false, error: { message: 'Not authorized to modify this invoice', code: 'FORBIDDEN' } });
    }

    // 살아 있는 정산서에 묶인 손 청구서 — 상태는 정산서를 따라간다(soaChildSync) · 낱개로 못 바꾼다 (2026-11-29 Fable 설계 §2-3)
    if (await lockedInLiveSoa(invoice)) {
      return res.status(400).json(IN_SOA_BODY);
    }

    const previousStatus = invoice.status;
    const updateData = { status };
    if (status === 'paid') {
      updateData.paid_amount = paid_amount || invoice.total_amount;
      updateData.paid_at = paid_at || new Date();
    }
    if (payment_notes) {
      updateData.payment_notes = payment_notes;
    }

    // 정산서면 묶인 청구서도 같은 상태로 — 이 길(브랜드·푸드코트·관리자 «Confirm Payment Received»)이
    //   빠져 있어 자식만 «확인 대기» 로 남았다(2026-10-05 운영 SOA-BRD2-R8). 규칙은 services/soaChildSync 한 곳.
    const { sequelize: _seqS } = require('../config/database');
    const { syncSoaChildren } = require('../services/soaChildSync');
    await _seqS.transaction(async (t) => {
      await invoice.update(updateData, { transaction: t });
      await syncSoaChildren(invoice, status, { transaction: t, actorId: req.user.id });
    });

    // 🔴 정산서(SOA)를 취소하면 안에 묶인 거래 인보이스를 **풀어 준다**.
    //   안 풀면 `parent_soa_invoice_id` 가 남아 ①다음 정산서 수집(=null 만)에서 빠지고
    //   ②연체 스케줄러에서도 빠져, 낼 곳이 없는 고아가 된다. (2026-09-24 Fable 적발)
    if (status === 'cancelled' && invoice.invoice_category === 'soa') {
      const freed = await Invoice.update(
        { parent_soa_invoice_id: null },
        { where: { parent_soa_invoice_id: invoice.id } }
      );
      console.log(`[invoices-crud] SOA #${invoice.id} cancelled — released ${freed[0]} child invoice(s)`);
    }

    // Centralised side-effects: subscription restore + referral commission on
    // entry to 'paid'; commission reversal on exit from 'paid'.
    if (status === 'paid' && previousStatus !== 'paid') {
      const { handleInvoicePaid } = require('../services/invoiceLifecycle');
      handleInvoicePaid(invoice.id).catch(e =>
        console.error('[invoices-main /:id/status] handleInvoicePaid:', e.message)
      );
    } else if (previousStatus === 'paid' && status !== 'paid') {
      const { handleInvoiceCancelled } = require('../services/invoiceLifecycle');
      handleInvoiceCancelled(invoice.id, `Invoice status changed from paid to ${status}`).catch(e =>
        console.error('[invoices-main /:id/status] handleInvoiceCancelled:', e.message)
      );
    }

    logActivity(req, {
      action_type: 'update',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_name: invoice.invoice_number,
      description: `Updated invoice ${invoice.invoice_number} status to "${status}"`,
      restaurant_id: invoice.restaurant_id
    });

    res.json({ success: true, invoice });
  } catch (error) {
    console.error('Error updating invoice status:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update invoice status', code: 'INTERNAL_ERROR' } });
  }
});

// Record payment for invoice

router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const invoice = await Invoice.findByPk(req.params.id);
    if (!invoice) {
      return res.status(404).json({ success: false, error: { message: 'Invoice not found', code: 'NOT_FOUND' } });
    }

    // 2026-10-07 (Fable 위험 A): 주인 검사가 없어 로그인만 되면 아무 청구서나 영구 삭제할 수 있었다.
    //   삭제는 발행자·관리자만(PATCH·PUT 과 같은 선).
    let canDelete = req.user.role === 'System Admin';
    if (!canDelete && invoice.issuer_type && invoice.issuer_id) {
      const issuerEntity = invoice.issuer_type === 'system_admin' ? 'system' : invoice.issuer_type;
      canDelete = await userCanAccessEntity(req.user, issuerEntity, invoice.issuer_id);
    }
    if (!canDelete) {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this invoice' });
    }

    // Branch-scoped Foodcourt Manager: limit deletes to their branch's invoices
    const mgrScope = getManagerScope(req.user);
    if (mgrScope.scoped && mgrScope.branch_id) {
      const inBranch = await invoiceInBranch(invoice, mgrScope.branch_id);
      if (!inBranch) return res.status(403).json({ success: false, message: 'No access to this invoice' });
    }

    // 살아 있는 정산서에 묶인 손 청구서는 못 지운다 — 정산서 합계가 남는다 (2026-11-29 Fable 설계 §2-3)
    if (await lockedInLiveSoa(invoice)) {
      return res.status(400).json(IN_SOA_BODY);
    }

    // If the invoice was paid, reverse any referral commission BEFORE destroying
    // so the referrer's wallet stays in sync with actually-collected revenue.
    // cancelCommissionsForInvoice only needs the id, so the order is for
    // observability (we'd rather see the wallet adjustment alongside the delete).
    const wasPaid = invoice.status === 'paid';
    if (wasPaid) {
      const { handleInvoiceCancelled } = require('../services/invoiceLifecycle');
      try {
        await handleInvoiceCancelled(invoice.id, `Invoice ${invoice.invoice_number} deleted`);
      } catch (e) {
        console.error('[DELETE Invoice] handleInvoiceCancelled failed:', e.message);
      }
    }

    // 🔴 정산서(SOA)를 지우면 안에 묶인 거래 인보이스를 **풀어 준다** — 취소 경로와 같은 이유.
    //   안 풀면 지워진 정산서를 가리킨 채 다음 정산서·연체 스케줄러 양쪽에서 빠진다.
    //   (FK 제약이 없어 DB 가 막아 주지 않는다. 2026-09-24 Fable 적발)
    if (invoice.invoice_category === 'soa') {
      const freed = await Invoice.update(
        { parent_soa_invoice_id: null },
        { where: { parent_soa_invoice_id: invoice.id } }
      );
      console.log(`[invoices-crud] SOA #${invoice.id} deleted — released ${freed[0]} child invoice(s)`);
    }

    // Delete invoice items first
    await InvoiceItem.destroy({
      where: { invoice_id: req.params.id }
    });

    const invoiceNumber = invoice.invoice_number;
    const invoiceRestaurantId = invoice.restaurant_id;

    // Null out FK references from hardware_quotes before deleting.
    // hardware_quotes.invoice_id and subscription_invoice_id reference this invoice.
    // Without nulling, FK constraint blocks deletion.
    const { sequelize } = require('../config/database');
    try {
      await sequelize.query('UPDATE hardware_quotes SET invoice_id = NULL WHERE invoice_id = ?', { replacements: [req.params.id] });
      await sequelize.query('UPDATE hardware_quotes SET subscription_invoice_id = NULL WHERE subscription_invoice_id = ?', { replacements: [req.params.id] });
    } catch (fkError) {
      console.warn('[DELETE Invoice] Could not null hardware_quotes FK refs:', fkError.message);
    }

    // Delete invoice
    await invoice.destroy();

    logActivity(req, {
      action_type: 'delete',
      entity_type: 'invoice',
      entity_id: req.params.id,
      entity_name: invoiceNumber,
      description: `Deleted invoice ${invoiceNumber}`,
      restaurant_id: invoiceRestaurantId
    });

    res.json({ success: true, message: 'Invoice deleted successfully' });
  } catch (error) {
    console.error('Error deleting invoice:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to delete invoice', code: 'INTERNAL_ERROR' } });
  }
});

// Get invoice settings for a restaurant
router.get('/settings/:restaurantId', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const settings = await InvoiceSettings.findOne({
      where: { restaurant_id: req.params.restaurantId }
    });
    
    if (!settings) {
      // Return default settings if none exist
      return res.json({
        auto_generate: false,
        payment_terms: 30,
        solution_fee_enabled: true,
        tax_rate: 10,
        invoice_prefix: 'INV'
      });
    }
    
    res.json(settings);
  } catch (error) {
    console.error('Error fetching invoice settings:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch invoice settings', code: 'INTERNAL_ERROR' } });
  }
});

// Update invoice settings
router.put('/settings/:restaurantId', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId } = req.params;
    
    let settings = await InvoiceSettings.findOne({
      where: { restaurant_id: restaurantId }
    });
    
    if (settings) {
      await settings.update(req.body);
    } else {
      settings = await InvoiceSettings.create({
        restaurant_id: restaurantId,
        ...req.body
      });
    }
    
    res.json({ success: true, settings });
  } catch (error) {
    console.error('Error updating invoice settings:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update invoice settings', code: 'INTERNAL_ERROR' } });
  }
});

router.put('/update-payer/:restaurantId', authenticateToken, checkRestaurantAccess, async (req, res) => {
  try {
    const { restaurantId } = req.params;
    const { payment_model } = req.body;
    // Get restaurant with brand/foodcourt info
    const restaurant = await Restaurant.findByPk(restaurantId);
    if (!restaurant) {
      return res.status(404).json({ success: false, error: { message: 'Restaurant not found', code: 'NOT_FOUND' } });
    }

    // Determine new payer based on payment_model
    let newPayerType = 'restaurant';
    let newPayerId = null;

    if (payment_model === 'brand_manager' && restaurant.brand_id) {
      const brand = await Brand.findByPk(restaurant.brand_id);
      if (brand && brand.owner_id) {
        newPayerType = 'brand_manager';
        newPayerId = brand.owner_id;
      }
    } else if (payment_model === 'foodcourt_manager' && restaurant.foodcourt_id) {
      const foodcourt = await Foodcourt.findByPk(restaurant.foodcourt_id);
      if (foodcourt && foodcourt.owner_id) {
        newPayerType = 'foodcourt_manager';
        newPayerId = foodcourt.owner_id;
      }
    }

    // Update all unpaid invoices (pending_payment, overdue, draft)
    const unpaidStatuses = ['draft', 'pending_payment', 'overdue'];
    const [updatedCount] = await Invoice.update(
      {
        payer_type: newPayerType,
        payer_id: newPayerId
      },
      {
        where: {
          restaurant_id: restaurantId,
          status: unpaidStatuses
        }
      }
    );
    res.json({
      success: true,
      message: `Updated ${updatedCount} unpaid invoices`,
      updatedCount,
      newPayerType,
      newPayerId
    });
  } catch (error) {
    console.error('Error updating invoice payers:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update invoice payers', code: 'INTERNAL_ERROR' } });
  }
});

// Send invoice via email (uses issuer's SMTP settings)
/**
 * POST /api/invoices/:id/link-account
 * Link an external (non-member) invoice to a user account
 */
router.post('/:id/link-account', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { restaurant_id, payer_id, payer_type } = req.body;

    const invoice = await Invoice.findByPk(id);
    if (!invoice) {
      return res.status(404).json({ success: false, message: 'Invoice not found' });
    }

    if (invoice.status === 'paid' || invoice.status === 'cancelled') {
      return res.status(400).json({ success: false, message: `Cannot modify invoice with status: ${invoice.status}` });
    }

    // 점검 amxwpssvd69-2: 발행자·관리자만 (PATCH status·DELETE 와 같은 선)
    const isSA = req.user.role === 'System Admin';
    let canModify = isSA;
    if (!canModify && invoice.issuer_type && invoice.issuer_id) {
      const issuerEntity = invoice.issuer_type === 'system_admin' ? 'system' : invoice.issuer_type;
      canModify = await userCanAccessEntity(req.user, issuerEntity, invoice.issuer_id);
    }
    if (!canModify) {
      return res.status(403).json({ success: false, message: 'Not authorized to modify this invoice' });
    }
    const mgrScope = getManagerScope(req.user);
    if (mgrScope.scoped && mgrScope.branch_id) {
      const inBranch = await invoiceInBranch(invoice, mgrScope.branch_id);
      if (!inBranch) return res.status(403).json({ success: false, message: 'No access to this invoice' });
    }

    const ALLOWED_PAYER_TYPES = ['restaurant', 'foodcourt_manager', 'brand_manager', 'restaurant_owner', 'external'];
    if (payer_type !== undefined && !ALLOWED_PAYER_TYPES.includes(payer_type)) {
      return res.status(400).json({ success: false, message: 'Invalid payer_type' });
    }
    if (restaurant_id !== undefined && restaurant_id !== null && restaurant_id !== '') {
      if (!(await userCanAccessRestaurant(req.user, restaurant_id))) {
        return res.status(403).json({ success: false, message: 'No access to this restaurant' });
      }
    }
    if (payer_id !== undefined && payer_id !== null && payer_id !== '') {
      const effType = payer_type !== undefined ? payer_type : invoice.payer_type;
      // 매장 낼 사람은 그 매장에 닿아야 · 사람(매니저·오너) 지정은 관리자만(관리자 화면만 보냄)
      const ok = effType === 'restaurant'
        ? await userCanAccessRestaurant(req.user, payer_id)
        : isSA;
      if (!ok) return res.status(403).json({ success: false, message: 'Not authorized to set this payer' });
    }

    const updateData = {};
    if (restaurant_id !== undefined) updateData.restaurant_id = restaurant_id;
    if (payer_id !== undefined) updateData.payer_id = payer_id;
    if (payer_type !== undefined) updateData.payer_type = payer_type;

    await invoice.update(updateData);

    logActivity(req, {
      action_type: 'update',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_name: invoice.invoice_number,
      description: `Linked invoice ${invoice.invoice_number} to account (restaurant_id: ${restaurant_id}, payer_id: ${payer_id})`,
      restaurant_id: restaurant_id
    });

    res.json({ success: true, message: 'Account linked successfully', data: invoice });
  } catch (error) {
    console.error('Link account error:', error);
    res.status(500).json({ success: false, message: 'Failed to link account' });
  }
});

// Send invoice via email (uses issuer's SMTP settings)
// 점검 amxwpssvd69-3: 발행자·관리자만 (link-account·PATCH status 와 같은 선) + 사용자별 횟수 제한
const sendEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 30,
  keyGenerator: (req) => `inv-send-email:u${req.user?.id || 0}`,
  message: { success: false, code: 'TOO_MANY_INVOICE_EMAILS', message: 'Too many invoice emails, try again later' },
});
router.post('/:id/send-email', authenticateToken, sendEmailLimiter, async (req, res) => {
  try {
    const { id } = req.params;
    let { recipientEmail } = req.body;

    // Get the invoice with items and restaurant
    const invoice = await Invoice.findByPk(id, {
      include: [{
        model: Restaurant,
        as: 'restaurant',
        attributes: ['id', 'name', 'admin_id', 'admin_name', 'plan_type', 'email', 'operation_settings']
      }, {
        model: InvoiceItem,
        as: 'items'
      }],
      // 줄 순서 고정 — 세부 줄은 바로 앞 금액 줄 밑에 보인다(2026-11-28)
      order: [[{ model: InvoiceItem, as: 'items' }, 'id', 'ASC']]
    });

    if (!invoice) {
      return res.status(404).json({ success: false, error: { message: 'Invoice not found', code: 'NOT_FOUND' } });
    }

    let canSend = req.user.role === 'System Admin';
    if (!canSend && invoice.issuer_type && invoice.issuer_id) {
      const issuerEntity = invoice.issuer_type === 'system_admin' ? 'system' : invoice.issuer_type;
      canSend = await userCanAccessEntity(req.user, issuerEntity, invoice.issuer_id);
    }
    if (canSend) {
      const mgrScope = getManagerScope(req.user);
      if (mgrScope.scoped && mgrScope.branch_id && !(await invoiceInBranch(invoice, mgrScope.branch_id))) canSend = false;
    }
    if (!canSend) {
      return res.status(403).json({ success: false, message: 'Not authorized to send this invoice' });
    }

    // Fallback to external payer email if not provided
    if (!recipientEmail && invoice.external_payer_email) recipientEmail = invoice.external_payer_email;
    if (typeof recipientEmail !== 'string' || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipientEmail.trim())) {
      return res.status(400).json({ success: false, error: { message: 'Valid recipient email is required', code: 'VALIDATION_ERROR' } });
    }
    recipientEmail = recipientEmail.trim();

    const { sendIssuerEmail } = require('../utils/emailService');
    const { invoiceEmail, entityPlanInvoiceEmail } = require('../utils/emailTemplates');

    const siteUrl = process.env.SITE_URL || 'https://purplehere.com';
    const invTz = getInvoiceTimezone(invoice);
    const formatDate = (d) => d ? new Date(d).toLocaleDateString('en-MY', { year: 'numeric', month: 'long', day: 'numeric', timeZone: invTz }) : '-';
    const issuerType = invoice.issuer_type || 'system_admin';
    const issuerId = invoice.issuer_id;

    // Get issuer info for branding
    let issuerInfo = null;
    if (issuerType === 'brand' && issuerId) {
      const brand = await Brand.findByPk(issuerId);
      if (brand) {
        issuerInfo = { name: brand.name, logoUrl: brand.logo_url, companyName: brand.company_name, color: '#635BFF' };
      }
    } else if (issuerType === 'foodcourt' && issuerId) {
      const foodcourt = await Foodcourt.findByPk(issuerId);
      if (foodcourt) {
        issuerInfo = { name: foodcourt.name, logoUrl: foodcourt.logo_url, companyName: foodcourt.company_name, color: '#059669' };
      }
    }

    // Get recipient name
    let recipientName = 'Restaurant Admin';
    if (invoice.restaurant?.admin_id) {
      const adminUser = await User.findByPk(invoice.restaurant.admin_id);
      if (adminUser) recipientName = adminUser.full_name || adminUser.username;
    }

    // Build email based on invoice type. additional_charges + discount come
    // from the invoice header (recomputed at write time so they're authoritative).
    const additionalCharges = Array.isArray(invoice.additional_charges) ? invoice.additional_charges : [];
    const discountAmount = parseFloat(invoice.discount_amount || 0);
    const discountLabel = invoice.discount_type === 'percentage' && invoice.discount_value
      ? `Discount (${invoice.discount_value}%)`
      : (invoice.discount_type && invoice.discount_type !== 'none' ? 'Discount' : null);

    let emailContent;
    if (issuerType !== 'system_admin' && invoice.items && invoice.items.length > 0) {
      // Entity plan invoice (brand/foodcourt) — use multi-item template
      const items = invoice.items.map(item => ({
        is_detail: isDetailItem(item),
        description: item.description,
        calculated_amount: item.calculated_amount,
        tax_amount: item.tax_amount,
        total_amount: item.total_amount
      }));
      const subtotal = items.reduce((sum, i) => sum + parseFloat(i.calculated_amount), 0);
      const taxTotal = items.reduce((sum, i) => sum + parseFloat(i.tax_amount), 0);
      // Find revenue from base_amount of percentage items
      const revenueItem = invoice.items.find(i => i.base_amount && parseFloat(i.base_amount) > 0);
      const revenue = revenueItem ? parseFloat(revenueItem.base_amount) : undefined;

      emailContent = entityPlanInvoiceEmail({
        recipientName,
        restaurantName: invoice.restaurant?.name || 'Restaurant',
        invoiceNumber: invoice.invoice_number,
        planName: invoice.category_display_name || 'Plan',
        items,
        subtotal,
        taxAmount: taxTotal,
        additionalCharges,
        discountAmount,
        discountLabel,
        totalAmount: parseFloat(invoice.total_amount),
        currency: invoice.currency || 'MYR',
        billingPeriodStart: formatDate(invoice.billing_period_start),
        billingPeriodEnd: formatDate(invoice.billing_period_end),
        dueDate: formatDate(invoice.due_date),
        revenue,
        dashboardUrl: siteUrl + '/pos/login',
        issuerInfo
      });
    } else {
      // POS subscription invoice (system_admin) — use simple template
      const subtotal = invoice.items?.reduce((sum, i) => sum + parseFloat(i.calculated_amount || 0), 0)
        || parseFloat(invoice.subtotal || invoice.total_amount);
      const taxTotal = invoice.items?.reduce((sum, i) => sum + parseFloat(i.tax_amount || 0), 0) || 0;

      emailContent = invoiceEmail({
        adminName: recipientName,
        restaurantName: invoice.restaurant?.name || 'Restaurant',
        invoiceNumber: invoice.invoice_number,
        planType: invoice.category_display_name || invoice.restaurant?.plan_type || 'Subscription',
        billingCycle: 'Monthly',
        subtotal,
        taxRate: invoice.items?.[0]?.tax_rate || 0,
        taxAmount: taxTotal,
        additionalCharges,
        discountAmount,
        discountLabel,
        totalAmount: parseFloat(invoice.total_amount),
        currency: invoice.currency || 'MYR',
        billingPeriodStart: formatDate(invoice.billing_period_start),
        billingPeriodEnd: formatDate(invoice.billing_period_end),
        dueDate: formatDate(invoice.due_date),
        dashboardUrl: siteUrl + '/pos/login',
        issuerInfo
      });
    }

    // Send using issuer's SMTP
    const result = await sendIssuerEmail(issuerType, issuerId, {
      to: recipientEmail,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text
    });
    res.json({
      success: true,
      message: `Invoice ${invoice.invoice_number} sent to ${recipientEmail}`,
      invoiceNumber: invoice.invoice_number,
      recipient: recipientEmail,
      messageId: result.messageId
    });

  } catch (error) {
    console.error('Error sending invoice email:', error);
    res.status(500).json({ error: `Failed to send invoice email: ${error.message}` });
  }
});

// Generate missing subscription invoices for a restaurant (backfill)

module.exports = router;
