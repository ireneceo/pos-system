const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// DATE 칸은 연결 타임존 때문에 Date 로 올 수 있다 — 비교·화면은 'YYYY-MM-DD' 문자열로만(StoreHoliday 와 같은 규칙).
const dateCol = (name, allowNull = true) => ({
  type: DataTypes.DATEONLY, allowNull,
  get() { const v = this.getDataValue(name); return v instanceof Date ? v.toISOString().slice(0, 10) : v; },
});

// 하루 일정표 한 장 (docs/STORE_TASKS_DESIGN.md §7). 줄은 store_day_plan_rows.
const StoreDayPlan = sequelize.define('StoreDayPlan', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  name: { type: DataTypes.STRING(80), allowNull: false },
  weekdays: { type: DataTypes.STRING(20), allowNull: false, defaultValue: '0,1,2,3,4,5,6' }, // 0=일
  valid_from: dateCol('valid_from', false),
  valid_to: dateCol('valid_to'),
  is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  created_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
}, {
  tableName: 'store_day_plans', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
  indexes: [{ name: 'idx_store_day_plans_store', fields: ['restaurant_id', 'is_active'] }],
});

module.exports = StoreDayPlan;
