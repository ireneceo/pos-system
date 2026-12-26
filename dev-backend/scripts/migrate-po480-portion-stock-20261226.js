/**
 * scripts/migrate-po480-portion-stock-20261226.js — 옛 환산(1팩 20 g)으로 받은 발주 한 건의 재고·원가 바로잡기 (deploy · 멱등)
 *
 * 왜: 상품은 60 g/pack 인데 연결 환산이 20 g 에 남아 있던 동안(services/sellerSpecFollow.js 머리말) 매장 29 가
 *   PO-R29-20261225-001 을 받았다 — Beef·Seafood Portion 10팩씩이 600 g 아닌 200 g, 원가가 60 g 당 5.00 아닌 15.00.
 *   규격 따라가기는 «이미 받은 발주» 를 안 건드리므로 이 두 줄만 따로 고친다. Irene 승인 2026-12-26 «권고대로 진행해 줘».
 *
 * 하는 일 (품목마다):
 *   ① 재고 +모자란 양(10팩 × 40 g) — 지금 재고에 **더한다**. 그 사이 팔린 양은 그대로 빠진 채 남는다.
 *      장부는 지난 줄을 고치지 않고 «조정» 한 줄을 보탠다. 금액 0 — 낸 돈 50.00 은 입고 줄에 이미 전부 적혀 있다.
 *   ② 입고 묶음(배치)의 처음·남은 양에 같은 양 ③ 매장 원가 15.00 → 5.00 ④ 발주 줄 규격 20 → 60(반품 때 60 g 씩 빠지게)
 * 건너뜀(다음 배포에서도 안 고침 — 로그에 남음): 발주 줄이 이미 60 · 받은 뒤 매장이 실사·조정을 함(센 값이 맞다) · 그 발주 반품이 있음.
 *   원가는 지금도 15.00 일 때만 바꾼다(매장이 고쳤으면 그대로).
 * 되돌리기: 고치기 전 값 전부를 JSON 으로 로그에 찍고, 쓸 수 있으면 /var/www/backups/data-migrations 에도 남긴다.
 *
 * 사용: node scripts/migrate-po480-portion-stock-20261226.js [--dry-run]  (드라이런 = 적용 + 증명 + 롤백)
 */
const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');

const TARGET = { po_number: 'PO-R29-20261225-001', restaurant_id: 29, skus: ['PRD-175', 'PRD-176'], from: 20, to: 60 };
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

