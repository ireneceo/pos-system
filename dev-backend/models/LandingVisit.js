// 랜딩 방문 — 날짜 × 페이지 × 유입 × 기기 × 나라 × 화면 언어 별 **숫자만** (2026-12-28 · .claude/fable-design-20261228-growth-analytics.md §3)
// 쿠키·IP·브라우저 문자열은 저장하지 않는다. ENUM 없이 글자 칸만(값이 늘어도 마이그 불필요).
const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class LandingVisit extends Model {}

LandingVisit.init({
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  visit_date: { type: DataTypes.DATEONLY, allowNull: false },
  path: { type: DataTypes.STRING(200), allowNull: false },
  source: { type: DataTypes.STRING(80), allowNull: false },
  device: { type: DataTypes.STRING(10), allowNull: false },
  country: { type: DataTypes.CHAR(2), allowNull: false, defaultValue: 'ZZ' },
  lang: { type: DataTypes.CHAR(2), allowNull: false, defaultValue: 'en' },
  views: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
}, {
  sequelize,
  modelName: 'LandingVisit',
  tableName: 'landing_visits',
  timestamps: true,
  underscored: true,
  indexes: [
    { unique: true, name: 'uk_landing_visit', fields: ['visit_date', 'path', 'source', 'device', 'country', 'lang'] },
  ],
});

module.exports = LandingVisit;
