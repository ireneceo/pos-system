/**
 * 급여 계산 — 한 곳 (순수 함수 · DB 접근 없음 · jest: tests/payroll-calc.test.js 검산 C1~C18).
 *
 * 설계: .claude/fable-design-20261205-payroll.md §2 (Fable 설계 2026-12-05). 이 파일이 §2 의 구현이다.
 * - 돈은 전부 센(1/100) 단위 정수. 소수 곱셈을 그대로 쓰지 않는다(100.50 × 1% 가 1.00 으로 깎이는 사고 — C8).
 * - 반올림은 사사오입 한 가지(0.5 → 위, 음수는 0 에서 먼 쪽 — 대칭).
 * - % 는 «천분의 일 퍼센트» 정수(1% = 1000 · 0.3% = 300 · 0.125% = 125).
 * - 화면은 계산하지 않는다. 라우트도 여기 함수만 부른다.
 */
const { plannedMinutes } = require('./workSchedule');

const DEC_RE = /^(-?)(\d+)(?:\.(\d+))?$/;

/** '2341.87' · 2341.87 · '2,341.87' → 234187 (문자열로 자릿수를 읽어 부동소수 오차 없음). 비면 null */
function toCents(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).replace(/,/g, '').trim();
  const m = DEC_RE.exec(s);
  if (!m) return null;
  const frac = (m[3] || '').padEnd(3, '0');
  let c = Number(m[2]) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) c += 1; // 셋째 자리 사사오입
  return m[1] === '-' ? -c : c;
}

/** 센 → 숫자(소수 둘째 자리). 응답·DB 쓰기용 */
const fromCents = (c) => (c == null ? null : Math.round(c) / 100);

/** % → 천분의 일 퍼센트 정수. '1' → 1000 · '0.3' → 300 · '0.125' → 125 */
function toPctMilli(v) {
  if (v === null || v === undefined || v === '') return 0;
  const s = String(v).trim();
  const m = DEC_RE.exec(s);
  if (!m || m[1] === '-') return null;
  const frac = (m[3] || '').padEnd(4, '0');
  let x = Number(m[2]) * 1000 + Number(frac.slice(0, 3));
  if (Number(frac[3]) >= 5) x += 1;
  return x;
}

/** 정수 나눗셈 사사오입(0 에서 먼 쪽 대칭). d > 0 */
function roundDiv(n, d) {
  if (n < 0) return -roundDiv(-n, d);
  return Math.floor((2 * n + d) / (2 * d));
}

/** 인센티브 = 매출 합(센) × % (C1·C5·C8) */
function incentiveCents(salesCents, pctMilli) {
  if (!pctMilli || !salesCents) return 0;
  return roundDiv(salesCents * pctMilli, 100 * 1000);
}

/** 시급제 기본급 = 근무 분 × 시급 ÷ 60 (C9·C10) */
function hourlyBaseCents(minutes, rateCents) {
  if (!minutes || !rateCents) return 0;
  return roundDiv(minutes * rateCents, 60);
}

/** 무급휴가 공제 = 월급 × 일수 ÷ 나누는 수 · 일수는 반날 단위(halfDays = 일수×2) (C11) */
function unpaidLeaveCents(monthlyCents, halfDays, divisor) {
  if (!monthlyCents || !halfDays || !divisor) return 0;
  return roundDiv(monthlyCents * halfDays, 2 * divisor);
}

/** 배수 → 백분율 정수(1.5 → 150) */
function multPct(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1 || n > 5) return 150;
  return Math.round(n * 100);
}

/** 초과근무 제안 (C12 월급제 · C13 시급제) */
function overtimeCents({ payType, monthlyCents, hourlyCents, minutes, multiplier }) {
  if (!minutes) return 0;
  const mp = multPct(multiplier);
  if (payType === 'hourly') return roundDiv((hourlyCents || 0) * (mp - 100) * minutes, 60 * 100);
  return roundDiv((monthlyCents || 0) * mp * minutes, 26 * 8 * 60 * 100);
}

/** 결근 제안(월급제) = 월급 × 일수 ÷ 26 (C14) */
const absenceCents = (monthlyCents, days) => (days && monthlyCents ? roundDiv(monthlyCents * days, 26) : 0);

const STAT_EE = ['epf_ee', 'socso_ee', 'eis_ee', 'pcb'];
const STAT_ER = ['epf_er', 'socso_er', 'eis_er', 'hrdf'];

/**
 * 한 사람 한 달 계산 (§2-2 ~ §2-6).
 * pay: { pay_type, monthly_cents, hourly_cents, pct_milli }
 * facts: { worked_minutes, unpaid_leave_half_days }
 * salesTotalCents: 매출 합(센) · 빈 칸이 있으면 null
 * items: [{ kind:'earning'|'deduction', amount_cents, code, label }]
 * statutory: { epf_ee, socso_ee, eis_ee, pcb, epf_er, socso_er, eis_er, hrdf } (센)
 * opts: { unpaid_leave_auto, divisor }  divisor = 26 또는 그 달 날수
 * → 금액(센) + blockers(마감을 막는 코드)
 */
