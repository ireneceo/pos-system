#!/usr/bin/env node
/**
 * 일회성 — IOI몰(운영 매장 29) 근무표 입력: 12월 따로(«이 날만» 줄) · 1월부터 정규(주간 기본) · Yuki 화~금 with MIN Cafe.
 * 설계: .claude/fable-design-20261219-ioi-roster-load.md (Fable · 2026-12-19 · 작업방 47011240). 레지스트리 등록 대상 아님.
 *
 * 사용:
 *   node scripts/oneoff-ioi-roster-load.js --store 29 --cafe 10 --nayem 87 --shakil 81 --yuki 82          # 시험 실행(ROLLBACK)
 *   node scripts/oneoff-ioi-roster-load.js ... --apply                                                    # COMMIT
 *   개발 예행: --skip-name-check (이름 검사만 끔) · --rehearsal (검사 2·3·4·5 를 알림으로만 · --apply 와 함께 못 씀)
 * 운영: BASE=/var/www/production-backend node /tmp/oneoff-ioi-roster-load.js ...  (routes/* 는 불러오지 않음)
 * 끝 코드: 0 = 통과(시험 실행 또는 적용) · 2 = 쓰기 전 검사 실패(아무것도 안 씀) · 1 = 오류(ROLLBACK)
 */
const path = require('path');
const crypto = require('crypto');

const BASE = process.env.BASE || path.join(__dirname, '..');
const req = (p) => require(path.join(BASE, p));

const args = process.argv.slice(2);
const flag = (k) => args.includes(`--${k}`);
const num = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? Number(args[i + 1]) : NaN; };
const IDS = { store: num('store'), cafe: num('cafe'), nayem: num('nayem'), shakil: num('shakil'), yuki: num('yuki') };
const APPLY = flag('apply');
const REHEARSAL = flag('rehearsal');
const SKIP_NAME = flag('skip-name-check');
for (const [k, v] of Object.entries(IDS)) if (!Number.isInteger(v) || v <= 0) { console.error(`--${k} <id> 가 필요합니다`); process.exit(2); }
if (APPLY && (REHEARSAL || SKIP_NAME)) { console.error('--apply 는 --rehearsal/--skip-name-check 와 함께 못 씀'); process.exit(2); }

const { sequelize } = req('config/database');
const { User, StaffWorkProfile, StaffShiftOverride, StoreHoliday } = req('models');
const W = req('utils/workSchedule');
const RR = req('utils/rosterRules');
const { readSettings } = req('utils/attendanceNetwork');
const { isSupportStore } = req('utils/supportStores');
const { weekdayOf } = req('utils/leaveDays');
const { Op } = req('node_modules/sequelize');

// ── 설계 §1 값 ──
const PRESETS = [
  { id: 'open', label: 'Open', start: '09:30', end: '20:30', duty: '1st clean + tidy ingredients' },
  { id: 'close', label: 'Close', start: '10:30', end: '21:30', duty: '20-min meal may be taken later, after 20:30' },
  { id: 'fullday', label: 'Full day', start: '09:30', end: '21:30', duty: '' },
];
const BREAKS = [{ from: '14:00', to: '17:00', minutes: 40 }, { from: '20:00', to: '22:00', minutes: 20 }];
const NOTES = [
  'DECEMBER 2026 (until 31 Dec) - store hours 09:30-21:30',
  '- Nayem: Mon-Sat 09:30-21:30 (Sun off)',
  '- Shakil: Tue-Sun 09:30-21:30 (Mon off)',
  '- Yuki: Sun & Mon 09:30-20:30 - before leaving: 1st clean + tidy ingredients',
  '- Aiden: Sun & Mon 20:30-21:30 cover (no meal break)',
  '',
  'FROM 1 JANUARY 2027',
  '- Open 09:30-20:30 - before leaving: 1st clean + tidy ingredients',
  '- Close 10:30-21:30 - the 20-min meal may be taken later, after 20:30',
  '- Mon: Yuki Open, Nayem Close',
  '- Tue-Thu: Shakil Open, Nayem Close',
  '- Fri-Sat: Nayem Open, Shakil Close',
  '- Sun: Yuki Open, Shakil Close',
  '- Yuki: Tue-Fri at with MIN Cafe 11:00-21:30 (Sat off)',
].join('\n');

