const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 직원 급여 설정(한 사람 한 줄) — 설계 .claude/fable-design-20261205-payroll.md §5-1.
// staff_work_profiles 와 따로 둔다: 그 표는 근무표·근무지원 화면이 통째로 읽고 다른 매장 관리자에게도 일부 보인다(돈 칸이 타고 나가면 안 됨).
// statutory_defaults = 매달 법정 공제 기본 금액 {epf_ee, socso_ee, eis_ee, pcb, epf_er, socso_er, eis_er, hrdf}.
const json = (name, fallback) => ({
  type: DataTypes.TEXT,
  allowNull: true,
  get() {
    const raw = this.getDataValue(name);
    if (!raw) return fallback;
    try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; }
  },
  set(v) { this.setDataValue(name, v == null ? null : JSON.stringify(v)); },
});

const StaffPaySetting = sequelize.define('StaffPaySetting', {
  user_id: { type: DataTypes.INTEGER, primaryKey: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  pay_type: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'monthly' },
  monthly_amount: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  hourly_rate: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  incentive_pct: { type: DataTypes.DECIMAL(6, 3), allowNull: false, defaultValue: 0 },
  statutory_defaults: json('statutory_defaults', {}),
  opening_balance: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  id_number: { type: DataTypes.STRING(40), allowNull: true },
  epf_number: { type: DataTypes.STRING(40), allowNull: true },
  tax_number: { type: DataTypes.STRING(40), allowNull: true },
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  updated_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
  tableName: 'staff_pay_settings', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
});

StaffPaySetting.jsonField = json;
module.exports = StaffPaySetting;
