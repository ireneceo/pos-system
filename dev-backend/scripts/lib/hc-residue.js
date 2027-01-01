'use strict';
/**
 * 끊긴 health-check 가 남긴 시험 데이터·시험 설정 치우기 (2026-12-27 Fable 설계 §4
 *   · .claude/fable-design-20261227-deploy-gate-isolation.md)
 *
 * 왜: 검사가 중간에 죽으면(강제 종료·메모리·세션 종료) 시험용 재료·상품·발주와 바꿔 둔 데모 설정이 그대로 남아
 *   인스펙션(R-SC-011)과 다음 검사를 막았다. 죽는 순간에는 치울 수 없으니 «다음 시작» 이 치운다.
 *
 * 규칙
 *   · 살아 있는 다른 검사가 만든 것은 지우지 않는다 — 그 검사가 시작한 시각보다 먼저 생긴 것만.
 *   · 표지가 붙고 데모·시험 범위 안인 것만 지운다. 범위 밖이면 지우지 않고 «막힘» 으로 알린다.
 *   · 개발 DB(purple_dev_db · NODE_ENV≠production)에서만 돈다.
 *   · 지운 것·되돌린 것은 표·칸 이름과 건수로 찍는다(값은 찍지 않는다 — 설정에 비밀값이 있다).
 *
 * 손으로: node scripts/lib/hc-residue.js [--dry-run]   (정리 + 검출)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEV_DB = 'purple_dev_db';
const HC_LOCK = path.join(os.tmpdir(), 'purplehere-health-check.lock');
const SNAP_DIR = path.join(os.homedir(), '.cache', 'purplehere-hc');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 1. 살아 있는 검사 ──────────────────────────────────────────────────────────
//   등록 파일이 아니라 프로세스 표로 본다 — 옛 판·사본·작업 폴더 어느 것으로 띄웠든 잡힌다.
const readProc = (pid, f) => { try { return fs.readFileSync(`/proc/${pid}/${f}`, 'utf8'); } catch { return ''; } };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function procStartTicks(pid) {
  const st = readProc(pid, 'stat');
  return st ? Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[19]) : 0;
}
function procStartMs(pid) {
  const ticks = procStartTicks(pid);
  const up = Number(readProc('', 'uptime').split(' ')[0] || fs.readFileSync('/proc/uptime', 'utf8').split(' ')[0]);
  return ticks ? Date.now() - (up - ticks / 100) * 1000 : 0;
}
function lockHolder() {
  let pid = 0;
  try { pid = Number(fs.readFileSync(HC_LOCK, 'utf8')); } catch { return 0; }
  return pid && pidAlive(pid) ? pid : 0;
}
/** 지금 시험을 돌리고 있는 다른 health-check 들. 차례를 기다리는 전체 검사는 아직 아무것도 안 만들었으므로 뺀다. */
function liveChecks() {
  const holder = lockHolder();
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d) || Number(d) === process.pid) continue;
    const argv = readProc(d, 'cmdline').split('\0').filter(Boolean);
    if (!argv.length || !/^node/.test(path.basename(argv[0]))) continue;
    if (!argv.slice(1).some((a) => /(^|\/)health-check\.js$/.test(a))) continue;
    const pid = Number(d);
    const full = !argv.some((a) => /^--(category|grep)=/.test(a));
    if (full && holder && holder !== pid) {
      const held = readProc(pid, 'environ').split('\0').find((x) => x.startsWith('HC_LOCK_HELD_BY='));
      if (!held || Number(held.split('=')[1]) !== holder) continue;   // 줄 서서 기다리는 중
    }
    const startedAt = procStartMs(pid);
    if (startedAt) out.push({ pid, startedAt });
  }
  return out;
}
const utc = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
/** 이 시각까지 만들어진 표지 행은 주인이 없다. */
function cutoff() {
  const now = Date.now();
  const live = liveChecks();
  return { live, before: utc(live.length ? Math.min(...live.map((l) => l.startedAt)) - 5000 : now + 1000) };
}

// ── 2. 표지와 지우는 순서 ───────────────────────────────────────────────────────
const MARK = '^(CN-)*(ZZ-?HC|__HC_|\\[hc\\] )';           // 어느 칸에 있든 시험 표지
const LOG_TABLES = ['activity_logs', 'system_logs', 'scheduler_runs', 'import_history', 'push_logs', 'cost_change_logs', 'webhook_events'];   // 지난 일 기록 — 데이터가 아님

/**
 * 표마다: weak = 그 칸에서만 시험 표지로 보는 짧은 말 · more = 표지 없이 딸려 오는 본 줄 찾기
 *   deps = 먼저 지울 딸린 줄 [표, 조건] · unlink = 지우지 않고 연결만 끊을 줄 [표, 칸, 조건]
 * 순서 = 위에서 아래(발주 → 청구서 → … → 계정 → 매장).
 */