const OPEN = { start: '09:30', end: '20:30', shift: 'open' };
const CLOSE = { start: '10:30', end: '21:30', shift: 'close' };
const CAFE = { start: '11:00', end: '21:30' };
const FULL = { start: '09:30', end: '21:30', shift: 'fullday' };
const seg = (s) => ({ segments: [s] });
const OFF = { off: true };
// 0=일 … 6=토
const WEEKLY = {
  nayem: { 0: OFF, 1: seg(CLOSE), 2: seg(CLOSE), 3: seg(CLOSE), 4: seg(CLOSE), 5: seg(OPEN), 6: seg(OPEN) },
  shakil: { 0: seg(CLOSE), 1: OFF, 2: seg(OPEN), 3: seg(OPEN), 4: seg(OPEN), 5: seg(CLOSE), 6: seg(CLOSE) },
  yuki: { 0: seg(OPEN), 1: seg(OPEN), 2: seg(CAFE), 3: seg(CAFE), 4: seg(CAFE), 5: seg(CAFE), 6: OFF },
};
const NAME = { nayem: 'nayem', shakil: 'shakil', yuki: 'yuki' };

const range = (from, to) => { const out = []; for (let d = from; d <= to; d = W.addDays(d, 1)) out.push(d); return out; };
const DEC = range('2026-12-01', '2026-12-31');
const YEAR = range('2027-01-01', '2027-12-17');
const FIRST = '2026-12-01';
const LAST = '2027-12-17';

function overridesPlan() {
  const rows = [];
  for (const d of DEC) {
    const wd = weekdayOf(d);
    if (wd !== 0) rows.push({ who: 'nayem', date: d, segments: [FULL], place: null, note: 'December 2026 roster' });
    if (wd !== 1) rows.push({ who: 'shakil', date: d, segments: [FULL], place: null, note: 'December 2026 roster' });
  }
  for (const d of [...DEC, ...YEAR]) {
    const wd = weekdayOf(d);
    if (wd >= 2 && wd <= 5) rows.push({ who: 'yuki', date: d, segments: [CAFE], place: 'cafe', note: 'with MIN Cafe' });
  }
  return rows;
}

const sha = (o) => crypto.createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const withoutAttendance = (os) => { const c = { ...(os || {}) }; delete c.attendance; return c; };
const parseOs = (raw) => { if (!raw) return {}; if (typeof raw === 'object') return raw; return JSON.parse(raw); };
const h = (m) => (m / 60).toFixed(m % 60 ? 1 : 0);

class Stop extends Error { constructor(m) { super(m); this.stop = true; } }

