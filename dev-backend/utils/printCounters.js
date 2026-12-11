/**
 * printCounters — 인쇄 «성공·실패» 를 매장·시간별 건수로 센다 (2026-12-06 · 설계 .claude/fable-design-20261206-print-success-log.md §2-3).
 *
 * Irene «프린터가 성공했다는 로그도 실패처럼 남겨야 하는 거 아니야? 제대로 되는지를 알 수가 없으면 실패가 없다고 의미 없지 않나»
 *
 * - bump(rid, kind)  : 메모리에 +1 (DB 안 씀 — 운영 자원 아끼기)
 * - flush()          : 쌓인 것을 한 문장으로 더하기 저장(INSERT … ON DUPLICATE KEY UPDATE n = n + VALUES(n))
 *                      → 프로세스가 여럿이어도 맞는다. 30초마다 자동(unref 타이머), 쌓인 것이 있을 때만.
 * - 쓰기 실패: 버리지 않고 다음 회에 다시. 키가 MAX_KEYS 를 넘으면 가장 오래된 시간부터 버림. 실패는 삼키고 경고 한 줄.
 *
 * 인쇄 동작 무접촉 — 🔒 파일을 읽지도 부르지도 않는다. 부르는 곳은 middleware/printTraceTee.js 하나.
 */
const KINDS = ['confirmed', 'retry', 'backlog_skip', 'app_ok', 'app_fail'];
const FLUSH_MS = 30 * 1000;
const MAX_KEYS = 5000;

const pending = new Map(); // `${rid}|${hourIso}|${kind}` → { rid, hour: Date, kind, n, last: Date }
let timer = null;
let flushing = false;
// 고장주입·시험용 — 쓰기 함수를 바꿔 끼울 수 있게
let _writer = null;

function hourStart(d) {
  const h = new Date(d.getTime());
  h.setUTCMinutes(0, 0, 0);
  return h;
}

function ensureTimer() {
  if (timer) return;
  timer = setInterval(() => { flush().catch(() => {}); }, FLUSH_MS);
  if (timer.unref) timer.unref();
}

function trim() {
  if (pending.size <= MAX_KEYS) return;
  const keys = [...pending.entries()].sort((a, b) => a[1].hour - b[1].hour).map(([k]) => k);
  for (const k of keys.slice(0, pending.size - MAX_KEYS)) pending.delete(k);
}

function bump(rid, kind, now = new Date()) {
  try {
    const r = parseInt(rid, 10);
    if (!r || !KINDS.includes(kind)) return false;
    const hour = hourStart(now);
    const key = `${r}|${hour.toISOString()}|${kind}`;
    const cur = pending.get(key);
    if (cur) { cur.n += 1; if (now > cur.last) cur.last = now; }
    else pending.set(key, { rid: r, hour, kind, n: 1, last: now });
    trim();
    ensureTimer();
    return true;
  } catch (_) { return false; }
}

async function defaultWriter(rows) {
  const { sequelize } = require('../config/database');
  const values = rows.map(() => '(?, ?, ?, ?, ?)').join(', ');
  const repl = [];
  for (const r of rows) repl.push(r.rid, r.hour, r.kind, r.n, r.last);
  await sequelize.query(
    `INSERT INTO print_hourly_counts (restaurant_id, hour_start, kind, n, last_at) VALUES ${values}
     ON DUPLICATE KEY UPDATE n = n + VALUES(n), last_at = GREATEST(COALESCE(last_at, VALUES(last_at)), VALUES(last_at))`,
    { replacements: repl }
  );
}

async function flush() {
  if (flushing || pending.size === 0) return 0;
  flushing = true;
  const rows = [...pending.values()];
  pending.clear();
  try {
    await (_writer || defaultWriter)(rows);
    return rows.length;
  } catch (e) {
    // 버리지 않고 되돌려 둔다(다음 회에 다시) — 그 사이 새로 쌓인 것과 합친다
    for (const r of rows) {
      const key = `${r.rid}|${r.hour.toISOString()}|${r.kind}`;
      const cur = pending.get(key);
      if (cur) { cur.n += r.n; if (r.last > cur.last) cur.last = r.last; }
      else pending.set(key, r);
    }
    trim();
    console.warn('[printCounters] flush failed — will retry:', e && e.message);
    return -1;
  } finally {
    flushing = false;
  }
}

function _setWriter(fn) { _writer = fn; }
function _pendingSize() { return pending.size; }

module.exports = { bump, flush, hourStart, KINDS, FLUSH_MS, MAX_KEYS, _setWriter, _pendingSize };