const ROOTS = [
  { t: 'purchase_orders', weak: { po_number: '^HC-' },
    more: [
      `SELECT purchase_order_id id FROM purchase_order_items WHERE REGEXP_LIKE(description, :mark, 'i')`,
      `SELECT i.purchase_order_id id FROM purchase_order_items i JOIN ingredients g ON g.id = i.ingredient_id WHERE REGEXP_LIKE(g.name, :mark, 'i')`,
      `SELECT i.purchase_order_id id FROM purchase_order_items i JOIN product_ingredients g ON g.id = i.product_ingredient_id WHERE REGEXP_LIKE(g.name, :mark, 'i')`,
      `SELECT p.id FROM purchase_orders p JOIN supplier_companies s ON p.seller_type = 'supplier' AND s.id = p.seller_entity_id WHERE REGEXP_LIKE(s.name, :mark, 'i')`,
      `SELECT p.id FROM purchase_orders p JOIN users u ON u.id = p.created_by_user_id WHERE REGEXP_LIKE(u.email, :mark, 'i')`,
    ],
    grow: 'SELECT id FROM purchase_orders WHERE split_root_po_id IN (?)',
    deps: [
      ['invoice_items', 'invoice_id IN (SELECT trade_invoice_id FROM purchase_orders WHERE id IN (?))'],
      ['invoice_items', "invoice_id IN (SELECT i.id FROM invoices i JOIN purchase_orders p ON i.invoice_number LIKE CONCAT('CN-', p.po_number, '%') COLLATE utf8mb4_unicode_ci WHERE p.id IN (?))"],
      ['invoices', 'id IN (SELECT trade_invoice_id FROM purchase_orders WHERE id IN (?))'],
      ['invoices', "id IN (SELECT x.id FROM (SELECT i.id FROM invoices i JOIN purchase_orders p ON i.invoice_number LIKE CONCAT('CN-', p.po_number, '%') COLLATE utf8mb4_unicode_ci WHERE p.id IN (?)) x)"],
      ...['purchase_order_items', 'purchase_order_returns', 'purchase_order_refunds', 'inventory_transactions', 'cash_movements', 'inventory_batches', 'cost_change_logs', 'carrier_webhook_events']
        .map((t) => [t, 'purchase_order_id IN (?)']),
    ] },
  { t: 'invoices', weak: { invoice_number: '^(CN-)*HC-', notes: '^health-check' },
    more: [`SELECT invoice_id id FROM invoice_items WHERE REGEXP_LIKE(description, :mark, 'i')`],
    unlink: [['purchase_orders', 'trade_invoice_id', 'trade_invoice_id IN (?)'], ['invoices', 'parent_soa_invoice_id', 'parent_soa_invoice_id IN (?)']],
    deps: [['invoice_items', 'invoice_id IN (?)'], ['referral_commissions', 'invoice_id IN (?)'], ['hardware_quotes', 'invoice_id IN (?)'], ['hardware_quotes', 'subscription_invoice_id IN (?)']] },
  { t: 'orders', weak: { notes: '^(health-check|hc )', table_number: '^HC-', customer_name: '^hc[ -]' },
    deps: ['order_actions', 'order_payments', 'print_events', 'processed_ops', 'inventory_transactions', 'stock_shortfalls', 'terminal_transactions', 'point_transactions'].map((t) => [t, 'order_id IN (?)']) },
  { t: 'reservations', weak: { guest_name: '^HC-' } },
  { t: 'purchase_order_schedules', unlink: [['purchase_orders', 'schedule_id', 'schedule_id IN (?)']], deps: [['purchase_order_schedule_runs', 'schedule_id IN (?)']] },
  { t: 'po_approval_exemptions' },
  { t: 'stock_takes', deps: [['stock_take_items', 'stock_take_id IN (?)']] },
  { t: 'cash_movements' },
  { t: 'cashier_shifts', deps: [['cash_movements', 'shift_id IN (?)']] },
  { t: 'store_day_plans', deps: [['store_task_checks', 'task_id IN (SELECT id FROM store_tasks WHERE plan_row_id IN (SELECT id FROM store_day_plan_rows WHERE plan_id IN (?)))'], ['store_tasks', 'plan_row_id IN (SELECT id FROM store_day_plan_rows WHERE plan_id IN (?))'], ['store_day_plan_rows', 'plan_id IN (?)']] },
  { t: 'store_tasks', deps: [['store_task_checks', 'task_id IN (?)']] },
  { t: 'store_holidays' },
  { t: 'staff_shift_overrides', weak: { note: '^hc(-support)?$' } },
  { t: 'attendance_records', weak: { note: '^hc-support$' } },
  { t: 'work_manuals' },
  { t: 'notices', deps: [['notice_recipients', 'notice_id IN (?)']] },
  { t: 'operation_tickets' },
  { t: 'support_tickets', weak: { ticketNumber: '^SUPP-HC-' } },
  { t: 'hardware_quotes' },
  { t: 'coupons' },
  { t: 'contracts', deps: ['contract_documents', 'contract_history', 'contract_notes', 'contract_tasks', 'contract_plans'].map((t) => [t, 'contract_id IN (?)']) },
  { t: 'kiosk_devices', weak: { name: '^hc[ -]' } },
  { t: 'menu_reference_photos' },
  { t: 'products', deps: [['menu_reference_photos', 'product_id IN (?)'], ['ingredient_seller_products', 'product_id IN (?)'], ['inventory_transactions', 'product_id IN (?)'], ['stock_shortfalls', 'product_id IN (?)'], ['product_recommendations', 'product_id IN (?)']] },
  { t: 'ingredients',
    unlink: [['products', 'ingredient_id', 'ingredient_id IN (?)']],
    deps: ['stock_take_items', 'stock_alerts', 'recipe_ingredients', 'option_ingredients', 'ingredient_costs', 'restaurant_ingredient_costs', 'restaurant_ingredient_stocks', 'purchase_order_returns', 'inventory_transactions', 'stock_shortfalls', 'inventory_batches', 'ingredient_seller_products'].map((t) => [t, 'ingredient_id IN (?)']) },
  { t: 'brand_menus', deps: [['brand_menu_restaurants', 'brand_menu_id IN (?)'], ['brand_menu_option_group_links', 'brand_menu_id IN (?)']] },
  { t: 'brand_menu_categories' },
  { t: 'brand_products',
    unlink: [['ingredients', 'brand_product_id', 'brand_product_id IN (?)'], ['purchase_order_items', 'brand_product_id', 'brand_product_id IN (?)']],
    deps: [['brand_product_brands', 'product_id IN (?)'], ['brand_product_restaurants', 'product_id IN (?)'], ['brand_product_option_group_products', 'product_id IN (?)'], ['inventory_transactions', 'brand_product_id IN (?)'],
      ['ingredient_seller_products', "seller_type = 'brand' AND seller_product_id IN (?)"], ['ingredient_seller_products', 'brand_product_id IN (?)']] },
  { t: 'foodcourt_products', deps: [['foodcourt_product_restaurants', 'product_id IN (?)'], ['foodcourt_product_option_group_products', 'product_id IN (?)'], ['ingredient_seller_products', "seller_type = 'foodcourt' AND seller_product_id IN (?)"]] },
  { t: 'product_ingredients',
    unlink: [['brand_products', 'product_ingredient_id', 'product_ingredient_id IN (?)'], ['purchase_order_items', 'product_ingredient_id', 'product_ingredient_id IN (?)']],
    deps: [['product_recipe_ingredients', 'ingredient_id IN (?)'], ['brand_product_option_ingredients', 'ingredient_id IN (?)'], ['inventory_transactions', 'product_ingredient_id IN (?)'], ['ingredient_seller_products', 'product_ingredient_id IN (?)'], ['stock_take_items', 'product_ingredient_id IN (?)'], ['purchase_order_returns', 'product_ingredient_id IN (?)']] },
  { t: 'supplier_products', deps: [['supplier_product_buyers', 'supplier_product_id IN (?)'], ['supplier_inventory_transactions', 'supplier_product_id IN (?)'], ['supplier_product_option_group_products', 'product_id IN (?)'], ['ingredient_seller_products', "seller_type = 'supplier' AND seller_product_id IN (?)"]] },
  { t: 'suppliers' },
  { t: 'supplier_companies',
    deps: [['ingredient_seller_products', "seller_type = 'supplier' AND seller_entity_id IN (?)"], ['supplier_product_buyers', 'supplier_product_id IN (SELECT id FROM supplier_products WHERE supplier_company_id IN (?))'],
      ...['supplier_products', 'supplier_contracts', 'supplier_product_categories', 'supplier_product_option_groups', 'supplier_customers', 'supplier_inventory_transactions', 'suppliers'].map((t) => [t, 'supplier_company_id IN (?)'])] },
  { t: 'recipes',
    unlink: [['products', 'recipe_id', 'recipe_id IN (?)'], ['brand_products', 'recipe_id', 'recipe_id IN (?)']],
    deps: [['recipe_costs', 'recipe_id IN (?)'], ['recipe_ingredients', 'recipe_id IN (?)']] },
  { t: 'product_recipes', unlink: [['products', 'product_recipe_id', 'product_recipe_id IN (?)'], ['brand_products', 'product_recipe_id', 'product_recipe_id IN (?)']], deps: [['product_recipe_ingredients', 'recipe_id IN (?)']] },
  { t: 'supplier_product_options' }, { t: 'supplier_product_option_groups', deps: [['supplier_product_options', 'option_group_id IN (?)'], ['supplier_product_option_group_products', 'option_group_id IN (?)']] },
  { t: 'brand_product_options' }, { t: 'brand_product_option_groups', deps: [['brand_product_options', 'option_group_id IN (?)'], ['brand_product_option_group_products', 'option_group_id IN (?)']] },
  { t: 'options', deps: [['option_ingredients', 'option_id IN (?)']] }, { t: 'option_groups', deps: [['options', 'option_group_id IN (?)']] },
  { t: 'categories' }, { t: 'ingredient_categories' }, { t: 'recipe_categories' }, { t: 'product_recipe_categories' }, { t: 'supplier_categories' },
  { t: 'brand_product_categories' }, { t: 'product_ingredient_categories' }, { t: 'supplier_product_categories' },
  { t: 'customers', weak: { email: '^hc-(guest|member)-' }, unlink: [['orders', 'customer_id', 'customer_id IN (?)']],
    deps: ['restaurant_customers', 'point_transactions', 'reservations'].map((t) => [t, 'customer_id IN (?)']) },
  { t: 'users', weak: { email: '^hc(-|psd)', username: '^hc(_|-|psd)' },
    deps: [['restaurant_managers', 'manager_id IN (?)'], ['order_actions', 'performed_by_id IN (?)'],
      ...['user_contexts', 'user_context_requests', 'brand_manager_brands', 'attendance_correction_requests', 'attendance_late_notices', 'attendance_records', 'leave_requests', 'leave_entitlements', 'staff_pay_settings', 'staff_shift_overrides', 'staff_work_profiles', 'payroll_items', 'payroll_lines', 'push_subscriptions', 'push_logs', 'notice_recipients', 'comment_reads', 'manager_subscriptions', 'store_task_checks', 'activity_logs', 'referral_wallets']
        .map((t) => [t, 'user_id IN (?)'])] },
  { t: 'restaurants', weak: { name: '^hc-' }, unlink: [['users', 'restaurant_id', 'restaurant_id IN (?)']],
    deps: [['user_contexts', "entity_type = 'restaurant' AND entity_id IN (?)"], ['user_context_requests', "entity_type = 'restaurant' AND entity_id IN (?)"], ['activity_logs', 'restaurant_id IN (?)'], ['restaurant_managers', 'restaurant_id IN (?)'], ['stock_shortfalls', 'restaurant_id IN (?)']] },
  { t: 'brands' }, { t: 'foodcourts' },
];

