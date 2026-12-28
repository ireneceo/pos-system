// 가입·문의 한 건이 어디서 왔는지 한 줄 (2026-12-28 · 설계 §3)
// «이 줄이 있다» = 공개 가입·문의 길로 들어왔다. 출처를 몰라도 channel='unknown' 으로 쓴다.
// IP·브라우저 문자열·이메일은 저장하지 않는다. 배포 때 계정 표시(is_test)를 바꾸는 일의 영향도 받지 않는다.
const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class AcquisitionSource extends Model {}

AcquisitionSource.init({
  id: { type: DataTypes.BIGINT, primaryKey: true, autoIncrement: true },
  subject_type: { type: DataTypes.STRING(30), allowNull: false }, // user · referral_partner · contact_inquiry · hardware_quote
  subject_id: { type: DataTypes.INTEGER, allowNull: false },
  role: { type: DataTypes.STRING(40), allowNull: true },
  channel: { type: DataTypes.STRING(80), allowNull: false, defaultValue: 'unknown' },
  referrer_host: { type: DataTypes.STRING(120), allowNull: true },
  utm_source: { type: DataTypes.STRING(60), allowNull: true },
  utm_medium: { type: DataTypes.STRING(60), allowNull: true },
  utm_campaign: { type: DataTypes.STRING(60), allowNull: true },
  utm_content: { type: DataTypes.STRING(60), allowNull: true },
  utm_term: { type: DataTypes.STRING(60), allowNull: true },
  click_kind: { type: DataTypes.STRING(10), allowNull: true }, // 종류만 — 클릭 번호 값은 받지 않는다
  landing_path: { type: DataTypes.STRING(200), allowNull: true },
  first_touch_at: { type: DataTypes.DATE, allowNull: true },
  lang: { type: DataTypes.CHAR(2), allowNull: true },
  country: { type: DataTypes.CHAR(2), allowNull: false, defaultValue: 'ZZ' },
  device: { type: DataTypes.STRING(10), allowNull: true },
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, {
  sequelize,
  modelName: 'AcquisitionSource',
  tableName: 'acquisition_sources',
  timestamps: false,
  indexes: [
    { unique: true, name: 'uk_acquisition_subject', fields: ['subject_type', 'subject_id'] },
    { name: 'idx_acquisition_created', fields: ['created_at'] },
  ],
});

module.exports = AcquisitionSource;
