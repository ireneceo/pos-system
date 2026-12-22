const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const listCol = (name) => ({
  type: DataTypes.TEXT, allowNull: false,
  get() { try { const v = JSON.parse(this.getDataValue(name) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } },
  set(v) { this.setDataValue(name, JSON.stringify(Array.isArray(v) ? v : [])); },
});

// «할 일» 에 무엇을 보일지 — 매장마다 한 줄 (Irene 2026-12-22 «뭘 보이게 할지 설정에서 체크하게»).
//   숨길 종류만 적는다. 줄이 없으면 기본값(services/storeTasks/settings.js). 권한을 넓히지 않는다 — 보일 수 있는 것 중 숨기기만.
const StoreTodoSetting = sequelize.define('StoreTodoSetting', {
  restaurant_id: { type: DataTypes.INTEGER, primaryKey: true },
  staff_hidden: listCol('staff_hidden'),
  manager_hidden: listCol('manager_hidden'),
  updated_by_user_id: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: 'store_todo_settings', timestamps: true, createdAt: 'created_at', updatedAt: 'updated_at', underscored: true });

module.exports = StoreTodoSetting;