// ── 3. DB 연결 (health-check 의 연결과 따로 — 종료 신호 때 그쪽 연결은 먼저 닫힐 수 있다) ─────────
async function open() {
  if (process.env.NODE_ENV === 'production' || process.env.DB_NAME !== DEV_DB) return null;
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: DEV_DB,
    allowPublicKeyRetrieval: true, timezone: '+00:00', dateStrings: true, namedPlaceholders: false,
    typeCast: (f, next) => (f.type === 'JSON' ? f.string('utf8') : next()),
  });
  await conn.query("SET time_zone = '+00:00'");
  const [cols] = await conn.query("SELECT c.table_name t, c.column_name c, c.data_type d FROM information_schema.columns c JOIN information_schema.tables x USING (table_schema, table_name) WHERE c.table_schema = DATABASE() AND x.table_type = 'BASE TABLE' ORDER BY c.ordinal_position");
  const schema = new Map();
  for (const r of cols) { if (!schema.has(r.t)) schema.set(r.t, new Map()); schema.get(r.t).set(r.c, r.d); }
  return { conn, schema, q: async (sql, p) => (await conn.query(sql, p))[0], close: () => conn.end().catch(() => {}) };
}
const TEXT = ['varchar', 'char', 'text', 'tinytext', 'mediumtext', 'longtext'];
const createdCol = (cols) => (cols.has('created_at') ? 'created_at' : cols.has('createdAt') ? 'createdAt' : null);
const textCols = (cols) => [...cols].filter(([, d]) => TEXT.includes(d)).map(([c]) => c);

