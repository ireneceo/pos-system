#!/usr/bin/env node
/**
 * 증빙 자료 화면 시험 자료 — 개발서버 데모 매장 38 전용 · 멱등 (2026-12-06)
 * 설계 .claude/fable-design-20261206-evidence-export.md §10-1 (a~k)
 *
 *   node scripts/seed-evidence-demo.js          # 만들기(이전 것 지우고 다시)
 *   node scripts/seed-evidence-demo.js --remove # 지우기
 *
 * 발주번호 앞머리 CHK-EVD- · 메모 «chk-evidence» · 파일 /uploads/attachments/2026-11/chk-evd-*
 * 운영에서는 돌지 않는다(NODE_ENV=production 거부).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');

if (process.env.NODE_ENV === 'production') { console.error('refused: production'); process.exit(1); }

const STORE = 38;
const SELLER = 4019;          // Fresh Farms KL (외부 공급업체 · 데모 38 이 쓰던 것)
const USER = 23;              // demo-restaurant
const DIR = '/var/www/uploads/attachments/2026-11';
const URL = '/uploads/attachments/2026-11';

// MYT 시각 → UTC 'YYYY-MM-DD HH:MM:SS'
const myt = (s) => new Date(new Date(s + '+08:00').getTime()).toISOString().slice(0, 19).replace('T', ' ');

async function remove() {
  const rows = await sequelize.query(`SELECT id FROM purchase_orders WHERE po_number LIKE 'CHK-EVD-%'`, { type: QueryTypes.SELECT });
  if (rows.length) await sequelize.query(`DELETE FROM purchase_orders WHERE po_number LIKE 'CHK-EVD-%'`);
  for (const f of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) if (f.startsWith('chk-evd-')) fs.unlinkSync(path.join(DIR, f));
  return rows.length;
}

function writeFiles() {
  fs.mkdirSync(DIR, { recursive: true });
  const srcDir = '/var/www/uploads/products';
  const jpg = fs.readdirSync(srcDir).find(f => f.endsWith('.jpg'));
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  const out = {};
  for (const k of ['a', 'b2', 'd', 'g', 'i1', 'i2', 'k0', 'k1', 'k2']) {
    fs.copyFileSync(path.join(srcDir, jpg), path.join(DIR, `chk-evd-${k}.jpg`)); out[k] = `${URL}/chk-evd-${k}.jpg`;
  }
  for (const k of ['b', 'e', 'f']) { fs.writeFileSync(path.join(DIR, `chk-evd-${k}.pdf`), pdf); out[k] = `${URL}/chk-evd-${k}.pdf`; }
  out.h = `${URL}/chk-evd-h-missing.jpg`; // 디스크에 없음(h)
  return out;
}

async function main() {
  const removed = await remove();
  if (process.argv.includes('--remove')) { console.log(`removed ${removed}`); process.exit(0); }
  const F = writeFiles();
  const base = { entity_type: 'restaurant', entity_id: STORE, seller_type: 'supplier', seller_entity_id: SELLER, status: 'received', created_by_user_id: USER, currency: 'MYR', notes: 'chk-evidence' };
  const rows = [
    // 영수증
    { n: 'A', total: 120.50, pay: 'paid', m: 'cash', paid: '2026-11-03T12:00:00', r: F.a },
    { n: 'B', total: 99.50, pay: 'paid', m: 'personal', paid: '2026-11-03T15:20:00', r: F.b },
    { n: 'B2', total: 45.00, pay: 'paid', m: 'personal', paid: '2026-11-10T10:00:00', reimb: '2026-11-20T10:00:00', r: F.b2 },
    { n: 'C', total: 42.00, pay: 'paid', m: 'cash', paid: '2026-11-05T09:00:00' },                         // 영수증 없음
    { n: 'D', total: 60.00, pay: 'refunded', m: 'cash', paid: '2026-11-07T11:00:00', r: F.d },             // 환불
    { n: 'G1', total: 30.00, pay: 'paid', m: 'cash', paid: '2026-11-12T13:00:00', r: F.g },                // 같은 파일
    { n: 'G2', total: 25.00, pay: 'paid', m: 'cash', paid: '2026-11-12T13:05:00', r: F.g },
    { n: 'H', total: 77.00, pay: 'paid', m: 'bank_transfer', paid: '2026-11-14T10:00:00', r: F.h },        // 파일 없음
    { n: 'I1', total: 88.00, pay: 'paid', m: 'cash', paid: '2026-11-30T23:30:00', r: F.i1 },               // 달 마지막 밤
    { n: 'I2', total: 66.00, pay: 'paid', m: 'cash', paid: '2026-12-01T00:10:00', r: F.i2 },               // 다음 달 첫 새벽
    { n: 'K0', total: 0, pay: 'paid', m: 'cash', paid: '2026-11-20T10:00:00', r: F.k0 },                   // 0원
    { n: 'K1', total: 50.00, pay: 'paid', m: 'card', paid: '2026-11-21T10:00:00', r: F.k1 },
    { n: 'K2', total: 50.00, pay: 'paid', m: 'card', paid: '2026-11-21T10:30:00', r: F.k2 },
    // 인보이스
    { n: 'E', total: 436.60, pay: 'unpaid', inv: F.e, invDate: '2026-11-13', invTotal: 355.00, returned: 20.00, reconciled: '2026-11-14T10:00:00', invNo: 'INV-7781' },
    { n: 'F', total: 210.00, pay: 'paid', m: 'bank_transfer', paid: '2026-11-11T10:00:00', inv: F.f, received: '2026-11-10T01:00:00' },
  ];
  for (const r of rows) {
    await sequelize.query(
      `INSERT INTO purchase_orders (po_number, entity_type, entity_id, seller_type, seller_entity_id, status, created_by_user_id, currency, notes,
         subtotal, tax_amount, delivery_fee, total_amount, payment_status, payment_method, paid_at, paid_by_user_id,
         reimbursed_at, reimbursed_by_user_id, reimbursement_method,
         receipt_url, receipt_filename, receipt_uploaded_at, receipt_uploaded_by_user_id,
         external_invoice_url, external_invoice_filename, external_invoice_uploaded_at, external_invoice_uploaded_by_user_id,
         invoice_date, invoice_total, returned_amount, invoice_reconciled_at, invoice_number, received_at,
         delivery_fee_waived, delivery_method, created_at, updated_at)
       VALUES (:po, :entity_type, :entity_id, :seller_type, :seller_entity_id, :status, :created_by_user_id, :currency, :notes,
         :total, 0, 0, :total, :pay, :m, :paid, :uid,
         :reimb, :reimbBy, :reimbM,
         :r, :rName, :rAt, :rBy,
         :inv, :invName, :invAt, :invBy,
         :invDate, :invTotal, :returned, :reconciled, :invNo, :received,
         0, 'delivery', NOW(), NOW())`,
      { replacements: {
        ...base, po: `CHK-EVD-${r.n}`, total: r.total, pay: r.pay, m: r.m || null,
        paid: r.paid ? myt(r.paid) : null, uid: r.paid ? USER : null,
        reimb: r.reimb ? myt(r.reimb) : null, reimbBy: r.reimb ? USER : null, reimbM: r.reimb ? 'bank_transfer' : null,
        r: r.r || null, rName: r.r ? `receipt-${r.n}.jpg` : null, rAt: r.r ? myt(r.paid) : null, rBy: r.r ? USER : null,
        inv: r.inv || null, invName: r.inv ? `invoice-${r.n}.pdf` : null, invAt: r.inv ? myt('2026-11-15T10:00:00') : null, invBy: r.inv ? USER : null,
        invDate: r.invDate || null, invTotal: r.invTotal == null ? null : r.invTotal, returned: r.returned || 0,
        reconciled: r.reconciled ? myt(r.reconciled) : null, invNo: r.invNo || null, received: r.received ? myt(r.received) : null,
      } });
  }
  console.log(`seeded ${rows.length} (removed ${removed} old)`);
  process.exit(0);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
