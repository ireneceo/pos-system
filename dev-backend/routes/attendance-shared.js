/**
 * routes/attendance-shared.js — 출퇴근 라우트 두 파일(attendance.js · attendance-schedule.js)이 같이 쓰는 가드·헬퍼.
 * 가드 사본을 만들지 않으려고 뺐다(설계 .claude/fable-design-20261128-attendance-roster.md §3-2). 동작은 옮기기 전과 같다.
 */
const { Op } = require('sequelize');
const { authenticateToken, checkRestaurantAccess, requireRole } = require('../middleware/auth');
const { requireRestaurantModule } = require('../middleware/requireModule');
const {
  Restaurant, User, StaffWorkProfile, LeaveRequest, LeaveType, StoreHoliday, StaffShiftOverride,
  AttendanceRecord, AttendanceLateNotice,
} = require('../models');
const { readSettings } = require('../utils/attendanceNetwork');
const { getRestaurantTimezone } = require('../utils/dateTimeHelper');
const { eachDate, isValidDate } = require('../utils/leaveDays');
const W = require('../utils/workSchedule');

const ADMIN_ROLES = ['Restaurant Admin', 'System Admin'];
const STAFF_ROLES = ['Staff', 'Restaurant Admin'];

const common = [authenticateToken, checkRestaurantAccess, requireRestaurantModule('staff_attendance', 'restaurantId')];
const admin = [...common, requireRole(...ADMIN_ROLES)];

const rid = (req) => Number(req.params.restaurantId);
const fail = (res, status, code, message) => res.status(status).json({ success: false, code, message });
const isAdmin = (u) => ADMIN_ROLES.includes(u?.role);
const belongs = (u, restaurantId) => STAFF_ROLES.includes(u?.role) && Number(u.restaurant_id) === Number(restaurantId);
// 공용 태블릿 출퇴근 화면을 쓸 수 있는 로그인 — 찍기·PIN 확인·출근 뒤 «오늘 할 일» 이 같이 쓴다(2026-12-23)
const isClockSession = (u, restaurantId) => u?.role === 'System Admin'
  || (belongs(u, restaurantId) && (u.role === 'Restaurant Admin' || (u.permissions || []).includes('access_pos')));
const isActiveUser = (u) => !(u.is_active === false || u.is_active === 0);

function serverError(res, e, where) {
  console.error(`[attendance] ${where}:`, e.message);
  return res.status(500).json({ success: false, message: 'Internal server error' });
}

async function loadStore(restaurantId, transaction) {
  const r = await Restaurant.findByPk(restaurantId, { attributes: ['id', 'name', 'operation_settings', 'country'], transaction });
  if (!r) return null;
  const raw = r.getDataValue('operation_settings');
  return { row: r, tz: getRestaurantTimezone(r), settings: readSettings(raw) };
}

const localDate = (date, tz) => new Date(date).toLocaleDateString('en-CA', { timeZone: tz });

/** 이 매장의 출퇴근 대상 직원(활성) */
async function findStoreStaff(restaurantId, where = {}, transaction) {
  return User.findOne({
    where: { restaurant_id: restaurantId, role: STAFF_ROLES, ...where },
    attributes: ['id', 'full_name', 'username', 'role', 'restaurant_id', 'permissions', 'is_active', 'preferred_language'],
    transaction,
  });
}

function requireOwnStaff(req, res, next) {
  if (!belongs(req.user, rid(req))) return fail(res, 403, 'FORBIDDEN', 'Only staff of this store');
  return next();
}

const graceOf = (settings) => {
  const g = Number(settings?.late_grace_minutes);
  return Number.isInteger(g) && g >= 0 && g <= 60 ? g : 5;
};

/**
 * 직원별·날짜별 하루(resolveDay) — 프로필 · 이 날만 · 휴일 · 승인 휴가를 기간당 쿼리 4번으로 읽어 메모리에서 조합.
 * 반환 Map<userId, Map<date, day>> (+ 원재료 profiles·overrides·holidays). 근무표·오늘·지각·내 일정이 전부 이것만 쓴다.
 */