// ── 4. 데모·시험 범위 ───────────────────────────────────────────────────────────
async function loadScope(db) {
  const set = async (sql) => new Set((await db.q(sql, [MARK])).map((r) => Number(r.id)));
  const u = await set("SELECT id FROM users WHERE is_demo = 1 OR is_test = 1 OR REGEXP_LIKE(email, ?, 'i')");
  const r = await set("SELECT id FROM restaurants WHERE is_demo = 1 OR is_test = 1 OR REGEXP_LIKE(name, ?, 'i')");
  const b = await set("SELECT id FROM brands WHERE is_demo = 1 OR is_test = 1 OR REGEXP_LIKE(name, ?, 'i')");
  const f = await set("SELECT id FROM foodcourts WHERE is_demo = 1 OR is_test = 1 OR REGEXP_LIKE(name, ?, 'i')");
  const scope = { user: u, restaurant: r, brand: b, foodcourt: f, supplier: new Set() };
  for (const s of await db.q('SELECT id, name, is_demo, is_test, owner_id, registered_by_entity_type et, registered_by_entity_id ei FROM supplier_companies')) {
    if (s.is_demo || s.is_test || new RegExp(MARK, 'i').test(s.name || '') || u.has(Number(s.owner_id)) || (scope[s.et] && scope[s.et].has(Number(s.ei)))) scope.supplier.add(Number(s.id));
  }
  return scope;
}
const SCOPE_COLS = { restaurant_id: 'restaurant', restaurantId: 'restaurant', brand_id: 'brand', foodcourt_id: 'foodcourt', supplier_company_id: 'supplier', owner_user_id: 'user' };
const SCOPE_PAIRS = [['entity_type', 'entity_id'], ['registered_by_entity_type', 'registered_by_entity_id'], ['payer_type', 'payer_id']];
/** 가리키는 매장·브랜드·업체·소유자가 하나라도 데모·시험 밖이면 false. 아무도 안 가리키면(손님·임시 계정) 표지만으로 충분하다. */
function inScope(table, row, scope) {
  if (['users', 'customers', 'restaurants', 'brands', 'foodcourts'].includes(table)) return true;   // 표지가 곧 그 계정·매장 자체의 이름이다
  for (const [c, kind] of Object.entries(SCOPE_COLS)) if (row[c] != null && !scope[kind].has(Number(row[c]))) return false;
  for (const [tc, ic] of SCOPE_PAIRS) {
    const kind = row[tc]; if (!kind || row[ic] == null || !scope[kind]) continue;
    if (!scope[kind].has(Number(row[ic]))) return false;
  }
  return true;
}

