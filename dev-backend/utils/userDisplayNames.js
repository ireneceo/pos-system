'use strict';
/**
 * 사람 번호 → 화면에 보일 이름 (한 번에 한 쿼리 · 행마다 조회 금지)
 * 2026-12-15 Irene «다른 중요한 것도 기록들에 스탭들 이름 남기게 해줘» — 재고 입출고 이력처럼
 *   번호(created_by)만 저장된 기록에 이름을 붙여 내려줄 때 쓴다.
 * 이름 = full_name → username. 이메일은 쓰지 않는다(발주 기록 actorFields 와 같은 규칙).
 *
 * @param {Array<number|null|undefined>} ids
 * @returns {Promise<Record<number, string|null>>}
 */
async function userDisplayNames(ids) {
  const uniq = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!uniq.length) return {};
  const { User } = require('../models');
  const rows = await User.findAll({ where: { id: uniq }, attributes: ['id', 'full_name', 'username'], raw: true, paranoid: false });
  return Object.fromEntries(rows.map((u) => [u.id, u.full_name || u.username || null]));
}

module.exports = { userDisplayNames };
