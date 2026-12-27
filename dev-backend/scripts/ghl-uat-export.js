#!/usr/bin/env node
/**
 * GHL 인증 시험 결과를 받은 양식(엑셀)에 채운다 — 원본은 그대로 두고 *_filled.xlsx 를 새로 만든다.
 * 설계: .claude/fable-design-20261227-ghl-uat.md §5. 운영은 읽기만(scripts/prod-query.js).
 *
 *   node scripts/ghl-uat-export.js --template <양식.xlsx> [--restaurant 13] [--from 2026-12-28] [--dev]
 *        [--out <결과.xlsx>] [--vendor PurpleHere] [--tid-sandbox X] [--mid-sandbox Y] [--json]
 * 서명란은 건드리지 않는다. TID/MID Sandbox 는 값을 줄 때만 채운다(추측 금지).
 */
const path = require('path');
const { execFileSync } = require('child_process');
const { buildReport } = require('../utils/ghlUatReport');

const arg = (k, d = null) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const flag = (k) => process.argv.includes(`--${k}`);
const COLS = ['id', 'parent_id', 'command', 'status', 'status_code', 'status_message', 'ecr_invoice_no', 'terminal_invoice_no', 'txn_ref',
  'card_brand', 'ewallet_type', 'terminal_id', 'merchant_id', 'device_label', 'request_hex', 'response_hex'];

async function load(rid, from) {
  // '#' 를 글자로 쓰면 prod-query 가 주석으로 지운다 → CHAR(35)
  const sql = `SELECT CONCAT('B64:', REPLACE(TO_BASE64(JSON_OBJECT('tz', (SELECT JSON_UNQUOTE(JSON_EXTRACT(operation_settings, '$.timeZone')) FROM restaurants WHERE id = ${rid}), 'rows', JSON_ARRAYAGG(JSON_OBJECT(${COLS.map((c) => `'${c}', ${c}`).join(', ')}, 'created_at', DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ'))))), '\\n', ''), ':END') AS b FROM terminal_transactions WHERE restaurant_id = ${rid} AND device_label LIKE CONCAT('uat', CHAR(35), '%')${from ? ` AND created_at >= '${from}'` : ''}`;
  let text;
  if (flag('dev')) {
    require('dotenv').config({ path: path.join(__dirname, '../.env') });
    const { sequelize } = require('../config/database');
    const [rows] = await sequelize.query(sql);
    text = rows[0].b; await sequelize.close();
  } else {
    text = execFileSync('node', [path.join(__dirname, 'prod-query.js'), sql], { maxBuffer: 64 * 1024 * 1024 }).toString();
  }
  const m = /B64:([A-Za-z0-9+/=]*):END/.exec(text || '');
  if (!m) throw new Error('시험 기록을 읽지 못했습니다');
  return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
}

(async () => {
  const rid = parseInt(arg('restaurant', '13'), 10);
  const from = arg('from');
  if (!Number.isFinite(rid) || (from && !/^\d{4}-\d{2}-\d{2}$/.test(from))) throw new Error('--restaurant 는 숫자, --from 은 YYYY-MM-DD');
  const { rows, tz } = await load(rid, from);
  if (!rows || !rows.length) throw new Error(`매장 ${rid} 에 시험 기록이 없습니다`);
  const rep = buildReport(rows);
  const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz || 'Asia/Kuala_Lumpur', day: '2-digit', month: 'short', year: 'numeric' });
  const header = {
    'Vendor:': arg('vendor', 'PurpleHere'), 'Test Date:': day(rep.first) === day(rep.last) ? day(rep.first) : `${day(rep.first)} - ${day(rep.last)}`,
    'TID Sandbox:': arg('tid-sandbox'), 'MID Sandbox:': arg('mid-sandbox'), 'TID Terminal:': rep.tid, 'MID Terminal:': rep.mid,
  };
  const template = arg('template');
  if (flag('json') || !template) console.log(JSON.stringify({ header, ...rep }, null, 1));
  if (template) {
    const out = arg('out', template.replace(/\.xlsx$/i, '') + '_filled.xlsx');
    if (path.resolve(out) === path.resolve(template)) throw new Error('원본 양식에 덮어쓸 수 없습니다');
    execFileSync('python3', ['-I', path.join(__dirname, 'ghl-uat-fill.py'), template, out], { input: JSON.stringify({ header, cases: rep.cases }), stdio: ['pipe', 'inherit', 'inherit'] });
    console.log(`만든 파일: ${out}`);
  }
  const show = (t, a) => console.log(`${t}: ${a.length ? a.join(' · ') : '없음'}`);
  show('안 한 케이스(빈 칸)', rep.missing); show('기대와 다른 케이스', rep.different); show('다시 한 케이스(마지막 것 사용)', rep.repeated);
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