function computeLine({ pay, facts = {}, salesTotalCents = null, items = [], statutory = {}, opts = {} }) {
  const hourly = pay.pay_type === 'hourly';
  const base = hourly ? hourlyBaseCents(facts.worked_minutes || 0, pay.hourly_cents || 0) : (pay.monthly_cents || 0);
  const pct = pay.pct_milli || 0;
  const blockers = [];
  if (pct > 0 && salesTotalCents == null) blockers.push('SALES_REQUIRED');
  const incentive = incentiveCents(salesTotalCents || 0, pct);
  let unpaid = 0;
  if (!hourly && opts.unpaid_leave_auto !== false) {
    unpaid = Math.min(base, unpaidLeaveCents(pay.monthly_cents || 0, facts.unpaid_leave_half_days || 0, opts.divisor || 26));
  }
  const earnItems = items.filter(i => i.kind === 'earning');
  const dedItems = items.filter(i => i.kind === 'deduction');
  const sum = (a) => a.reduce((s, i) => s + (i.amount_cents || 0), 0);
  const statEe = STAT_EE.reduce((s, k) => s + (statutory[k] || 0), 0);
  const statEr = STAT_ER.reduce((s, k) => s + (statutory[k] || 0), 0);
  const earnings = base + incentive + sum(earnItems);
  const deductions = unpaid + sum(dedItems) + statEe;
  const net = earnings - deductions;
  if (net < 0) blockers.push('NEGATIVE_NET');
  return {
    base, incentive, unpaid_leave: unpaid,
    adds: sum(earnItems), subs: sum(dedItems),
    statutory_ee: statEe, statutory_er: statEr,
    earnings_total: earnings, deductions_total: deductions, net,
    // 파일의 «Overtime» 칸(우리 «Adjustments») = Salary(기본+인센티브) 와 Total Salary 의 차 — 늘 맞는다(§4-3)
    adjustments: net - (base + incentive),
    blockers,
  };
}

/**
 * 잔액(§2-6) — 달 순서대로 [{ net, advances, payments }] (센). 마이너스 = 직원이 갚을 돈.
 * → 달마다 { before, after } (C3·C6·C7)
 */
function runningBalance(openingCents, months) {
  let bal = openingCents || 0;
  return months.map(m => {
    const before = bal;
    bal = bal + (m.net || 0) - (m.advances || 0) - (m.payments || 0);
    return { before, after: bal };
  });
}

/** 지급 창 단추 두 개(§3-4): 전액 = 줄 돈 · 잔액 빼고 = 지난 잔액 + 줄 돈 − 이 달 가불 − 이 달 이미 지급 */
function paymentOptions({ net, before, advances = 0, payments = 0 }) {
  return {
    full: Math.max(0, net - payments),
    settle: Math.max(0, before + net - advances - payments),
  };
}

// ───────────── 근무 분 (§2-1) ─────────────

/** UTC 시각 → 매장 시계 'HH:MM' */
function localHHMM(at, tz) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(at));
  const h = p.find(x => x.type === 'hour').value.replace('24', '00');
  return `${h}:${p.find(x => x.type === 'minute').value}`;
}

const minutesBetween = (a, b) => Math.max(0, Math.round((new Date(b) - new Date(a)) / 60000));

/**
 * 하루(같은 work_date) 기록들 → 근무 분.
 * 닫힌 기록만 센다(열린 = 0분 · open 개수로만). 식사 빼기는 그 날 실제 구간을 매장 시계로 바꿔
 * workSchedule.plannedMinutes 와 같은 함수로 뺀다(근무표 «식사 뺀 시간» 과 같은 규칙 · C10).
 */
function dayWorkMinutes(records, { tz, breaks = [], unpaidMeal = true } = {}) {
  const closed = records.filter(r => r.clock_out_at);
  const gross = closed.reduce((s, r) => s + minutesBetween(r.clock_in_at, r.clock_out_at), 0);
  let meal = 0;
  if (unpaidMeal && breaks.length && closed.length) {
    const segs = closed
      .filter(r => minutesBetween(r.clock_in_at, r.clock_out_at) >= 1)
      .map(r => ({ start: localHHMM(r.clock_in_at, tz), end: localHHMM(r.clock_out_at, tz) }))
      .filter(s => s.start !== s.end);
    const p = plannedMinutes(segs, breaks);
    meal = Math.min(gross, p.gross - p.net);
  }
  return { gross, meal, net: gross - meal, open: records.length - closed.length };
}

module.exports = {
  toCents, fromCents, toPctMilli, roundDiv,
  incentiveCents, hourlyBaseCents, unpaidLeaveCents, overtimeCents, absenceCents,
  computeLine, runningBalance, paymentOptions, dayWorkMinutes, localHHMM, minutesBetween,
  STAT_EE, STAT_ER,
};
