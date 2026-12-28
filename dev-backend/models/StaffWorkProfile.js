const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 직원 근무 기본(users 표에 칸을 늘리지 않는다) — 설계 §2-2. 급여 단계의 시급·국가 규칙 칸이 여기 붙는다(§9).
// rest_days = 쉬는 요일 배열(0=일 … 6=토).
// DATE 칸은 연결 타임존 UTC(+00:00) 로 Date 가 되어 온다 — 화면·비교는 'YYYY-MM-DD' 문자열(get)로 쓴다(휴일 비교 실측 결함 2026-10-16).
const StaffWorkProfile = sequelize.define('StaffWorkProfile', {
  user_id: { type: DataTypes.INTEGER, primaryKey: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  rest_days: {
    type: DataTypes.TEXT,
    allowNull: true,
    get() {
      const raw = this.getDataValue('rest_days');
      if (!raw) return [];
      try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
    },
    set(v) { this.setDataValue('rest_days', JSON.stringify(Array.isArray(v) ? v : [])); },
  },
  // 요일별 근무 구간(2026-11-28 · 설계 §2-2) — {"1":[{"start":"10:00","end":"18:00"}]}. 쉬는 날은 rest_days 에만 적는다.
  // 쓰기는 utils/workSchedule.saveWeekly 한 곳(쉬는 날로 바뀐 요일의 시간을 같이 지움).
  shift_times: {
    type: DataTypes.TEXT,
    allowNull: true,
    get() {
      const raw = this.getDataValue('shift_times');
      if (!raw) return {};
      try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
    },
    set(v) { this.setDataValue('shift_times', v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length ? JSON.stringify(v) : null); },
  },
  // 요일별 근무지(2026-12-19 · .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B) — {"2":10}(요일 → 매장 id). NULL/없음 = 집 매장.
  // «이 날만» 줄이 있으면 그 줄의 근무지가 이긴다. 쓰기는 saveWeekly 한 곳(쉬는 요일의 근무지를 같이 지움).
  shift_places: {
    type: DataTypes.TEXT,
    allowNull: true,
    get() {
      const raw = this.getDataValue('shift_places');
      if (!raw) return {};
      try { const v = JSON.parse(raw); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
    },
    set(v) { this.setDataValue('shift_places', v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length ? JSON.stringify(v) : null); },
  },
  // 유연 근무(2026-12-26 · .claude/fable-design-20261226-attendance-mismatch.md §2) — 지각 판정만 끔(급여 계산 그대로)
  flex_hours: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  joined_at: { type: DataTypes.DATEONLY, allowNull: true, get() { const v = this.getDataValue('joined_at'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
}, {
  tableName: 'staff_work_profiles',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  underscored: true,
});

module.exports = StaffWorkProfile;