async function loadDayContext(restaurantId, userIds, from, to, transaction) {
  const ids = [...new Set(userIds.map(Number))];
  const dates = eachDate(from, to) || [];
  const [profiles, overrides, holidays, leaves] = await Promise.all([
    ids.length ? StaffWorkProfile.findAll({ where: { user_id: ids }, transaction }) : [],
    ids.length ? StaffShiftOverride.findAll({ where: { restaurant_id: restaurantId, user_id: ids, date: { [Op.between]: [from, to] } }, transaction }) : [],
    StoreHoliday.findAll({ where: { restaurant_id: restaurantId, date: { [Op.between]: [from, to] } }, transaction }),
    ids.length ? LeaveRequest.findAll({
      where: { restaurant_id: restaurantId, user_id: ids, status: 'approved', start_date: { [Op.lte]: to }, end_date: { [Op.gte]: from } },
      include: [{ model: LeaveType, as: 'leaveType', attributes: ['id', 'name', 'color'] }], transaction,
    }) : [],
  ]);
  const pm = new Map(profiles.map(p => [p.user_id, p]));
  const om = new Map(overrides.map(o => [`${o.user_id}|${o.date}`, o]));
  const hm = new Map();
  for (const h of holidays) if (!hm.has(h.date)) hm.set(h.date, h);
  const byUser = new Map();
  const placeIds = new Set(); // 등장한 근무지(근무지원 · 2026-11-29)
  for (const uid of ids) {
    const p = pm.get(uid);
    const restDays = p?.rest_days || [];
    const shiftTimes = p?.shift_times || {};
    const shiftPlaces = p?.shift_places || {}; // 주간 근무지(2026-12-19 · fable-design-20261219-ioi-roster-load §3 수정 B)
    const days = new Map();
    for (const date of dates) {
      const o = om.get(`${uid}|${date}`);
      const lv = leaves.find(l => l.user_id === uid && l.start_date <= date && l.end_date >= date);
      const day = W.resolveDay({
        date, restDays, shiftTimes, shiftPlaces,
        override: o ? { is_off: !!o.is_off, segments: o.segments, work_restaurant_id: o.work_restaurant_id || null } : null,
        isHoliday: hm.has(date),
        leave: lv ? { id: lv.id, type: lv.leaveType?.name || null, color: lv.leaveType?.color || null, half_day: lv.half_day } : null,
      });
      if (o) day.override = { id: o.id, note: o.note, is_off: !!o.is_off, work_restaurant_id: o.work_restaurant_id || null };
      if (day.place) placeIds.add(day.place);
      if (hm.has(date)) day.holiday = { name: hm.get(date).name, kind: hm.get(date).kind };
      days.set(date, day);
    }
    byUser.set(uid, { rest_days: restDays, shift_times: shiftTimes, shift_places: shiftPlaces, days });
  }
  return { byUser, holidays, overrides, placeIds };
}

/**
 * 오늘 직원들의 근무 구간 실제 시각 + 이미 붙은 시작 시각.
 * 어제의 자정 넘김 구간 중 아직 안 끝난 것도 후보로 넣는다(18:00–02:00 근무자가 01:00 에 찍는 경우 · D7).
 * → Map<userId, { day, instants, matchedStarts:Set<ms>, hasOpen }>
 */
async function loadTodayShifts(restaurantId, userIds, store, now = new Date(), transaction) {
  const today = localDate(now, store.tz);
  const yesterday = W.addDays(today, -1);
  const ctx = await loadDayContext(restaurantId, userIds, yesterday, today, transaction);
  const ids = [...ctx.byUser.keys()];
  const recs = ids.length ? await AttendanceRecord.findAll({
    where: { restaurant_id: restaurantId, user_id: ids, work_date: { [Op.between]: [yesterday, today] } },
    attributes: ['id', 'user_id', 'scheduled_start_at', 'clock_out_at', 'clock_in_at'], transaction,
  }) : [];
  const open = ids.length ? await AttendanceRecord.findAll({ where: { open_user_id: ids }, attributes: ['user_id'], transaction }) : [];
  const openSet = new Set(open.map(r => r.user_id));
  const out = new Map();
  const t = now.getTime();
  for (const [uid, u] of ctx.byUser) {
    const day = u.days.get(today);
    const yday = u.days.get(yesterday);
    const instants = [];
    if (yday && yday.kind === 'work') {
      for (const s of yday.segments) {
        const i = W.segmentInstants(yesterday, s, store.tz);
        const overnight = String(s.end) <= String(s.start); // 'HH:MM' 문자열 비교 = 분 비교
        if (overnight && i.end_at.getTime() > t) instants.push({ ...i, date: yesterday, place_id: yday.place || null });
      }
    }
    if (day && day.kind === 'work') for (const s of day.segments) instants.push({ ...W.segmentInstants(today, s, store.tz), date: today, place_id: day.place || null });
    const matchedStarts = new Set(recs.filter(r => r.user_id === uid && r.scheduled_start_at).map(r => new Date(r.scheduled_start_at).getTime()));
    out.set(uid, { day: day || { kind: 'work', segments: [], source: 'weekly', place: null }, instants, matchedStarts, hasOpen: openSet.has(uid), date: today, place_id: (day && day.place) || null });
  }
  return out;
}