// ── 5. 표지 행 정리 ─────────────────────────────────────────────────────────────
/** 표 하나에서 «주인 없는» 표지 행 → { ids, outside } */
async function findRoots(db, root, scope, before) {
  const cols = db.schema.get(root.t);
  if (!cols) return { ids: [], outside: [] };
  const created = createdCol(cols);
  const p = []; const or = [];
  for (const c of textCols(cols)) { or.push(`REGEXP_LIKE(\`${c}\`, ?, 'i')`); p.push(MARK); }
  for (const [c, re] of Object.entries(root.weak || {})) { if (!cols.has(c)) throw new Error(`${root.t}.${c} 칸이 없음 — hc-residue.js 목록 확인`); or.push(`REGEXP_LIKE(\`${c}\`, ?, 'i')`); p.push(re); }
  const extra = new Set();
  for (const sql of root.more || []) for (const r of await db.q(sql.replace(/:mark/g, '?'), [MARK])) extra.add(Number(r.id));
  if (extra.size) { or.push('id IN (?)'); p.push([...extra]); }
  if (!or.length) return { ids: [], outside: [] };
  const pick = async (cond, params) => db.q(`SELECT * FROM \`${root.t}\` WHERE (${cond})${created ? ` AND \`${created}\` <= ?` : ''}`, created ? [...params, before] : params);
  const rows = await pick(or.join(' OR '), p);
  if (root.grow && rows.length) {
    const have = new Set(rows.map((r) => r.id));
    const kids = (await db.q(root.grow, [[...have]])).map((r) => r.id).filter((id) => !have.has(id));
    if (kids.length) rows.push(...await pick('id IN (?)', [kids]));
  }
  const ids = []; const outside = [];
  for (const r of rows) (inScope(root.t, r, scope) ? ids : outside).push(r.id);
  return { ids, outside };
}

async function cleanMarked(db, { dryRun = false } = {}) {
  const { live, before } = cutoff();
  const scope = await loadScope(db);
  const removed = {}; const outside = {}; const failed = {};
  for (const root of ROOTS) {
    const found = await findRoots(db, root, scope, before);
    if (found.outside.length) outside[root.t] = found.outside;
    if (!found.ids.length) continue;
    if (dryRun) { removed[root.t] = found.ids.length; continue; }
    const wipe = async (ids) => {
      await db.conn.beginTransaction();
      try {
        for (const [t, col, where] of root.unlink || []) if (db.schema.get(t)?.has(col)) await db.q(`UPDATE \`${t}\` SET \`${col}\` = NULL WHERE ${where}`, [ids]);
        for (const [t, where] of root.deps || []) if (db.schema.has(t)) await db.q(`DELETE FROM \`${t}\` WHERE ${where}`, [ids]);
        const r = await db.q(`DELETE FROM \`${root.t}\` WHERE id IN (?)`, [ids]);
        await db.conn.commit();
        removed[root.t] = (removed[root.t] || 0) + r.affectedRows;
      } catch (e) { await db.conn.rollback(); throw e; }
    };
    // 한 줄이 막혀도 나머지는 지운다. 막힌 줄은 이유와 함께 알린다.
    try { await wipe(found.ids); }
    catch { for (const id of found.ids) { try { await wipe([id]); } catch (e) { (failed[root.t] = failed[root.t] || []).push(`${id}: ${e.message.slice(0, 160)}`); } } }
  }
  return { removed, outside, failed, live };
}

