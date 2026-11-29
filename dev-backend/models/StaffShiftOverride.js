const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// 근무표 «이 날만 바꾸기» — 설계 .claude/fable-design-20261128-attendance-roster.md §2-3. 직원·날짜당 1줄(UNIQUE).
// is_off=1 → 그 날만 쉼 / 0 → 그 날만 segments(1–2구간) 로 근무. 지우면 주간 기본으로 돌아간다.
// DATE 칸은 'YYYY-MM-DD' 문자열(get)로 쓴다(StoreHoliday 와 같은 이유).
const StaffShiftOverride = sequelize.define('StaffShiftOverride', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  restaurant_id: { type: DataTypes.INTEGER, allowNull: false },
  user_id: { type: DataTypes.INTEGER, allowNull: false },
  date: { type: DataTypes.DATEONLY, allowNull: false, get() { const v = this.getDataValue('date'); return v instanceof Date ? v.toISOString().slice(0, 10) : v; } },
  is_off: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  segments: {
    type: DataTypes.TEXT,
    allowNull: true,
    get() {
      const raw = this.getDataValue('segments');
      if (!raw) return [];
      try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
    },
    set(v) { this.setDataValue('segments', Array.isArray(v) && v.length ? JSON.stringify(v) : null); },
  },
  note: { type: DataTypes.STRING(200), allowNull: true },
  // 근무지원(2026-11-29 · .claude/fable-design-20261129-attendance-support.md §2) — NULL = 집 매장 · 값 = 그 날 일하는 매장
  work_restaurant_id: { type: DataTypes.INTEGER, allowNull: true },
  created_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
  tableName: 'staff_shift_overrides',
  timestamps: true,
  createdAt: 'created_at',
  updatedAt: 'updated_at',
  underscored: true,
});

module.exports = StaffShiftOverride;
