const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 손으로 넣은 줄 + 돈 나간 기록 — 설계 §5-4.
// kind: earning · deduction · statutory_ee · statutory_er (마감하면 잠김) / advance · payment (마감과 무관).
// amount 는 방향 없이 양수(법정 공제만 0 허용 = «이 달은 0» 명시). 지우지 않고 voided_at 으로 취소.
const PayrollItem = sequelize.define('PayrollItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  payroll_line_id: { type: DataTypes.INTEGER, allowNull: false },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  kind: { type: DataTypes.STRING(14), allowNull: false },
  code: { type: DataTypes.STRING(20), allowNull: true },
  label: { type: DataTypes.STRING(80), allowNull: true },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  item_date: { type: DataTypes.DATEONLY, allowNull: true, get() { const v = this.getDataValue('item_date'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
  method: { type: DataTypes.STRING(8), allowNull: true },
  note: { type: DataTypes.STRING(300), allowNull: true },
  source: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'manual' },
  voided_at: { type: DataTypes.DATE, allowNull: true },
  voided_by: { type: DataTypes.INTEGER, allowNull: true },
  void_reason: { type: DataTypes.STRING(300), allowNull: true },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
  tableName: 'payroll_items', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
});

module.exports = PayrollItem;
