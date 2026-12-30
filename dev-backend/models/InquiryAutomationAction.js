/**
 * 문의 자동 처리 기록 (2026-12-15 · Fable 설계 .claude/fable-design-20261215-inquiry-reply-path.md §3-2)
 * - idem_key 유일 = 같은 동작 두 번 방지(동시에 두 번 와도 하나만 성공)
 * - 누가(room·client_ip) 무엇을(action·status) 왜(memo·owner_answer) — 감사 기록
 * - 랜딩 문의는 답변 칸이 하나(덮어씀)라 보낸 답 이력을 body 로 남긴다
 * ENUM 을 쓰지 않는다(문자열 칸만).
 */
const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class InquiryAutomationAction extends Model {}

InquiryAutomationAction.init({
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  idem_key: { type: DataTypes.STRING(120), allowNull: false, unique: true },
  ref: { type: DataTypes.STRING(60), allowNull: false },
  kind: { type: DataTypes.STRING(20), allowNull: false },
  action: { type: DataTypes.STRING(20), allowNull: false },
  status_from: { type: DataTypes.STRING(20), allowNull: true },
  status_to: { type: DataTypes.STRING(20), allowNull: true },
  body_hash: { type: DataTypes.STRING(64), allowNull: true },
  body: { type: DataTypes.TEXT, allowNull: true },
  memo: { type: DataTypes.TEXT, allowNull: true },
  owner_answer: { type: DataTypes.STRING(500), allowNull: true },
  comment_id: { type: DataTypes.INTEGER, allowNull: true },
  customer_key: { type: DataTypes.STRING(64), allowNull: true, comment: '고객 상한 세기용(문의 주인 id · 랜딩은 메일 해시)' },
  notify_result: { type: DataTypes.STRING(60), allowNull: false, defaultValue: 'none' },
  room: { type: DataTypes.STRING(60), allowNull: true },
  client_ip: { type: DataTypes.STRING(64), allowNull: true },
}, {
  sequelize,
  modelName: 'InquiryAutomationAction',
  tableName: 'inquiry_automation_actions',
  timestamps: true,
  indexes: [{ fields: ['ref', 'createdAt'] }, { fields: ['customer_key', 'createdAt'] }],
});

module.exports = InquiryAutomationAction;