// ── 6. 잔재 검출기 — 목록과 별개. 모든 표의 글자 칸을 본다(목록이 빠뜨린 표를 잡는다) ────────────────
async function detect(db) {
  const { live, before } = cutoff();
  const left = [];
  for (const [t, cols] of db.schema) {
    if (LOG_TABLES.includes(t)) continue;
    const tc = textCols(cols); if (!tc.length) continue;
    const created = createdCol(cols);
    if (!created && live.length) continue;   // 언제 생겼는지 모르는 표 — 다른 검사가 도는 중엔 주인을 가릴 수 없다
    const [r] = await db.q(`SELECT ${tc.map((c, i) => `SUM(REGEXP_LIKE(\`${c}\`, ?, 'i')) a${i}`).join(', ')} FROM \`${t}\`${created ? ` WHERE \`${created}\` <= ?` : ''}`,
      created ? [...tc.map(() => MARK), before] : tc.map(() => MARK));
    tc.forEach((c, i) => { if (Number(r[`a${i}`])) left.push(`${t}.${c} ${Number(r[`a${i}`])}건`); });
  }
  return left;
}

// ── 7. 표식 없는 설정 — 시작 때 찍고, 주인이 죽은 사본은 다음 시작이 되돌린다 ───────────────────────
const DEMO_REST = '1, 2, 3, 38, 39';
const DEMO_USERS = `restaurant_id IN (${DEMO_REST}) OR email IN (SELECT email FROM (SELECT email FROM users WHERE is_demo = 1 OR email LIKE 'demo-%@purplehere.com' OR email LIKE 'test-%@example.com') x)`;
const SETTINGS = /_settings$|_billing_terms$|^order_schedule$|^delivery_(fee|policy|zones)$|^min_order_amount$/;
const REST_MORE = ['staff_limit', 'order_limit', 'menu_item_limit', 'discount_type', 'discount_value', 'discount_reason', 'payment_model', 'cash_rounding', 'rounding_apply_to', 'kitchen_assignment_mode', 'kitchen_item_merge', 'currency'];
const SNAP = [
  { t: 'restaurants', key: 'id', where: `id IN (${DEMO_REST})`, cols: (c) => SETTINGS.test(c) || REST_MORE.includes(c) },
  { t: 'brands', key: 'id', where: 'id IN (1, 10, 17)', cols: (c) => SETTINGS.test(c) },
  { t: 'foodcourts', key: 'id', where: 'id IN (7, 44)', cols: (c) => SETTINGS.test(c) },
  { t: 'supplier_companies', key: 'id', where: 'id IN (20, 16434)', cols: (c) => SETTINGS.test(c) },
  { t: 'system_settings', key: 'id', where: "setting_key = 'payment_settings'", cols: (c) => c === 'setting_value' },
  { t: 'users', key: 'id', where: DEMO_USERS, cols: (c) => ['role', 'restaurant_id', 'brand_id', 'brand_scope_all', 'foodcourt_id', 'supplier_company_id', 'permissions', 'is_active', 'removed_at', 'push_store_off', 'notification_preferences'].includes(c) },
  { t: 'staff_work_profiles', key: 'user_id', where: `restaurant_id IN (${DEMO_REST})`, cols: (c) => ['rest_days', 'shift_times', 'shift_places', 'flex_hours'].includes(c) },
  { t: 'supplier_contracts', key: 'id', where: `entity_type = 'restaurant' AND entity_id IN (${DEMO_REST})`, cols: (c) => ['status', 'payment_terms'].includes(c) },
  { t: 'membership_settings', key: 'id', where: `restaurant_id IN (${DEMO_REST})`, cols: (c) => !['id', 'restaurant_id'].includes(c) },
  // 줄 자체가 설정인 표 — 늘어난 줄은 지우고 없어진 줄은 다시 넣는다
  { t: 'store_todo_settings', key: 'restaurant_id', where: `restaurant_id IN (${DEMO_REST})`, rows: true },
  { t: 'restaurant_managers', key: 'id', where: `restaurant_id IN (${DEMO_REST})`, rows: true },
  { t: 'po_approval_exemptions', key: 'id', where: `restaurant_id IN (${DEMO_REST})`, rows: true },
];
const STAMPS = ['created_at', 'createdAt', 'updated_at', 'updatedAt'];
const snapFile = (pid) => path.join(SNAP_DIR, `settings-${pid}.json`);

async function readSettings(db) {
  const out = {};
  for (const s of SNAP) {
    const cols = db.schema.get(s.t); if (!cols) continue;
    const pick = s.rows ? [...cols.keys()] : [s.key, ...[...cols.keys()].filter((c) => c !== s.key && !STAMPS.includes(c) && s.cols(c))];
    out[s.t] = await db.q(`SELECT ${pick.map((c) => `\`${c}\``).join(', ')} FROM \`${s.t}\` WHERE ${s.where} ORDER BY \`${s.key}\``);
  }
  return out;
}
async function takeSnapshot(db) {
  const data = await readSettings(db);
  fs.mkdirSync(SNAP_DIR, { recursive: true, mode: 0o700 });
  const f = snapFile(process.pid);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ pid: process.pid, start: procStartTicks(process.pid), at: new Date().toISOString(), data }), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);   // 반쯤 쓴 사본으로 되돌리는 일이 없게
}
function dropSnapshot(pid = process.pid) { try { fs.unlinkSync(snapFile(pid)); } catch { /* 없음 */ } }
function deadSnapshots() {
  let files = []; try { files = fs.readdirSync(SNAP_DIR); } catch { return []; }
  const out = [];
  for (const f of files) {
    const m = f.match(/^settings-(\d+)\.json$/); if (!m) continue;
    let s; try { s = JSON.parse(fs.readFileSync(path.join(SNAP_DIR, f), 'utf8')); } catch { continue; }
    if (procStartTicks(s.pid) !== s.start) out.push(s);
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));   // 새것부터 — 가장 오래된(가장 원본인) 사본이 마지막에 이긴다
}
/** 사본대로 되돌린다. 바뀐 칸만 고치고 «표 번호 칸» 이름을 돌려준다(값은 안 찍음). */
async function applySnapshot(db, snap) {
  const changed = [];
  const now = await readSettings(db);
  for (const s of SNAP) {
    const was = snap.data[s.t]; const cur = now[s.t]; if (!was || !cur) continue;
    const curBy = new Map(cur.map((r) => [String(r[s.key]), r]));
    for (const row of was) {
      const c = curBy.get(String(row[s.key])); curBy.delete(String(row[s.key]));
      if (!c) {
        if (!s.rows) continue;
        const ks = Object.keys(row).filter((k) => db.schema.get(s.t).has(k));
        await db.q(`INSERT INTO \`${s.t}\` (${ks.map((k) => `\`${k}\``).join(', ')}) VALUES (?)`, [ks.map((k) => row[k])]);
        changed.push(`${s.t} ${row[s.key]} 줄 다시 넣음`); continue;
      }
      const diff = Object.keys(row).filter((k) => !STAMPS.includes(k) && k in c && String(row[k]) !== String(c[k]));
      if (!diff.length) continue;
      await db.q(`UPDATE \`${s.t}\` SET ${diff.map((k) => `\`${k}\` = ?`).join(', ')} WHERE \`${s.key}\` = ?`, [...diff.map((k) => row[k]), row[s.key]]);
      changed.push(`${s.t} ${row[s.key]} ${diff.join('·')}`);
    }
    if (s.rows) for (const id of curBy.keys()) { await db.q(`DELETE FROM \`${s.t}\` WHERE \`${s.key}\` = ?`, [id]); changed.push(`${s.t} ${id} 줄 지움`); }
  }
  return changed;
}
async function settingsHash(db) {
  const d = await readSettings(db);
  for (const rows of Object.values(d)) for (const r of rows) for (const k of STAMPS) delete r[k];
  return require('crypto').createHash('sha256').update(JSON.stringify(d)).digest('hex').slice(0, 16);
}

