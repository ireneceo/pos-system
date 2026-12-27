#!/usr/bin/env node
'use strict';
/**
 * 배포 게이트 묶음 — «나갈 커밋 사본» 만 검사한다 (2026-12-27 Fable 설계 §2·§3
 *   · .claude/fable-design-20261227-deploy-gate-isolation.md)
 *
 * 왜: 예전 게이트 7·8 은 작업 폴더의 검사를 살아 있는 개발서버(다른 방의 미커밋 포함)에 돌려서, 다른 방이 반쯤
 *   고친 상태면 나갈 코드와 상관없이 배포가 막혔다(반대로 미커밋 덕에 통과할 수도 있었다).
 * 하는 일: 사본 코드로 검사 전용 백엔드를 127.0.0.1:3011 에 따로 띄우고, 사본의 인쇄 회귀·health-check·인스펙션을
 *   거기에 돌린다. --mount 면 사본 번들을 127.0.0.1:3012 로 열어 전체 화면을 띄워 본다(개발 화면 폴더를 안 건드림).
 *   dev DB 는 같이 쓴다 — 잔재 정리(lib/hc-residue.js)와 health-check 잠금으로 섞임을 막는다.
 *
 * 사용(사본 폴더에서만): node scripts/gate-stack.js run [--mount <번들 폴더>] [--mount-only] [--result <파일>]
 * 운영 접속 없음. 끝 코드 0 = 전부 통과.
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const CACHE = path.join(os.homedir(), '.cache', 'purplehere-deploy');
require('dotenv').config({ path: path.join(SRC, '.env'), quiet: true });
const residue = require('./lib/hc-residue');
const memSlot = require('./lib/memSlot');

const API_PORT = 3011;
const WEB_PORT = 3012;
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const STACK_LOCK = path.join(os.tmpdir(), 'purplehere-gate-stack.lock');
const BACKEND_LOG = path.join(CACHE, 'gate-backend.log');
const DB_POOL = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (m) => console.log(`[묶음 ${new Date().toISOString().slice(11, 19)}] ${m}`);

const argv = process.argv.slice(2);
const argOf = (k) => { const i = argv.indexOf(k); return i > -1 ? argv[i + 1] : null; };
const mountDir = argOf('--mount') ? path.resolve(argOf('--mount')) : null;
const mountOnly = argv.includes('--mount-only');
const resultFile = argOf('--result');

// ── 잠금 (health-check 의 잠금과 같은 방식: 파일 = 주인 pid · 주인이 죽었으면 치움) ──
const held = [];
async function lock(file, what, maxMs) {
  const end = Date.now() + maxMs;
  for (let told = false; ;) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); held.push(file); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    let pid = 0; try { pid = Number(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (pid && !residue.pidAlive(pid)) { try { fs.unlinkSync(file); } catch { /* 남이 먼저 치움 */ } continue; }
    if (Date.now() > end) throw new Error(`${what}(pid ${pid})이 ${maxMs / 60000}분 넘게 끝나지 않음 — ${file}`);
    if (!told) { log(`${what}(pid ${pid})이 도는 중 — 끝나면 시작합니다`); told = true; }
    await sleep(2000);
  }
}
function unlockAll() {
  for (const f of held.splice(0)) try { if (fs.readFileSync(f, 'utf8') === String(process.pid)) fs.unlinkSync(f); } catch { /* 이미 없음 */ }
}

