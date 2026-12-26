const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const PurchaseOrder = sequelize.define('PurchaseOrder', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  po_number: { type: DataTypes.STRING(50), allowNull: true, unique: true },

  // Buyer (polymorphic)
  entity_type: { type: DataTypes.ENUM('restaurant', 'brand', 'foodcourt'), allowNull: false },
  entity_id: { type: DataTypes.INTEGER, allowNull: false },

  // Seller (polymorphic)
  seller_type: { type: DataTypes.ENUM('system_admin', 'brand', 'foodcourt', 'supplier'), allowNull: false },
  seller_entity_id: { type: DataTypes.INTEGER, allowNull: true },

  contract_id: { type: DataTypes.INTEGER, allowNull: true },

  status: {
    type: DataTypes.ENUM(
      'draft', 'pending_approval', 'submitted', 'confirmed', 'shipped',
      'in_transit',
      'delivered', 'partial_received', 'received',
      'cancelled', 'closed', 'delivery_failed'
    ),
    allowNull: false, defaultValue: 'draft'
  },

  subtotal: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  tax_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  // 배송비 (2026-09-17 Fable 판정 ⑦) — 총액식: total_amount = subtotal + tax_amount + delivery_fee
  //   판매자 두 칸(무료배송 기준·고정 배송비)으로 **자동 계산**한다. 사람이 발주마다 적지 않는다.
  //   판매자 확인 전(draft·submitted)에는 품목이 바뀌면 다시 계산하고, 확인 뒤에는 동결한다.
  //   소급 단가 반영(retroApplyPrice)은 품목 단가만 바꾸고 배송비는 건드리지 않는다.
  delivery_fee: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
  delivery_fee_basis: {
    type: DataTypes.JSON, allowNull: true,
    comment: '계산 근거 스냅샷 {free_above, fee, subtotal_at_calc, seller_currency, rule, computed_at}'
  },
  // 수령 방식 · 판매자 배송비 면제 (2026-11-20 Fable 설계 D1) — 재계산 10곳이 po 에서 읽어 배송비를 0 으로 둔다.
  //   pickup 은 구매자만(초안 단계) · waived 는 판매자만(주문 추가·품목 수정 창). 둘 다면 pickup 이 근거.
  delivery_method: {
    type: DataTypes.STRING(16), allowNull: false, defaultValue: 'delivery',
    validate: { isIn: [['delivery', 'pickup']] }
  },
  delivery_fee_waived: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  total_amount: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  currency: { type: DataTypes.STRING(10), defaultValue: 'MYR' },

  expected_delivery_date: { type: DataTypes.DATEONLY, allowNull: true },
  actual_delivery_date: { type: DataTypes.DATEONLY, allowNull: true },
  delivery_address: { type: DataTypes.TEXT, allowNull: true },
  notes: { type: DataTypes.TEXT, allowNull: true },

  created_by_user_id: { type: DataTypes.INTEGER, allowNull: false },

  submitted_at: { type: DataTypes.DATE, allowNull: true },
  confirmed_at: { type: DataTypes.DATE, allowNull: true },
  shipped_at: { type: DataTypes.DATE, allowNull: true },
  received_at: { type: DataTypes.DATE, allowNull: true },
  cancelled_at: { type: DataTypes.DATE, allowNull: true },
  cancelled_reason: { type: DataTypes.TEXT, allowNull: true },

  // ── 결제 (P4, 2026-09-02 · docs/PURCHASE_ORDER_SYSTEM.md §5-3) ──────────────
  // "외상"은 별도 결제수단이 아니라 **unpaid 상태**다(나중에 /pay 로 결제한다).
  // 기존 행은 전부 'unpaid' — 결제 사실을 모르는데 'paid' 로 백필하면 그게 거짓이다.
  payment_status: {
    type: DataTypes.ENUM('unpaid', 'paid', 'refunded'), allowNull: false, defaultValue: 'unpaid'
  },
  // `personal` = 개인 돈으로 결제 — 공급업체에는 냈고 회사는 아직 안 낸 돈(2026-09-18 Fable ⑨).
  //   결제 시점에 드로어가 움직이지 않고, **개인에게 갚을 때** 회사 돈이 나간다.
  payment_method: { type: DataTypes.ENUM('cash', 'bank_transfer', 'card', 'personal', 'internal'), allowNull: true },
  // 'internal' = 직영 정산(결제 필요 없음) — 사람이 고르는 값이 아니다. 브랜드·푸드코트 결제조건 INTERNAL 에서만 생긴다(2026-11-02).
  // 개인금액 정산(= 그 사람에게 갚음). `reimbursed_at IS NULL` 인 personal 발주가 «갚을 목록» 이다.
  reimbursed_at: { type: DataTypes.DATE, allowNull: true },
  reimbursed_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  reimbursement_method: { type: DataTypes.ENUM('cash', 'bank_transfer'), allowNull: true },
  // 영수증 — 인보이스(앞으로 낼 청구서)와 다르다. 이미 나간 돈의 증빙이라 따로 둔다.
  receipt_url: { type: DataTypes.STRING(500), allowNull: true },
  receipt_filename: { type: DataTypes.STRING(255), allowNull: true },
  receipt_uploaded_at: { type: DataTypes.DATE, allowNull: true },
  receipt_uploaded_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  paid_at: { type: DataTypes.DATE, allowNull: true },
  paid_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  // 승인 매장의 «이미 사 왔고 결제함» 신고 (2026-11-30 Fable 설계 po-approval-paid-flag §1).
  //   직원이 초안 «Receive + pay» 를 승인 요청으로 보낼 때 적고, 오너 승인 순간에 받음·결제로 기록된다.
  //   실제 결제 칸(payment_*)은 승인 전까지 그대로 unpaid — 칸을 섞지 않는다. 반려하면 NULL 로 지운다.
  //   method 는 ENUM 아님(PAYMENT_METHODS 로 서버 검증).
  direct_claim_method: { type: DataTypes.STRING(20), allowNull: true },
  direct_claim_at: { type: DataTypes.DATE, allowNull: true },
  direct_claim_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  direct_claim_note: { type: DataTypes.STRING(255), allowNull: true },
  // 'prepaid' = 선금(결제만 · 물건은 아직) · NULL = 받음+결제(위 뜻 그대로) — 2026-12-26 Fable 설계 po-prepaid §1-0
  direct_claim_kind: { type: DataTypes.STRING(20), allowNull: true },
  // 현금 결제로 만든 드로어 출금 이동. 취소·환불 때 **삭제가 아니라** 반대 방향 in 을 만들기 위해
  // 원본을 가리켜 둔다(감사 기록 보존 · 마감 기대금액 공식이 자동으로 잡는다).
  cash_movement_id: { type: DataTypes.INTEGER, allowNull: true },

  // Sprint 4
  tracking_info: {
    type: DataTypes.JSON, allowNull: true,
    comment: 'Shipping carrier/tracking info (Sprint 4)'
  },
  trade_invoice_id: {
    type: DataTypes.INTEGER, allowNull: true,
    comment: 'FK to invoices.id (auto-issued on receive)'
  },

  // External supplier invoice upload (manual)
  external_invoice_url: { type: DataTypes.TEXT, allowNull: true, comment: 'Uploaded invoice file URL (external supplier only)' },
  external_invoice_filename: { type: DataTypes.STRING(255), allowNull: true },
  external_invoice_uploaded_at: { type: DataTypes.DATE, allowNull: true },
  external_invoice_uploaded_by_user_id: { type: DataTypes.INTEGER, allowNull: true, comment: '인보이스를 올린 사람' },

  // 발주↔인보이스 원가 대조 (2026-09-08 · docs/PURCHASE_ORDER_SYSTEM.md §2)
  //   세금·배송·할인은 **라인 단가에 섞지 않는다** — 헤더에 따로 앉힌다.
  invoice_number: { type: DataTypes.STRING(100), allowNull: true, comment: '공급업체가 발행한 인보이스 번호(우리 청구서 번호 아님)' },
  invoice_date: { type: DataTypes.DATEONLY, allowNull: true },
  invoice_total: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  // 승인돼 청구에서 뺀 반품 합 (2026-11-17 · services/poReturnDeduction · payableFrom 이 뺀다)
  returned_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  invoice_tax: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  invoice_delivery: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  invoice_discount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  invoice_reconciled_at: { type: DataTypes.DATE, allowNull: true, comment: 'null = 미대조' },
  invoice_reconciled_by_user_id: { type: DataTypes.INTEGER, allowNull: true },

  // Owner approval workflow (2026-06-21) — restaurant POs gated on connected Owner approval
  approval_required: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, comment: 'Snapshot at submit: this PO required Owner approval' },
  approved_by_user_id: { type: DataTypes.INTEGER, allowNull: true, comment: 'Owner who approved (User.id)' },
  approved_at: { type: DataTypes.DATE, allowNull: true },
  rejected_by_user_id: { type: DataTypes.INTEGER, allowNull: true, comment: 'Owner who rejected (User.id)' },
  rejected_at: { type: DataTypes.DATE, allowNull: true },
  rejected_reason: { type: DataTypes.TEXT, allowNull: true },
  // 정기 발주에서 만든 발주 (2026-10-22 · purchase_order_schedules.id, FK 없음)
  schedule_id: { type: DataTypes.INTEGER, allowNull: true },
  // 일부 배송 «이어진 주문» (2026-12-25 · services/poSplit) — 맨 처음 주문 id 와 차례(번호 끝 -B1). NULL = 보통 주문.
  split_root_po_id: { type: DataTypes.INTEGER, allowNull: true },
  split_seq: { type: DataTypes.SMALLINT, allowNull: true },
  // 구매자 부족 신고 → 판매자 확인 (2026-12-25 · services/poShortClaim). open | accepted | declined · NULL = 없음
  short_claim_state: { type: DataTypes.STRING(16), allowNull: true },
  short_claim_at: { type: DataTypes.DATE, allowNull: true },
  short_claim_resolved_at: { type: DataTypes.DATE, allowNull: true },
  short_claim_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true }
}, {
  tableName: 'purchase_orders',
  timestamps: true,
  underscored: true,
  paranoid: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  deletedAt: 'deleted_at',
  indexes: [
    { fields: ['entity_type', 'entity_id'] },
    { fields: ['seller_type', 'seller_entity_id'] },
    { fields: ['status'] },
    { fields: ['entity_type', 'entity_id', 'status'] },
    { fields: ['schedule_id'] },
    { fields: ['split_root_po_id'] }
  ]
});

module.exports = PurchaseOrder;
