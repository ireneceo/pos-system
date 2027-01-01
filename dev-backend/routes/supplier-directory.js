/**
 * Supplier Directory + Buyer-side Contracts — Sprint 2 (Supply Chain Design 2)
 *
 * Buyer-facing endpoints. The "buyer" is one of:
 *   - Restaurant (Restaurant Admin / Restaurant Owner / Staff)
 *   - Brand (Brand General / Brand Manager)
 *   - Foodcourt (Foodcourt General / Foodcourt Manager)
 *
 * SA can pass ?entity_type=&entity_id= to act on a buyer's behalf.
 *
 * 6 endpoints:
 *   GET  /supplier-directory                  — paginated supplier cards
 *   GET  /supplier-directory/:id              — supplier profile + catalog preview
 *   GET  /supplier-contracts                  — list buyer's own contracts
 *   GET  /supplier-contracts/:id              — single contract (IDOR-checked)
 *   POST /supplier-contracts                  — request new contract
 *   POST /supplier-contracts/:id/terminate    — buyer terminates
 *
 * All endpoints: authenticateToken + requireBuyerRole.
 */

const express = require('express');
const router = express.Router();
const { audienceWhere } = require('../utils/supplierProductAudience');
const { Op, fn, col } = require('sequelize');
const {
  SupplierCompany,
  SupplierContract,
  SupplierProduct,
  SupplierProductCategory,
  Supplier,
  User,
  Restaurant,
  Brand,
  Foodcourt
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { requireBuyerRole } = require('../middleware/buyerScope');
const { parseMinOrderQty } = require('../utils/quantity');
const { sanitizeString } = require('../middleware/validation');
const {
  supplierContractRequestedEmail,
  supplierContractTerminatedEmail
} = require('../utils/notificationTemplates');
const { sendNotificationBatch } = require('../utils/notificationService');

// Public-safe SupplierCompany attributes for buyer view (excludes banking/private)
const { salesAccessOf } = require('../utils/salesAccess');

const PUBLIC_SUPPLIER_ATTRS = [
  'id', 'name', 'code', 'description', 'logo_url',
  'company_name', 'trade_name',
  'email', 'phone', 'website',
  'address', 'address_line_2', 'city', 'state', 'postal_code', 'country',
  'status', 'created_at',
  // 외부공급업체(내가 등록) 상품관리 UI 노출 판별용
  'is_system_registered', 'registered_by_entity_type', 'registered_by_entity_id',
  // 판매 방식(«계약한 곳만» / «누구나») — 화면이 «계약 신청» 대신 «바로 주문» 을 보여주는 근거.
  // 가공하지 않고 내보내지 않는다. 아래에서 sales_access 한 값으로만 뽑는다.
  'operation_settings'
];

// Buyer-only middleware applied per-path so unrelated /api/* requests
// (e.g. /api/supplier/notices) are not blocked by router-level guards.
router.use(['/supplier-directory', '/supplier-contracts', '/supplier-catalog', '/external-suppliers'], authenticateToken, requireBuyerRole);

// ============================================
// Helpers
// ============================================

/**
 * Resolve a buyer entity's display name + owner user IDs (for notifications).
 * Returns { name, ownerIds: [userId,...] } or null.
 */
async function resolveBuyerEntity(entityType, entityId) {
  if (entityType === 'restaurant') {
    const r = await Restaurant.findByPk(entityId, {
      attributes: ['id', 'name', 'admin_id']
    });
    if (!r) return null;
    return {
      name: r.name,
      ownerIds: r.admin_id ? [r.admin_id] : []
    };
  }
  if (entityType === 'brand') {
    const b = await Brand.findByPk(entityId, {
      attributes: ['id', 'name', 'owner_id']
    });
    if (!b) return null;
    return {
      name: b.name,
      ownerIds: b.owner_id ? [b.owner_id] : []
    };
  }
  if (entityType === 'foodcourt') {
    const f = await Foodcourt.findByPk(entityId, {
      attributes: ['id', 'name', 'owner_id']
    });
    if (!f) return null;
    return {
      name: f.name,
      ownerIds: f.owner_id ? [f.owner_id] : []
    };
  }
  return null;
}

/** Find latest SupplierContract row for (supplierCompanyId, buyerEntity). */
async function findLatestContract(supplierCompanyId, buyerEntity) {
  if (!buyerEntity) return null;
  return SupplierContract.findOne({
    where: {
      supplier_company_id: supplierCompanyId,
      entity_type: buyerEntity.type,
      entity_id: buyerEntity.id
    },
    order: [['created_at', 'DESC']]
  });
}

const VALID_PAYMENT_TERMS = ['COD', 'NET_15', 'NET_30', 'NET_60'];
const VALID_INVOICE_CYCLES = ['immediate', 'monthly_soa'];

// ── 외부 공급업체 «청구 방식» (2026-10-07 Fable 판정 · docs/TRADE_STRUCTURE.md ⑩) ─────────────────────
//   저장처 = 그 구매자의 active 계약 payment_terms(기존 칸). 새 표·칸 없음.
//   `terms`(NET_x) 키는 외부에 쓰지 않는다 — 합의 없는 NET 은 지어낸 값(2026-09-10 판정).
//   오너 등록 업체는 계약 행이 오너 것 하나라 월 정산서 발행기가 매장을 못 찾는다 → 지원하지 않는다(운영 0곳).
function dayOrDefault(v, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n >= 1 && n <= 28 ? n : NaN;
}
/** body.billing 검사 → { value } | { error } | null(안 보냄) */
function parseExternalBilling(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') return { error: 'billing must be an object' };
  const cycle = raw.invoice_cycle;
  if (!VALID_INVOICE_CYCLES.includes(cycle)) return { error: `invoice_cycle must be one of ${VALID_INVOICE_CYCLES.join(', ')}` };
  if (cycle === 'immediate') return { value: { invoice_cycle: 'immediate' } };
  const soa_issue_day = dayOrDefault(raw.soa_issue_day, 1);
  const payment_due_day = dayOrDefault(raw.payment_due_day, 15);
  if (Number.isNaN(soa_issue_day) || Number.isNaN(payment_due_day)) return { error: 'soa_issue_day and payment_due_day must be whole numbers 1–28' };
  return { value: { invoice_cycle: 'monthly_soa', soa_issue_day, payment_due_day } };
}
/** 화면용 요약. 계약이 없으면 null. */
function externalBillingOf(contract) {
  if (!contract) return null;
  const pt = contract.payment_terms || {};
  const monthly = pt.invoice_cycle === 'monthly_soa';
  return {
    invoice_cycle: monthly ? 'monthly_soa' : 'immediate',
    soa_issue_day: monthly ? (parseInt(pt.soa_issue_day, 10) || 1) : null,
    payment_due_day: monthly ? (parseInt(pt.payment_due_day, 10) || 15) : null,
  };
}
/** 구매자 계약 payment_terms 에 merge 저장 (immediate 도 키를 남긴다 — 이력 추적) */
async function saveExternalBilling(sc, buyerEntity, billing, userId, transaction) {
  let contract = await SupplierContract.findOne({
    where: { supplier_company_id: sc.id, entity_type: buyerEntity.type, entity_id: buyerEntity.id, status: 'active' },
    order: [['id', 'DESC']], transaction
  });
  if (!contract) {
    contract = await SupplierContract.create({
      entity_type: buyerEntity.type, entity_id: buyerEntity.id, supplier_company_id: sc.id,
      status: 'active', requested_by_user_id: userId
    }, { transaction });
  }
  const prev = (contract.payment_terms && typeof contract.payment_terms === 'object') ? contract.payment_terms : {};
  const next = { ...prev, ...billing, set_by: 'buyer' };
  if (billing.invoice_cycle === 'immediate') { delete next.soa_issue_day; delete next.payment_due_day; }
  contract.payment_terms = next;
  contract.changed('payment_terms', true);
  await contract.save({ transaction });
  return contract;
}

// ============================================
// GET /api/supplier-directory
// ============================================
router.get('/supplier-directory', async (req, res) => {
  try {
    const { category_id, country, state, search } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 24));
    const offset = (page - 1) * limit;

    const where = { status: 'active' };
    if (country) where.country = String(country).toUpperCase();
    if (state) where.state = String(state);
    // Find Suppliers = **솔루션 가입 공급업체를 찾아 계약을 신청하는 곳**이다.
    // 내가 손으로 적어 넣은 외부업체(External)를 여기 섞으면 "가입 업체 vs 외부업체" 구분이
    // 무너진다 — 외부업체는 External 탭에서 관리한다. (Irene 2026-07-12)
    // 이전엔 내 외부업체도 포함시켜(is_system_registered=false + registered_by=나) 검색에 나왔다.
    const and = [{ is_system_registered: true }];
    if (search && String(search).trim()) {
      const term = `%${String(search).trim()}%`;
      and.push({ [Op.or]: [
        { name: { [Op.like]: term } },
        { company_name: { [Op.like]: term } },
        { description: { [Op.like]: term } },
        { city: { [Op.like]: term } }
      ] });
    }
    if (and.length) where[Op.and] = and;

    // category_id filter requires JOIN through SupplierProduct → distinct supplier ids
    let categoryFilteredIds = null;
    if (category_id) {
      const catId = parseInt(category_id, 10);
      if (Number.isFinite(catId)) {
        const products = await SupplierProduct.findAll({
          where: { category_id: catId, is_active: true, [Op.and]: [audienceWhere(req.buyerEntity)] },
          attributes: ['supplier_company_id'],
          group: ['supplier_company_id']
        });
        categoryFilteredIds = products.map(p => p.supplier_company_id);
        if (categoryFilteredIds.length === 0) {
          return res.json({
            success: true,
            data: [],
            pagination: { total: 0, page, limit, totalPages: 0 }
          });
        }
        where.id = { [Op.in]: categoryFilteredIds };
      }
    }

    const { rows, count } = await SupplierCompany.findAndCountAll({
      where,
      attributes: PUBLIC_SUPPLIER_ATTRS,
      order: [['name', 'ASC']],
      limit,
      offset
    });

    const supplierIds = rows.map(r => r.id);
    if (supplierIds.length === 0) {
      return res.json({
        success: true,
        data: [],
        pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
      });
    }

    // Aggregate counts per supplier (products active, categories)
    const productCounts = await SupplierProduct.findAll({
      where: { supplier_company_id: { [Op.in]: supplierIds }, is_active: true, [Op.and]: [audienceWhere(req.buyerEntity)] },
      attributes: ['supplier_company_id'],
      raw: true
    });
    const pcMap = {};
    for (const p of productCounts) {
      pcMap[p.supplier_company_id] = (pcMap[p.supplier_company_id] || 0) + 1;
    }

    const categoryRows = await SupplierProductCategory.findAll({
      where: { supplier_company_id: { [Op.in]: supplierIds } },
      attributes: ['supplier_company_id'],
      raw: true
    });
    const ccMap = {};
    for (const c of categoryRows) {
      ccMap[c.supplier_company_id] = (ccMap[c.supplier_company_id] || 0) + 1;
    }

    // Latest contract status for buyer ↔ each supplier
    let contractMap = {};
    if (req.buyerEntity) {
      const contracts = await SupplierContract.findAll({
        where: {
          supplier_company_id: { [Op.in]: supplierIds },
          entity_type: req.buyerEntity.type,
          entity_id: req.buyerEntity.id
        },
        order: [['created_at', 'DESC']]
      });
      for (const c of contracts) {
        if (!contractMap[c.supplier_company_id]) {
          contractMap[c.supplier_company_id] = c.status;
        }
      }
    }

    const cards = rows.map(r => {
      const j = r.toJSON();
      return {
        id: j.id,
        name: j.name,
        code: j.code,
        logo_url: j.logo_url,
        description: j.description,
        city: j.city,
        state: j.state,
        country: j.country,
        product_count: pcMap[j.id] || 0,
        category_count: ccMap[j.id] || 0,
        my_contract_status: contractMap[j.id] || 'none',
        // 'open' 이면 계약 없이 바로 담고 주문할 수 있다(§6-2). 모르면 'contract_required'.
        sales_access: salesAccessOf(j.operation_settings)
      };
    });

    res.json({
      success: true,
      data: cards,
      pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
    });
  } catch (err) {
    console.error('GET /api/supplier-directory error:', err);
    res.status(500).json({ success: false, message: 'Failed to load supplier directory' });
  }
});

