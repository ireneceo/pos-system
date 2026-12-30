/**
 * 합치기 직전 DB 백업 (2026-12-26 Irene «실행하기 직전 DB 백업») — 합치기가 건드리는 표 전부를 통째로 떠 둔다.
 * 실패하면 던진다 → 합치기를 시작하지 않는다. 주인만 읽는 파일(0600), 최근 20개만 남긴다.
 * 자리: SUPPLIER_MERGE_BACKUP_DIR 또는 백엔드 폴더 옆 backups/supplier-merge (웹으로 열리는 폴더가 아니다).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');

const TABLES = ['supplier_companies', 'supplier_products', 'supplier_product_categories', 'supplier_contracts', 'suppliers',
  'ingredient_seller_products', 'purchase_orders', 'purchase_order_items', 'purchase_order_returns', 'purchase_order_schedules',
  'invoices', 'cost_change_logs', 'po_approval_exemptions', 'inventory_batches', 'code_sequences'];
const KEEP = 20;

async function backupBeforeMerge() {
  const { sequelize } = require('../config/database');
  const c = sequelize.config;
  const dir = process.env.SUPPLIER_MERGE_BACKUP_DIR || path.join(__dirname, '..', '..', 'backups', 'supplier-merge');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `supplier-merge-${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}.sql.gz`);
  const part = `${file}.part`;
  // 비밀번호는 명령줄이 아니라 환경값으로 — 프로세스 목록에 보이지 않게
  const p = spawn('mysqldump', ['-h', c.host || 'localhost', '-P', String(c.port || 3306), '-u', c.username, '--single-transaction', '--quick', '--lock-tables=false', '--no-tablespaces', c.database, ...TABLES],
    { env: { ...process.env, MYSQL_PWD: c.password }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; let tail = '';
  p.stderr.on('data', d => { err = (err + d).slice(-500); });
  p.stdout.on('data', d => { tail = (tail + d.toString('latin1')).slice(-200); });
  const exit = new Promise((resolve, reject) => { p.on('error', reject); p.on('close', resolve); });
  try {
    const [code] = await Promise.all([exit, pipeline(p.stdout, zlib.createGzip(), fs.createWriteStream(part, { mode: 0o600 }))]);
    if (code !== 0 || !/Dump completed/.test(tail)) throw new Error(`mysqldump exit ${code}: ${err}`);
    fs.renameSync(part, file);
  } catch (e) {
    fs.rmSync(part, { force: true });
    throw e;
  }
  const old = fs.readdirSync(dir).filter(f => /^supplier-merge-.*\.sql\.gz$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return { file: path.basename(file), bytes: fs.statSync(file).size };
}
module.exports = { backupBeforeMerge, TABLES };