/** 지각 사유 붙이기 — record_id IN 한 번 */
async function attachLateNotices(views) {
  const ids = views.map(v => v.id).filter(Boolean);
  if (!ids.length) return views;
  const notes = await AttendanceLateNotice.findAll({ where: { record_id: ids }, attributes: ['record_id', 'reason_code', 'reason_text', 'expected_at', 'source'] });
  const nm = new Map(notes.map(n => [n.record_id, n]));
  return views.map(v => {
    const n = nm.get(v.id);
    return { ...v, late_reason_code: n?.reason_code || null, late_reason_text: n?.reason_text || null };
  });
}

module.exports = {
  ADMIN_ROLES, STAFF_ROLES, common, admin, rid, fail, isAdmin, belongs, isClockSession, isActiveUser, serverError,
  loadStore, localDate, findStoreStaff, requireOwnStaff, graceOf, loadDayContext, loadTodayShifts, attachLateNotices,
};

/**
 * 주간 기본 저장 한 곳(설계 §2-2 saveWeekly) — 쉬는 요일로 바뀐 요일의 시간을 같이 지운다.
 * 근무표 화면(PUT /schedule/weekly)과 기존 쉬는 요일 저장(PUT /profiles)이 둘 다 이것을 거친다.
 */
async function saveWeekly(restaurantId, userId, { rest_days, shift_times, shift_places, joined_at }, transaction) {
  const existing = await StaffWorkProfile.findByPk(userId, { transaction });
  const rest = rest_days !== undefined ? [...new Set(rest_days.map(Number))].sort() : (existing?.rest_days || []);
  const data = {
    user_id: userId, restaurant_id: restaurantId,
    rest_days: rest,
    shift_times: W.cleanShiftTimes(rest, shift_times !== undefined ? shift_times : (existing?.shift_times || {})),
    // 주간 근무지 — 쉬는 요일의 근무지는 같이 지운다(쉬는 요일만 저장하는 PUT /profiles 길도 같은 정리)
    shift_places: W.cleanShiftPlaces(rest, shift_places !== undefined ? shift_places : (existing?.shift_places || {})),
    joined_at: joined_at !== undefined ? (joined_at || null) : (existing?.joined_at || null),
  };
  if (existing) await existing.update(data, { transaction }); else await StaffWorkProfile.create(data, { transaction });
  return data;
}

/** 직원 한 명의 오늘 근무(화면용 shift) + 아직 출근에 안 붙은 지각 알림 */
async function shiftFor(restaurantId, userId, store) {
  const now = new Date();
  const map = await loadTodayShifts(restaurantId, [userId], store, now);
  const u = map.get(Number(userId));
  if (!u) return { shift: null, late_notice: null };
  const shift = W.shiftView({ date: u.date, day: u.day, instants: u.instants, matchedStarts: u.matchedStarts, now, graceMin: graceOf(store.settings), hasOpen: u.hasOpen });
  let notice = null;
  if (shift.next) {
    const n = await AttendanceLateNotice.findOne({ where: { user_id: userId, work_date: shift.next.date, shift_start: shift.next.start, record_id: null } });
    if (n) notice = noticeView(n);
  }
  return { shift, late_notice: notice };
}

function noticeView(n) {
  const j = n.toJSON ? n.toJSON() : n;
  return {
    id: j.id, user_id: j.user_id, user_name: j.user?.full_name || j.user?.username || null,
    work_date: j.work_date, shift_start: j.shift_start, expected_at: j.expected_at,
    reason_code: j.reason_code, reason_text: j.reason_text, source: j.source, record_id: j.record_id, created_at: j.created_at,
  };
}

/** 기간(YYYY-MM-DD) → work_date 조건. 기본 = 최근 31일 */
function dateRange(q, tz) {
  const today = localDate(new Date(), tz);
  const to = isValidDate(q.to) ? q.to : today;
  let from = q.from;
  if (!isValidDate(from)) {
    const d = new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 30); from = d.toISOString().slice(0, 10);
  }
  return { from, to };
}

module.exports.saveWeekly = saveWeekly;
module.exports.shiftFor = shiftFor;
module.exports.noticeView = noticeView;
module.exports.dateRange = dateRange;

// ───────────────────────── 근무지원 (2026-11-29 · .claude/fable-design-20261129-attendance-support.md §3-3) ─────────────────────────

/**
 * 지금 찍는 출근의 근무지 — loadTodayShifts 한 사람 결과에서.
 * 붙을 구간(matchSegment)이 있으면 그 구간의 place_id, 없으면 오늘 day.place(시간 미정 지원 날), 둘 다 없으면 null(집 매장).
 */
function resolvePlace(u, at, graceMin) {
  if (!u) return null;
  const m = W.matchSegment({ at, instants: u.instants, matchedStarts: u.matchedStarts, graceMin });
  if (m) {
    const seg = u.instants.find(i => new Date(i.start_at).getTime() === new Date(m.start_at).getTime());
    if (seg) return seg.place_id || null;
  }
  return u.place_id || null;
}

