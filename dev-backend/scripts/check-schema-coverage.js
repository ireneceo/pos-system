#!/usr/bin/env node
/**
 * 배포 스키마 대조 — 운영 DB 에 없는 표·칸을 «만들어 줄 마이그» 가 나갈 코드 안에 있는지 본다.
 *
 * 왜 따로 뺐나 (2026-12-27 · Irene «배포가 계속 왜 안되는 거야?»):
 *   이 판정은 deploy-to-production.sh 안에만 있어 **배포 버튼을 눌러 16분 뒤에야** 처음 돌았다. 배포 준비 방은
 *   같은 것을 볼 수 없어 «준비 끝» 이라 하고, 실제 배포는 여기서 막혔다. 이제 준비 방과 배포 스크립트가 이 파일 하나를 쓴다.
 *
 * 규칙 (배포 스크립트에 있던 것 그대로):
 *   - 개발 DB 에 있고 운영 DB 에 없는 표·칸마다
 *     · 나갈 코드(scripts·tests 제외)가 그 이름을 안 쓰면 = 미커밋 작업 것 → 알리고 제외
 *     · scripts/migrate-*.js · sprint*-migration.js 에 이름이 글자로 있으면 = 마이그가 만든다 → 통과
 *     · 둘 다 아니면 = 막음
 *   ⚠ 이름을 글자로 찾는다 — model.sync() 로만 만드는 마이그는 파일에 표 이름을 적어야 한다.
 *
 * 사용:
 *   node scripts/check-schema-coverage.js
 *       준비 방용 — 마지막 커밋(HEAD) 코드 + 개발 DB + 운영 DB(prod-query, 읽기 전용)
 *   node scripts/check-schema-coverage.js --src <백엔드 폴더> --dev <json> --prod <json>
 *       배포 스크립트용 — 이미 뽑아 둔 스키마 파일(compare-schema.js --export 형식)
 * 끝 코드: 0 = 통과 · 1 = 마이그 없는 항목 있음 · 2 = 확인 못 함(통과로 보지 않는다)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BACKEND = path.resolve(__dirname, '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
const cannot = (msg) => { console.error(`✗ 스키마 대조 확인 못 함 — ${msg}`); process.exit(2); };

let tmp = null;
process.on('exit', () => { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); });

/** { 표: Set(칸) } — 비었으면 검사기 고장으로 본다(0건 통과 금지) */
function fromJson(file) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return cannot(`${file} 를 읽지 못함: ${e.message}`); }
  const out = {};
  for (const [t, cols] of Object.entries(j)) out[t] = new Set(cols.map((c) => c.name));
  if (!Object.keys(out).length) cannot(`${file} 에 표가 없음`);
  return out;
}

function fromProd() {
  const sql = 'SELECT c.TABLE_NAME t, c.COLUMN_NAME c FROM information_schema.COLUMNS c JOIN information_schema.TABLES b ON b.TABLE_SCHEMA = c.TABLE_SCHEMA AND b.TABLE_NAME = c.TABLE_NAME WHERE c.TABLE_SCHEMA = DATABASE() AND b.TABLE_TYPE = \'BASE TABLE\'';
  let txt;
  try {
    txt = execFileSync('node', [path.join(__dirname, 'prod-query.js'), sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000, maxBuffer: 32 * 1024 * 1024 });
  } catch (e) { return cannot(`운영 칸 목록(prod-query): ${String(e.stderr || e.message).slice(0, 300)}`); }
  const out = {};
  for (const line of txt.split('\n')) {
    const m = line.match(/^\|\s*(\S+)\s*\|\s*(\S+)\s*\|$/);
    if (!m || (m[1] === 't' && m[2] === 'c')) continue;
    (out[m[1]] = out[m[1]] || new Set()).add(m[2]);
  }
  if (!Object.keys(out).length) cannot('운영 칸 목록이 비었음');
  return out;
}