// ── 8. 부르는 쪽 ────────────────────────────────────────────────────────────────
const say = (o) => Object.entries(o).map(([t, v]) => `${t} ${Array.isArray(v) ? v.length : v}`).join(' · ');
function report(res, log) {
  if (Object.keys(res.removed).length) log(`   끊긴 검사 잔재 정리: ${say(res.removed)}`);
  for (const [t, ids] of Object.entries(res.outside)) log(`   ✗ 시험 표지가 데모·시험 범위 밖에 있음 — 지우지 않음: ${t} ${ids.slice(0, 10).join(', ')}`);
  for (const [t, m] of Object.entries(res.failed)) log(`   ✗ 잔재를 못 지움: ${t} ${m.slice(0, 5).join(' | ')}`);
  return !Object.keys(res.outside).length && !Object.keys(res.failed).length;
}
async function withDb(log, fn) {
  const db = await open();
  if (!db) { log(`   잔재 정리 안 함 — 개발 DB(${DEV_DB})가 아님`); return true; }
  try { return await fn(db); } finally { await db.close(); }
}
async function restoreDead(db, log) {
  if (liveChecks().length) return;   // 도는 검사가 바꿔 둔 설정을 건드리지 않는다 — 다음 시작이 한다
  for (const s of deadSnapshots()) {
    const ch = await applySnapshot(db, s);
    log(`   끊긴 검사(pid ${s.pid} · ${s.at.slice(0, 16)}Z)가 바꿔 둔 설정 되돌림: ${ch.length ? ch.join(' / ') : '바뀐 것 없음'}`);
    dropSnapshot(s.pid);
  }
}

