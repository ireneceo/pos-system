#!/usr/bin/env node
/**
 * 운영 문의 «알아채기» — 상황판 «끝까지 자동»(단계 3) 읽기 스크립트 (2026-12-15 · Irene 지시 · 설계 ~/dev-server/INQUIRY_AUTO_FLOW.md)
 *
 * 상황판이 10분마다 /var/www 에서 `node dev-backend/scripts/inquiry-probe.js` 로 돌린다.
 * 출력 마지막 줄 = JSON 한 줄:
 *   {"ok":true,"items":[{"ref","kind","at","last","lastBy","status","who","auto"}]}
 *   실패면 {"ok":false,"error":"…"}
 *
 * 지키는 것
 *   - 읽기 전용: prod-query.js 와 같은 운영 SELECT 전용 계정(claude_ro)만 쓴다. 쓰기 문장 없음.
 *   - 고객 글(제목·본문·댓글)·이름·메일은 운영 서버 밖으로 나오지 않는다 — SQL 이 번호·시각·상태와
 *     해시한 불투명 번호(who)만 고른다. 자동 신고 여부도 운영 쪽 SQL 에서 0/1 로만 판정.
 *   - 60초 안: ssh 접속 10초 · 전체 45초에서 끊는다.
 *
 * 무엇을 싣나
 *   - 시스템 문의(support_tickets): 열린 것(open · in-progress) + 닫혔어도 14일 안에 고객이 새 글을 쓴 것.
 *     ref = ticketNumber(SUPP-…) — 0-B 표·상황판 문의 목록과 같은 글자.
 *     last/lastBy = comments 의 마지막 글(작성자 역할 System Admin = staff, 그 밖 = customer) · 글이 없으면 접수 시각/customer.
 *     auto = 제목이 [auto] 로 시작(utils/inquiryAck.isAutoReport 와 같은 규칙) 또는 category=diagnostic(QZ 진단 — 관리자 전용 통로).
 *   - 랜딩 문의(contact_inquiries): 미처리(new · in_progress). ref = landing#<id>.
 *     last/lastBy = 답한 시각(replied_at)이 있으면 staff, 없으면 접수 시각/customer (손님은 메일로만 이어 써서 DB 에 후속 글 없음).
 *
 * 시험:  node scripts/inquiry-probe.js --source=dev   (개발 DB 로 같은 SQL — 운영 접속 없음)
 *        npx jest tests/inquiry-probe.test.js
 */
const { execFile } = require('child_process');
const crypto = require('crypto');

const HOST = 'irene@87.106.78.146';
const DB = 'purple_production_db';
const GROUP_SUFFIX = '_claude_ro';
const TOTAL_MS = 45000;
const REOPEN_DAYS = 14;
const SALT = 'ph-inquiry-who';