// ============================================
// GET /api/supplier-directory/:supplierCompanyId
// ============================================
router.get('/supplier-directory/:supplierCompanyId', async (req, res) => {
  try {
    const supplierCompanyId = parseInt(req.params.supplierCompanyId, 10);
    if (!Number.isFinite(supplierCompanyId)) {
      return res.status(400).json({ success: false, message: 'Invalid supplierCompanyId' });
    }

    const supplier = await SupplierCompany.findOne({
      where: { id: supplierCompanyId, status: 'active' },
      // 배송 조건 — 구매자가 발주 화면에서도 보는 값. 외부 업체 프로필에서 등록한 구매자가 고칠 수 있게 싣는다 (2026-10-19)
      attributes: [...PUBLIC_SUPPLIER_ATTRS, 'min_order_amount', 'delivery_fee', 'currency', 'order_schedule']
    });
    if (!supplier) {
      return res.status(404).json({ success: false, message: 'Supplier not found' });
    }

    // 전용 상품은 그 손님에게만(2026-11-28 · utils/supplierProductAudience.js)
    const detailWhere = { supplier_company_id: supplierCompanyId, is_active: true, [Op.and]: [audienceWhere(req.buyerEntity)] };
    const products = await SupplierProduct.findAll({
      where: detailWhere,
      include: [{ model: SupplierProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'] }],
      order: [['sort_order', 'ASC'], ['name', 'ASC']],
      // 2026-10-15: 50 에서 잘려 큰 업체(LSH 63개)의 뒤쪽 상품이 상세 화면에 안 보였다 — 카탈로그와 같은 상한 + 잘렸는지 알림
      limit: CATALOG_LIMIT
    });
    const productTotal = products.length < CATALOG_LIMIT ? products.length
      : await SupplierProduct.count({ where: detailWhere });

    const categories = await SupplierProductCategory.findAll({
      where: { supplier_company_id: supplierCompanyId, is_active: true },
      order: [['sort_order', 'ASC'], ['name', 'ASC']]
    });

    const myContract = await findLatestContract(supplierCompanyId, req.buyerEntity);

    // 판매자의 설정 JSON 을 통째로 내보내지 않는다 — 필요한 한 값만 뽑아 바꿔 담는다.
    const supplierJson = supplier.toJSON();
    const supplierOut = { ...supplierJson, sales_access: salesAccessOf(supplierJson.operation_settings) };
    delete supplierOut.operation_settings;
    // 발주 마감·배송일 (2026-10-27 Fable) — 정규화한 값으로만 내보낸다(가입 업체는 화면이 읽기 전용 요약)
    supplierOut.order_schedule = require('../utils/orderSchedule').readSchedule(supplierJson.order_schedule);

    res.json({
      success: true,
      data: {
        supplier: supplierOut,
        products,
        products_meta: { total: productTotal, shown: products.length, limit: CATALOG_LIMIT, truncated: products.length < productTotal },
        categories,
        my_contract: myContract ? myContract.toJSON() : null,
        // 오너 공통 업체 상품을 이 매장이 등록·수정할 수 있나 (2026-12-26 ②B)
        can_edit_owner_products: await storeCanEditOwnerProducts(supplier, req.buyerEntity),
        // 외부 업체 «청구 방식» — 그 구매자 계약 기준 (2026-10-07 ⑩). 가입 업체는 판매자 조건이라 null.
        billing: (!supplierJson.is_system_registered && myContract && myContract.status === 'active') ? externalBillingOf(myContract) : null
      }
    });
  } catch (err) {
    console.error('GET /api/supplier-directory/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to load supplier' });
  }
});

// ============================================
// GET /api/supplier-contracts
// ============================================
router.get('/supplier-contracts', async (req, res) => {
  try {
    if (!req.buyerEntity) {
      return res.json({
        success: true,
        data: [],
        pagination: { total: 0, page: 1, limit: 20, totalPages: 0 }
      });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;

    const where = {
      entity_type: req.buyerEntity.type,
      entity_id: req.buyerEntity.id
    };
    if (req.query.status) where.status = req.query.status;
    if (req.query.supplier_id) {
      const sid = parseInt(req.query.supplier_id, 10);
      if (Number.isFinite(sid)) where.supplier_company_id = sid;
    }

    const { rows, count } = await SupplierContract.findAndCountAll({
      where,
      include: [{
        model: SupplierCompany,
        as: 'supplierCompany',
        // Only real solution-member suppliers count as "Contracted". External suppliers
        // (is_system_registered=false) get an auto-contract just so the buyer can order —
        // they are Direct/External, not contracted members, so exclude them from this list.
        // (Irene 2026-07-05: 솔루션 안 쓰는 외부업체가 "Contracted"로 뜨면 안 됨)
        where: { is_system_registered: true },
        required: true,
        attributes: ['id', 'name', 'code', 'logo_url', 'city', 'is_system_registered']
      }],
      order: [['created_at', 'DESC']],
      limit,
      offset,
      distinct: true
    });

    res.json({
      success: true,
      data: rows,
      pagination: { total: count, page, limit, totalPages: Math.ceil(count / limit) }
    });
  } catch (err) {
    console.error('GET /api/supplier-contracts error:', err);
    res.status(500).json({ success: false, message: 'Failed to load contracts' });
  }
});

// ============================================
// GET /api/supplier-contracts/:contractId
// ============================================
router.get('/supplier-contracts/:contractId', async (req, res) => {
  try {
    const contractId = parseInt(req.params.contractId, 10);
    if (!Number.isFinite(contractId)) {
      return res.status(404).json({ success: false, message: 'Contract not found' });
    }

    const contract = await SupplierContract.findByPk(contractId, {
      include: [
        { model: SupplierCompany, as: 'supplierCompany', attributes: PUBLIC_SUPPLIER_ATTRS },
        { model: User, as: 'requestedBy', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'approvedBy', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'rejectedBy', attributes: ['id', 'full_name', 'email'] },
        { model: User, as: 'terminatedByUser', attributes: ['id', 'full_name', 'email'] }
      ]
    });
    if (!contract) {
      return res.status(404).json({ success: false, message: 'Contract not found' });
    }

    // IDOR check: must be buyer's contract (SA bypass when no entity override)
    if (!req.buyerIsAdmin || req.buyerEntity) {
      if (!req.buyerEntity ||
          contract.entity_type !== req.buyerEntity.type ||
          contract.entity_id !== req.buyerEntity.id) {
        return res.status(404).json({ success: false, message: 'Contract not found' });
      }
    }

    res.json({ success: true, data: contract });
  } catch (err) {
    console.error('GET /api/supplier-contracts/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to load contract' });
  }
});

// ============================================
// POST /api/supplier-contracts — request new
// ============================================
router.post('/supplier-contracts', async (req, res) => {
  try {
    if (!req.buyerEntity) {
      return res.status(400).json({
        success: false,
        message: 'entity_type & entity_id query params required for System Admin'
      });
    }

    const supplierCompanyId = parseInt(req.body.supplier_company_id, 10);
    if (!Number.isFinite(supplierCompanyId)) {
      return res.status(400).json({ success: false, message: 'supplier_company_id is required' });
    }

    const supplier = await SupplierCompany.findByPk(supplierCompanyId);
    if (!supplier) {
      return res.status(400).json({ success: false, message: 'Supplier not found' });
    }
    if (supplier.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Supplier is not active' });
    }

    // Block if existing active contract
    const activeCount = await SupplierContract.count({
      where: {
        supplier_company_id: supplierCompanyId,
        entity_type: req.buyerEntity.type,
        entity_id: req.buyerEntity.id,
        status: 'active'
      }
    });
    if (activeCount > 0) {
      return res.status(400).json({
        success: false,
        code: 'CONTRACT_ALREADY_ACTIVE',
        message: 'You already have an active contract with this supplier'
      });
    }

    // Block if pending request
    const pendingCount = await SupplierContract.count({
      where: {
        supplier_company_id: supplierCompanyId,
        entity_type: req.buyerEntity.type,
        entity_id: req.buyerEntity.id,
        status: 'requested'
      }
    });
    if (pendingCount > 0) {
      return res.status(400).json({
        success: false,
        code: 'CONTRACT_REQUEST_PENDING',
        message: 'You already have a pending contract request with this supplier'
      });
    }

    const message = req.body.message ? sanitizeString(String(req.body.message)) : null;

    const contract = await SupplierContract.create({
      supplier_company_id: supplierCompanyId,
      entity_type: req.buyerEntity.type,
      entity_id: req.buyerEntity.id,
      status: 'requested',
      requested_by_user_id: req.user.id,
      request_message: message,
      requested_at: new Date()
    });

    // Notification to supplier owner (non-blocking)
    (async () => {
      try {
        if (supplier.owner_id) {
          const buyerInfo = await resolveBuyerEntity(req.buyerEntity.type, req.buyerEntity.id);
          const buyerName = buyerInfo?.name || `${req.buyerEntity.type}#${req.buyerEntity.id}`;
          // 2026-10-22 notification-addressee: 자격 «{공급업체} · 공급업체» + 공급업체 계약 화면(옛 /supplier/contracts 는 없는 화면)
          const { goLink } = require('../utils/notificationLinks');
          const addressee = { kind: 'supplier', entity_type: 'supplier', entity_id: supplier.id, entity_name: supplier.trade_name || supplier.company_name || supplier.name || '' };
          const link = goLink(addressee, 'contracts');
          const mail = supplierContractRequestedEmail({
            buyerName,
            buyerType: req.buyerEntity.type,
            message,
            link
          });
          await sendNotificationBatch([supplier.owner_id], 'supplier_contract', Object.assign(mail, { _addressee: addressee }));
        }
      } catch (e) {
        console.error('[supplier-contracts] notify on create error:', e.message);
      }
    })();

    res.status(201).json({ success: true, data: contract });
  } catch (err) {
    console.error('POST /api/supplier-contracts error:', err);
    res.status(500).json({ success: false, message: 'Failed to create contract request' });
  }
});

// ============================================
// POST /api/supplier-contracts/:contractId/terminate
// ============================================
router.post('/supplier-contracts/:contractId/terminate', async (req, res) => {
  try {
    const contractId = parseInt(req.params.contractId, 10);
    if (!Number.isFinite(contractId)) {
      return res.status(404).json({ success: false, message: 'Contract not found' });
    }

    const reason = req.body.reason ? sanitizeString(String(req.body.reason)) : null;
    if (!reason) {
      return res.status(400).json({ success: false, message: 'reason is required' });
    }

    const contract = await SupplierContract.findByPk(contractId);
    if (!contract) {
      return res.status(404).json({ success: false, message: 'Contract not found' });
    }

    // IDOR
    if (!req.buyerIsAdmin || req.buyerEntity) {
      if (!req.buyerEntity ||
          contract.entity_type !== req.buyerEntity.type ||
          contract.entity_id !== req.buyerEntity.id) {
        return res.status(404).json({ success: false, message: 'Contract not found' });
      }
    }

    if (contract.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: 'Only active contracts can be terminated'
      });
    }

    await contract.update({
      status: 'terminated',
      terminated_by: 'buyer',
      terminated_by_user_id: req.user.id,
      terminated_at: new Date(),
      termination_reason: reason
    });

    // Notify supplier owner (non-blocking)
    (async () => {
      try {
        const supplier = await SupplierCompany.findByPk(contract.supplier_company_id);
        if (supplier?.owner_id) {
          const buyerInfo = await resolveBuyerEntity(contract.entity_type, contract.entity_id);
          const buyerName = buyerInfo?.name || `${contract.entity_type}#${contract.entity_id}`;
          // 2026-10-22 notification-addressee: 자격 «{공급업체} · 공급업체» + 공급업체 계약 화면(옛 /supplier/contracts 는 없는 화면)
          const { goLink } = require('../utils/notificationLinks');
          const addressee = { kind: 'supplier', entity_type: 'supplier', entity_id: supplier.id, entity_name: supplier.trade_name || supplier.company_name || supplier.name || '' };
          const link = goLink(addressee, 'contracts');
          const mail = supplierContractTerminatedEmail({
            otherPartyName: buyerName,
            terminatedBy: 'buyer',
            reason,
            link
          });
          await sendNotificationBatch([supplier.owner_id], 'supplier_contract', Object.assign(mail, { _addressee: addressee }));
        }
      } catch (e) {
        console.error('[supplier-contracts] notify on terminate error:', e.message);
      }
    })();

    res.json({ success: true, data: contract });
  } catch (err) {
    console.error('POST /api/supplier-contracts/:id/terminate error:', err);
    res.status(500).json({ success: false, message: 'Failed to terminate contract' });
  }
});

// ============================================
// GET /api/supplier-catalog
// — Cart drawer "카탈로그" tab 용. 내 active contract supplier 들의 모든 상품 통합.
//   각 상품에 already_mapped + mapped_ingredient_id 표시 (내 ingredient 와 연결 여부).
// ============================================
// 카탈로그 상한. 200 이었을 때 운영에서 89건이 조용히 잘렸다(2026-09-05). 없애지 않고 올린다 —
//   응답에 `meta.truncated` 가 함께 나가므로 다시 잘리면 화면이 알려 준다.
const CATALOG_LIMIT = 2000;