/** 시작 — 죽은 사본 되돌리기 → 표지 행 정리 → (snapshot 이면) 설정 찍기. 막힌 잔재가 있으면 false. */
const begin = ({ snapshot = true, log = console.log } = {}) => withDb(log, async (db) => {
  await restoreDead(db, log);
  const ok = report(await cleanMarked(db), log);
  if (snapshot && !liveChecks().length && !deadSnapshots().length) await takeSnapshot(db);
  return ok;
});
/** 정상 끝 — 표지 행 정리 → (full 이면) 검출기 → 사본 지움. 남은 것이 있으면 false. */
const finish = ({ full = false, log = console.log } = {}) => withDb(log, async (db) => {
  let ok = report(await cleanMarked(db), log);
  if (full) {
    const left = await detect(db);
    if (left.length) { ok = false; log(`   ✗ 시험 데이터가 남음: ${left.join(' · ')}`); }
  }
  dropSnapshot();
  return ok;
});
/** 종료 신호 — 설정 되돌리기 + 표지 행 정리. */
const abort = ({ log = console.log } = {}) => withDb(log, async (db) => {
  if (!liveChecks().length) {
    let s = null; try { s = JSON.parse(fs.readFileSync(snapFile(process.pid), 'utf8')); } catch { /* 안 찍은 실행 */ }
    if (s) { const ch = await applySnapshot(db, s); if (ch.length) log(`   설정 되돌림: ${ch.join(' / ')}`); dropSnapshot(); }
  }
  return report(await cleanMarked(db), log);
});
/** 다른 검사가 끝날 때까지 — 시간이 넘으면 throw(조용한 통과 없음). */
async function waitForChecks({ maxMs = 20 * 60 * 1000, log = console.log } = {}) {
  const end = Date.now() + maxMs;
  for (let told = false; ; told = true) {
    const live = liveChecks();
    if (!live.length) return;
    if (Date.now() > end) throw new Error(`다른 health-check(pid ${live.map((l) => l.pid).join(', ')})가 도는 중이라 판정 못 함`);
    if (!told) log(`   다른 health-check(pid ${live.map((l) => l.pid).join(', ')})가 도는 중 — 끝나면 시작합니다.`);
    await sleep(2000);
  }
}

module.exports = { begin, finish, abort, waitForChecks, liveChecks, cutoff, HC_LOCK, pidAlive, _t: { open, detect, cleanMarked, settingsHash, readSettings } };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
  const dryRun = process.argv.includes('--dry-run');
  withDb(console.log, async (db) => {
    if (!dryRun) await restoreDead(db, console.log);
    const res = await cleanMarked(db, { dryRun });
    if (dryRun) console.log(`   지울 것: ${say(res.removed) || '없음'}`);
    const ok = report(dryRun ? { ...res, removed: {} } : res, console.log);
    const left = await detect(db);
    console.log(`   남은 표지: ${left.join(' · ') || '0'} · 설정 지문 ${await settingsHash(db)}`);
    return ok && (dryRun || !left.length);
  }).then((ok) => process.exit(ok ? 0 : 1), (e) => { console.error('✗', e.message); process.exit(1); });
}
