const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 학습 미션(audience = each) — 누가 «읽고 확인» 했나 (docs/STORE_TASKS_DESIGN.md §7). 사람은 PIN 으로 정한다.
//   안 읽은 사람은 저장하지 않는다 = 그 매장 활성 직원 − 이 표(services/storeTasks/missions.js 한 곳).
const StoreTaskCheck = sequelize.define('StoreTaskCheck', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  task_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  checked_at: { type: DataTypes.DATE, allowNull: false },
}, {
  tableName: 'store_task_checks', timestamps: false, underscored: true,
  indexes: [{ name: 'uq_store_task_checks_task_user', unique: true, fields: ['task_id', 'user_id'] }],
});

module.exports = StoreTaskCheck;
