/**
 * 오늘 근무 — 근무표를 **읽기만** 한다 (docs/STORE_TASKS_DESIGN.md §2 · §7).
 * 하루 답은 출퇴근과 같은 함수(attendance-shared.loadDayContext → workSchedule.resolveDay).
 * 이름표 없는 근무는 shift_id null(«Also on duty»). 실패하면 빈 목록 — 일정표는 역할 이름만으로 그린다.
 */
const { Op } = require('sequelize');
const { User } = require('../../models');

const presetsOf = (store) => (store?.settings?.shift_presets || []).map(p => ({ id: p.id, label: p.label, start: p.start, end: p.end }));

async function storePeople(restaurantId) {
  const rows = await User.findAll({
    where: { restaurant_id: restaurantId, role: ['Staff', 'Restaurant Admin'], is_active: { [Op.not]: false } },
    attributes: ['id', 'full_name', 'username', 'role'], order: [['full_name', 'ASC'], ['id', 'ASC']],
  });
  return rows.map(u => ({ id: u.id, name: u.full_name || u.username || `#${u.id}`, role: u.role }));
}

async function dutyToday(restaurantId, date, store) {
  try {
    const { loadDayContext } = require('../../routes/attendance-shared');
    const people = await storePeople(restaurantId);
    if (!people.length) return [];
    const { byUser } = await loadDayContext(restaurantId, people.map(p => p.id), date, date);
    const labels = new Map(presetsOf(store).map(p => [p.id, p.label]));
    const out = [];
    for (const p of people) {
      const day = byUser.get(Number(p.id))?.days.get(date);
      // 다른 매장으로 지원 간 날(place)은 이 매장 근무가 아니다
      if (!day || day.kind !== 'work' || day.place) continue;
      for (const s of day.segments || []) {
        const known = s.shift && labels.has(s.shift);
        out.push({ shift_id: known ? s.shift : null, label: known ? labels.get(s.shift) : null, start: s.start, end: s.end, user_id: p.id, name: p.name });
      }
    }
    return out.sort((a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name));
  } catch (e) {
    console.error('[store-tasks] duty:', e.message);
    return [];
  }
}

module.exports = { dutyToday, presetsOf, storePeople };
