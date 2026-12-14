const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const SupplierProduct = sequelize.define('SupplierProduct', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  supplier_company_id: { type: DataTypes.INTEGER, allowNull: false },
  category_id: { type: DataTypes.INTEGER, allowNull: true },
  name: { type: DataTypes.STRING(255), allowNull: false },
  description: { type: DataTypes.TEXT, allowNull: true },
  sku: { type: DataTypes.STRING(100), allowNull: true, comment: 'Product code' },
  /**
   * 이 판매자가 **자기 인보이스에 찍는 이름**. 우리 이름과 전혀 안 겹칠 수 있다
   * (실측 2026-09-10: 우리 «Yellow Onion» ↔ 인보이스 «BAWANG HOLLAND», 19줄 중 6줄이 그랬다).
   * 대조 화면에서 사람이 한 번 짝지어 주면 여기 기록되고, 다음 인보이스부터 자동으로 붙는다.
   * ⛔ 새 표를 만들지 않는다 — «이 판매자가 이 물건을 뭐라 부르는가» 는 판매자 상품 행의 속성이다.
   */
  invoice_name: { type: DataTypes.STRING(255), allowNull: true, comment: '공급업체 인보이스에 인쇄되는 이름 (대조 자동매칭용)' },
  // 온라인 주문 주소 (2026-12-14) — 외부 공급업체 사이트의 이 상품 주문 페이지. http/https 만(utils/orderUrl.js).
  //   발주 화면이 «Order online ↗» 로 띄운다. 마이그 scripts/migrate-supplier-product-order-url.js
  order_url: { type: DataTypes.STRING(1000), allowNull: true, comment: '온라인 주문 주소 — 외부 공급업체 사이트의 이 상품 주문 페이지' },
  unit: { type: DataTypes.STRING(50), allowNull: true, comment: 'kg, L, piece, etc.' },
  base_quantity: { type: DataTypes.DECIMAL(10, 2), defaultValue: 1, comment: '규격 — 1 주문단위에 담긴 양 (예: 5 = 5kg 들이 한 포대)' },
  // 기준단위(포장) — 인보이스 UOM 열(BOX·Btl·PKT·Tin). 자유 문자열. docs/TRADE_STRUCTURE.md §2-2 · utils/poLineSpec.js
  package_unit: { type: DataTypes.STRING(50), allowNull: true, comment: '기준단위(포장) — 발주 수량에 붙는 단위' },
  // 주문 방식. 'pack' = 개수로 주문(팩/박스/포대, 정수) = 기존 전 행의 동작.
  // 'measure' = 무게·부피로 주문(kg/g/L/ml, 소수 허용). 가격은 단위당.
  // ⚠ 기본값 'pack' 은 현행 동작이다 — 바꾸면 기존 판매상품의 주문 방식이 통째로 변한다.
  order_mode: {
    type: DataTypes.ENUM('pack', 'measure'), allowNull: false, defaultValue: 'pack',
    comment: 'pack=개수로 주문(정수) / measure=무게·부피로 주문(소수)'
  },
  unit_price: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
  // measure 모드의 "최소 0.5kg" 을 담으려면 DECIMAL 이어야 한다 (INT 는 0.5 를 못 담음)
  min_order_quantity: { type: DataTypes.DECIMAL(10, 2), defaultValue: 1 },
  image_url: { type: DataTypes.TEXT('medium'), allowNull: true },
  image_thumbnail: { type: DataTypes.TEXT, allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, defaultValue: true },
  sort_order: { type: DataTypes.INTEGER, defaultValue: 0 },
  // Inventory fields (own stock tracking — Sprint 1; PO-driven in Sprint 3)
  current_stock: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0, comment: 'Owned stock quantity' },
  low_stock_threshold: { type: DataTypes.DECIMAL(10, 2), defaultValue: 0 },
  lead_time_days: { type: DataTypes.INTEGER, defaultValue: 0 },
  emoji: { type: DataTypes.STRING(10), allowNull: true },
  // 복사본 상품의 출처 상품 (2026-09-24 ⑥ «매장에 공유») — 매장 재료 연결을 사본으로 옮길 때 짝 찾기
  copied_from_supplier_product_id: { type: DataTypes.INTEGER, allowNull: true },
  // 상품 종류 (2026-11-28 · docs/TRADE_STRUCTURE.md §2-4·§2-6) — brand_products.product_kind 와 같은 세 값·같은 뜻.
  //   stock 이 아니면 출고·되돌림에서 자체 재고를 건드리지 않는다. service 만 담긴 발주는 배송 없이 완료.
  product_kind: {
    type: DataTypes.ENUM('stock', 'made_to_order', 'service'), allowNull: false, defaultValue: 'stock',
    comment: '상품 종류 — stock 재고/배송 · made_to_order 재고없음/배송 · service 재고없음/배송없음'
  },
  // 전용 상품 (2026-11-28 · §2-6) — selected 면 supplier_product_buyers 의 손님에게만 보이고 주문된다.
  //   판정은 utils/supplierProductAudience.js 하나. 판매자 자기 화면은 거르지 않는다.
  audience_mode: {
    type: DataTypes.ENUM('all', 'selected'), allowNull: false, defaultValue: 'all',
    comment: 'all=모든 거래처 · selected=supplier_product_buyers 의 손님에게만'
  }
}, {
  tableName: 'supplier_products',
  timestamps: true,
  underscored: true,
  paranoid: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  deletedAt: 'deleted_at',
  indexes: [
    { fields: ['supplier_company_id'] },
    { fields: ['supplier_company_id', 'is_active'] },
    { fields: ['category_id'] }
  ]
});

module.exports = SupplierProduct;