async function main() {
  const failures = [];
  const check = (ok, msg) => { if (!ok) failures.push(msg); };

  // 검사 1 — 세 사람
  const people = {};
  for (const k of ['nayem', 'shakil', 'yuki']) {
    const u = await User.findByPk(IDS[k], { attributes: ['id', 'full_name', 'username', 'role', 'restaurant_id', 'is_active'] });
    people[k] = u;
    check(u && Number(u.restaurant_id) === IDS.store && u.role === 'Staff' && u.is_active !== false && u.is_active !== 0,
      `검사1: ${k}(${IDS[k]}) 매장 소속·Staff·활성 아님`);
    if (u && !SKIP_NAME) check(String(u.full_name || '').toLowerCase().startsWith(NAME[k]), `검사1: ${k}(${IDS[k]}) 이름 «${u.full_name}» 이 ${NAME[k]} 로 시작 안 함`);
  }
  const uids = Object.values(IDS).slice(2);

  // 검사 2 — 프로필 0 · 대상 범위 overrides 0
  const profCount = await StaffWorkProfile.count({ where: { user_id: uids } });
  const ovCount = await StaffShiftOverride.count({ where: { user_id: uids, date: { [Op.between]: [FIRST, LAST] } } });
  if (!REHEARSAL) { check(profCount === 0, `검사2: 프로필 ${profCount}줄 있음`); check(ovCount === 0, `검사2: 범위 안 overrides ${ovCount}줄 있음`); }
  else if (profCount || ovCount) console.log(`[예행] 검사2 걸림(무시): 프로필 ${profCount} · overrides ${ovCount}`);

  // 검사 3 — 매장 규칙 비어 있음
  const [[storeRow]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id', { replacements: { id: IDS.store } });
  if (!storeRow) throw new Stop('매장 없음');
  const os0 = parseOs(storeRow.operation_settings);
  const cur = readSettings(os0);
  const emptyRules = !(cur.shift_presets || []).length && !(cur.meal_breaks || []).length && !String(cur.roster_notes || '');
  if (!REHEARSAL) check(emptyRules, '검사3: 매장 근무 규칙이 이미 있음');
  else if (!emptyRules) console.log('[예행] 검사3 걸림(무시): 매장 근무 규칙이 이미 있음');

  // 검사 4 — 휴일 0
  const hol = await StoreHoliday.count({ where: { restaurant_id: IDS.store, date: { [Op.between]: [FIRST, LAST] } } });
  if (!REHEARSAL) check(hol === 0, `검사4: 매장 휴일 ${hol}건 — Fable 판단 필요`);
  else if (hol) console.log(`[예행] 검사4 걸림(무시): 매장 휴일 ${hol}건`);

  // 검사 5 — 지원 매장 · 시간대
  const sup = await isSupportStore(IDS.store, IDS.cafe);
  if (!REHEARSAL) check(sup, `검사5: 매장 ${IDS.cafe} 가 지원 매장 아님`);
  else if (!sup) console.log(`[예행] 검사5 걸림(무시): 매장 ${IDS.cafe} 가 지원 매장 아님`);
  check(os0.timeZone === 'Asia/Kuala_Lumpur', `검사5: 시간대 ${os0.timeZone}`);

  // 검사 6 — 값 검사(운영 코드 그대로)
  const cp = RR.cleanPresets(PRESETS); const cb = RR.cleanBreaks(BREAKS); const cn = RR.cleanNotes(NOTES);
  check(!cp.error && !cb.error && !cn.error, `검사6: 규칙 값 거부 ${JSON.stringify(cp.error || cb.error || cn.error)}`);
  const weekly = {};
  for (const k of Object.keys(WEEKLY)) {
    const w = W.buildWeekly(Object.fromEntries(Object.entries(WEEKLY[k]).map(([d, v]) => [String(d), v])));
    check(!w.error, `검사6: ${k} 주간 거부 ${w.error}`);
    weekly[k] = w;
  }
  const plan = overridesPlan();
  for (const r of plan) { const n = W.normalizeSegments(r.segments); if (n.error) { check(false, `검사6: ${r.who} ${r.date} ${n.error}`); break; } }
  const cnt = { nayem: 0, shakil: 0, yuki: 0 };
  plan.forEach(r => cnt[r.who]++);
  console.log(`계획 줄: nayem ${cnt.nayem} · shakil ${cnt.shakil} · yuki ${cnt.yuki} · 합 ${plan.length}`);
  check(cnt.nayem === 27 && cnt.shakil === 27 && cnt.yuki === 220 && plan.length === 274, '검사6: 계획 줄 수가 설계(27/27/220=274)와 다름');

  if (failures.length) { failures.forEach(f => console.error('✗ ' + f)); throw new Stop(`쓰기 전 검사 ${failures.length}건 실패 — 아무것도 쓰지 않음`); }
  console.log('쓰기 전 검사 6종 통과');

  const recBefore = (await sequelize.query('SELECT COUNT(*) n, MAX(updated_at) u FROM attendance_records WHERE restaurant_id = :id', { replacements: { id: IDS.store } }))[0][0];
  const restSha0 = sha(withoutAttendance(os0));

  const t = await sequelize.transaction();
  try {
    // 1) 설정 — PUT /settings 와 같은 방식(행 잠금 → readSettings 병합 → 통째 저장)
    const [[row]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id FOR UPDATE', { replacements: { id: IDS.store }, transaction: t });
    const os = parseOs(row.operation_settings);
    os.attendance = { ...readSettings(os), shift_presets: cp.value, meal_breaks: cb.value, roster_notes: cn.value };
    const [, meta] = await sequelize.query('UPDATE restaurants SET operation_settings = :v WHERE id = :id', { replacements: { v: JSON.stringify(os), id: IDS.store }, transaction: t });
    const setRows = meta && typeof meta.affectedRows === 'number' ? meta.affectedRows : meta;
    if (setRows !== 1) throw new Error(`설정 영향 행 ${setRows} ≠ 1`);

    // 2) 프로필 3줄
    let profRows = 0;
    for (const k of ['nayem', 'shakil', 'yuki']) {
      const w = weekly[k];
      const ex = await StaffWorkProfile.findByPk(IDS[k], { transaction: t });
      if (ex) await ex.update({ restaurant_id: IDS.store, rest_days: w.rest_days, shift_times: w.shift_times }, { transaction: t });
      else await StaffWorkProfile.create({ user_id: IDS[k], restaurant_id: IDS.store, rest_days: w.rest_days, shift_times: w.shift_times, joined_at: null }, { transaction: t });
      profRows++;
    }
    if (profRows !== 3) throw new Error(`프로필 ${profRows} ≠ 3`);

    // 3) overrides 274줄
    if (REHEARSAL) await StaffShiftOverride.destroy({ where: { user_id: uids, date: { [Op.between]: [FIRST, LAST] } }, transaction: t });
    const created = await StaffShiftOverride.bulkCreate(plan.map(r => ({
      restaurant_id: IDS.store, user_id: IDS[r.who], date: r.date, is_off: false, segments: r.segments,
      note: r.note, work_restaurant_id: r.place === 'cafe' ? IDS.cafe : null, created_by: null,
    })), { transaction: t });
    if (created.length !== 274) throw new Error(`overrides ${created.length} ≠ 274`);

    // ── 트랜잭션 안에서 다시 읽어 확인(설계 §4) ──
    const [[row2]] = await sequelize.query('SELECT operation_settings FROM restaurants WHERE id = :id', { replacements: { id: IDS.store }, transaction: t });
    const os2 = parseOs(row2.operation_settings);
    const att = readSettings(os2);
    const restSha1 = sha(withoutAttendance(os2));
    console.log(`다른 설정 sha: 전 ${restSha0} · 뒤 ${restSha1} ${restSha0 === restSha1 ? '같음 ✓' : '다름 ✗'}`);
    if (restSha0 !== restSha1) throw new Error('다른 설정이 바뀜');
    const again = [RR.cleanPresets(att.shift_presets).value, RR.cleanBreaks(att.meal_breaks).value, RR.cleanNotes(att.roster_notes).value];
    const sameRules = JSON.stringify(again) === JSON.stringify([att.shift_presets, att.meal_breaks, att.roster_notes]);
    console.log(`규칙 다시 검사: ${sameRules ? '같음 ✓' : '다름 ✗'} · 근무 이름 ${att.shift_presets.map(p => `${p.label}(${p.id}) ${p.start}-${p.end}`).join(' / ')} · 식사 ${att.meal_breaks.map(b => `${b.from}-${b.to} ${b.minutes}m`).join(' / ')} · 메모 ${att.roster_notes.length}자`);
    if (!sameRules) throw new Error('저장된 규칙이 검사를 다시 통과하지 못함');

    const profs = await StaffWorkProfile.findAll({ where: { user_id: uids }, transaction: t });
    const pmap = new Map(profs.map(p => [p.user_id, p]));
    for (const k of ['nayem', 'shakil', 'yuki']) {
      const p = pmap.get(IDS[k]);
      const re = W.buildWeekly(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [String(d), p.rest_days.includes(d) ? OFF : (p.shift_times[String(d)] ? { segments: p.shift_times[String(d)] } : null)])));
      const ok = JSON.stringify(re.rest_days) === JSON.stringify(p.rest_days) && JSON.stringify(re.shift_times) === JSON.stringify(p.shift_times);
      console.log(`주간 ${k}: rest ${JSON.stringify(p.rest_days)} · 다시 만들기 ${ok ? '같음 ✓' : '다름 ✗'}`);
      if (!ok) throw new Error(`${k} 주간 저장값 불일치`);
    }
    const ovs = await StaffShiftOverride.findAll({ where: { user_id: uids, date: { [Op.between]: [FIRST, LAST] } }, transaction: t });
    const omap = new Map(ovs.map(o => [`${o.user_id}|${o.date}`, o]));
    const yukiRows = ovs.filter(o => o.user_id === IDS.yuki);
    console.log(`overrides: 합 ${ovs.length} · yuki ${yukiRows.length}(근무지 전부 ${IDS.cafe}: ${yukiRows.every(o => Number(o.work_restaurant_id) === IDS.cafe) ? '✓' : '✗'} · 마지막 ${yukiRows.map(o => o.date).sort().pop()})`);

    const dayOf = (k, date) => {
      const p = pmap.get(IDS[k]); const o = omap.get(`${IDS[k]}|${date}`);
      return W.resolveDay({ date, restDays: p.rest_days, shiftTimes: p.shift_times, override: o ? { is_off: o.is_off, segments: o.segments, work_restaurant_id: o.work_restaurant_id } : null, isHoliday: false });
    };
    const label = (d) => d.kind !== 'work' ? '쉼' : `${d.segments.map(s => (s.shift || '') + ' ' + s.start + '-' + s.end).join(',')}${d.place ? ' @' + d.place : ''}`;
    for (const wk of ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']) {
      const dates = range(wk, W.addDays(wk, 6));
      const parts = ['nayem', 'shakil', 'yuki'].map(k => { const tt = W.weekTotals(dates.map(d => dayOf(k, d)), att.meal_breaks); return `${k} ${h(tt.net_minutes)}/${h(tt.gross_minutes)}h·${tt.work_days}일`; });
      console.log(`주 ${wk}: ${parts.join(' | ')}`);
    }
    for (const d of ['2026-12-20', '2026-12-21', '2026-12-22', '2027-01-01', '2027-01-03', '2027-01-04', '2027-01-05']) {
      console.log(`  ${d}(${'일월화수목금토'[weekdayOf(d)]}) ` + ['nayem', 'shakil', 'yuki'].map(k => `${k}: ${label(dayOf(k, d))}`).join(' · '));
    }

    const recAfter = (await sequelize.query('SELECT COUNT(*) n, MAX(updated_at) u FROM attendance_records WHERE restaurant_id = :id', { replacements: { id: IDS.store }, transaction: t }))[0][0];
    console.log(`출퇴근 기록: 전 ${recBefore.n} · 뒤 ${recAfter.n} · 마지막 수정 ${String(recBefore.u) === String(recAfter.u) ? '같음 ✓' : '다름 ✗'}`);

    if (APPLY) { await t.commit(); console.log('✅ 적용(COMMIT) 완료'); }
    else { await t.rollback(); console.log('시험 실행 — ROLLBACK (아무것도 남지 않음)'); }
  } catch (e) {
    try { await t.rollback(); } catch { /* 이미 끝남 */ }
    throw e;
  }
}

main().then(() => process.exit(0)).catch((e) => {
  if (e.stop) { console.error('중단: ' + e.message); process.exit(2); }
  console.error('오류 — ROLLBACK:', e && e.stack || e); process.exit(1);
});