// ── 포트를 누가 듣고 있나 (/proc) ──
function listenInodes(port) {
  const hex = port.toString(16).toUpperCase().padStart(4, '0');
  const out = [];
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let t = ''; try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const l of t.split('\n').slice(1)) { const c = l.trim().split(/\s+/); if (c[3] === '0A' && c[1].endsWith(`:${hex}`)) out.push(c[9]); }
  }
  return out;
}
function listens(pid, port) {
  const want = new Set(listenInodes(port).map((i) => `socket:[${i}]`));
  try { return fs.readdirSync(`/proc/${pid}/fd`).some((fd) => { try { return want.has(fs.readlinkSync(`/proc/${pid}/fd/${fd}`)); } catch { return false; } }); } catch { return false; }
}
/** 검사 백엔드 찾기 — 우리 사본 폴더에서 PORT=3011 로 뜬 node 만. 남의 프로그램은 절대 안 잡힌다. */
function gateBackends(under = `${CACHE}/`) {
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      if (!`${fs.readlinkSync(`/proc/${d}/cwd`)}/`.replace(' (deleted)', '').startsWith(under)) continue;
      if (!/^node/.test(path.basename(fs.readlinkSync(`/proc/${d}/exe`)))) continue;
      if (fs.readFileSync(`/proc/${d}/environ`, 'utf8').split('\0').includes(`PORT=${API_PORT}`)
        && fs.readFileSync(`/proc/${d}/environ`, 'utf8').split('\0').includes('PURPLE_GATE_BACKEND=1')) out.push(Number(d));
    } catch { /* 이미 끝났거나 남의 것 */ }
  }
  return out;
}
async function stopPids(pids) {
  for (const p of pids) try { process.kill(p, 'SIGTERM'); } catch { /* 이미 없음 */ }
  for (let i = 0; i < 50 && pids.some(residue.pidAlive); i++) await sleep(200);
  for (const p of pids.filter(residue.pidAlive)) { log(`검사 백엔드(pid ${p})가 10초 안에 안 꺼짐 — 강제 종료`); try { process.kill(p, 'SIGKILL'); } catch { /* 이미 없음 */ } }
}

// ── 접속 여유 (개발 MySQL 접속 50개를 세 솔루션이 나눠 씀) ──
async function waitForDbRoom() {
  const need = DB_POOL + 5;   // 검사 백엔드 풀 + 검사 자신의 풀
  const conn = await require('mysql2/promise').createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, allowPublicKeyRetrieval: true });
  try {
    for (let i = 0; ; i++) {
      const [[m]] = await conn.query('SELECT @@max_connections m');
      const [[t]] = await conn.query("SHOW GLOBAL STATUS LIKE 'Threads_connected'");
      const left = m.m - Number(t.Value);
      if (left >= need) { log(`DB 접속 여유 ${left}개 (필요 ${need} · 상한 ${m.m})`); return; }
      if (i >= 60) { log(`⚠ DB 접속 여유 ${left}개뿐(필요 ${need}) — 10분 기다렸지만 안 빔. 그대로 진행(거절된 검사는 다시 판정됨)`); return; }
      if (!i) log(`DB 접속 여유 ${left}개 — ${need}개 빌 때까지 기다립니다(최대 10분)`);
      await sleep(10000);
    }
  } finally { await conn.end().catch(() => {}); }
}

