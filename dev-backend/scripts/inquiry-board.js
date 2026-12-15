#!/usr/bin/env node
/**
 * 상황판 «들어온 문의» 칸 올리기 — PurpleHere (2026-12-15 · 계약 ~/dev-server/public/docs/SERVER-GUIDE.ko.md 3-3절)
 * PlanQ dev-backend/scripts/feedback-board.js 와 같은 쓰임. 판정은 services/inquiryBoard.js 한 곳.
 *
 *   --build [--out f]            표준입력 = 조회 결과(한 줄에 JSON 하나 — scripts/inquiry-board.sql 의 결과) → 줄 뼈대 {builtAt,total,items,base}
 *   --build --read [--out f]     읽기까지 이 스크립트가 한다 — inquiry-board.sql 을 운영 읽기 전용 계정(claude_ro · prod-query.js 와 같은 길)으로 돌림
 *            [--source=dev]      (시험: 개발 DB 로 같은 조회 — 운영 접속 없음)
 *   --post [--file f]            title(우리 말 요약)·판단·초안을 채운 파일 검사 → POST /api/inquiries. 걸리면 안 올리고 exit 1
 *   --fail "<이유>"              운영을 못 읽었을 때 — ok:false 만 올림(상황판은 지난 목록 유지)
 *   (--deployed <커밋> 은 받아서 무시 — PurpleHere 판정은 운영 반영 커밋을 쓰지 않는다)
 *
 * 기본 파일 = 작업방 tmp/inquiries-board.json (없으면 시스템 임시 폴더) — git 밖. title·draft 는 비워 둔다.
 * 운영에 쓰지 않는다. 고객 글은 앞 40자(head)만 뼈대 base 에 남겨 «원문 베끼기» 검사에만 쓰고, 상황판엔 안 올린다.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const { buildItems, checkForPost } = require('../services/inquiryBoard');

const BOARD = process.env.BOARD_URL || 'http://127.0.0.1:8800';
// 고객 글 앞 40자가 든 파일 — git 폴더 밖에 둔다(개발완료 자동 커밋에 실리지 않게): 작업방이면 그 방 tmp, 아니면 시스템 임시 폴더
const DEFAULT_FILE = process.env.CLAUDE_JOB_DIR
  ? path.join(process.env.CLAUDE_JOB_DIR, 'tmp', 'inquiries-board.json')
  : path.join(require('os').tmpdir(), 'purplehere-inquiries-board.json');
const SQL_FILE = path.join(__dirname, 'inquiry-board.sql');
const HOST = 'irene@87.106.78.146';
const DB = 'purple_production_db';
const GROUP_SUFFIX = '_claude_ro';
const READ_MS = 45000;
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

function post(pathname, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const u = new URL(pathname, BOARD);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', timeout: 15000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, Origin: 'http://localhost:8800' } }, (res) => {
      let buf = ''; res.on('data', (c) => { buf += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (_) { /* 본문 아님 */ } resolve({ status: res.statusCode, json: j }); });
    });
    req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(data);
  });
}

async function readStdin() {
  const chunks = []; for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/** 조회 파일 → 한 문장 SELECT (주석 줄 빼고) — 읽기 문장만 */
function loadSql() {
  const sql = fs.readFileSync(SQL_FILE, 'utf8').split('\n').filter((l) => !/^\s*--/.test(l)).join('\n').trim().replace(/;\s*$/, '');
  if (!/^SELECT\b/i.test(sql) || sql.includes(';') || /\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|INTO\s+(OUT|DUMP)FILE|FOR\s+UPDATE)\b/i.test(sql)) {
    throw new Error('inquiry-board.sql 이 읽기 한 문장이 아님');
  }
  return sql;
}

