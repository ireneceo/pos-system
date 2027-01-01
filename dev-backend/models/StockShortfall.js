/**
 * 재고 부족 기록 — 팔렸는데 재고가 모자라 못 뺀 몫 (2027-01-01 Fable 설계 · D81 · docs/TRADE_STRUCTURE.md §5-13)
 *   재고 수량에는 영향을 주지 않는다. 장부(inventory_transactions)는 «움직인 재고», 이 표는 «못 움직인 몫».
 *   쓰는 곳 = services/inventoryDeductionService.js 한 곳. ingredient_id / product_id 는 둘 중 하나만.
 *   표 만들기 = scripts/migrate-stock-shortfalls.js
 */
const { DataTypes, Model } = require('sequelize');
const { stockQtyColumn } = require('../utils/stockQty');
const database = require('../config/database');

class StockShortfall extends Model {}

StockShortfall.init({
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  order_id: { type: DataTypes.INTEGER, allowNull: true },
  ingredient_id: { type: DataTypes.INTEGER, allowNull: true },
  product_id: { type: DataTypes.INTEGER, allowNull: true },
  quantity: stockQtyColumn('quantity', { allowNull: false, comment: '못 뺀 양(양수 · 재고 단위)' }),
  unit: { type: DataTypes.STRING(20), allowNull: true },
  unit_cost: { type: DataTypes.DECIMAL(12, 4), allowNull: true },
  base_quantity: { type: DataTypes.DECIMAL(12, 4), allowNull: true },
  cost_value: { type: DataTypes.DECIMAL(12, 2), allowNull: true, comment: '양수 = quantity ÷ base_quantity × unit_cost · 원가 모르면 NULL' },
  notes: { type: DataTypes.STRING(255), allowNull: true },
}, {
  sequelize: database.sequelize,
  modelName: 'StockShortfall',
  tableName: 'stock_shortfalls',
  timestamps: true,
  underscored: true,
  createdAt: 'created_at',
  updatedAt: false,
  indexes: [
    { name: 'idx_ss_restaurant_created', fields: ['restaurant_id', 'created_at'] },
    { name: 'idx_ss_order', fields: ['order_id'] },
    { name: 'idx_ss_ingredient_created', fields: ['ingredient_id', 'created_at'] },
    { name: 'idx_ss_product', fields: ['product_id'] },
  ],
});

module.exports = StockShortfall;
