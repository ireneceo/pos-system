const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 지각 알림·사유 — 설계 .claude/fable-design-20261128-attendance-roster.md §2-4. 근무 구간당 1줄(UNIQUE user·날짜·구간 시작).
// source: advance = 직원이 미리 «늦어요» / clock_in = 늦게 찍으며 고른 사유 / admin = 관리자.
// reason_code 는 문자열(traffic·transport·health·family·other) — ENUM 아님(종류를 늘려도 마이그 불필요).
const AttendanceLateNotice = sequelize.define('AttendanceLateNotice', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  work_date: { type: DataTypes.DATEONLY, allowNull: false, get() { const v = this.getDataValue('work_date'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
  shift_start: { type: DataTypes.CHAR(5), allowNull: false },
  expected_at: { type: DataTypes.DATE, allowNull: true },
  reason_code: { type: DataTypes.STRING(20), allowNull: true },
  reason_text: { type: DataTypes.STRING(300), allowNull: true },
  source: { type: DataTypes.ENUM('advance', 'clock_in', 'admin'), allowNull: false, defaultValue: 'advance' },
  record_id: { type: DataTypes.INTEGER, allowNull: true },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
  notified_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'attendance_late_notices',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  underscored: true,
});

module.exports = AttendanceLateNotice;