/** 적용 + 증명. 증명이 틀리면 throw(호출부가 롤백). @returns {{done:object[], skipped:string[]}} */
async function fixReceipt({ target, transaction: t }) {
  const models = require('../models');
  const stockLedger = require('../services/stockLedger');
  const { writeStoreCost } = require('../services/storeCost');
  const { sequelize } = require('../config/database');
  const Q = (sql, replacements) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction: t });
  const { restaurant_id: rid, from, to } = target;
  const done = []; const skipped = [];

  const [po] = await Q(`SELECT id, status FROM purchase_orders WHERE po_number = :n AND entity_type = 'restaurant' AND entity_id = :rid AND deleted_at IS NULL FOR UPDATE`,
    { n: target.po_number, rid });
  if (!po) return { done, skipped: ['이 서버에 그 발주 없음'] };
  if (po.status !== 'received') return { done, skipped: [`발주 상태가 ${po.status} — 받은 발주만 고친다`] };

  const lines = await Q(`SELECT oi.* FROM purchase_order_items oi
      JOIN ingredient_seller_products l ON l.id = oi.ingredient_seller_product_id AND l.seller_type = 'brand'
      JOIN brand_products bp ON bp.id = l.seller_product_id AND bp.sku IN (:skus) AND bp.base_quantity = :to AND bp.unit = 'g'
     WHERE oi.purchase_order_id = :po ORDER BY oi.id FOR UPDATE`, { po: po.id, skus: target.skus, to });
  for (const line of lines) {
    const ing = await models.Ingredient.findByPk(line.ingredient_id, { transaction: t });
    const name = `«${ing && ing.name}»`;
    if (!near(line.unit_conversion, from)) { skipped.push(`${name} 발주 줄 환산이 ${line.unit_conversion} — 이미 고쳤거나 대상 아님`); continue; }
    const before = await stockLedger.lockAndReadStock({ kind: 'ingredient', row: ing }, rid, t);
    const ledger = await Q(`SELECT id, transaction_type, quantity_change, stock_after, unit_cost, cost_value, purchase_order_id FROM inventory_transactions
      WHERE restaurant_id = :rid AND ingredient_id = :ing ORDER BY id`, { rid, ing: ing.id });
    const got = ledger.filter((r) => r.purchase_order_id === po.id && r.transaction_type === 'purchase');
    const packs = Number(line.quantity_received);
    if (got.length !== 1 || !near(got[0].quantity_change, packs * from)) { skipped.push(`${name} 입고 장부가 예상(${packs * from})과 다름`); continue; }
    const later = ledger.filter((r) => r.id > got[0].id);
    const touched = later.find((r) => ['stock_take', 'adjustment', 'initial', 'return_in', 'return_out'].includes(r.transaction_type) && !(r.transaction_type === 'return_in' && !r.purchase_order_id));
    if (touched) { skipped.push(`${name} 받은 뒤 매장이 재고를 손댐(${touched.transaction_type} #${touched.id})`); continue; }
    const batches = await Q('SELECT * FROM inventory_batches WHERE purchase_order_id = :po AND ingredient_id = :ing FOR UPDATE', { po: po.id, ing: ing.id });
    const [cost] = await Q('SELECT * FROM restaurant_ingredient_costs WHERE restaurant_id = :rid AND ingredient_id = :ing FOR UPDATE', { rid, ing: ing.id });
    if (batches.length !== 1) { skipped.push(`${name} 입고 묶음이 ${batches.length}개`); continue; }

    const add = packs * (to - from);
    const price = Number(line.invoiced_unit_price != null ? line.invoiced_unit_price : line.unit_price);
    const base = Number(ing.base_quantity) || 1;
    const wrongCost = price / from * base; const rightCost = price / to * base;
    const note = `${target.po_number} pack size ${from} g -> ${to} g correction`;
    const rec = { ingredient_id: ing.id, name: ing.name, stock_before: before, add, line, batch: batches[0], cost: cost || null, sold_since: later.length };

    // 원가 먼저 — 조정 장부 줄에 옳은 원가가 적히게
    if (cost && near(cost.unit_cost, wrongCost)) {
      await writeStoreCost(rid, ing, rightCost, { transaction: t, notes: note, log: { source: 'receive', purchase_order_id: po.id } });
    } else skipped.push(`${name} 원가는 ${cost ? cost.unit_cost : '없음'} — 그대로 둠`);
    const r = await stockLedger.record({
      target: { kind: 'ingredient', row: ing }, restaurantId: rid, type: 'adjustment', delta: add,
      cost: { unit_cost: rightCost, base_quantity: base }, refs: { purchase_order_id: po.id }, notes: note, transaction: t,
    });
    await r.entry.update({ cost_value: 0 }, { transaction: t });
    await sequelize.query(`UPDATE inventory_batches SET initial_quantity = initial_quantity + :add, remaining_quantity = remaining_quantity + :add,
        status = IF(status = 'depleted', 'active', status) WHERE id = :id`, { replacements: { add, id: batches[0].id }, transaction: t });
    await sequelize.query('UPDATE purchase_order_items SET unit_conversion = :to, base_quantity = :to WHERE id = :id', { replacements: { to, id: line.id }, transaction: t });

    // 증명
    const now = await stockLedger.currentStockOf({ kind: 'ingredient', row: ing }, rid, t);
    const [sum] = await Q('SELECT SUM(quantity_change) q, SUM(IF(purchase_order_id = :po, cost_value, 0)) v FROM inventory_transactions WHERE restaurant_id = :rid AND ingredient_id = :ing', { rid, ing: ing.id, po: po.id });
    const [b2] = await Q('SELECT initial_quantity FROM inventory_batches WHERE id = :id', { id: batches[0].id });
    const [paid] = [Number(got[0].cost_value)];
    const problems = [];
    if (!near(now, before + add)) problems.push(`재고 ${now} ≠ ${before + add}`);
    if (near(ledger.reduce((a, x) => a + Number(x.quantity_change), 0), before) && !near(sum.q, now)) problems.push(`장부 합 ${sum.q} ≠ 재고 ${now}`);
    if (!near(sum.v, paid)) problems.push(`발주 장부 금액 ${sum.v} ≠ ${paid}`);
    if (!near(b2.initial_quantity, packs * to)) problems.push(`묶음 ${b2.initial_quantity} ≠ ${packs * to}`);
    if (problems.length) throw new Error(`증명 실패 ${name}: ${problems.join(' · ')}`);
    done.push({ ...rec, stock_after: now, cost_after: rightCost });
  }
  if (!lines.length) skipped.push('해당 줄 없음');
  return { done, skipped };
}

module.exports = { fixReceipt, TARGET };

if (require.main === module) {
  const DRY = process.argv.includes('--dry-run');
  (async () => {
    const { sequelize } = require('../config/database');
    const t = await sequelize.transaction();
    try {
      const { done, skipped } = await fixReceipt({ target: TARGET, transaction: t });
      skipped.forEach((s) => console.log(`   - 건너뜀: ${s}`));
      done.forEach((d) => console.log(`   - ${d.name}: 재고 ${d.stock_before} → ${d.stock_after} g · 원가 ${d.cost ? d.cost.unit_cost : '-'} → ${d.cost_after} · 받은 뒤 움직임 ${d.sold_since}줄`));
      if (done.length) {
        const json = JSON.stringify({ at: new Date().toISOString(), target: TARGET, done });
        console.log(`   되돌리기용 이전 값: ${json}`);
        if (!DRY) {
          try {
            const dir = '/var/www/backups/data-migrations'; fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, `po480-portion-stock-${Date.now()}.json`), json, { mode: 0o600 });
          } catch (e) { console.log(`   ⚠ 백업 파일은 못 씀(${e.message}) — 위 로그 줄이 백업`); }
        }
      }
      console.log(`[po480-portion-stock] 고침 ${done.length} · 건너뜀 ${skipped.length}${DRY ? ' (드라이런 — 롤백)' : ''}`);
      if (DRY) await t.rollback(); else await t.commit();
      process.exit(0);
    } catch (e) {
      if (!t.finished) await t.rollback();
      console.error('[po480-portion-stock] 실패 — 롤백:', e.message);
      process.exit(1);
    }
  })();
}