// ── 검사 전용 백엔드 ──
async function startBackend() {
  const old = gateBackends();
  if (old.length) { log(`지난 실행이 남긴 검사 백엔드(pid ${old.join(', ')})를 끕니다`); await stopPids(old); }
  if (listenInodes(API_PORT).length) throw new Error(`${API_PORT} 포트를 다른 프로그램이 쓰는 중 — 엉뚱한 서버를 검사할 수 있어 시작하지 않음`);
  await waitForDbRoom();
  const out = fs.openSync(BACKEND_LOG, 'w');
  const env = { ...process.env, PORT: String(API_PORT), LISTEN_HOST: '127.0.0.1', SCHEDULER_OWNER: '0', DB_POOL_MAX: String(DB_POOL), PURPLE_GATE_BACKEND: '1' };
  delete env.STARTUP_DB_SYNC;
  // server.js 는 PM2 로만 뜬다(포트 충돌 방지 장치). 개발서버 PM2 와 섞이지 않게 자기 폴더를 쓰는 pm2-runtime 으로 띄운다 — 운영·개발과 같은 기동 길.
  env.PM2_HOME = path.join(CACHE, 'gate-pm2');
  for (const k of ['pm_id', 'name', 'NODE_APP_INSTANCE']) delete env[k];
  const w = memSlot.wrap('purple-gate-backend', ['pm2-runtime', 'start', 'server.js', '--name', 'purple-gate-backend', '--no-autorestart'], { waitSec: 1800, env });
  const p = spawn(w.cmd[0], w.cmd.slice(1), { cwd: SRC, env: w.env, stdio: ['ignore', out, out], detached: true });
  let ended = null; p.on('exit', (c, s) => { ended = c ?? s; });
  const tail = () => { try { return fs.readFileSync(BACKEND_LOG, 'utf8').split('\n').slice(-25).join('\n'); } catch { return ''; } };
  let since = 0;
  for (;;) {
    if (ended !== null) throw new Error(`검사 백엔드가 뜨다 죽음(끝 코드 ${ended}) — 나갈 백엔드 코드가 기동하지 못합니다. ${BACKEND_LOG} 끝:\n${tail()}`);
    const pids = gateBackends(`${SRC}/`);
    if (pids.length && !since) since = Date.now();   // 자리표 줄을 서는 시간은 세지 않는다
    const pid = pids.find((p) => listens(p, API_PORT));
    if (pid && await health()) { log(`검사 백엔드 뜸 — pid ${pid} · ${API} · 사본 ${SRC}`); return; }
    if (since && Date.now() - since > 60000) throw new Error(`검사 백엔드가 60초 안에 응답하지 않음 — ${BACKEND_LOG} 끝:\n${tail()}`);
    await sleep(500);
  }
}
const health = () => new Promise((r) => { const q = http.get(`${API}/api/health`, (s) => { s.resume(); r(s.statusCode === 200); }); q.on('error', () => r(false)); q.setTimeout(3000, () => q.destroy()); });

