const { DataTypes, Model } = require('sequelize');
const { stockQtyColumn } = require('../utils/stockQty');
const database = require('../config/database');

class StockTakeItem extends Model {}

StockTakeItem.init({
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  stock_take_id: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  // 매장 실사 줄 = ingredient_id, 본사 창고 실사 줄 = product_ingredient_id (2026-10-08)
  product_ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  ingredient_id: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  theoretical_stock: stockQtyColumn('theoretical_stock', {
    allowNull: false
  }),
  actual_stock: stockQtyColumn('actual_stock', {
    allowNull: true
  }),
  variance: stockQtyColumn('variance', {
    allowNull: true,
    comment: '이론 - 실사'
  }),
  unit_cost: {
    type: DataTypes.DECIMAL(10, 4),
    allowNull: false
  },
  variance_value: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: true
  },
  variance_reason: {
    type: DataTypes.ENUM('waste', 'breakage', 'recipe_variance', 'unrecorded', 'measurement', 'other'),
    allowNull: true
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  counted_at: {
    type: DataTypes.DATE,
    allowNull: true
  }
}, {
  sequelize: database.sequelize,
  modelName: 'StockTakeItem',
  tableName: 'stock_take_items',
  timestamps: false,
  underscored: true
});

module.exports = StockTakeItem;