function tempDir() { return tmp || (tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-coverage-'))); }

function fromDev() {
  const file = path.join(tempDir(), 'dev.json');
  try { execFileSync('node', [path.join(BACKEND, 'compare-schema.js'), '--export', '--out', file], { cwd: BACKEND, stdio: ['ignore', 'ignore', 'pipe'], timeout: 120000 }); }
  catch (e) { return cannot(`개발 스키마 뽑기: ${String(e.stderr || e.message).slice(0, 300)}`); }
  return fromJson(file);
}

/** 마지막 커밋의 백엔드 — 배포는 커밋된 것만 내보내므로 미커밋은 보지 않는다 */
function headSource() {
  const dir = path.join(tempDir(), 'src');
  fs.mkdirSync(dir);
  const tar = path.join(tempDir(), 'src.tar');
  try {
    const top = execFileSync('git', ['-C', BACKEND, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['-C', top, 'archive', '--format=tar', '-o', tar, 'HEAD', path.relative(top, BACKEND)]);
    execFileSync('tar', ['-xf', tar, '-C', dir]);
    return path.join(dir, path.relative(top, BACKEND));
  } catch (e) { return cannot(`커밋 사본: ${e.message}`); }
}

function jsFiles(dir, skip) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!skip.has(e.name)) out.push(...jsFiles(path.join(dir, e.name), skip)); }
    else if (e.isFile() && e.name.endsWith('.js')) out.push(path.join(dir, e.name));
  }
  return out;
}

const srcArg = arg('--src');
const src = srcArg ? path.resolve(srcArg) : headSource();
const dev = arg('--dev') ? fromJson(arg('--dev')) : fromDev();
const prod = arg('--prod') ? fromJson(arg('--prod')) : fromProd();

const app = jsFiles(src, new Set(['node_modules', 'scripts', 'tests'])).map((f) => ({ f, s: fs.readFileSync(f, 'utf8') }));
const migs = fs.readdirSync(path.join(src, 'scripts')).filter((f) => /^migrate-.*\.js$|^sprint.*-migration\.js$/.test(f))
  .map((f) => fs.readFileSync(path.join(src, 'scripts', f), 'utf8'));
if (!app.length || !migs.length) cannot(`${src} 에서 코드(${app.length})·마이그(${migs.length})를 찾지 못함`);

const missing = [];
for (const [t, cols] of Object.entries(dev)) {
  if (!prod[t]) missing.push(t);
  else for (const c of cols) if (!prod[t].has(c)) missing.push(`${t}.${c}`);
}

const devOnly = [];
const uncovered = [];
for (const name of missing.sort()) {
  const [table, col] = name.split('.');
  const bare = col || table;
  let where = app;
  if (col) {
    // 칸은 그 표의 모델 파일 안에서만 찾는다(흔한 칸 이름이 다른 파일에 나와 오인하지 않게)
    const model = app.find((x) => path.dirname(x.f) === path.join(src, 'models') && new RegExp(`tableName: *['"]${table}['"]`).test(x.s));
    if (model) where = [model];
  }
  const word = new RegExp(`(?<![A-Za-z0-9_])${bare}(?![A-Za-z0-9_])`);
  if (!where.some((x) => word.test(x.s))) devOnly.push(name);
  else if (!migs.some((s) => s.includes(bare))) uncovered.push(name);
}

if (devOnly.length) console.log(`· 개발 DB 에만 있고 나갈 코드는 안 쓰는 것(미커밋 작업 것 — 제외): ${devOnly.join(' ')}`);
if (uncovered.length) {
  console.error(`✗ 운영에 없고 만들어 줄 마이그도 못 찾은 표·칸: ${uncovered.join(' ')}`);
  console.error('  고치는 법: 멱등 scripts/migrate-*.js 를 만들어 migrations.registry.json 의 deploy 에 등록. 이미 있으면(model.sync() 로 만듦) 그 파일에 표 이름을 글자로 적는다.');
  process.exit(1);
}
console.log(`✓ 스키마 대조 OK (운영에 없는 표·칸 ${missing.length}개 — 마이그가 만듦 ${missing.length - devOnly.length} · 제외 ${devOnly.length} · 운영 표 ${Object.keys(prod).length}개)`);
