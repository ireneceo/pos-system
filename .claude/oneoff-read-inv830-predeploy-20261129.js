// 일회성 · 운영 읽기 전용 — 배포 전 Fable 조건 1 (청구서 INV-BR13261128001 · id 830) 대조 (2026-11-29 · 쓰기 없음)
// 게이트 .claude/fable-gate-20261128-invoice-detail-lines.md 조건 1 + 설계 §7-5
const { sequelize } = require('/var/www/production-backend/config/database');
const q = (sql, r = {}) => sequelize.query(sql, { replacements: r, type: sequelize.QueryTypes.SELECT });
const NUM = 'INV-BR13261128001';
(async () => {
  const [inv] = await q('SELECT id, invoice_number, invoice_category, status, total_amount, service_description, notes, custom_description, modification_history, createdAt, updatedAt FROM invoices WHERE invoice_number = :n', { n: NUM });
  if (!inv) { console.log('INVOICE NOT FOUND'); process.exit(0); }
  console.log('INVOICE', JSON.stringify(inv));
  const [a] = await q(`SELECT COUNT(*) n FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.invoice_number = :n AND ii.item_type = 'service' AND ii.calculated_amount = 0 AND (ii.unit_price IS NULL OR ii.unit_price = 0)`, { n: NUM });
  const [b] = await q("SELECT COUNT(*) n FROM invoice_categories WHERE code = 'line_detail'");
  const [c] = await q("SELECT COUNT(*) n FROM invoice_items WHERE item_type = 'line_detail'");
  const [d] = await q("SELECT COUNT(*) n FROM invoice_items WHERE invoice_id = :id AND description LIKE 'Service: %'", { id: inv.id });
  console.log(`CHECK1 조건 일치 줄 = ${a.n} (기대 15)`);
  console.log(`CHECK2 카테고리 code line_detail = ${b.n} (기대 0)`);
  console.log(`CHECK3 item_type line_detail 줄(전체) = ${c.n} (기대 0)`);
  console.log(`CHECK4 «Service: » 시작 줄 = ${d.n} (기대 0)`);
  const items = await q('SELECT id, item_type, description, unit_price, fixed_amount, calculated_amount, total_amount, createdAt FROM invoice_items WHERE invoice_id = :id ORDER BY id', { id: inv.id });
  console.log(`\nITEMS (${items.length})`);
  for (const it of items) console.log('  ' + JSON.stringify(it));
  process.exit(0);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
