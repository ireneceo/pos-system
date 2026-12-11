const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { jsonField } = require('./StaffPaySetting');

// 그 달의 한 사람 — 설계 §5-3. 마감 때 snapshot·금액 칸을 채우고, 다시 열면 비운다.
const PayrollLine = sequelize.define('PayrollLine', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  payroll_month_id: { type: DataTypes.INTEGER, allowNull: false },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  staff_confirm: { type: DataTypes.STRING(8), allowNull: true },
  staff_confirm_note: { type: DataTypes.STRING(300), allowNull: true },
  staff_confirm_at: { type: DataTypes.DATE, allowNull: true },
  dismissed_suggestions: jsonField('dismissed_suggestions', []),
  snapshot: jsonField('snapshot', null),
  base_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  incentive_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  earnings_total: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  deductions_total: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  net_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  finalized_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'payroll_lines', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
});

module.exports = PayrollLine;