/** 운영 읽기 — prod-query.js·inquiry-probe.js 와 같은 길(ssh + SELECT 전용 계정 claude_ro) */
function readProd(sql) {
  const b64 = Buffer.from(sql, 'utf8').toString('base64');
  const remote = `mysql --defaults-group-suffix=${GROUP_SUFFIX} -D ${DB} --batch --raw --skip-column-names -e "$(echo ${b64} | base64 -d)"`;
  return new Promise((resolve, reject) => {
    execFile('ssh', ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', HOST, remote],
      { timeout: READ_MS, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((String(stderr || '').trim().split('\n').pop() || err.message).slice(0, 200)));
        resolve(String(stdout));
      });
  });
}

async function readDev(sql) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const { sequelize } = require('../config/database');
  try {
    const [rows] = await sequelize.query(sql);
    return rows.map((r) => (typeof r.j === 'string' ? r.j : JSON.stringify(r.j))).join('\n');
  } finally { await sequelize.close().catch(() => {}); }
}

async function main() {
  if (args.includes('--build')) {
    let raw;
    if (args.includes('--read')) {
      const sql = loadSql();
      try { raw = args.includes('--source=dev') ? await readDev(sql) : await readProd(sql); } catch (e) {
        // 운영을 못 읽음 — 상황판이 세 번 잇달아면 --fail 을 부른다. 여기서는 빈 목록을 만들지 않는다.
        console.error(`[inquiry-board] 운영 읽기 실패: ${String(e.message || e).replace(/\s+/g, ' ')}`);
        process.exit(3);
      }
    } else {
      raw = await readStdin();
    }
    const rows = []; const bad = [];
    raw.split('\n').map((l) => l.trim()).filter(Boolean).forEach((l, i) => {
      if (!l.startsWith('{')) return; // 머리줄·경고 줄
      try { rows.push(JSON.parse(l)); } catch (_) { bad.push(i + 1); }
    });
    if (bad.length) { console.error(`[inquiry-board] JSON 아닌 줄 ${bad.length}개(${bad.slice(0, 5).join(',')}) — 조회를 확인`); process.exit(1); }
    const { items, total } = buildItems(rows);
    const out = opt('--out') || DEFAULT_FILE;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify({ builtAt: new Date().toISOString(), total, items, base: items }, null, 2));
    console.log(`[inquiry-board] 뼈대 ${items.length}줄(전체 ${total}) → ${out} · Irene 필요 ${items.filter((x) => x.needsIrene).length} — 각 줄 title(우리 말 요약)·판단·필요한 줄 draft 를 채운 뒤 --post`);
    return;
  }
  if (args.includes('--fail')) {
    const note = String(opt('--fail') || '이유 없음').slice(0, 200);
    const r = await post('/api/inquiries', { project: 'purplehere', ok: false, note, items: [] });
    console.log(`[inquiry-board] 확인 못 함 올림 — HTTP ${r.status} ${JSON.stringify(r.json)}`);
    process.exit(r.status === 200 || r.status === 404 ? 0 : 1);
  }
  if (args.includes('--post')) {
    const file = opt('--file') || DEFAULT_FILE;
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(doc.base)) { console.error('[inquiry-board] base(기계 뼈대)가 없음 — --build 부터 다시'); process.exit(1); }
    const { ok, errors, items } = checkForPost(doc.items || [], doc.base);
    if (!ok) { console.error(`[inquiry-board] 올리지 않음 — 검사 ${errors.length}건:\n  ${errors.join('\n  ')}`); process.exit(1); }
    const note = doc.total > items.length ? `전체 ${doc.total}건 중 ${items.length}건` : '';
    const r = await post('/api/inquiries', { project: 'purplehere', ok: true, checkedAt: doc.builtAt, note, items });
    if (r.status === 404) { console.log('[inquiry-board] 상황판에 칸 없음(404) — 건너뜀'); return; }
    console.log(`[inquiry-board] HTTP ${r.status} ${JSON.stringify(r.json)}`);
    process.exit(r.status === 200 && r.json && r.json.ok ? 0 : 1);
  }
  console.error('쓰임: --build [--out f] < 조회결과 | --build --read [--source=dev] [--out f] | --post [--file f] | --fail "<이유>"');
  process.exit(2);
}

if (require.main === module) main().catch((e) => { console.error('[inquiry-board]', e.message); process.exit(1); });
module.exports = { loadSql };