router.get('/supplier-catalog', async (req, res) => {
  try {
    if (!req.buyerEntity) {
      return res.json({ success: true, data: [], filters: { categories: [], suppliers: [] } });
    }

    const IngredientSellerProduct = require('../models/IngredientSellerProduct');
    const Ingredient = require('../models/Ingredient');

    // 0. owner_brands=1 — «재고아이템에 공급처 연결» 창 전용 (2026-12-30 · 브랜드 13 «검색이 안 됨»).
    //   브랜드 재고아이템은 소유자 것이라 어느 브랜드에서 열어도 같은 목록인데, 계약은 브랜드별이다.
    //   한 브랜드 계약만 보면 계약 없는 형제 브랜드에서 후보가 0건이 된다. 저장 문(POST /product-ingredients/from-catalog)은
    //   원래 소유자의 브랜드 전부를 보므로 목록도 같은 범위로 맞춘다 — 거기서 거절될 «누구나 주문» 업체는 넣지 않는다.
    //   발주 화면은 이 값을 보내지 않는다(발주는 고른 브랜드 명의).
    let ownerBrandIds = null;
    if (req.query.owner_brands === '1' && req.buyerEntity.type === 'brand') {
      const { companyOwnerIdFor } = require('../utils/managerBrandScope');
      const ownerId = req.buyerIsAdmin
        ? (await Brand.findByPk(req.buyerEntity.id, { attributes: ['owner_id'] }))?.owner_id
        : await companyOwnerIdFor(req.user);
      if (ownerId != null) {
        ownerBrandIds = (await Brand.findAll({ where: { owner_id: ownerId }, attributes: ['id'], raw: true })).map(b => Number(b.id));
      }
    }

    // 1. 내 active contract supplier_id 목록
    const contracts = await SupplierContract.findAll({
      where: { entity_type: req.buyerEntity.type, entity_id: ownerBrandIds || req.buyerEntity.id, status: 'active' },
      attributes: ['supplier_company_id', 'entity_id']
    });
    // 계약이 있는 곳 ∪ 판매자가 «누구나 주문 가능» 으로 열어 둔 곳
    // (docs/BUYER_FREE_TIER_DESIGN.md §6-2 — 무료 발주 등급이 계약 없이 담을 수 있는 유일한 문)
    const { openSupplierCompanyIds } = require('../utils/salesAccess');
    const openIds = ownerBrandIds ? [] : await openSupplierCompanyIds();
    // 매장이면 오너에게서 받은 업체도 — 매장이 끈 것(자기 행이 active 아님)은 뺀다(findEffectiveContract 와 같은 규칙, §H-3)
    let inheritedIds = [];
    if (req.buyerEntity.type === 'restaurant') {
      const { inheritedOwnerSupplierIds } = require('../utils/supplierAccess');
      const inh = await inheritedOwnerSupplierIds(req.buyerEntity.id);
      if (inh.length) {
        const mine = await SupplierContract.findAll({ where: { supplier_company_id: { [Op.in]: inh }, entity_type: 'restaurant', entity_id: req.buyerEntity.id }, attributes: ['supplier_company_id', 'status'], order: [['id', 'DESC']], raw: true });
        const last = {}; for (const m of mine) if (!(m.supplier_company_id in last)) last[m.supplier_company_id] = m.status;
        inheritedIds = inh.filter(id => !(id in last) || last[id] === 'active');
      }
    }
    const supplierIds = [...new Set([...contracts.map(c => c.supplier_company_id), ...openIds, ...inheritedIds])];
    // No early-return when supplier contracts are empty — Brand/Foodcourt seller catalog may still apply.

    // 2. 필터 + 검색 (이름/SKU/설명/단위/카테고리/공급사 이름까지 매칭)
    const where = {
      supplier_company_id: { [Op.in]: supplierIds.length > 0 ? supplierIds : [-1] },
      is_active: true,
      // 전용 상품은 그 손님에게만(2026-11-28 · docs/TRADE_STRUCTURE.md §2-6 · utils/supplierProductAudience.js)
      //   소유자 범위면 «그 업체와 계약한 브랜드» 마다 따로 판정 — 저장 문의 contractedBrandBuyers 와 같은 답.
      [Op.and]: [ownerBrandIds && contracts.length
        ? { [Op.or]: [...new Set(contracts.map(c => c.entity_id))].map(bid => ({
          supplier_company_id: { [Op.in]: contracts.filter(c => c.entity_id === bid).map(c => c.supplier_company_id) },
          [Op.and]: [audienceWhere({ type: 'brand', id: bid })]
        })) }
        : audienceWhere(req.buyerEntity)]
    };
    const search = (req.query.search || '').trim();
    if (search) {
      const like = `%${search}%`;
      // 카테고리/공급사명까지 검색하기 위해 join 테이블 컬럼은 Sequelize.where + literal 로 처리
      where[Op.or] = [
        { name: { [Op.like]: like } },
        { sku: { [Op.like]: like } },
        { description: { [Op.like]: like } },
        { unit: { [Op.like]: like } },
        require('sequelize').where(
          require('sequelize').col('category.name'),
          { [Op.like]: like }
        ),
        require('sequelize').where(
          require('sequelize').col('company.name'),
          { [Op.like]: like }
        )
      ];
    }
    const supplierFilter = parseInt(req.query.supplier_id, 10);
    if (Number.isFinite(supplierFilter)) where.supplier_company_id = supplierFilter;
    const catFilter = parseInt(req.query.category_id, 10);
    if (Number.isFinite(catFilter)) where.category_id = catFilter;

    const SupplierProductOptionGroup = require('../models/SupplierProductOptionGroup');
    const SupplierProductOption = require('../models/SupplierProductOption');
    const products = await SupplierProduct.findAll({
      where,
      include: [
        { model: SupplierProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'] },
        { model: SupplierCompany, as: 'company', attributes: ['id', 'name', 'code'] },
        {
          model: SupplierProductOptionGroup,
          as: 'optionGroups',
          attributes: ['id', 'name', 'is_required', 'min_selections', 'max_selections', 'sort_order'],
          through: { attributes: [] },
          include: [{
            model: SupplierProductOption,
            as: 'options',
            attributes: ['id', 'name', 'price_adjustment', 'sort_order'],
            where: { is_active: true },
            required: false
          }],
          required: false
        }
      ],
      order: [['created_at', 'DESC']], // 최신 등록 순 (newest first) — My Stock 탭과 일관
      // 2026-09-05: 여기가 `200` 이었다. 운영 brand#1 은 계약 공급업체 활성 상품이 **289건**이라
      //   오래된 **89건이 조용히 잘려** 화면 검색에 아예 안 떴다(17개 공급업체에 걸침).
      //   Irene 신고 "Lee's Fandbee Frozen 왜 안나오는 거야?" 의 확정 원인 — 그 5건은 219~283위였다.
      //   ⛔ 상한을 **없애지는 않는다** — 무한 목록은 다음 사고다([[reference_invoice_list_issuer_bloat]]).
      //   대신 넉넉히 올리고, 잘렸으면 `meta.truncated` 로 **보이게** 한다. 정석(서버 검색)은 후속.
      limit: CATALOG_LIMIT,
      subQuery: false
    });

    // 3. 매핑 여부 lookup — «이미 담았나» 단일 판정 utils/catalogLink.linkedSellerProductMap (2026-10-15 Fable 설계 D2).
    //   네 연결 칸(재고아이템·브랜드 재고아이템·자체재고 메뉴·자체재고 브랜드 프로덕트) 모두 본다.
    //   전에는 ingredient_id 만 봐서 메뉴로 담은 것은 계속 «안 담음», 브랜드 구매자는 무엇을 해도 «안 담음»이었다
    //   (같은 물건 두 줄의 문). 매장의 부모 브랜드 재료 연결 규칙(2026-10-04·10-11)은 그 함수 안에 그대로 옮겼다.
    const linked = await require('../utils/catalogLink').linkedSellerProductMap(req.buyerEntity);
    const mappedMap = linked.supplier;
    const mappedBrandMap = linked.brand;
    const mappedFoodcourtMap = linked.foodcourt;
    // mapped_ingredient_id 는 재료 연결일 때만(카드 더블클릭이 재료 id 로 장바구니를 늘린다) · mapped_target 은 무엇에 붙었는지
    const mappedIngId = (t) => (t && t.kind === 'ingredient' ? t.id : null);

    // 4. supplier 회사명 lookup
    const suppliers = await SupplierCompany.findAll({
      where: { id: { [Op.in]: supplierIds } },
      attributes: ['id', 'name', 'code', 'logo_url']
    });
    const supplierMap = Object.fromEntries(suppliers.map(s => [s.id, s]));

    // 5. 카테고리 통합 (필터 후보)
    const categories = await SupplierProductCategory.findAll({
      where: { supplier_company_id: { [Op.in]: supplierIds }, is_active: true },
      attributes: ['id', 'name', 'emoji', 'supplier_company_id'],
      order: [['name', 'ASC']]
    });

    const data = products.map(p => {
      const sp = supplierMap[p.supplier_company_id];
      const groups = (p.optionGroups || [])
        .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
        .map(g => ({
          id: g.id,
          name: g.name,
          is_required: !!g.is_required,
          min_selections: g.min_selections || 0,
          max_selections: g.max_selections || 1,
          options: (g.options || [])
            .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
            .map(o => ({
              id: o.id,
              name: o.name,
              price_adjustment: parseFloat(o.price_adjustment) || 0
            }))
        }));
      return {
        id: p.id,
        name: p.name,
        sku: p.sku,
        unit: p.unit,
        // 규격·주문방식 — 구매 화면이 "5kg/포대" 표시와 kg 소수 입력을 결정한다(2026-08-30 단위주문).
        base_quantity: p.base_quantity != null ? parseFloat(p.base_quantity) : 1,
        package_unit: p.package_unit || null,   // 기준단위(포장) — utils/poLineSpec.js
        order_mode: p.order_mode || 'pack',
        unit_price: parseFloat(p.unit_price) || 0,
        min_order_quantity: parseMinOrderQty(p.min_order_quantity),
        // 맞춤 제작 루트(2026-11-28) — 종류 · «내 전용» 표시용(전용 상품은 대상 손님에게만 여기까지 온다)
        product_kind: p.product_kind || 'stock',
        is_exclusive: p.audience_mode === 'selected',
        image_url: p.image_url,
        order_url: p.order_url || null,   // 온라인 주문 주소(외부 공급업체 · 2026-12-14)
        category_id: p.category_id,
        category_name: p.category?.name || null,
        supplier: sp ? { id: sp.id, name: sp.name, code: sp.code, logo_url: sp.logo_url, seller_type: 'supplier' } : null,
        already_mapped: !!mappedMap[p.id],
        mapped_ingredient_id: mappedIngId(mappedMap[p.id]),
        mapped_target: mappedMap[p.id] || null,
        option_groups: groups,
        has_options: groups.length > 0
      };
    });

    // 상한 적용 **전** 총계 — 잘렸는지 판정하는 유일한 근거다.
    // ⚠ 검색어가 붙으면 `where[Op.or]` 에 join 컬럼(카테고리명·공급사명)을 보는 literal 이 들어간다.
    //   `count` 는 include 없이 돌아 그 컬럼을 못 찾고 SQL 오류가 난다. 절단 판정은 **전량 호출**
    //   에서만 의미가 있으므로(선택기는 검색어 없이 부른다) 필터가 걸린 호출은 받은 만큼을 총계로 본다.
    // ⚠ `data` 선언 **뒤**에 있어야 한다 — 앞에 두었다가 TDZ 로 전 호출이 500 이 났다(2026-09-06).
    const filtered = Boolean(search) || Boolean(req.query.category_id) || Boolean(req.query.supplier_id);
    const catalogTotal = filtered ? data.length : await SupplierProduct.count({ where });

    // 6. Brand/Foodcourt seller catalog 통합 — Restaurant buyer 가 가맹/입점된 BG/FG 의 판매 상품도 포함
    //    BG/FG 는 공급업체와 동등한 seller 역할. brand_products / foodcourt_products 가 catalog 항목.
    //    검색어 (search) 는 supplier 와 동일하게 name/sku/description/unit 에 LIKE 적용.
    let extraData = [];
    const extraSellers = []; // 필터 후보에 추가될 seller (brand/foodcourt 그룹). i18n 라벨은 프론트에서 처리.
    if (req.buyerEntity.type === 'restaurant') {
      const BrandProduct = require('../models/BrandProduct');
      const BrandProductCategory = require('../models/BrandProductCategory');
      const FoodcourtProduct = require('../models/FoodcourtProduct');
      const FoodcourtProductCategory = require('../models/FoodcourtProductCategory');
      const searchLike = search ? `%${search}%` : null;
      const brandLikeWhere = searchLike ? {
        [Op.or]: [
          { name: { [Op.like]: searchLike } },
          { sku: { [Op.like]: searchLike } },
          { description: { [Op.like]: searchLike } },
          { unit: { [Op.like]: searchLike } }
        ]
      } : {};
      const rest = await Restaurant.findByPk(req.buyerEntity.id, { attributes: ['id', 'brand_id', 'foodcourt_id'] });
      // 판매자 이름 = 파는 **회사명** (단일 소스 utils/sellerNames). 브랜드명을 직접 쓰면
      //   한 회사가 브랜드를 여럿 가질 때 같은 상품에 브랜드명이 제각각 붙는다(2026-10-09 Irene, K-DINE IPC).
      const { resolveSellers, getSellerName } = require('../utils/sellerNames');
      const sellerLabel = async (type, entity) => {
        const m = await resolveSellers([{ seller_type: type, seller_entity_id: entity.id }]);
        return getSellerName(m, type, entity.id) || entity.name;
      };
      // 같은 브랜드 상품은 **한 번만** 담는다 — 가맹본부 블록이 먼저 담고, 아래 «가맹점 밖» 블록은 건너뛴다.
      //   한 주인이 브랜드를 여럿 가지면(GIT Consulting: K-DINE · with MIN) 형제 브랜드가 «누구나 주문 가능» 일 때
      //   같은 주인의 external_buyers 상품을 형제 브랜드 이름으로 **한 번 더** 담아 두 줄씩 보였다.
      const seenBrandProductIds = new Set();
      // Brand seller — 내 가맹본부 (Restaurant.brand_id) 의 brand_products 중 distribution_mode 별 노출 규칙:
      //   all                  → BG owner 의 모든 brand_products (가맹점 brand가 BG 소유 brand면 자동 노출)
      //   specific_brands      → brand_product_brands 매핑된 brand 가맹점
      //   specific_restaurants → brand_product_restaurants 매핑된 Restaurant 만
      //   external_buyers      → **가맹점에도 그대로 노출** + 아래 블록이 가맹점 «밖» 구매자에게 추가 노출.
      //                          «밖에도 판다» 는 더하는 설정이지 가맹점에서 빼는 설정이 아니다.
      if (rest?.brand_id) {
        const brand = await Brand.findByPk(rest.brand_id, { attributes: ['id', 'name', 'code', 'logo_url', 'owner_id'] });
        if (brand) {
          // 3 OR 조건 union — Sequelize OR with includes is complex; 3개 쿼리 후 dedupe.
          const BrandProductRestaurant = require('../models/BrandProductRestaurant');
          const baseWhere = { is_active: true, ...brandLikeWhere };
          // «내 브랜드» 로 가진 사람들(소유자 ∪ 배정된 BG/BM) — 상품 주인이 이 중 하나면 이 가맹점의 상품이다.
          //   소유자 한 명만 보던 때는 배정된 BG 가 만든 «All franchises» 상품이 가맹점에 안 나왔다 (2026-09-21).
          const { brandOwnerUserIds } = require('../utils/managerBrandScope');
          const brandOwnerIds = await brandOwnerUserIds(brand.id);
          // (1) all: owner 의 모든 product
          const allModeRows = brandOwnerIds.length ? await BrandProduct.findAll({
            include: [{ model: BrandProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false }],
            where: { ...baseWhere, distribution_mode: 'all', owner_user_id: { [Op.in]: brandOwnerIds } },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          }) : [];
          // (2) specific_brands
          const specificBrandRows = await BrandProduct.findAll({
            include: [
              { model: BrandProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false },
              { model: Brand, as: 'brands', where: { id: brand.id }, through: { attributes: [] }, required: true, attributes: [] }
            ],
            where: { ...baseWhere, distribution_mode: 'specific_brands' },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          });
          // (4) external_buyers — **가맹점에도 그대로 보인다** (2026-09-17 Irene 지적)
          //   화면 라벨이 「Other businesses can order this **too**」 로 «더한다» 고 약속한다.
          //   그런데 이 목록에 빠져 있어서, 그 설정을 켜는 순간 **자기 가맹점에서 상품이 사라졌다**.
          //   운영 실측: with MIN Cafe 에서 18개가 통째로 안 보였다. K-DINE 에서 보이던 것은
          //   같은 주인의 다른 브랜드가 «누구나 주문 가능» 이라 **외부 구매자 자격으로** 우연히 잡힌 것이고,
          //   그 설정을 닫으면 거기서도 사라졌을 상태였다.
          //   ⛔ 이 줄을 지우지 말 것 — 아래 «가맹점 밖» 블록은 자기 가맹본부를 일부러 빼므로
          //      여기서 안 담으면 가맹점은 영영 못 본다.
          const externalModeRows = brandOwnerIds.length ? await BrandProduct.findAll({
            include: [{ model: BrandProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false }],
            where: { ...baseWhere, distribution_mode: 'external_buyers', owner_user_id: { [Op.in]: brandOwnerIds } },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          }) : [];

          // (3) specific_restaurants
          const specificRestaurantRows = await BrandProduct.findAll({
            include: [
              { model: BrandProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false },
              { model: Restaurant, as: 'restaurants', where: { id: rest.id }, through: { attributes: [] }, required: true, attributes: [] }
            ],
            where: { ...baseWhere, distribution_mode: 'specific_restaurants' },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          });
          // Dedupe by id
          const bpRows = [...allModeRows, ...specificBrandRows, ...specificRestaurantRows, ...externalModeRows].filter(p => {
            if (seenBrandProductIds.has(p.id)) return false;
            seenBrandProductIds.add(p.id);
            return true;
          });
          const brandSellerName = await sellerLabel('brand', brand);
          for (const p of bpRows) {
            extraData.push({
              id: p.id,
              name: p.name,
              sku: p.sku,
              unit: p.unit,
              // 규격 — 연결 환산 기본값(«45 g/pack» → g 재료 45)을 화면이 계산하려면 필요하다(2026-10-05 Fable 설계 §4-B)
              base_quantity: p.base_quantity != null ? parseFloat(p.base_quantity) : 1,
              package_unit: p.package_unit || null,
              order_mode: p.order_mode || 'pack',
              unit_price: parseFloat(p.unit_price) || 0,
              min_order_quantity: parseMinOrderQty(p.min_order_quantity),
              image_url: p.image_url,
              category_id: p.category_id,
              category_name: p.category?.name || null,
              supplier: { id: brand.id, name: brandSellerName, code: brand.code, logo_url: brand.logo_url, seller_type: 'brand' },
              already_mapped: !!mappedBrandMap[p.id],
              mapped_ingredient_id: mappedIngId(mappedBrandMap[p.id]),
        mapped_target: mappedBrandMap[p.id] || null,
              option_groups: [],
              has_options: false
            });
          }
          if (bpRows.length) extraSellers.push({ id: brand.id, name: brandSellerName, seller_type: 'brand' });
        }
      }
      // Brand seller (가맹점 밖) — «다른 구매자에게도 판매»(external_buyers) 로 내놓은 상품만.
      //   닿을 수 있는 브랜드 = 브랜드가 열어 둔 곳(sales_access=open) ∪ 활성 공급형 계약이 있는 곳.
      //   자기 가맹본부는 위 블록이 이미 처리했으므로 여기서 뺀다(같은 상품이 두 번 담기지 않게).
      //   docs/BUYER_FREE_TIER_DESIGN.md §5-4 · §6-2
      {
        const { externalBuyerBrandIds } = require('../utils/salesAccess');
        const ownBrandId = rest?.brand_id ? parseInt(rest.brand_id, 10) : null;
        const reachable = (await externalBuyerBrandIds(req.buyerEntity.id))
          .filter(id => id !== ownBrandId);
        if (reachable.length) {
          const BrandProduct2 = require('../models/BrandProduct');
          const BrandProductCategory2 = require('../models/BrandProductCategory');
          const extBrands = await Brand.findAll({
            where: { id: { [Op.in]: reachable } },
            attributes: ['id', 'name', 'code', 'logo_url', 'owner_id']
          });
          for (const b of extBrands) {
            if (!b.owner_id) continue;   // 주인 없는 브랜드는 팔 상품을 특정할 수 없다
            const rows2 = (await BrandProduct2.findAll({
              include: [{ model: BrandProductCategory2, as: 'category', attributes: ['id', 'name', 'emoji'], required: false }],
              where: { is_active: true, ...brandLikeWhere, distribution_mode: 'external_buyers', owner_user_id: b.owner_id },
              order: [['sort_order', 'ASC'], ['name', 'ASC']],
              limit: 200
            })).filter(p => {
              if (seenBrandProductIds.has(p.id)) return false;
              seenBrandProductIds.add(p.id);
              return true;
            });
            const extSellerName = rows2.length ? await sellerLabel('brand', b) : b.name;
            for (const p of rows2) {
              extraData.push({
                id: p.id,
                name: p.name,
                sku: p.sku,
                unit: p.unit,
                base_quantity: p.base_quantity != null ? parseFloat(p.base_quantity) : 1,
                package_unit: p.package_unit || null,
                order_mode: p.order_mode || 'pack',
                unit_price: parseFloat(p.unit_price) || 0,
                min_order_quantity: parseMinOrderQty(p.min_order_quantity),
                image_url: p.image_url,
                category_id: p.category_id,
                category_name: p.category?.name || null,
                supplier: { id: b.id, name: extSellerName, code: b.code, logo_url: b.logo_url, seller_type: 'brand' },
                already_mapped: !!mappedBrandMap[p.id],
                mapped_ingredient_id: mappedIngId(mappedBrandMap[p.id]),
        mapped_target: mappedBrandMap[p.id] || null,
                option_groups: [],
                has_options: false
              });
            }
            if (rows2.length) extraSellers.push({ id: b.id, name: extSellerName, seller_type: 'brand' });
          }
        }
      }
      // Foodcourt seller — 내 푸드코트 의 foodcourt_products 중 distribution_mode 별 노출:
      //   all                  → 전체 매장
      //   specific_restaurants → foodcourt_product_restaurants 매핑된 Restaurant 만
      if (rest?.foodcourt_id) {
        const fc = await Foodcourt.findByPk(rest.foodcourt_id, { attributes: ['id', 'name', 'code', 'logo_url'] });
        if (fc) {
          const baseFpWhere = { foodcourt_id: fc.id, is_active: true, ...brandLikeWhere };
          const allFpRows = await FoodcourtProduct.findAll({
            include: [{ model: FoodcourtProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false }],
            where: { ...baseFpWhere, distribution_mode: 'all' },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          });
          const specificFpRows = await FoodcourtProduct.findAll({
            include: [
              { model: FoodcourtProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'], required: false },
              { model: Restaurant, as: 'restaurants', where: { id: rest.id }, through: { attributes: [] }, required: true, attributes: [] }
            ],
            where: { ...baseFpWhere, distribution_mode: 'specific_restaurants' },
            order: [['sort_order', 'ASC'], ['name', 'ASC']],
            limit: 200
          });
          const fpSeen = new Set();
          const fpRows = [...allFpRows, ...specificFpRows].filter(p => {
            if (fpSeen.has(p.id)) return false;
            fpSeen.add(p.id);
            return true;
          });
          const fcSellerName = fpRows.length ? await sellerLabel('foodcourt', fc) : fc.name;
          for (const p of fpRows) {
            extraData.push({
              id: p.id,
              name: p.name,
              sku: p.sku,
              unit: p.unit,
              // 규격 — 연결 환산 기본값(«45 g/pack» → g 재료 45)을 화면이 계산하려면 필요하다(2026-10-05 Fable 설계 §4-B)
              base_quantity: p.base_quantity != null ? parseFloat(p.base_quantity) : 1,
              package_unit: p.package_unit || null,
              order_mode: p.order_mode || 'pack',
              unit_price: parseFloat(p.unit_price) || 0,
              min_order_quantity: parseMinOrderQty(p.min_order_quantity),
              image_url: p.image_url,
              category_id: p.category_id,
              category_name: p.category?.name || null,
              supplier: { id: fc.id, name: fcSellerName, code: fc.code, logo_url: fc.logo_url, seller_type: 'foodcourt' },
              already_mapped: !!mappedFoodcourtMap[p.id],
              mapped_ingredient_id: mappedIngId(mappedFoodcourtMap[p.id]),
        mapped_target: mappedFoodcourtMap[p.id] || null,
              option_groups: [],
              has_options: false
            });
          }
          if (fpRows.length) extraSellers.push({ id: fc.id, name: fcSellerName, seller_type: 'foodcourt' });
        }
      }
    }

    // 브랜드 상품 행에 «브랜드 재고» — 남은 양(이미 들어온 주문을 뺀 뒤) · 품절 · 막기 정책 (utils/sellerStockPool · 2026-11-03 phase2 §5-1)
    //   표시용 — 실패해도 목록은 준다.
    try {
      const bRows = extraData.filter(r => r.supplier && r.supplier.seller_type === 'brand');
      if (bRows.length) {
        const m = await require('../utils/sellerStockPool').brandSellerStockMap(bRows.map(r => ({ bpId: r.id, brandId: r.supplier.id })));
        bRows.forEach(r => { r.seller_stock = m.get(`${r.supplier.id}:${r.id}`) ?? null; });
      }
    } catch (e) { console.error('[seller-stock] catalog attach failed:', e.message); }

    res.json({
      success: true,
      data: [...data, ...extraData],
      // 잘렸는지를 응답에 담는다 — 화면이 "N개 중 M개만 보임"을 띄울 수 있어야
      //   같은 사고(조용한 절단)가 다시 나도 사람이 안다. `total` 은 공급업체 상품 기준(상한 전).
      meta: {
        total: catalogTotal,
        shown: data.length,
        limit: CATALOG_LIMIT,
        truncated: data.length < catalogTotal
      },
      filters: {
        categories: categories.map(c => ({ id: c.id, name: c.name, emoji: c.emoji })),
        suppliers: [
          ...suppliers.map(s => ({ id: s.id, name: s.name, seller_type: 'supplier' })),
          ...extraSellers
        ]
      }
    });
  } catch (err) {
    console.error('GET /api/supplier-catalog error:', err);
    res.status(500).json({ success: false, message: 'Failed to load catalog' });
  }
});

// 발주 마감·배송일 (2026-10-27 Fable M-1) — 외부 업체 일정의 시간대 = 등록 주체의 시간대(없으면 기본).
//   외부 업체 정보는 등록한 매장·오너·BG·FG 가 적는다(delivery_policy 와 같은 권한).
async function registrantTimezone(type, id) {
  try {
    if (type === 'restaurant') {
      const r = await require('../models/Restaurant').findByPk(id, { attributes: ['id', 'operation_settings'] });
      return require('../utils/dateTimeHelper').getRestaurantTimezone(r);
    }
    if (type === 'brand' || type === 'foodcourt') {
      const M = require(type === 'brand' ? '../models/Brand' : '../models/Foodcourt');
      const row = await M.findByPk(id, { attributes: ['id', 'operation_settings'] });
      return row && row.operation_settings && row.operation_settings.timeZone;
    }
  } catch { /* 기본 시간대 */ }
  return null;
}
function parseOrderScheduleOr400(raw, tz, prevTz) {
  return require('../utils/orderSchedule').normalizeScheduleForSave(raw, tz, prevTz);
}

// ============================================
// POST /api/external-suppliers — buyer 가 외부 (시스템 미가입) 공급업체 직접 등록
// 등록 시 SupplierCompany(is_system_registered=false) + 자동 active SupplierContract 생성.
// 이후 발주 흐름에 시스템 supplier 와 동일하게 노출되되 PO 자동 발송은 안 됨 (수동 PDF/WhatsApp).
// ============================================
router.post('/external-suppliers', async (req, res) => {
  if (!req.buyerEntity) {
    return res.status(400).json({ success: false, message: 'Buyer context required' });
  }
  const t = await SupplierCompany.sequelize.transaction();
  try {
    const {
      name, phone, email, address, address_line_2, city, state, postal_code, country,
      website, contact_person,
      min_order_amount, delivery_fee, delivery_policy, notes
    } = req.body || {};
    if (!name || !String(name).trim()) {
      await t.rollback();
      return res.status(400).json({ success: false, message: 'Supplier name is required' });
    }
    const billingIn = parseExternalBilling((req.body || {}).billing);
    if (billingIn && billingIn.error) { await t.rollback(); return res.status(400).json({ success: false, message: billingIn.error }); }
    if (billingIn && billingIn.value.invoice_cycle === 'monthly_soa' && req.buyerEntity.type === 'owner') {
      await t.rollback();
      return res.status(400).json({ success: false, code: 'OWNER_SUPPLIER_MONTHLY_UNSUPPORTED', message: 'Monthly statements are set per store. Register this supplier from the store to use monthly billing.' });
    }

    let orderSchedule = null;
    if (req.body && req.body.order_schedule !== undefined) {
      const r = parseOrderScheduleOr400(req.body.order_schedule, await registrantTimezone(req.buyerEntity.type, req.buyerEntity.id));
      if (r.error) { await t.rollback(); return res.status(400).json({ success: false, message: r.error }); }
      orderSchedule = r.schedule;
    }

    const company = await SupplierCompany.create({
      name: sanitizeString(String(name).trim()).slice(0, 255),
      status: 'active',
      is_system_registered: false,
      registered_by_entity_type: req.buyerEntity.type,
      registered_by_entity_id: req.buyerEntity.id,
      // 브랜드가 새로 등록한 업체는 매장에 자동 공유하지 않는다 (2026-09-22 Irene — 공유는 원할 때만, 각자 독립)
      shared_with_stores: req.buyerEntity.type !== 'brand',
      phone: phone ? sanitizeString(String(phone)).slice(0, 20) : null,
      email: email ? sanitizeString(String(email)).slice(0, 100) : null,
      address: address ? sanitizeString(String(address)) : null,
      address_line_2: address_line_2 ? sanitizeString(String(address_line_2)).slice(0, 255) : null,
      city: city ? sanitizeString(String(city)).slice(0, 100) : null,
      state: state ? sanitizeString(String(state)).slice(0, 100) : null,
      postal_code: postal_code ? sanitizeString(String(postal_code)).slice(0, 20) : null,
      country: country ? String(country).toUpperCase().slice(0, 2) : 'MY',
      website: website ? sanitizeString(String(website)).slice(0, 255) : null,
      // 무료배송 기준 금액 / 기준 미만 고정 배송비 (2026-09-17 Fable 판정 ⑦)
      min_order_amount: min_order_amount ? parseFloat(min_order_amount) : null,
      delivery_fee: delivery_fee === undefined || delivery_fee === null || delivery_fee === ''
        ? null : Math.max(0, parseFloat(delivery_fee) || 0),
      delivery_policy: delivery_policy ? sanitizeString(String(delivery_policy)) : null,
      order_schedule: orderSchedule,
      description: notes ? sanitizeString(String(notes)) : null
    }, { transaction: t });

    // 자동 active contract — buyer 가 자기가 만든 supplier 면 즉시 발주 가능
    const contract = await SupplierContract.create({
      entity_type: req.buyerEntity.type,
      entity_id: req.buyerEntity.id,
      supplier_company_id: company.id,
      status: 'active',
      requested_by_user_id: req.user.id,
      ...(billingIn ? { payment_terms: { ...billingIn.value, set_by: 'buyer' } } : {})
    }, { transaction: t });

    await t.commit();
    res.status(201).json({ success: true, data: { supplier: company, billing: externalBillingOf(contract) } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/external-suppliers error:', err);
    res.status(500).json({ success: false, message: 'Failed to register external supplier' });
  }
});

// POST /api/external-suppliers/from-legacy/:legacyId — 레거시 suppliers(OWN) 디렉토리 항목을
// 외부공급업체 체계(supplier_companies)로 브리지. 상품등록/발주가 필요한 OWN 공급업체에서 호출.
// find-or-create: 이미 링크돼 있으면 그 id 반환, 없으면 미러 supplier_company + active contract 생성 +
// suppliers.supplier_company_id 링크. (레거시 행/재고 FK 는 그대로 — 회귀 0.) docs §10 브리지.
router.post('/external-suppliers/from-legacy/:legacyId', async (req, res) => {
  if (!req.buyerEntity) return res.status(400).json({ success: false, message: 'Buyer context required' });
  const { requesterOwnsLegacy, bridgeLegacySupplier } = require('../utils/legacySupplierBridge');
  const t = await SupplierCompany.sequelize.transaction();
  try {
    const legacyId = parseInt(req.params.legacyId, 10);
    const legacy = await Supplier.findByPk(legacyId, { transaction: t });
    if (!legacy) { await t.rollback(); return res.status(404).json({ success: false, message: 'Supplier not found' }); }
    // 소유 판정은 utils/legacySupplierBridge 한 곳 — BG 가 만든 브랜드 행(brand_id=null · owner_user_id=그 BG)도 주인으로 인정
    //   (2026-09-21: 예전엔 brand_id 만 봐서 BG 의 «Products» 가 늘 403 이었다).
    if (!requesterOwnsLegacy(legacy, req.buyerEntity, req.user)) { await t.rollback(); return res.status(403).json({ success: false, message: 'Not your supplier' }); }

    const r = await bridgeLegacySupplier(legacy, req.buyerEntity, { userId: req.user.id, transaction: t });
    await t.commit();
    res.status(r.bridged ? 201 : 200).json({ success: true, data: r });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/external-suppliers/from-legacy error:', err);
    res.status(500).json({ success: false, message: 'Failed to link supplier' });
  }
});

// PUT external supplier (buyer 가 자기가 등록한 것만 수정 가능)
router.put('/external-suppliers/:id', async (req, res) => {
  if (!req.buyerEntity) {
    return res.status(400).json({ success: false, message: 'Buyer context required' });
  }
  try {
    const id = parseInt(req.params.id, 10);
    const sc = await SupplierCompany.findByPk(id);
    if (!sc) return res.status(404).json({ success: false, message: 'Supplier not found' });
    if (sc.is_system_registered) {
      return res.status(403).json({ success: false, message: 'Only external suppliers can be edited here' });
    }
    if (sc.registered_by_entity_type !== req.buyerEntity.type || sc.registered_by_entity_id !== req.buyerEntity.id) {
      return res.status(403).json({ success: false, message: 'Not your supplier' });
    }
    const billingIn = parseExternalBilling(req.body.billing);
    if (billingIn && billingIn.error) return res.status(400).json({ success: false, message: billingIn.error });
    if (billingIn && billingIn.value.invoice_cycle === 'monthly_soa' && sc.registered_by_entity_type === 'owner') {
      return res.status(400).json({ success: false, code: 'OWNER_SUPPLIER_MONTHLY_UNSUPPORTED', message: 'Monthly statements are set per store. Register this supplier from the store to use monthly billing.' });
    }
    // 이름은 비울 수 없다(빈 값이면 null 로 들어가 저장 오류 500 이 났다)
    if (req.body.name !== undefined && !String(req.body.name || '').trim()) {
      return res.status(400).json({ success: false, message: 'Supplier name is required' });
    }
    const updates = {};
    const fields = ['name','phone','email','address','address_line_2','city','state','postal_code','website','contact_person','delivery_policy','description'];
    for (const f of fields) {
      if (req.body[f] !== undefined) updates[f] = req.body[f] ? sanitizeString(String(req.body[f])) : null;
    }
    if (req.body.country !== undefined) updates.country = req.body.country ? String(req.body.country).toUpperCase().slice(0, 2) : null;
    if (req.body.min_order_amount !== undefined) updates.min_order_amount = req.body.min_order_amount ? parseFloat(req.body.min_order_amount) : null;
    // 배송비: 빈 값 = 미설정(null, 규칙 미적용). 음수는 0 으로 막는다.
    if (req.body.delivery_fee !== undefined) {
      const raw = req.body.delivery_fee;
      updates.delivery_fee = (raw === null || raw === '') ? null : Math.max(0, parseFloat(raw) || 0);
    }
    // 발주 마감·배송일 (2026-10-27 Fable) — undefined = 무변경 · null/빈 rules = 지움
    if (req.body.order_schedule !== undefined) {
      const prev = require('../utils/orderSchedule').readSchedule(sc.order_schedule);
      const r = parseOrderScheduleOr400(req.body.order_schedule,
        await registrantTimezone(sc.registered_by_entity_type, sc.registered_by_entity_id), prev && prev.timezone);
      if (r.error) return res.status(400).json({ success: false, message: r.error });
      updates.order_schedule = r.schedule;
    }
    let billing;
    await SupplierCompany.sequelize.transaction(async (t) => {
      await sc.update(updates, { transaction: t });
      if (billingIn) billing = externalBillingOf(await saveExternalBilling(sc, req.buyerEntity, billingIn.value, req.user.id, t));
    });
    if (billing === undefined) {
      billing = externalBillingOf(await SupplierContract.findOne({
        where: { supplier_company_id: sc.id, entity_type: req.buyerEntity.type, entity_id: req.buyerEntity.id, status: 'active' },
        order: [['id', 'DESC']]
      }));
    }
    res.json({ success: true, data: { ...sc.toJSON(), billing } });
  } catch (err) {
    console.error('PUT /api/external-suppliers/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to update external supplier' });
  }
});

// DELETE /api/external-suppliers/:id — soft delete (status=inactive + 계약 terminate).
// PO 이력 보존을 위해 물리삭제 안 함. 목록/카탈로그(active 필터)에서 자동으로 사라짐. (Fable 2026-07-05)
router.delete('/external-suppliers/:id', async (req, res) => {
  if (!req.buyerEntity) return res.status(400).json({ success: false, message: 'Buyer context required' });
  try {
    const id = parseInt(req.params.id, 10);
    const sc = await SupplierCompany.findByPk(id);
    if (!sc) return res.status(404).json({ success: false, message: 'Supplier not found' });
    if (sc.is_system_registered) return res.status(403).json({ success: false, message: 'Only external suppliers can be removed here' });
    if (sc.registered_by_entity_type !== req.buyerEntity.type || sc.registered_by_entity_id !== req.buyerEntity.id) {
      return res.status(403).json({ success: false, message: 'Not your supplier' });
    }
    await sc.update({ status: 'inactive' });
    await SupplierContract.update(
      { status: 'terminated' },
      // 오너 업체는 소유 매장들이 같이 쓰던 것 — 매장 쪽 행까지 모두 끝낸다(지운 업체로 계속 발주되지 않게, §H-3)
      { where: sc.registered_by_entity_type === 'owner'
        ? { supplier_company_id: id, status: 'active' }
        : { supplier_company_id: id, entity_type: req.buyerEntity.type, entity_id: req.buyerEntity.id, status: 'active' } }
    );
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/external-suppliers/:id error:', err);
    res.status(500).json({ success: false, message: 'Failed to remove external supplier' });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// 외부공급업체 상품 (External supplier products) — buyer 가 솔루션 미가입 공급업체의 상품을 직접 등록/관리.
// SupplierProduct 생성은 원래 Supplier Admin 만 가능했으나, 외부공급업체는 로그인할 일이 없어
// buyer 가 대신 등록해야 발주 가능. 안전: 내가 등록한 외부공급업체(is_system_registered=false +
// registered_by_entity = 나)에만 허용 → 플랫폼 가입 공급업체 카탈로그는 절대 못 건드림.
// docs/EXTERNAL_SUPPLIER_PRODUCTS.md
// ──────────────────────────────────────────────────────────────────────────────

// 소유 외부공급업체 검증. 통과 시 SupplierCompany 반환, 실패 시 응답 보내고 null.
async function loadOwnedExternalSupplier(req, res) {
  if (!req.buyerEntity) { res.status(400).json({ success: false, message: 'Buyer context required' }); return null; }
  const id = parseInt(req.params.id, 10);
  // 2026-09-11: 숫자가 아닌 id(예: 'undefined')면 findByPk(NaN) 이 SQL 오류로 던져 호출부 try 밖에서 터지고
  //   응답이 나가지 않았다(요청이 멈춤). 아래 loadVisibleExternalSupplier 와 같은 형태로 404 를 준다.
  const sc = Number.isFinite(id) ? await SupplierCompany.findByPk(id) : null;
  if (!sc) { res.status(404).json({ success: false, message: 'Supplier not found' }); return null; }
  if (sc.is_system_registered) {
    res.status(403).json({ success: false, code: 'NOT_EXTERNAL', message: 'Only external (non-platform) suppliers you registered can be managed here' });
    return null;
  }
  if (sc.registered_by_entity_type !== req.buyerEntity.type || sc.registered_by_entity_id !== req.buyerEntity.id) {
    res.status(403).json({ success: false, message: 'Not your supplier' });
    return null;
  }
  return sc;
}

/**
 * 상품 **등록·수정**을 할 수 있는 외부 업체인가 (2026-12-26 Irene ②B · docs §H-5).
 *   등록자 본인 + 오너 공통 업체면 그 오너의 소유 매장(그 매장이 끄지 않았을 때). 업체 이름·끄기·삭제와 상품 삭제는 여전히 등록자(오너)만.
 * @returns {{sc, viaOwner:boolean}|null} 실패면 응답을 보내고 null
 */
async function loadProductEditableSupplier(req, res) {
  const id = parseInt(req.params.id, 10);
  if (req.buyerEntity && req.buyerEntity.type === 'restaurant' && Number.isFinite(id)) {
    const sc = await SupplierCompany.findByPk(id);
    if (sc && !sc.is_system_registered && sc.registered_by_entity_type === 'owner' && await storeCanEditOwnerProducts(sc, req.buyerEntity)) return { sc, viaOwner: true };
  }
  const sc = await loadOwnedExternalSupplier(req, res);
  return sc ? { sc, viaOwner: false } : null;
}
// 살아 있는 오너 업체 + 이 매장이 그 오너 소유(상속) + 이 매장이 끄지 않음 — 발주할 수 있는 조건과 같은 판정
async function storeCanEditOwnerProducts(sc, buyerEntity) {
  if (!sc || sc.status !== 'active' || sc.registered_by_entity_type !== 'owner' || !buyerEntity || buyerEntity.type !== 'restaurant') return false;
  const { findEffectiveContract, ownerIdsOfRestaurant } = require('../utils/supplierAccess');
  if (!(await ownerIdsOfRestaurant(buyerEntity.id)).includes(Number(sc.registered_by_entity_id))) return false;
  return !!(await findEffectiveContract(sc.id, buyerEntity));
}

/**
 * 이 구매자가 **볼 수 있는** 외부 공급업체인가 — 자기가 등록한 것만 (2026-09-24 ⑥).
 * 브랜드 → 매장 상속은 끝났다: 브랜드가 «매장에 공유» 하면 매장 소유 복사본이 생긴다(utils/supplierShare.js).
 * 켜기/끄기는 등록자(자기 계약 행)만 정한다.
 * @returns {{sc}|null} 실패면 응답을 보내고 null
 */
async function loadVisibleExternalSupplier(req, res) {
  if (!req.buyerEntity) { res.status(400).json({ success: false, message: 'Buyer context required' }); return null; }
  const id = parseInt(req.params.id, 10);
  const sc = Number.isFinite(id) ? await SupplierCompany.findByPk(id) : null;
  if (!sc) { res.status(404).json({ success: false, message: 'Supplier not found' }); return null; }
  if (sc.is_system_registered) {
    res.status(403).json({ success: false, code: 'NOT_EXTERNAL', message: 'Platform suppliers are turned on or off through the supplier contract' });
    return null;
  }
  const own = sc.registered_by_entity_type === req.buyerEntity.type && Number(sc.registered_by_entity_id) === Number(req.buyerEntity.id);
  if (own) return { sc, inherited: false };
  // 오너가 등록한 업체 — 그 오너의 소유 매장이면 보기·끄기 가능(수정은 오너만, §H-3)
  if (req.buyerEntity.type === 'restaurant' && sc.registered_by_entity_type === 'owner' && sc.status === 'active') {
    const { inheritedOwnerSupplierIds } = require('../utils/supplierAccess');
    if ((await inheritedOwnerSupplierIds(req.buyerEntity.id)).includes(sc.id)) return { sc, inherited: true };
  }
  res.status(403).json({ success: false, message: 'Not your supplier' }); return null;
}

// SupplierProduct 입력 검증 (supplier-products.js create 미러). { value } 또는 { error }.
function buildProductFields(body) {
  const name = sanitizeString(body.name || '');
  if (!name) return { error: 'Product name is required' };
  if (body.unit_price === undefined || body.unit_price === null || body.unit_price === '') return { error: 'unit_price is required' };
  const unit_price = parseFloat(body.unit_price);
  if (!Number.isFinite(unit_price) || unit_price < 0) return { error: 'unit_price must be a non-negative number' };
  const base_quantity = body.base_quantity !== undefined && body.base_quantity !== '' ? parseFloat(body.base_quantity) : 1;
  if (!Number.isFinite(base_quantity) || base_quantity < 0) return { error: 'base_quantity must be a non-negative number' };
  // 소수 허용 — measure 모드 "최소 0.5kg". 정수 강제(Number.isInteger)는 0.5 를 400 으로 거부했다.
  const min_order_quantity = body.min_order_quantity !== undefined && body.min_order_quantity !== ''
    ? parseMinOrderQty(body.min_order_quantity, NaN) : 1;
  if (!Number.isFinite(min_order_quantity) || min_order_quantity <= 0) return { error: 'min_order_quantity must be > 0' };
  const lead_time_days = body.lead_time_days !== undefined && body.lead_time_days !== '' ? parseInt(body.lead_time_days, 10) : 0;
  if (!Number.isInteger(lead_time_days) || lead_time_days < 0) return { error: 'lead_time_days must be a non-negative integer' };
  // 온라인 주문 주소 (2026-12-14) — http/https 만. 칸을 안 보내면 그대로(PUT), 빈 값이면 지움.
  const orderUrl = require('../utils/orderUrl').normalizeOrderUrl(body.order_url);
  if (orderUrl.error) return { error: orderUrl.error };
  return { value: {
    ...(orderUrl.skip ? {} : { order_url: orderUrl.value }),
    name, unit_price, base_quantity, min_order_quantity, lead_time_days,
    // SKU — 빈 값이면 칸을 안 실어 POST 는 자동 채번·PUT 은 그대로 (2026-10-15 Fable D2 · Irene «SKU도 안나오고»)
    ...(body.sku !== undefined && String(body.sku).trim() !== '' ? { sku: sanitizeString(String(body.sku)).trim().slice(0, 100) } : {}),
    // 주문방식 — 판매자 폼과 같은 두 값만(pack=개수 · measure=무게·부피). 다른 값은 pack.
    ...(body.order_mode !== undefined ? { order_mode: body.order_mode === 'measure' ? 'measure' : 'pack' } : {}),
    unit: body.unit ? sanitizeString(String(body.unit)) : null,
    // 기준단위(포장) — 인보이스 UOM(BOX·Btl·PKT). 자유 입력 (2026-09-11, utils/poLineSpec.js)
    package_unit: require('../utils/poLineSpec').normalizePackageUnit(body.package_unit),
    description: body.description ? sanitizeString(String(body.description)) : null,
    image_url: body.image_url || null,
    image_thumbnail: body.image_thumbnail || null,
    emoji: body.emoji ? sanitizeString(String(body.emoji)) : null,
    is_active: body.is_active !== false
  } };
}

/**
 * 같은 업체 안 SKU 중복 — 유니크 인덱스가 없어 서버가 막는다(2026-10-15 Fable D2 · S6).
 * 다른 업체의 같은 SKU 는 허용(브랜드 LSH 와 매장 LSH 사본이 같은 번호 체계를 쓴다 — 정상). 지운 행은 보지 않는다(paranoid).
 */
async function skuTaken(companyId, sku, exceptId) {
  if (!sku) return false;
  const where = { supplier_company_id: companyId, sku };
  if (exceptId) where.id = { [Op.ne]: exceptId };
  return !!(await SupplierProduct.findOne({ where, attributes: ['id'] }));
}
const SKU_EXISTS = (sku) => ({ success: false, code: 'SKU_EXISTS', message: `SKU "${sku}" is already used by another product of this supplier` });

// GET /api/external-suppliers — 내가 등록한 외부공급업체 목록 (+상품수)
router.get('/external-suppliers', async (req, res) => {
  if (!req.buyerEntity) return res.status(400).json({ success: false, message: 'Buyer context required' });
  try {
    // 자기가 등록한 외부 업체 (2026-09-24 ⑥ — 브랜드 → 매장 상속 종료, 공유 = 매장 소유 복사본)
    //   + 매장이면 **오너가 등록한 업체**(상속, §H-3 — 매장은 보기·발주·끄기만, 수정은 오너).
    const ownCompanies = await SupplierCompany.findAll({
      where: {
        is_system_registered: false,
        status: 'active',
        registered_by_entity_type: req.buyerEntity.type,
        registered_by_entity_id: req.buyerEntity.id,
      },
      order: [['name', 'ASC']]
    });
    let ownerCompanies = [];
    if (req.buyerEntity.type === 'restaurant') {
      const { inheritedOwnerSupplierIds } = require('../utils/supplierAccess');
      const inh = await inheritedOwnerSupplierIds(req.buyerEntity.id);
      if (inh.length) ownerCompanies = await SupplierCompany.findAll({ where: { id: { [Op.in]: inh } }, order: [['name', 'ASC']] });
    }
    const ownerIdSet = new Set(ownerCompanies.map(c => c.id));
    const companies = [...ownCompanies, ...ownerCompanies].sort((a, b) => String(a.name).localeCompare(String(b.name)));
    const ids = companies.map(c => c.id);
    const counts = ids.length
      ? await SupplierProduct.findAll({ where: { supplier_company_id: { [Op.in]: ids } }, attributes: ['supplier_company_id', [fn('COUNT', col('id')), 'cnt']], group: ['supplier_company_id'], raw: true })
      : [];
    const cntMap = Object.fromEntries(counts.map(c => [c.supplier_company_id, Number(c.cnt)]));
    // 이 구매자에게 켜져 있나 (2026-09-11 §G) — 자기 계약 행이 있으면 그 상태, 없으면 켜짐(등록자 기본).
    //   꺼진 업체도 목록에 남긴다(다시 켜야 하니까). 판정 규칙은 utils/supplierAccess.findEffectiveContract 와 같다.
    const myRows = ids.length
      ? await SupplierContract.findAll({
          where: { supplier_company_id: { [Op.in]: ids }, entity_type: req.buyerEntity.type, entity_id: req.buyerEntity.id },
          attributes: ['id', 'supplier_company_id', 'status', 'payment_terms'], order: [['id', 'DESC']]
        })
      : [];
    const myStatus = {};
    const myBilling = {};
    for (const row of myRows) {
      if (!(row.supplier_company_id in myStatus)) myStatus[row.supplier_company_id] = row.status;
      if (row.status === 'active' && !(row.supplier_company_id in myBilling)) myBilling[row.supplier_company_id] = externalBillingOf(row);
    }
    // 브랜드 화면: 업체마다 «산하 매장 몇 곳이 사본을 가졌나» (카드 한 줄 — 공유 창을 열지 않아도 보이게)
    let shareCount = null; let storeTotal = 0;
    if (req.buyerEntity.type === 'brand' && ids.length) {
      const stores = await Restaurant.findAll({ where: { brand_id: req.buyerEntity.id }, attributes: ['id'], raw: true });
      storeTotal = stores.length;
      const copies = storeTotal ? await SupplierCompany.findAll({
        where: { registered_by_entity_type: 'restaurant', registered_by_entity_id: { [Op.in]: stores.map(r => r.id) }, copied_from_supplier_company_id: { [Op.in]: ids } },
        attributes: ['copied_from_supplier_company_id', [fn('COUNT', col('id')), 'cnt']], group: ['copied_from_supplier_company_id'], raw: true,
      }) : [];
      shareCount = Object.fromEntries(copies.map(c => [c.copied_from_supplier_company_id, Number(c.cnt)]));
    }
    // 매장 화면: 이 매장 주인이 가진 매장 수 — 2곳 이상일 때만 자기 업체 카드에 «이 매장만» 을 보인다 (2026-12-26 G4)
    let ownerRestaurantCount = 0;
    if (req.buyerEntity.type === 'restaurant') {
      const { ownerIdsOfRestaurant } = require('../utils/supplierAccess');
      const { RestaurantManager } = require('../models');
      const owners = await ownerIdsOfRestaurant(req.buyerEntity.id);
      if (owners.length) {
        const owned = await RestaurantManager.findAll({ where: { manager_id: { [Op.in]: owners }, relationship_type: 'ownership' }, attributes: ['manager_id', 'restaurant_id'], raw: true });
        const byOwner = {};
        for (const o of owned) (byOwner[o.manager_id] = byOwner[o.manager_id] || new Set()).add(Number(o.restaurant_id));
        ownerRestaurantCount = Math.max(0, ...Object.values(byOwner).map(x => x.size));
      }
    }
    // 오너 화면: 이 업체를 같이 쓰는 소유 매장 수(끈 매장 제외) — 카드 한 줄
    let ownerStoreTotal = 0; const ownerOffCount = {};
    if (req.buyerEntity.type === 'owner') {
      const { RestaurantManager } = require('../models');
      const stores = await RestaurantManager.findAll({ where: { manager_id: req.buyerEntity.id, relationship_type: 'ownership' }, attributes: ['restaurant_id'], raw: true });
      const storeIds = [...new Set(stores.map(r => Number(r.restaurant_id)))];
      ownerStoreTotal = storeIds.length;
      if (storeIds.length && ids.length) {
        const rowsS = await SupplierContract.findAll({ where: { supplier_company_id: { [Op.in]: ids }, entity_type: 'restaurant', entity_id: { [Op.in]: storeIds } }, attributes: ['id', 'supplier_company_id', 'entity_id', 'status'], order: [['id', 'DESC']], raw: true });
        const last = {};
        for (const r of rowsS) { const k = `${r.supplier_company_id}:${r.entity_id}`; if (!(k in last)) last[k] = r.status; }
        for (const [k, st] of Object.entries(last)) if (st !== 'active') { const sid = k.split(':')[0]; ownerOffCount[sid] = (ownerOffCount[sid] || 0) + 1; }
      }
    }
    // scope: 'own' | 'owner'(오너에게서 받음 — 읽기·발주·끄기만). copied_from = 브랜드에서 공유받은 복사본이면 그 날짜.
    res.json({ success: true, data: companies.map(c => ({
      id: c.id, name: c.name, phone: c.phone, email: c.email, product_count: cntMap[c.id] || 0,
      scope: ownerIdSet.has(c.id) ? 'owner' : 'own',
      // 상품 등록·수정 가능 — 등록자이거나, 오너 공통 업체를 켜 둔 소유 매장(라우트 loadProductEditableSupplier 와 같은 조건)
      can_edit_products: !ownerIdSet.has(c.id) || !(c.id in myStatus) || myStatus[c.id] === 'active',
      ...(req.buyerEntity.type === 'owner' ? { owner_store_count: ownerStoreTotal, owner_store_using: Math.max(0, ownerStoreTotal - (ownerOffCount[c.id] || 0)) } : {}),
      ...(req.buyerEntity.type === 'restaurant' ? { owner_restaurant_count: ownerRestaurantCount } : {}),
      copied_from_brand_at: c.copied_from_supplier_company_id ? c.copied_at : null,
      is_active_for_me: c.id in myStatus ? myStatus[c.id] === 'active' : true,
      billing: myBilling[c.id] || null,
      ...(shareCount ? { shared_store_count: shareCount[c.id] || 0, brand_store_count: storeTotal } : {}),
    })) });
  } catch (err) {
    console.error('GET /api/external-suppliers error:', err);
    res.status(500).json({ success: false, message: 'Failed to load external suppliers' });
  }
});

// PUT /api/external-suppliers/:id/active — 이 구매자에게서만 켜기/끄기 (2026-09-11 · docs/SUPPLIER_CONTRACT_SYSTEM.md §G)
//   Irene 「브랜드에서 넣어준 공급업체여도 사용 안하는 경우 비활성 가능하게 해주고 공급업체 활성/비활성 기능 넣어줘」
//   활성/비활성 = 그 구매자의 계약 행 상태. 새 표·새 칸 없음. 회사 행(status)·매핑(is_active)은 건드리지 않는다.
//   - 끄기: 자기 행을 terminated(buyer) — 행이 없으면(브랜드가 넣어준 업체) 만들어서 상속을 막는다
//   - 켜기: 자기 행을 active 로(없으면 만든다). 2026-09-24 ⑥ — 브랜드 상속이 끝나 «상속으로 돌아가기» 분기는 없다.
//   영향 범위는 이 구매자뿐.
// ── 브랜드 → 매장 «공유» = 복사본 (2026-09-24 ⑥ · Fable 판정 · utils/supplierShare.js) ──────────────────────────
//   Irene 「공급업체는 브랜드제너럴에서 브랜드에 공유해주고 싶으면 해주고 대신 수정 등록 모두 독립적으로 각각 운영하는 거야」
//   브랜드가 고른 산하 매장마다 매장 소유 사본을 만든다. 이후 서로 영향 없음 — 재공유는 갱신이 아니라 «이미 공유됨».
//   매장 소속(restaurants.brand_id)은 **서버가** 확인한다(요청 값 불신).
async function loadBrandOwnedSupplier(req, res) {
  if (!req.buyerEntity || req.buyerEntity.type !== 'brand') { res.status(403).json({ success: false, message: 'Only a brand can share its suppliers with stores' }); return null; }
  const id = parseInt(req.params.id, 10);
  const sc = Number.isFinite(id) ? await SupplierCompany.findByPk(id) : null;
  if (!sc) { res.status(404).json({ success: false, message: 'Supplier not found' }); return null; }
  if (sc.is_system_registered || sc.registered_by_entity_type !== 'brand' || Number(sc.registered_by_entity_id) !== Number(req.buyerEntity.id)) {
    res.status(403).json({ success: false, message: 'Not your supplier' }); return null;
  }
  return sc;
}

// GET /api/external-suppliers/:id/shares — 이 브랜드의 산하 매장과 공유(사본) 여부
router.get('/external-suppliers/:id/shares', async (req, res) => {
  const sc = await loadBrandOwnedSupplier(req, res); if (!sc) return;
  try {
    const stores = await Restaurant.findAll({ where: { brand_id: req.buyerEntity.id }, attributes: ['id', 'name'], order: [['name', 'ASC']] });
    const copies = stores.length ? await SupplierCompany.findAll({
      where: { registered_by_entity_type: 'restaurant', registered_by_entity_id: { [Op.in]: stores.map(r => r.id) }, copied_from_supplier_company_id: sc.id },
      attributes: ['id', 'registered_by_entity_id', 'copied_at'],
    }) : [];
    const byStore = new Map(copies.map(c => [Number(c.registered_by_entity_id), c]));
    // 같은 이름 업체를 매장이 이미 따로 등록해 두었으면 알린다(막지 않음 — 자동 병합 없음, Fable 2회차 §3-c)
    const sameName = stores.length ? await SupplierCompany.findAll({
      where: {
        registered_by_entity_type: 'restaurant', registered_by_entity_id: { [Op.in]: stores.map(r => r.id) },
        copied_from_supplier_company_id: null, is_system_registered: false,
        [Op.and]: [require('sequelize').where(fn('LOWER', fn('TRIM', col('name'))), String(sc.name || '').trim().toLowerCase())],
      },
      attributes: ['registered_by_entity_id'],
    }) : [];
    const nameClash = new Set(sameName.map(x => Number(x.registered_by_entity_id)));
    // 복사할 수 없는 업체(옵션 상품)는 창을 열 때 미리 알린다 — 고르고 눌러야 알게 하지 않는다. 판정은 copySupplierToStore 와 같은 조건.
    const optionGroups = await require('../models/SupplierProductOptionGroup').count({ where: { supplier_company_id: sc.id } });
    res.json({ success: true, data: stores.map(r => {
      const c = byStore.get(Number(r.id));
      return { restaurant_id: r.id, name: r.name, shared: !!c, copied_at: c ? c.copied_at : null, has_same_name: nameClash.has(Number(r.id)) };
    }), meta: { blocked_reason: optionGroups > 0 ? 'OPTIONS_NOT_COPIED' : null } });
  } catch (err) {
    console.error('GET /api/external-suppliers/:id/shares error:', err);
    res.status(500).json({ success: false, message: 'Failed to load stores' });
  }
});

// POST /api/external-suppliers/:id/share { restaurant_ids: [] } — 매장별로 사본을 만든다(매장마다 트랜잭션 하나)
router.post('/external-suppliers/:id/share', async (req, res) => {
  const sc = await loadBrandOwnedSupplier(req, res); if (!sc) return;
  const ids = Array.isArray(req.body && req.body.restaurant_ids)
    ? [...new Set(req.body.restaurant_ids.map(x => parseInt(x, 10)).filter(Number.isFinite))] : [];
  if (!ids.length) return res.status(400).json({ success: false, message: 'restaurant_ids is required' });
  const { copySupplierToStore, SupplierShareError } = require('../utils/supplierShare');
  const results = [];
  for (const rid of ids) {
    const rest = await Restaurant.findByPk(rid, { attributes: ['id', 'brand_id', 'name'] });
    if (!rest || Number(rest.brand_id) !== Number(req.buyerEntity.id)) {
      results.push({ restaurant_id: rid, status: 'forbidden', message: 'Not a store of this brand' });
      continue;
    }
    const t = await SupplierCompany.sequelize.transaction();
    try {
      const r = await copySupplierToStore({ sourceId: sc.id, restaurantId: rid, userId: req.user.id, contractStatus: 'active', transaction: t });
      await t.commit();
      results.push({ restaurant_id: rid, ...r });
    } catch (err) {
      await t.rollback();
      if (err instanceof SupplierShareError) results.push({ restaurant_id: rid, status: 'error', code: err.code, message: err.message });
      else { console.error('POST /api/external-suppliers/:id/share error:', err); results.push({ restaurant_id: rid, status: 'error', message: 'Failed to share' }); }
    }
  }
  if (results.some(r => r.status === 'created')) {
    try {
      const { logActivity } = require('../utils/activityLogger');
      logActivity(req, { action_type: 'create', entity_type: 'supplier_company', entity_id: sc.id, entity_name: sc.name,
        description: `Shared supplier "${sc.name}" with stores ${results.filter(r => r.status === 'created').map(r => r.restaurant_id).join(', ')} (copies)` });
    } catch (_) { /* 기록 실패가 공유를 막지 않는다 */ }
  }
  const forbidden = results.filter(r => r.status === 'forbidden').length;
  res.status(forbidden === results.length ? 403 : 200).json({ success: forbidden !== results.length, data: results });
});

router.put('/external-suppliers/:id/active', async (req, res) => {
  const v = await loadVisibleExternalSupplier(req, res); if (!v) return;
  const isActive = req.body && req.body.is_active;
  if (typeof isActive !== 'boolean') return res.status(400).json({ success: false, message: 'is_active (boolean) is required' });
  const { sc } = v;
  const B = req.buyerEntity;
  const t = await SupplierContract.sequelize.transaction();
  try {
    const where = { supplier_company_id: sc.id, entity_type: B.type, entity_id: B.id };
    const ownRow = await SupplierContract.findOne({ where, order: [['id', 'DESC']], transaction: t });
    if (!isActive) {
      const stamp = { status: 'terminated', terminated_by: 'buyer', terminated_by_user_id: req.user.id, terminated_at: new Date() };
      if (ownRow) await ownRow.update(stamp, { transaction: t });
      else await SupplierContract.create({ ...where, requested_by_user_id: req.user.id, ...stamp }, { transaction: t });
    } else if (v.inherited) {
      // 오너에게서 받은 업체를 다시 켬 = 매장 자기 행을 지워 오너 설정을 다시 따른다(자기 active 행이 남으면
      //   오너가 끄거나 지워도 이 매장만 계속 발주하게 된다 — 상속의 원본은 하나, §H-3)
      await SupplierContract.destroy({ where, transaction: t });
    } else {
      if (ownRow) {
        await ownRow.update({ status: 'active', terminated_by: null, terminated_by_user_id: null, terminated_at: null }, { transaction: t });
      } else {
        await SupplierContract.create({ ...where, status: 'active', requested_by_user_id: req.user.id }, { transaction: t });
      }
    }
    await t.commit();
    res.json({ success: true, data: { id: sc.id, is_active_for_me: isActive } });
  } catch (err) {
    await t.rollback();
    console.error('PUT /api/external-suppliers/:id/active error:', err);
    res.status(500).json({ success: false, message: 'Failed to change supplier status' });
  }
});

// POST /api/external-suppliers/:id/promote-to-owner — 매장 업체를 «오너 공통»으로 올린다
// (2026-10-22 Fable 설계 owner-supplier-management §3-B · Irene «권고대로»: «같은 공급업체와 그들의 상품을 다른 자기 레스토랑에»).
//   사본을 만들지 않는다 — 업체 행 id 를 그대로 두고 주인만 매장 → 오너로 바꿔 §H-3 상속에 태운다.
//   그래서 상품·가격·재고아이템 연결·발주·청구서·원가 이력은 옮길 것이 없다(전부 업체 id 를 가리킨다).
//   오너가 그 매장으로 전환한 상태(?entity_type=restaurant&entity_id=N)에서만. 되돌리는 버튼은 두지 않는다(Irene 컨펌 ①).
router.post('/external-suppliers/:id/promote-to-owner', async (req, res) => {
  if (req.user.role !== 'Restaurant Owner' || !req.buyerIsOwnerView || !req.buyerEntity || req.buyerEntity.type !== 'restaurant') {
    return res.status(403).json({ success: false, message: 'Only an owner acting for one of their restaurants can do this' });
  }
  const id = parseInt(req.params.id, 10);
  const sc = Number.isFinite(id) ? await SupplierCompany.findByPk(id) : null;
  if (!sc) return res.status(404).json({ success: false, message: 'Supplier not found' });
  // 거부 규칙·쓰기는 services/ownerSupplierMerge.promoteToOwner 한 곳 — «하나로 합치기» 도 같은 함수를 쓴다 (2026-12-26)
  const svc = require('../services/ownerSupplierMerge');
  const t = await SupplierContract.sequelize.transaction();
  try {
    const ownerContract = await svc.promoteToOwner({ company: sc, restaurantId: req.buyerEntity.id, ownerUserId: req.user.id, transaction: t });
    await t.commit();
    res.json({ success: true, data: { id: sc.id, scope: 'owner', owner_contract_id: ownerContract.id } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    if (err instanceof svc.OwnerSupplierError) return res.status(err.status).json({ success: false, code: err.code, message: err.message });
    console.error('POST /api/external-suppliers/:id/promote-to-owner error:', err);
    res.status(500).json({ success: false, message: 'Failed to share supplier to all your restaurants' });
  }
});

// ── 따로 있는 같은 업체를 하나로 합치기 (2026-12-26 Fable owner-supplier-merge §3 · Irene «권고대로» · docs §H-5) ──────────
//   오너 **자기 실체**로만 — 매장으로 전환한 상태(?entity_type=restaurant)·매장 관리자·직원·브랜드는 403.
const ownerSelfOnly = (req, res) => {
  if (req.user.role === 'Restaurant Owner' && req.buyerEntity && req.buyerEntity.type === 'owner') return true;
  res.status(403).json({ success: false, message: 'Only the owner of the restaurants can do this' });
  return false;
};
router.get('/external-suppliers/merge-candidates', async (req, res) => {
  if (!ownerSelfOnly(req, res)) return;
  try {
    res.json({ success: true, data: await require('../services/ownerSupplierMerge').mergeCandidates(req.buyerEntity.id) });
  } catch (err) {
    console.error('GET /api/external-suppliers/merge-candidates error:', err);
    res.status(500).json({ success: false, message: 'Failed to load suppliers to merge' });
  }
});
// { keeper_id, dup_ids, dry_run } — dry_run 기본 true(해 보고 롤백). 응답 숫자는 미리보기와 실제가 같은 함수에서 나온다.
router.post('/external-suppliers/merge-to-owner', async (req, res) => {
  if (!ownerSelfOnly(req, res)) return;
  const svc = require('../services/ownerSupplierMerge');
  const body = req.body || {};
  try {
    const data = await svc.mergeIntoOwnerSupplier({ ownerUserId: req.buyerEntity.id, keeperId: Number(body.keeper_id), dupIds: body.dup_ids, details: body.details, dryRun: body.dry_run !== false, user: req.user, req });
    res.json({ success: true, data });
  } catch (err) {
    if (err instanceof svc.OwnerSupplierError) return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...(err.data ? { data: err.data } : {}) });
    console.error('POST /api/external-suppliers/merge-to-owner error:', err);
    res.status(500).json({ success: false, message: 'Failed to merge suppliers. Nothing was changed.' });
  }
});

// GET /api/external-suppliers/:id/products — 그 외부공급업체 상품 목록
router.get('/external-suppliers/:id/products', async (req, res) => {
  // 보기는 오너에게서 받은 업체도(매장 재료에 공급처를 붙이려면 상품이 보여야 한다). 등록·수정·삭제는 아래처럼 등록자만.
  const v = await loadVisibleExternalSupplier(req, res); if (!v) return;
  const { sc } = v;
  try {
    const products = await SupplierProduct.findAll({
      where: { supplier_company_id: sc.id },
      include: [{ model: SupplierProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'] }],
      order: [['name', 'ASC']]
    });
    res.json({ success: true, data: products });
  } catch (err) {
    console.error('GET /api/external-suppliers/:id/products error:', err);
    res.status(500).json({ success: false, message: 'Failed to load products' });
  }
});

// POST /api/external-suppliers/:id/products — 외부공급업체 상품 등록
router.post('/external-suppliers/:id/products', async (req, res) => {
  const ed = await loadProductEditableSupplier(req, res); if (!ed) return;
  const { sc } = ed;
  try {
    const built = buildProductFields(req.body || {});
    if (built.error) return res.status(400).json({ success: false, message: built.error });
    if (built.value.sku && await skuTaken(sc.id, built.value.sku)) return res.status(409).json(SKU_EXISTS(built.value.sku));
    // 2026-09-06: `count + 1` 제거 — 지운 번호가 다시 나온다. 채번 단일 소스 = utils/codeGenerator.js.
    const { generateCode } = require('../utils/codeGenerator');
    const sku = built.value.sku
      || await generateCode(SupplierProduct, `SP-${sc.id}`, {
          field: 'sku', padLength: 4, whereClause: { supplier_company_id: sc.id } });
    if (ed.viaOwner) delete built.value.is_active;
    // 추가도 기록한다(누가·어느 매장에서·언제) — 가격 변경 기록과 같은 자리, 이전 값 없음 (2026-12-26)
    const product = await SupplierProduct.sequelize.transaction(async (t) => {
      const row = await SupplierProduct.create({ supplier_company_id: sc.id, current_stock: 0, low_stock_threshold: 0, sort_order: 0, ...built.value, sku }, { transaction: t });
      await require('../services/supplierPriceEdit').recordPriceChange({ company: sc, product: row, from: null, to: Number(row.unit_price) || 0, buyerEntity: req.buyerEntity, user: req.user, note: 'added', transaction: t });
      return row;
    });
    const created = await SupplierProduct.findByPk(product.id, { include: [{ model: SupplierProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'] }] });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    console.error('POST /api/external-suppliers/:id/products error:', err);
    res.status(500).json({ success: false, message: 'Failed to create product' });
  }
});

// PUT /api/external-suppliers/:id/products/:productId — 수정
router.put('/external-suppliers/:id/products/:productId', async (req, res) => {
  const ed = await loadProductEditableSupplier(req, res); if (!ed) return;
  const { sc, viaOwner } = ed;
  try {
    const product = await SupplierProduct.findByPk(parseInt(req.params.productId, 10));
    if (!product || product.supplier_company_id !== sc.id) return res.status(404).json({ success: false, message: 'Product not found' });
    const built = buildProductFields(req.body || {});
    if (built.error) return res.status(400).json({ success: false, message: built.error });
    if (built.value.sku && await skuTaken(sc.id, built.value.sku, product.id)) return res.status(409).json(SKU_EXISTS(built.value.sku));
    const price = require('../services/supplierPriceEdit');
    if (viaOwner) {
      // 켜짐/꺼짐은 매장이 건드리지 못한다 — 끄면 모든 매장에서 사라진다(오너 몫)
      delete built.value.is_active;
      // 매장에 연 것은 «상품 추가·가격 수정» 이다. 다른 매장이 쓰는 상품의 이름·번호·단위는 오너만
      //   (단위를 바꾸면 이미 연결한 다른 매장의 재고 환산이 틀어진다)
      const v = built.value;
      const n = (x) => String(x || '').trim().toLowerCase();
      const specChanged = n(v.name) !== n(product.name) || (v.sku && n(v.sku) !== n(product.sku)) || n(v.unit) !== n(product.unit) || Number(v.base_quantity) !== Number(product.base_quantity || 1)
        || n(v.package_unit) !== n(product.package_unit) || (v.order_mode !== undefined && v.order_mode !== (product.order_mode || 'pack'));
      if (specChanged && (await price.storesUsingProduct(product.id)).some(s => s.id !== Number(req.buyerEntity.id))) {
        return res.status(403).json({ success: false, code: 'SPEC_OWNER_ONLY', message: 'Other restaurants already use this product, so only the owner can change its name, SKU, unit or package size. You can change the price.' });
      }
    }
    // 가격은 앞으로의 발주에만 적용 · 바꿀 때마다 같은 트랜잭션에 기록 — services/supplierPriceEdit 한 곳 (2026-12-26)
    const { unit_price: newPrice, ...rest } = built.value;
    const t = await SupplierProduct.sequelize.transaction();
    let change;
    try {
      const row = await SupplierProduct.findByPk(product.id, { transaction: t, lock: t.LOCK.UPDATE });
      if (!row || row.supplier_company_id !== sc.id) { await t.rollback(); return res.status(404).json({ success: false, message: 'Product not found' }); }
      // 여러 매장이 같이 쓰는 업체 — 30% 이상 오르내리면 «이전 → 새 가격» 을 보고 한 번 더 확인
      if (sc.registered_by_entity_type === 'owner' && price.needsConfirm(row.unit_price, newPrice) && req.body.confirm_price_change !== true) {
        const from = Number(row.unit_price);
        await t.rollback();
        return res.status(409).json({ success: false, code: 'PRICE_CONFIRM_REQUIRED', message: 'This is a large price change. Check the old and new price, then confirm.', data: { from, to: newPrice, percent: Math.round(price.changePercent(from, newPrice) * 10) / 10 } });
      }
      // 규격(1팩에 든 양·단위)이 바뀌면 그 규격을 따르던 연결의 환산과 안 받은 발주도 따라간다 — services/sellerSpecFollow (2027-01-01). 원가는 그대로(D67)
      const { linksFollowingSpec, followProductSpec } = require('../services/sellerSpecFollow');
      const following = await linksFollowingSpec({ models: require('../models'), sellerType: 'supplier', product: row, transaction: t });
      change = await price.changePrice({ company: sc, product: row, to: newPrice, extra: rest, buyerEntity: req.buyerEntity, user: req.user, transaction: t });
      const followed = await followProductSpec({ models: require('../models'), sellerType: 'supplier', productId: row.id, following, transaction: t });
      if (followed.length) console.log(`[spec-follow] 외부 공급업체 상품 ${row.id} →`, followed.map((f) => `연결 ${f.link_id} ${f.from}→${f.to} (발주 줄 ${f.po_lines.length})`).join(', '));
      if (sc.registered_by_entity_type === 'owner') await price.recordDetailChange({ company: sc, product: row, before: product, buyerEntity: req.buyerEntity, user: req.user, req, transaction: t });
      await t.commit();
    } catch (e) { if (!t.finished) await t.rollback(); throw e; }
    price.notifyOwner({ company: sc, product, change, buyerEntity: req.buyerEntity, user: req.user });

    const updated = await SupplierProduct.findByPk(product.id, { include: [{ model: SupplierProductCategory, as: 'category', attributes: ['id', 'name', 'emoji'] }] });
    res.json({ success: true, data: updated });
  } catch (err) {
    console.error('PUT /api/external-suppliers/:id/products/:productId error:', err);
    res.status(500).json({ success: false, message: 'Failed to update product' });
  }
});

// GET /api/external-suppliers/:id/price-changes — 가격 변경 기록(누가·어느 매장에서·언제·이전→새). 볼 수 있는 업체면 본다 (2026-12-26)
router.get('/external-suppliers/:id/price-changes', async (req, res) => {
  const v = await loadVisibleExternalSupplier(req, res); if (!v) return;
  try {
    res.json({ success: true, data: await require('../services/supplierPriceEdit').priceHistory(v.sc.id) });
  } catch (err) {
    console.error('GET /api/external-suppliers/:id/price-changes error:', err);
    res.status(500).json({ success: false, message: 'Failed to load price changes' });
  }
});

// POST /api/external-suppliers/:id/price-changes/:changeId/revert — «이전 가격으로 되돌리기». 가격을 고칠 수 있는 사람만 · 그 뒤 또 바뀌었으면 409
router.post('/external-suppliers/:id/price-changes/:changeId/revert', async (req, res) => {
  const ed = await loadProductEditableSupplier(req, res); if (!ed) return;
  const price = require('../services/supplierPriceEdit');
  const changeId = parseInt(req.params.changeId, 10);
  const t = await SupplierProduct.sequelize.transaction();
  try {
    const [log] = Number.isFinite(changeId) ? await SupplierProduct.sequelize.query(
      "SELECT id, subject_id, old_value FROM cost_change_logs WHERE id = :id AND subject_type = 'seller_product' AND seller_type = 'supplier' AND seller_entity_id = :c",
      { replacements: { id: changeId, c: ed.sc.id }, type: 'SELECT', transaction: t }) : [];
    const row = log ? await SupplierProduct.findByPk(log.subject_id, { transaction: t, lock: t.LOCK.UPDATE }) : null;
    if (!row || row.supplier_company_id !== ed.sc.id) { await t.rollback(); return res.status(404).json({ success: false, message: 'Price change not found' }); }
    const now = (await price.priceHistory(ed.sc.id, 500)).find(h => Number(h.id) === changeId);
    if (!now || !now.can_revert) { await t.rollback(); return res.status(409).json({ success: false, code: 'PRICE_CHANGED_AGAIN', message: 'The price has changed again since then. Check the latest price first.' }); }
    const change = await price.changePrice({ company: ed.sc, product: row, to: Number(log.old_value), buyerEntity: req.buyerEntity, user: req.user, note: 'revert', transaction: t });
    await t.commit();
    price.notifyOwner({ company: ed.sc, product: row, change, buyerEntity: req.buyerEntity, user: req.user });
    res.json({ success: true, data: { product_id: row.id, from: change.from, to: change.to, change_id: change.change_id } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/external-suppliers/:id/price-changes/:changeId/revert error:', err);
    res.status(500).json({ success: false, message: 'Failed to restore the previous price' });
  }
});

// DELETE /api/external-suppliers/:id/products/:productId — soft delete
//   2026-10-23 Fable 설계(supplier-product-delete): 재고아이템·재료가 이 상품을 공급처로 붙여 두었으면 지우지 않고
//   409 IN_USE + uses[] 를 돌려준다 → 화면이 «다른 상품으로 바꾸고 삭제»(/replace) 또는 «연결 끊고 삭제»(/unlink) 로 잇는다.
//   그전엔 연결 검사 없이 지워, 재고아이템이 지운 상품을 가리키는 공급처를 단 채 남았다(발주 400).
async function loadOwnedProduct(req, res) {
  const sc = await loadOwnedExternalSupplier(req, res); if (!sc) return null;
  const pid = parseInt(req.params.productId, 10);
  const product = Number.isFinite(pid) ? await SupplierProduct.findByPk(pid) : null;
  if (!product || product.supplier_company_id !== sc.id) { res.status(404).json({ success: false, message: 'Product not found' }); return null; }
  return { sc, product };
}
const productDeleteBlocked = (res, status, code, message, uses = []) => res.status(status).json({ success: false, message, error: { code, message, uses } });

router.delete('/external-suppliers/:id/products/:productId', async (req, res) => {
  const v = await loadOwnedProduct(req, res); if (!v) return;
  try {
    const { collectSupplierProductUses } = require('../services/supplierProductDelete');
    const uses = await collectSupplierProductUses(v.product.id, { sequelize: SupplierProduct.sequelize });
    if (uses.length) return productDeleteBlocked(res, 409, 'IN_USE', 'Stock items use this product as their supplier source. Switch them to another product or unlink them first.', uses);
    await v.product.destroy();
    res.json({ success: true });
  } catch (err) {
    console.error('DELETE /api/external-suppliers/:id/products/:productId error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete product' });
  }
});

// POST /api/external-suppliers/:id/products/:productId/replace { target_product_id, dry_run }
//   연결들을 같은 업체의 다른 상품으로 옮기고(연결 줄 id 보존) 상품을 지운다. dry_run 기본 true(해 보고 롤백).
router.post('/external-suppliers/:id/products/:productId/replace', async (req, res) => {
  const v = await loadOwnedProduct(req, res); if (!v) return;
  const { product, sc } = v;
  const dryRun = !(req.body && req.body.dry_run === false);
  const tid = parseInt(req.body && req.body.target_product_id, 10);
  if (!Number.isFinite(tid)) return productDeleteBlocked(res, 400, 'TARGET_REQUIRED', 'Pick the product to use instead.');
  const target = await SupplierProduct.findByPk(tid);
  if (!target || target.supplier_company_id !== sc.id) return productDeleteBlocked(res, 400, 'TARGET_INVALID', 'Pick another product from the same supplier.');
  if (target.id === product.id) return productDeleteBlocked(res, 400, 'TARGET_INVALID', 'Pick a different product.');
  if (target.is_active === false) return productDeleteBlocked(res, 400, 'TARGET_INVALID', 'That product is turned off — turn it on first.');
  const sequelize = SupplierProduct.sequelize;
  const svc = require('../services/supplierProductDelete');
  const t = await sequelize.transaction();
  try {
    const r = await svc.replaceSupplierProductLinks({ product, target, actor: req.buyerEntity ? { entity_type: req.buyerEntity.type, entity_id: req.buyerEntity.id } : undefined, user: req.user, sequelize, transaction: t });
    if (r.blocked) { await t.rollback(); return productDeleteBlocked(res, 400, 'REPLACE_BLOCKED', 'Some stock items cannot be switched automatically. Fix these first — nothing was changed.', r.blocked); }
    // 옮긴 뒤 같은 판정으로 다시 센다 — 남아 있으면 지우지 않는다
    const left = await svc.collectSupplierProductUses(product.id, { sequelize, transaction: t });
    if (left.length) { await t.rollback(); return productDeleteBlocked(res, 400, 'REPLACE_BLOCKED', 'Still in use after switching — nothing was changed.', left); }
    await product.destroy({ transaction: t });
    if (dryRun) await t.rollback(); else await t.commit();
    res.json({ success: true, data: { dry_run: dryRun, target: { id: target.id, name: target.name }, moved: r.moved, deleted: !dryRun } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/external-suppliers/:id/products/:productId/replace error:', err);
    res.status(500).json({ success: false, message: 'Failed to switch and delete product' });
  }
});

// POST /api/external-suppliers/:id/products/:productId/unlink { dry_run }
//   대체할 상품이 없을 때 — 이력 없는 연결은 지우고, 발주·정기 발주가 가리키는 연결은 끈 채 남기고, 상품을 지운다.
router.post('/external-suppliers/:id/products/:productId/unlink', async (req, res) => {
  const v = await loadOwnedProduct(req, res); if (!v) return;
  const { product } = v;
  const dryRun = !(req.body && req.body.dry_run === false);
  const sequelize = SupplierProduct.sequelize;
  const svc = require('../services/supplierProductDelete');
  const t = await sequelize.transaction();
  try {
    const r = await svc.unlinkSupplierProductLinks({ product, sequelize, transaction: t });
    // 남은 연결 = 이력 때문에 끈 채 둔 것뿐이어야 한다
    const left = await svc.collectSupplierProductUses(product.id, { sequelize, transaction: t });
    const keptIds = new Set(r.deactivated.map((u) => u.link_id));
    if (left.some((u) => u.is_active || !keptIds.has(u.link_id))) {
      await t.rollback();
      return productDeleteBlocked(res, 400, 'UNLINK_BLOCKED', 'Still in use after unlinking — nothing was changed.', left);
    }
    await product.destroy({ transaction: t });
    if (dryRun) await t.rollback(); else await t.commit();
    res.json({ success: true, data: { dry_run: dryRun, removed: r.removed, deactivated: r.deactivated, deleted: !dryRun } });
  } catch (err) {
    if (!t.finished) await t.rollback();
    console.error('POST /api/external-suppliers/:id/products/:productId/unlink error:', err);
    res.status(500).json({ success: false, message: 'Failed to unlink and delete product' });
  }
});

module.exports = router;
