const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 직원 출퇴근 1회 = 1행 — 설계 .claude/fable-design-20261016-staff-attendance.md §2-1.
// open_user_id 는 열려 있는 동안만 user_id 를 담는 UNIQUE 칸 → «직원당 열린 출근 1개» 를 DB 가 보장한다.
// 시각은 UTC, work_date 는 출근 시각을 매장 타임존으로 본 날짜(집계 키). 표는 scripts/migrate-create-staff-attendance.js.
// DATE 칸은 연결 타임존 UTC(+00:00) 로 Date 가 되어 온다 — 화면·비교는 'YYYY-MM-DD' 문자열(get)로 쓴다(휴일 비교 실측 결함 2026-10-16).
const AttendanceRecord = sequelize.define('AttendanceRecord', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  work_date: { type: DataTypes.DATEONLY, allowNull: false, get() { const v = this.getDataValue('work_date'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
  clock_in_at: { type: DataTypes.DATE, allowNull: false },
  clock_out_at: { type: DataTypes.DATE, allowNull: true },
  open_user_id: { type: DataTypes.INTEGER, allowNull: true },
  clock_in_method: { type: DataTypes.ENUM('self', 'pos_pin', 'admin'), allowNull: false },
  clock_out_method: { type: DataTypes.ENUM('self', 'pos_pin', 'admin'), allowNull: true },
  clock_in_ip: { type: DataTypes.STRING(45), allowNull: true },
  clock_out_ip: { type: DataTypes.STRING(45), allowNull: true },
  clock_in_network: { type: DataTypes.ENUM('ok', 'off', 'override'), allowNull: true },
  clock_out_network: { type: DataTypes.ENUM('ok', 'off', 'override'), allowNull: true },
  override_by: { type: DataTypes.INTEGER, allowNull: true },
  status: { type: DataTypes.ENUM('open', 'closed', 'corrected'), allowNull: false, defaultValue: 'open' },
  original_clock_in_at: { type: DataTypes.DATE, allowNull: true },
  original_clock_out_at: { type: DataTypes.DATE, allowNull: true },
  corrected_by: { type: DataTypes.INTEGER, allowNull: true },
  corrected_at: { type: DataTypes.DATE, allowNull: true },
  correction_reason: { type: DataTypes.STRING(500), allowNull: true },
  note: { type: DataTypes.STRING(255), allowNull: true },
  // 근무표 연동(2026-11-28 · .claude/fable-design-20261128-attendance-roster.md §2-1) — 출근 찍는 순간 박는다.
  // 셋 다 NULL = 판정 안 함(근무표 없음·쉬는 날·휴일·휴가). late_minutes 0 = 제시간, >0 = 근무 시작부터 센 지각 분.
  scheduled_start_at: { type: DataTypes.DATE, allowNull: true },
  scheduled_end_at: { type: DataTypes.DATE, allowNull: true },
  late_minutes: { type: DataTypes.INTEGER, allowNull: true },
  // 근무지원(2026-11-29 · .claude/fable-design-20261129-attendance-support.md §2) — NULL = 집 매장 · 값 = 그 날 일하는 매장
  work_restaurant_id: { type: DataTypes.INTEGER, allowNull: true },
  // 퇴근 안 찍고 놓아 준 기록(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §1-2)
  // 값 = 오래 열린 채 다음 출근이 들어와 자리(open_user_id)를 비운 시각. clock_out_at 은 NULL 그대로 — 시각은 관리자만 넣는다.
  left_open_at: { type: DataTypes.DATE, allowNull: true },
  // 근무표와 다름(2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §2) — place·time·rest·holiday·leave·flex · NULL = 다름 없음
  plan_diff: { type: DataTypes.STRING(20), allowNull: true },
  planned_restaurant_id: { type: DataTypes.INTEGER, allowNull: true }, // plan_diff='place' 일 때 근무표의 근무지(NULL = 집 매장)
  // 관리자 지각 판정 — not_late·late · NULL = 자동 판정 그대로. «지각인가» 의 답은 언제나 late_minutes > 0
  late_decided: { type: DataTypes.STRING(10), allowNull: true },
  late_decided_by: { type: DataTypes.INTEGER, allowNull: true },
  late_decided_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'attendance_records',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  underscored: true,
});

module.exports = AttendanceRecord;
