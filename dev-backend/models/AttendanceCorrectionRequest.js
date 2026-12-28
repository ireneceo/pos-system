const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 직원의 출퇴근 «고치기 요청» — 설계 .claude/fable-design-20261214-attendance-correction-request.md §1-1.
// record_id NULL = 아예 안 찍은 날 추가 요청. 승인 = 관리자 «Correct» 와 같은 함수(applyCorrection / createManualRecord).
// 한 기록에 대기 1개 · 추가 요청은 직원·날짜당 대기 1개 — 직원 행 잠금 뒤 검사(휴가 신청과 같은 방식). 표는 scripts/migrate-attendance-correction-requests.js.
const dateOnly = (k) => function get() { const v = this.getDataValue(k); return v instanceof Date ? v.toISOString().slice(0, 10) : v; };
const AttendanceCorrectionRequest = sequelize.define('AttendanceCorrectionRequest', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  record_id: { type: DataTypes.INTEGER, allowNull: true },
  work_date: { type: DataTypes.DATEONLY, allowNull: false, get: dateOnly('work_date') },
  record_clock_in_at: { type: DataTypes.DATE, allowNull: true },
  record_clock_out_at: { type: DataTypes.DATE, allowNull: true },
  requested_clock_in_at: { type: DataTypes.DATE, allowNull: false },
  requested_clock_out_at: { type: DataTypes.DATE, allowNull: true },
  reason: { type: DataTypes.STRING(500), allowNull: false },
  status: { type: DataTypes.ENUM('pending', 'approved', 'rejected', 'cancelled'), allowNull: false, defaultValue: 'pending' },
  decided_by: { type: DataTypes.INTEGER, allowNull: true },
  decided_at: { type: DataTypes.DATE, allowNull: true },
  decision_note: { type: DataTypes.STRING(500), allowNull: true },
  applied_clock_in_at: { type: DataTypes.DATE, allowNull: true },
  applied_clock_out_at: { type: DataTypes.DATE, allowNull: true },
  cancelled_at: { type: DataTypes.DATE, allowNull: true },
  // Time Clock(PIN)에서 보낸 요청(2026-12-28 · .claude/fable-design-20261228-clock-missed.md §1) — 셋 다 NULL = 본인 로그인으로 보냄
  reason_code: { type: DataTypes.STRING(20), allowNull: true }, // utils/attendanceCorrection FIX_REASONS
  source: { type: DataTypes.STRING(10), allowNull: true }, // 'tablet'
  work_restaurant_id: { type: DataTypes.INTEGER, allowNull: true }, // 태블릿 매장이 집 매장과 다를 때 — «빠진 근무» 승인 때 근무지
}, {
  tableName: 'attendance_correction_requests',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  underscored: true,
});

module.exports = AttendanceCorrectionRequest;
