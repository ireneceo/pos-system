const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const dateCol = (name) => ({
  type: DataTypes.DATEONLY, allowNull: true,
  get() { const v = this.getDataValue(name); return v instanceof Date ? v.toISOString().slice(0, 10) : v; },
});

// 팀 업무 + 일정표 «확인 필요» 줄의 그날 분 (docs/STORE_TASKS_DESIGN.md §7).
//   일정표에서 생긴 줄은 plan_row_id + occurrence_date 가 유일 — 같은 날 두 번 생기지 않는다.
const StoreTask = sequelize.define('StoreTask', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  title: { type: DataTypes.STRING(500), allowNull: false },
  note: { type: DataTypes.TEXT, allowNull: true },
  audience: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'team' },   // team | shift | person | managers | each(각자 읽고 확인 — store_task_checks)
  shift_id: { type: DataTypes.STRING(12), allowNull: true },
  assignee_user_id: { type: DataTypes.INTEGER, allowNull: true },
  priority: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'normal' },
  pos_alert: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  due_date: dateCol('due_date'),
  due_time: { type: DataTypes.STRING(5), allowNull: true },
  status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'open' },     // open | done | cancelled | missed
  created_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  done_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
  done_at: { type: DataTypes.DATE, allowNull: true },
  done_via: { type: DataTypes.STRING(8), allowNull: true },                           // todos | pos | clock
  manual_id: { type: DataTypes.INTEGER, allowNull: true },                            // 학습 미션의 매뉴얼(그 매장 것만)
  plan_row_id: { type: DataTypes.INTEGER, allowNull: true },
  occurrence_date: dateCol('occurrence_date'),
}, {
  tableName: 'store_tasks', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true,
  indexes: [
    { name: 'idx_store_tasks_store_status', fields: ['restaurant_id', 'status', 'due_date'] },
    { name: 'uq_store_tasks_plan_day', unique: true, fields: ['plan_row_id', 'occurrence_date'] },
  ],
});

module.exports = StoreTask;
