// 랜딩 순방문자 — **하루 단위** 되돌릴 수 없는 해시 (2026-12-28 · 설계 §3)
// 날짜가 해시에 들어가 다음 날이면 같은 사람도 다른 값이다. 그래서 기간 합은 «사람 수» 가 아니라 «하루 단위 합» 이다.
const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class LandingVisitor extends Model {}

LandingVisitor.init({
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  visit_date: { type: DataTypes.DATEONLY, allowNull: false },
  visitor_hash: { type: DataTypes.CHAR(32), allowNull: false },
  country: { type: DataTypes.CHAR(2), allowNull: false, defaultValue: 'ZZ' },
  source: { type: DataTypes.STRING(80), allowNull: false, defaultValue: 'direct' },
  lang: { type: DataTypes.CHAR(2), allowNull: false, defaultValue: 'en' },
  device: { type: DataTypes.STRING(10), allowNull: false },
  saw_signup: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, {
  sequelize,
  modelName: 'LandingVisitor',
  tableName: 'landing_visitors',
  timestamps: true,
  underscored: true,
  indexes: [{ unique: true, name: 'uk_landing_visitor', fields: ['visit_date', 'visitor_hash'] }],
});

module.exports = LandingVisitor;
