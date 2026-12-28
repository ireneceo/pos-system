#!/usr/bin/env node
/**
 * 인쇄 서명 지켜보기 집계 (읽기 전용) — 설계 .claude/fable-design-20261228-qz-sign-watch.md 4·8절
 *   운영:  node scripts/qz-sign-watch-report.js --days 5            (scripts/prod-query.js 의 읽기 전용 길)
 *   개발:  node scripts/qz-sign-watch-report.js --days 5 --dev
 *   막기 켠 뒤 24시간:  --days 1 --mode block
 * 읽는 법: ① 묶음 줄이 0 이면 «깨끗함» 이 아니라 기록기 고장.  «깨끗함» = 매장에서 온 어긋남 0
 *   (계정이 붙었거나 · 화면 주소에 매장 번호가 있거나 · 그 IP 에 로그인 기록이 있는 것).
 */
const { execFileSync } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
const val = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const days = Number(val('--days', 5));
const mode = val('--mode', null);
if (!(days > 0 && days <= 90) || (mode && !['watch', 'block'].includes(mode))) {
  console.error('사용: node scripts/qz-sign-watch-report.js [--days 1~90] [--mode watch|block] [--dev]');
  process.exit(2);
}
const J = (k, a = '') => `JSON_UNQUOTE(JSON_EXTRACT(${a}details,'$.${k}'))`;
const base = (a = '') => `${a}service='qz-sign-watch' AND ${a}timestamp >= UTC_TIMESTAMP() - INTERVAL ${days * 24} HOUR${mode ? ` AND ${J('mode', a)}='${mode}'` : ''}`;
const N = (a = '') => `CAST(${J('n', a)} AS UNSIGNED)`;
const STORE = (a = '') => `NULLIF(${J('store', a)},'null')`;

const QUERIES = [
  ['① 기록기가 살아 있나 · 정상 서명 수 · 넘쳐서 버린 수(0 이어야 함)',
    `SELECT DATE(timestamp) d, ${J('mode')} mode, COUNT(*) windows_, SUM(CAST(${J('ok')} AS UNSIGNED)) ok_, SUM(CAST(${J('droppedKnown')} AS UNSIGNED)) dropped_known, SUM(CAST(${J('droppedAnon')} AS UNSIGNED)) dropped_anon, SUM(CAST(${J('droppedAnon')} AS UNSIGNED) > 0) windows_anon_dropped FROM system_logs WHERE ${base()} AND level='info' GROUP BY d, mode ORDER BY d`],
  ['② 새 규칙에 안 맞는 요청 — 까닭 × 매장',
    `SELECT ${J('reason')} reason, ${STORE()} store, SUM(${N()}) n, COUNT(DISTINCT user_id) users, COUNT(DISTINCT ip_address) ips, MIN(timestamp) first_, MAX(timestamp) last_ FROM system_logs WHERE ${base()} AND level='warning' GROUP BY reason, store ORDER BY n DESC LIMIT 100`],
  ['③ 계정이 없는 요청 — 그 IP 에 로그인 기록이 있나(known_ > 0 이면 매장일 수 있음)',
    `SELECT w.ip_address, SUM(${N('w.')}) n, GROUP_CONCAT(DISTINCT ${J('reason', 'w.')}) reasons, MAX(NULLIF(${J('path', 'w.')},'null')) path_, MAX(LEFT(w.user_agent,60)) ua, (SELECT COUNT(*) FROM system_logs k WHERE k.ip_address=w.ip_address AND k.user_id IS NOT NULL) known_ FROM system_logs w WHERE ${base('w.')} AND w.level='warning' AND w.user_id IS NULL GROUP BY w.ip_address ORDER BY n DESC LIMIT 50`],
  ['④ 매장별 정상 서명 묶음',
    `SELECT JSON_EXTRACT(details,'$.stores') stores, JSON_EXTRACT(details,'$.sha1Stores') sha1 FROM system_logs WHERE ${base()} AND level='info' ORDER BY id DESC LIMIT ${days * 150}`],
];

async function main() {
  let runDev;
  if (args.includes('--dev')) {
    const { sequelize } = require('../config/database');
    runDev = async (sql) => { const [rows] = await sequelize.query(sql); return rows; };
  }
  for (const [title, sql] of QUERIES) {
    console.log(`\n${title}`);
    const merge = title.startsWith('④');
    if (runDev) {
      const rows = await runDev(sql);
      if (merge) printStores(rows.map((r) => [r.stores, r.sha1].map((v) => (typeof v === 'string' ? JSON.parse(v) : v || {}))));
      else if (rows.length) console.table(rows); else console.log('  (0줄)');
      continue;
    }
    const out = execFileSync('node', [path.join(__dirname, 'prod-query.js'), sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
    if (!merge) { console.log(out.trim() || '  (0줄)'); continue; }
    printStores(out.split('\n').filter((l) => /^\|\s*\{/.test(l)).map((l) => l.split('|').slice(1, 3).map((c) => JSON.parse(c.trim()))));
  }
}
function printStores(list) {
  const sum = {};
  for (const [all, sha1] of list) {
    for (const [k, n] of Object.entries(all || {})) (sum[k] = sum[k] || { ok: 0, old_qz: 0 }).ok += n;
    for (const [k, n] of Object.entries(sha1 || {})) (sum[k] = sum[k] || { ok: 0, old_qz: 0 }).old_qz += n;
  }
  if (Object.keys(sum).length) console.table(sum); else console.log('  (0줄)');
}
main().then(() => process.exit(0)).catch((e) => { console.error('[qz-sign-watch-report]', e.message); process.exit(1); });
