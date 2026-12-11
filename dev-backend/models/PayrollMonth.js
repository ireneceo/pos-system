const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { jsonField } = require('./StaffPaySetting');

// 매장의 한 달 급여 — 설계 §5-2. 행은 그 달에 처음 무언가를 저장할 때 만든다(보기만 해서는 안 만든다).
// sales = [{key:'shop', label, amount, source:'system'|'manual'}, {key:'ch1', label:'Grab Food', amount}] · amount null = 안 넣음.
const PayrollMonth = sequelize.define('PayrollMonth', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  month: { type: DataTypes.CHAR(7), allowNull: false },
  status: { type: DataTypes.STRING(12), allowNull: false, defaultValue: 'open' },
  sales: jsonField('sales', null),
  issue_date: { type: DataTypes.DATEONLY, allowNull: true, get() { const v = this.getDataValue('issue_date'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
  finalized_by: { type: DataTypes.INTEGER, allowNull: true },
  finalized_at: { type: DataTypes.DATE, allowNull: true },
  reopened_by: { type: DataTypes.INTEGER, allowNull: true },
  reopened_at: { type: DataTypes.DATE, allowNull: true },
  reopen_reason: { type: DataTypes.STRING(300), allowNull: true },
  reopen_log: jsonField('reopen_log', []),
  facts_fingerprint: { type: DataTypes.CHAR(64), allowNull: true },
  warnings_ack: jsonField('warnings_ack', null),
}, {
  tableName: 'payroll_months', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
});

module.exports = PayrollMonth;