/** 매장 이름 묶음 → Map<id, {id,name}> */
async function placeNames(ids, transaction) {
  const list = [...new Set([...(ids || [])].map(Number).filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await Restaurant.findAll({ where: { id: list }, attributes: ['id', 'name'], transaction });
  return new Map(rows.map(r => [r.id, { id: r.id, name: r.name }]));
}

const PIN_ATTRS = ['id', 'full_name', 'username', 'role', 'restaurant_id', 'permissions', 'is_active', 'preferred_language'];

/**
 * 태블릿 PIN 후보 — ① 이 매장 소속 ② 어제·오늘 이 매장으로 배정된 지원 직원 ③ 이 매장에서 열린 기록이 있는 지원 직원(자정 넘겨 퇴근).
 * 활성 계정만 · id 로 중복 제거. 호출처: 0명 = INVALID_PIN · 1명 = 그 사람 · 2명 이상 = PIN_AMBIGUOUS.
 */
async function findClockTarget(tabletStoreId, pin, today, yesterday, transaction) {
  const tid = Number(tabletStoreId);
  const own = await User.findAll({ where: { restaurant_id: tid, role: STAFF_ROLES, pin_code: String(pin) }, attributes: PIN_ATTRS, transaction });
  const [ov, open, weekly] = await Promise.all([
    StaffShiftOverride.findAll({ where: { work_restaurant_id: tid, date: [yesterday, today], is_off: false }, attributes: ['user_id', 'restaurant_id'], transaction }),
    AttendanceRecord.findAll({ where: { work_restaurant_id: tid, open_user_id: { [Op.ne]: null } }, attributes: ['user_id', 'restaurant_id'], transaction }),
    weeklyGuests(tid, yesterday, today, transaction), // 주간 근무지로 이 매장에 오는 날(수정 B)
  ]);
  // 지원 직원은 «그 줄의 집 매장 = 지금 소속» 일 때만(소속을 옮긴 뒤 남은 배정 줄로 PIN 이 열리지 않게)
  const pairs = [...ov, ...open, ...weekly].map(r => ({ user_id: r.user_id, home: r.restaurant_id }));
  const ids = [...new Set(pairs.map(p => p.user_id))];
  const guests = ids.length ? await User.findAll({ where: { id: ids, role: STAFF_ROLES, pin_code: String(pin) }, attributes: PIN_ATTRS, transaction }) : [];
  const okGuests = guests.filter(u => pairs.some(p => p.user_id === u.id && Number(p.home) === Number(u.restaurant_id)) && Number(u.restaurant_id) !== tid);
  const seen = new Set();
  return [...own, ...okGuests].filter(u => isActiveUser(u) && !seen.has(u.id) && seen.add(u.id));
}

/**
 * 주간 근무지로 storeB 에 오는 날(2026-12-19 · .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B).
 * shift_places 에 storeB 가 든 다른 매장 프로필 → 집 매장 근무표(loadDayContext)로 하루의 답을 내고
 * kind=work · source=weekly · place=storeB 인 날만. («이 날만» 줄이 이긴 날은 그 줄 길이 따로 센다 — 여기서는 안 셈)
 * 소속 확인: 활성 · 지금 소속 = 그 집 매장(기존 «이 날만» 줄과 같은 조건).
 * → [{ user_id, restaurant_id(집 매장), date, segments }]
 */
async function weeklyGuests(storeB, from, to, transaction) {
  const bid = Number(storeB);
  const profiles = await StaffWorkProfile.findAll({
    where: { shift_places: { [Op.ne]: null }, restaurant_id: { [Op.ne]: bid } },
    attributes: ['user_id', 'restaurant_id', 'shift_places'], transaction,
  });
  const byHome = new Map();
  for (const p of profiles) {
    if (!Object.values(p.shift_places || {}).some(v => Number(v) === bid)) continue;
    const h = Number(p.restaurant_id);
    if (!byHome.has(h)) byHome.set(h, []);
    byHome.get(h).push(Number(p.user_id));
  }
  const out = [];
  for (const [home, ids] of byHome) {
    const users = (await User.findAll({ where: { id: ids, restaurant_id: home, role: STAFF_ROLES }, attributes: ['id', 'is_active'], transaction })).filter(isActiveUser);
    if (!users.length) continue;
    const ctx = await loadDayContext(home, users.map(u => u.id), from, to, transaction);
    for (const [uid, x] of ctx.byUser) {
      for (const [date, day] of x.days) {
        if (day.kind === 'work' && day.source === 'weekly' && Number(day.place) === bid) out.push({ user_id: uid, restaurant_id: home, date, segments: day.segments || [] });
      }
    }
  }
  return out;
}

module.exports.weeklyGuests = weeklyGuests;
module.exports.resolvePlace = resolvePlace;
module.exports.placeNames = placeNames;
module.exports.findClockTarget = findClockTarget;
