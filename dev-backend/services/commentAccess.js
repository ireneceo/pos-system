/**
 * 댓글이 달린 글을 이 사람이 볼 수 있는가 — 댓글 읽기·쓰기·안 읽은 수·읽음 표시가 모두 이 하나를 쓴다.
 * (점검 amxwpssvd69-8 의 후속 — 예전엔 로그인만 하면 번호로 아무 글의 댓글이나 읽고 쓸 수 있었다.)
 *
 * 판정은 새로 만들지 않는다 — 글 종류마다 그 글의 라우트가 쓰는 함수를 그대로 부른다.
 * 돌려주는 번호는 DB 에서 읽은 글의 번호다(주소에 적힌 글자를 그대로 쓰지 않는다).
 */
const { Op } = require('sequelize');
const { OperationTicket, SupportTicket, Contract, FoodcourtUnit, WorkManual, HardwareQuote } = require('../models');
const { ticketScopeWhere } = require('../routes/operationTickets');
const { canAccessSupportTicket } = require('../routes/support-tickets');
const { canAccessContract } = require('../routes/contracts');
const { canViewManual } = require('../routes/work-manuals');
const { visibleNoticeIds } = require('../utils/noticeRecipientScope');

const idsOf = (rows) => rows.map(r => r.id);

const VISIBLE = {
  notice: (user, ids) => visibleNoticeIds(user, ids),
  operation_ticket: async (user, ids) => idsOf(await OperationTicket.findAll({
    where: { [Op.and]: [{ id: { [Op.in]: ids } }, await ticketScopeWhere(user)] }, attributes: ['id']
  })),
  support_ticket: async (user, ids) => idsOf((await SupportTicket.findAll({
    where: { id: { [Op.in]: ids } }, attributes: ['id', 'customerId']
  })).filter(t => canAccessSupportTicket(user, t))),
  contract: async (user, ids) => idsOf((await Contract.findAll({
    where: { id: { [Op.in]: ids } }, attributes: ['id', 'entity_type', 'entity_id', 'unit_id'],
    include: [{ model: FoodcourtUnit, as: 'unit', attributes: ['id', 'branch_id'] }]
  })).filter(k => canAccessContract(user, k))),
  work_manual: async (user, ids) => {
    const out = [];
    for (const m of await WorkManual.findAll({ where: { id: { [Op.in]: ids } } })) {
      if (await canViewManual(user, m)) out.push(m.id);
    }
    return out;
  },
  // 하드웨어 견적 화면·주소는 시스템 관리자 전용(routes/hardware-quotes.js 전부 requireRole('System Admin'))
  hardware_quote: async (user, ids) => (user.role !== 'System Admin' ? []
    : idsOf(await HardwareQuote.findAll({ where: { id: { [Op.in]: ids } }, attributes: ['id'] })))
};

const ENTITY_TYPES = Object.keys(VISIBLE);
// '27abc' 를 MySQL 이 27 로 읽는 우회를 막는다 — 시스템 문의만 글자 번호(ticket-…)를 쓴다
const ID_SHAPE = { support_ticket: /^[\w-]{1,100}$/ };
const NUMERIC_ID = /^[1-9]\d{0,9}$/;

/** 이 중 볼 수 있는 글의 번호(문자열)만. */
async function visibleEntityIds(user, type, ids) {
  const shape = ID_SHAPE[type] || NUMERIC_ID;
  const clean = [...new Set(ids.map(v => String(v).trim()).filter(v => shape.test(v)))];
  if (!clean.length || !VISIBLE[type]) return [];
  return (await VISIBLE[type](user, clean)).map(String);
}

/** 글 하나 — 볼 수 있으면 그 글의 번호(문자열), 없거나 못 보면 null. */
async function visibleEntityId(user, type, id) {
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  return (await visibleEntityIds(user, type, [id]))[0] || null;
}

module.exports = { ENTITY_TYPES, visibleEntityIds, visibleEntityId };