// 한 줄 = 한 문의. 각 줄은 MySQL 이 만든 JSON 객체(고객 글 칸은 고르지 않는다).
function buildSql() {
  // 내부 메모(is_internal)는 빼고 본다 — 문의 자동 처리 주소의 expectLast 와 같은 기준(설계 §6)
  const pub = `c.entity_type='support_ticket' AND BINARY c.entity_id=BINARY t.id AND (c.is_internal=0 OR c.is_internal IS NULL)`;
  const lastC = `(SELECT c.createdAt FROM comments c WHERE ${pub} ORDER BY c.createdAt DESC, c.id DESC LIMIT 1)`;
  const lastRole = `(SELECT c.author_role FROM comments c WHERE ${pub} ORDER BY c.createdAt DESC, c.id DESC LIMIT 1)`;
  return [
    `SELECT JSON_OBJECT('src','support','ref',t.ticketNumber,'status',t.status,`,
    ` 'at',DATE_FORMAT(t.createdAt,'%Y-%m-%dT%H:%i:%sZ'),`,
    ` 'last',DATE_FORMAT(COALESCE(${lastC},t.createdAt),'%Y-%m-%dT%H:%i:%sZ'),`,
    ` 'lastRole',COALESCE(${lastRole},''),`,
    ` 'who',LEFT(SHA2(CONCAT('${SALT}:u:',t.customerId),256),10),`,
    ` 'auto',IF(TRIM(t.subject) LIKE '[auto]%' OR t.category='diagnostic',1,0)) j`,
    ` FROM support_tickets t`,
    ` WHERE t.status IN ('open','in-progress')`,
    `  OR (${lastC} > UTC_TIMESTAMP() - INTERVAL ${REOPEN_DAYS} DAY AND COALESCE(${lastRole},'System Admin')<>'System Admin')`,
    `UNION ALL`,
    `SELECT JSON_OBJECT('src','landing','ref',CONCAT('landing#',ci.id),'status',ci.status,`,
    ` 'at',DATE_FORMAT(ci.createdAt,'%Y-%m-%dT%H:%i:%sZ'),`,
    ` 'last',DATE_FORMAT(COALESCE(ci.replied_at,ci.createdAt),'%Y-%m-%dT%H:%i:%sZ'),`,
    ` 'lastRole',IF(ci.replied_at IS NULL,'','System Admin'),`,
    ` 'who',LEFT(SHA2(CONCAT('${SALT}:m:',LOWER(TRIM(ci.email))),256),10),`,
    ` 'auto',0) j`,
    ` FROM contact_inquiries ci WHERE ci.status IN ('new','in_progress')`,
  ].join('\n');
}

// 운영 행 → 상황판 계약 칸. 순수 함수(시험 대상).
function toItems(rows) {
  const items = [];
  for (const r of rows) {
    if (!r || !r.ref) continue;
    const auto = Number(r.auto) === 1 || r.auto === true;
    items.push({
      ref: String(r.ref),
      kind: auto ? 'auto' : (r.src === 'landing' ? 'landing' : 'support'),
      at: r.at,
      last: r.last || r.at,
      lastBy: r.lastRole === 'System Admin' ? 'staff' : 'customer',
      status: String(r.status || ''),
      who: String(r.who || ''),
      auto,
    });
  }
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return items;
}

function parseLines(stdout) {
  return String(stdout).split('\n').map(s => s.trim()).filter(Boolean).map(s => JSON.parse(s));
}

function runProd(sql) {
  const b64 = Buffer.from(sql, 'utf8').toString('base64');
  const remote = `mysql --defaults-group-suffix=${GROUP_SUFFIX} -D ${DB} --batch --raw --skip-column-names -e "$(echo ${b64} | base64 -d)"`;
  return new Promise((resolve, reject) => {
    execFile('ssh', ['-n', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', HOST, remote],
      { timeout: TOTAL_MS, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error((String(stderr || '').trim().split('\n').pop() || err.message).slice(0, 200)));
        resolve(stdout);
      });
  });
}

async function runDev(sql) {
  const path = require('path');
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const { sequelize } = require('../config/database');
  try {
    const [rows] = await sequelize.query(sql);
    return rows.map(r => (typeof r.j === 'string' ? r.j : JSON.stringify(r.j))).join('\n');
  } finally {
    await sequelize.close().catch(() => {});
  }
}

async function main() {
  const dev = process.argv.includes('--source=dev');
  const timer = setTimeout(() => { console.log(JSON.stringify({ ok: false, error: 'timeout' })); process.exit(1); }, TOTAL_MS + 5000);
  try {
    const sql = buildSql();
    const out = dev ? await runDev(sql) : await runProd(sql);
    const items = toItems(parseLines(out));
    clearTimeout(timer);
    console.log(JSON.stringify({ ok: true, source: dev ? 'dev' : 'prod', items }));
    process.exit(0);
  } catch (e) {
    clearTimeout(timer);
    console.log(JSON.stringify({ ok: false, error: String(e.message || e).replace(/\s+/g, ' ').slice(0, 200) }));
    process.exit(1);
  }
}

if (require.main === module) main();
module.exports = { buildSql, toItems, parseLines };
