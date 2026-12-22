const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 하루 일정표의 줄 (docs/STORE_TASKS_DESIGN.md §7). 허용값 검사는 services/storeTasks/plans.js 한 곳(ENUM 안 씀).
const StoreDayPlanRow = sequelize.define('StoreDayPlanRow', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  plan_id: { type: DataTypes.INTEGER, allowNull: false },
  sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  start_time: { type: DataTypes.STRING(5), allowNull: true },   // 구분 제목(section)만 비어 있다
  end_time: { type: DataTypes.STRING(5), allowNull: true },
  who: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'team' },        // shift | team | note
  shift_id: { type: DataTypes.STRING(12), allowNull: true },                          // 근무표 규칙의 근무 id
  row_type: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'task' },    // task | meal | note | section
  title: { type: DataTypes.TEXT, allowNull: false },
  needs_check: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  priority: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'normal' }, // normal | important | urgent
  pos_alert: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  link_kind: { type: DataTypes.STRING(16), allowNull: true },                         // stock_take | reorder | po_drafts
}, {
  tableName: 'store_day_plan_rows', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
  indexes: [{ name: 'idx_store_day_plan_rows_plan', fields: ['plan_id', 'sort'] }],
});

module.exports = StoreDayPlanRow;
