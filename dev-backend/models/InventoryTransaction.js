const { DataTypes, Model } = require('sequelize');
const { stockQtyColumn } = require('../utils/stockQty');
const database = require('../config/database');

class InventoryTransaction extends Model {}

InventoryTransaction.init({
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  restaurant_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Sprint 7: nullable (brand/foodcourt buyer는 null). Hook으로 entity_type=restaurant 시 자동 동기화'
  },
  entity_type: {
    type: DataTypes.ENUM('restaurant', 'brand', 'foodcourt'),
    allowNull: true,
    comment: 'Sprint 7: polymorphic entity. Hook으로 자동 채움 (구 코드는 restaurant_id만 set)'
  },
  entity_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Sprint 7: entity_type 별 PK'
  },
  ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  product_ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'BG 재고아이템(ProductIngredient) 거래. ingredient_id 와 둘 중 하나만'
  },
  // 레시피 없는 상품의 자체 재고 이동 — 재료 차감과 **같은 표**에 남긴다(이력이 한곳에서 보이게).
  product_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '매장 메뉴(products.id) 자체 재고 이동'
  },
  brand_product_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: '브랜드 프로덕트(brand_products.id) 자체 재고 이동'
  },
  transaction_type: {
    // ⚠ ENUM 은 expand-only — 목록을 통째로 갈아끼우지 말 것(마이그는 lib/enumExpand 사용).
    //   'production' = 준비된 재고를 «만들기» 한 기록 (2026-09-17 Fable 판정). 원재료 쪽은
    //   같은 트랜잭션에서 음수로, 준비 재료 쪽은 양수로 남는다.
    type: DataTypes.ENUM(
      'initial', 'purchase', 'order_deduct', 'stock_take', 'waste', 'adjustment',
      'return_in', 'return_out', 'production'
    ),
    allowNull: false
  },
  quantity_change: stockQtyColumn('quantity_change', {
    allowNull: false,
    comment: '양수: 증가, 음수: 감소'
  }),
  unit: {
    type: DataTypes.STRING(20),
    allowNull: false
  },
  stock_after: stockQtyColumn('stock_after', {
    allowNull: false,
    comment: '거래 후 재고'
  }),
  order_id: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  stock_take_id: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  purchase_order_id: {
    type: DataTypes.INTEGER,
    allowNull: true,
    comment: 'Sprint 7: PO 참조 (FK to purchase_orders)'
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  // 2026-10-08 장부 금액 (scripts/migrate-ledger-cost-columns.js · 쓰는 곳은 services/stockLedger.js 한 곳)
  unit_cost: {
    type: DataTypes.DECIMAL(12, 4),
    allowNull: true,
    comment: '그 순간 원가(기준양의 가격) 스냅샷 — 모르면 NULL'
  },
  cost_value: {
    type: DataTypes.DECIMAL(12, 2),
    allowNull: true,
    comment: '이 줄 금액 = quantity_change ÷ base_quantity × unit_cost (부호 = 수량 부호)'
  },
  base_quantity: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true,
    comment: '금액을 낸 기준양'
  },
  reason_code: {
    type: DataTypes.STRING(32),
    allowNull: true,
    comment: '폐기·조정 사유 코드 (utils/wasteReasons.js)'
  },
  created_by: {
    type: DataTypes.INTEGER,
    allowNull: true
  }
}, {
  sequelize: database.sequelize,
  modelName: 'InventoryTransaction',
  tableName: 'inventory_transactions',
  timestamps: true,
  underscored: true,
  createdAt: 'created_at',
  updatedAt: false,
  hooks: {
    // Sprint 7: backward-compat between restaurant_id (legacy) and entity_type/entity_id (new)
    beforeCreate(row) {
      // 신규 코드: entity_type='restaurant' 만 set → restaurant_id 보완
      if (row.entity_type === 'restaurant' && row.entity_id && !row.restaurant_id) {
        row.restaurant_id = row.entity_id;
      }
      // 구 코드: restaurant_id 만 set → entity_type/entity_id 자동 채움
      if (!row.entity_type && row.restaurant_id) {
        row.entity_type = 'restaurant';
        row.entity_id = row.restaurant_id;
      }
    }
  }
});

module.exports = InventoryTransaction;
