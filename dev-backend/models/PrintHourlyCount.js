const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * PrintHourlyCount — 인쇄 «성공·실패» 시간별 건수 (2026-12-06 · 설계 .claude/fable-design-20261206-print-success-log.md §2).
 * Irene «프린터가 성공했다는 로그도 실패처럼 남겨야 하는 거 아니야?»
 * 한 행 = 매장 × 시간(UTC 정각) × 종류. 성공을 주문마다 쌓지 않고 더하기만 한다(utils/printCounters.js).
 * kind: confirmed / retry / backlog_skip / app_ok / app_fail (ENUM 대신 VARCHAR).
 */
const PrintHourlyCount = sequelize.define('PrintHourlyCount', {
  restaurant_id: { type: DataTypes.INTEGER, primaryKey: true, allowNull: false },
  hour_start:    { type: DataTypes.DATE, primaryKey: true, allowNull: false },
  kind:          { type: DataTypes.STRING(24), primaryKey: true, allowNull: false },
  n:             { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  last_at:       { type: DataTypes.DATE, allowNull: true }
}, {
  tableName: 'print_hourly_counts',
  timestamps: false
});

module.exports = PrintHourlyCount;