// ── 화면 서버: 사본 번들 + /api·/socket.io·/uploads 는 검사 백엔드로 ──
let web = null;
async function startWeb(dir) {
  if (!fs.existsSync(path.join(dir, 'index.html'))) throw new Error(`번들이 없음: ${dir}/index.html`);
  const express = require('express');
  const toApi = (u) => /^\/(api|socket\.io|uploads)(\/|\?|$)/.test(u);
  // 요청 한도(주소별)를 health-check 와 나눠 쓰지 않게 다른 주소로 보이고, 출처는 허용 목록의 개발 주소로 맞춘다.
  const headers = (h) => ({ ...h, 'x-forwarded-for': '10.255.0.12', ...(h.origin ? { origin: 'https://dev.purplehere.com' } : {}) });
  const files = express.static(dir);
  const app = express();
  app.use((req, res, next) => {
    if (!toApi(req.url)) return next();
    const up = http.request({ host: '127.0.0.1', port: API_PORT, method: req.method, path: req.url, headers: headers(req.headers) }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  app.use(files);
  app.use((req, res) => (path.extname(req.path) ? res.status(404).end() : res.sendFile(path.join(dir, 'index.html'))));
  web = http.createServer(app);
  web.on('upgrade', (req, sock, head) => {
    const up = net.connect(API_PORT, '127.0.0.1', () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headers(req.headers)).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(sock); sock.pipe(up);
    });
    const end = () => { up.destroy(); sock.destroy(); };
    up.on('error', end); sock.on('error', end); up.on('close', end); sock.on('close', end);
  });
  await new Promise((ok, no) => { web.once('error', (e) => no(new Error(`${WEB_PORT} 포트를 열지 못함: ${e.message}`))); web.listen(WEB_PORT, '127.0.0.1', ok); });
  log(`화면 서버 — ${WEB} · 번들 ${dir}`);
}

// ── 단계 실행 ──
let child = null;
let stopping = false;
const results = [];
async function step(id, label, cmd, env = {}) {
  if (stopping) return false;
  log(`${label} 시작`);
  const t0 = Date.now();
  const code = await new Promise((done) => {
    child = spawn(cmd[0], cmd.slice(1), { cwd: SRC, env: { ...process.env, ...env }, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
    child.on('error', () => done(127));
    child.on('exit', (c, s) => done(c ?? `신호 ${s}`));
  });
  child = null;
  const sec = Math.round((Date.now() - t0) / 1000);
  results.push({ id, ok: code === 0, code, sec });
  log(`${code === 0 ? '✓' : '✗'} ${label} — ${code === 0 ? '통과' : `실패(끝 코드 ${code})`} · ${sec}초`);
  return code === 0;
}

async function cleanup() {
  if (child) { const c = child; const gone = new Promise((r) => c.on('exit', r)); try { process.kill(c.pid, 'SIGTERM'); } catch { /* 이미 없음 */ } await Promise.race([gone, sleep(25000)]); }
  if (web) { web.closeAllConnections?.(); web.close(); }
  await stopPids(gateBackends(`${SRC}/`));
  unlockAll();
}

async function main() {
  if (argv[0] !== 'run') throw new Error('사용: node scripts/gate-stack.js run [--mount <번들 폴더>] [--mount-only]');
  if (!`${SRC}/`.startsWith(`${CACHE}/`)) throw new Error(`사본에서만 돕니다 — ${CACHE}/… 아래의 사본에서 실행하세요(지금 ${SRC})`);
  if (mountOnly && !mountDir) throw new Error('--mount-only 는 --mount <번들 폴더> 와 같이 씁니다');
  await lock(STACK_LOCK, '다른 배포 검사 묶음', 60 * 60 * 1000);
  await lock(residue.HC_LOCK, '다른 전체 health-check', 30 * 60 * 1000);
  // 자식 검사에게 «잠금은 묶음이 쥐고 있다» 를 알린다(7 과 8 사이에 다른 방 검사가 끼지 못하게)
  process.env.HC_LOCK_HELD_BY = String(process.pid);
  await residue.waitForChecks({ log });
  if (!await residue.begin({ snapshot: false, log })) throw new Error('시험 데이터 잔재를 치우지 못함 — 위 줄 확인');
  await startBackend();
  let ok = true;
  if (!mountOnly) {
    ok = await step('autoprint', '자동인쇄 회귀', ['node', 'tests/autoprint-regression.js'], { HC_HOST: API })
      && await step('health', '게이트 7 회귀 테스트(health-check 전체)', ['node', 'scripts/health-check.js', '--quiet', `--host=${API}`], { HC_SERVER_LOG: BACKEND_LOG })
      && await step('inspection', '게이트 8 인스펙션', ['node', 'scripts/inspection/run.js']);
  }
  if (ok && mountDir) {
    await startWeb(mountDir);
    ok = await step('mount', '전체 화면 열기(mount sweep)', ['node', 'scripts/verify-all.js', '--only', 'mount'],
      { BASE_URL: WEB, SWEEP_BUNDLE_DIR: mountDir, SWEEP_CACHE_FILE: path.join(CACHE, 'sweep-cache.json') });
  }
  return ok;
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    if (stopping) return; stopping = true;
    log(`${sig} — 검사를 멈추고 정리합니다`);
    cleanup().finally(() => process.exit(1));
  });
}
main().catch((e) => { if (!stopping) console.error(`✗ ${e.message}`); return false; }).then(async (ok) => {
  if (stopping) return;
  await cleanup();
  if (resultFile) fs.writeFileSync(resultFile, JSON.stringify({ ok, at: new Date().toISOString(), steps: results }, null, 2));
  log(`${ok ? '✓ 전부 통과' : '✗ 실패'} — ${results.map((r) => `${r.id} ${r.ok ? '통과' : '실패'} ${r.sec}초`).join(' · ') || '시작 전에 멈춤'}`);
  process.exit(ok ? 0 : 1);
});
