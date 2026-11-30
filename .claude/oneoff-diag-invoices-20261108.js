// 읽기 전용 — 운영 인보이스 목록·삭제·K-DINE 할인 진단 (2026-11-08 작업방 ea9976b2). 쓰기 0.
// 실행: 운영 /var/www/production-backend 에서 node /tmp/diag-inv.js
process.chdir('/var/www/production-backend');
require('/var/www/production-backend/node_modules/dotenv').config({ path: '/var/www/production-backend/.env' });
const { sequelize } = require('/var/www/production-backend/config/database');
const jwt = require('/var/www/production-backend/node_modules/jsonwebtoken');
const http = require('http');
const Q = async (sql) => (await sequelize.query(sql))[0];
const get = (path, token) => new Promise((res) => {
  const t0 = Date.now();
  const req = http.get({ host: '127.0.0.1', port: process.env.PORT || 3002, path, headers: { Authorization: 'Bearer ' + token }, timeout: 120000 }, (r) => {
    let n = 0; let head = '';
    r.on('data', (c) => { n += c.length; if (head.length < 300) head += c.toString().slice(0, 300); });
    r.on('end', () => res({ status: r.statusCode, bytes: n, ms: Date.now() - t0, head: head.slice(0, 200) }));
  });
  req.on('timeout', () => { req.destroy(); res({ status: 'TIMEOUT', ms: Date.now() - t0 }); });
  req.on('error', (e) => res({ status: 'ERR ' + e.message, ms: Date.now() - t0 }));
});
(async () => {
  console.log('== 1. 회사 로고 크기(바이트)');
  console.table(await Q(`SELECT id, LENGTH(company_logo) company_logo, LEFT(company_logo,30) cl, LENGTH(logo) logo, LENGTH(brand_logo) brand_logo FROM company_settings`));
  console.log('== 2. 관리자 발행 인보이스 수');
  console.table(await Q(`SELECT COUNT(*) total, SUM(status='paid') paid, SUM(status IN ('draft','pending_payment','overdue')) open_ FROM invoices WHERE issuer_type='system_admin'`));
  console.log('== 3. 관리자 목록 API 실제 호출(GET 읽기만)');
  const [sa] = await Q(`SELECT id FROM users WHERE role='System Admin' AND is_active=1 ORDER BY id LIMIT 1`);
  const tk = jwt.sign({ userId: sa.id }, process.env.JWT_SECRET, { expiresIn: '5m' });
  console.log(await get('/api/invoices', tk));
  console.log('== 4. invoices 를 가리키는 외래키(삭제를 막을 수 있음)');
  console.table(await Q(`SELECT k.TABLE_NAME, k.COLUMN_NAME, rc.DELETE_RULE FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS rc ON rc.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND rc.CONSTRAINT_SCHEMA=k.TABLE_SCHEMA WHERE k.REFERENCED_TABLE_NAME='invoices' AND k.TABLE_SCHEMA=DATABASE()`));
  console.log('== 5. 최근 오류 기록(인보이스)');
  try {
    const fs = require('fs'); const os = require('os');
    for (const f of ['production-backend-error.log', 'production-backend-out.log']) {
      const p = os.homedir() + '/.pm2/logs/' + f; if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n').slice(-20000).filter(l => /Error fetching all invoices|Error deleting invoice|Error updating invoice|Auto-Invoice Sync\] Error/.test(l));
      console.log(f, lines.length, 'lines'); lines.slice(-8).forEach(l => console.log('  ' + l.slice(0, 300)));
    }
  } catch (e) { console.log('log read fail', e.message); }
  console.log('== 6. K-DINE 쪽 구독·할인');
  console.table(await Q(`SELECT u.id, u.role, LEFT(COALESCE(u.company_name,u.full_name),30) name, u.plan_type, u.plan_amount, u.subscription_status, u.discount_type, u.discount_value FROM users u WHERE u.role IN ('Brand General','Foodcourt General','Restaurant Owner') AND (u.company_name LIKE '%DINE%' OR u.full_name LIKE '%DINE%' OR u.email LIKE '%kdine%' OR u.id IN (SELECT owner_id FROM brands WHERE name LIKE '%DINE%'))`));
  console.table(await Q(`SELECT r.id, LEFT(r.name,30) name, r.plan_type, r.plan_amount, r.status, r.discount_type, r.discount_value FROM restaurants r WHERE r.name LIKE '%DINE%' OR r.brand_id IN (SELECT id FROM brands WHERE name LIKE '%DINE%')`));
  console.log('== 7. 열린 구독 인보이스(K-DINE 관련)와 줄 종류');
  console.table(await Q(`SELECT i.id, i.invoice_number, i.status, i.payer_type, i.payer_id, i.restaurant_id, i.subtotal, i.discount_type, i.discount_value, i.total_amount, i.is_modified, GROUP_CONCAT(it.item_type) types FROM invoices i LEFT JOIN invoice_items it ON it.invoice_id=i.id WHERE i.issuer_type='system_admin' AND i.invoice_category='subscription' AND i.status IN ('draft','pending_payment','overdue') AND (i.restaurant_id IN (SELECT id FROM restaurants WHERE name LIKE '%DINE%' OR brand_id IN (SELECT id FROM brands WHERE name LIKE '%DINE%')) OR i.payer_id IN (SELECT owner_id FROM brands WHERE name LIKE '%DINE%')) GROUP BY i.id ORDER BY i.id DESC LIMIT 40`));
  console.log('== 8. «수정» 저장으로 service 가 된 구독 줄 (배포 때 자동 되돌림 대상)');
  console.table(await Q(`SELECT i.id, i.invoice_number, i.status FROM invoices i JOIN invoice_items it ON it.invoice_id=i.id WHERE i.invoice_category='subscription' AND i.is_modified=1 AND it.item_type='service' AND (SELECT COUNT(*) FROM invoice_items a WHERE a.invoice_id=i.id)=1`));
  process.exit(0);
})().catch((e) => { console.error('DIAG FAIL', e.message); process.exit(1); });
