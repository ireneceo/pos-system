/**
 * health-check 부품 — 오너 공급업체 «하나로 합치기» · 가격은 앞으로의 발주에만 · 30% 재확인 · 기록 · 되돌리기 (2026-12-26 Irene 시험 ①~⑧)
 *   설계: docs/SUPPLIER_CONTRACT_SYSTEM.md §H-5. 데모 매장 38·39 에 임시 오너·매니저 2명·업체를 만들고 finally 로 전부 지운다.
 *   메일: 시험 계정이 @example.com 이라 발송 관문(notificationService)에서 걸러진다 — 알림 대상 판정은 notifyOwner 반환값으로 본다.
 */
module.exports = function register({ test, request, cleanupOrders }) {
  const S = () => require('../config/database').sequelize;
  const q = (sql, r) => S().query(sql, { replacements: r || {}, type: 'SELECT' });
  const x = (sql, r) => S().query(sql, { replacements: r || {} });
  const RIDS = [38, 39];

  async function fixture(prefix) {
    const jwt = require('jsonwebtoken');
    const tag = `zzhc${prefix}${Date.now().toString(36)}`;
    const f = { tag, users: [], ings: [], suppliers: [], pos: [], bad: [] };
    const addUser = async (n, role, rid) => {
      const [id] = await x(`INSERT INTO users (username, full_name, email, password, role, restaurant_id, is_active, email_verified, createdAt, updatedAt) VALUES (:u, :u, :e, 'x', :role, :rid, 1, 1, NOW(), NOW())`,
        { u: `${tag}-${n}`, e: `${tag}-${n}@example.com`, role, rid });
      f.users.push(id);
      return { id, auth: { Authorization: `Bearer ${jwt.sign({ userId: id }, process.env.JWT_SECRET, { expiresIn: '10m' })}` } };
    };
    f.owner = await addUser('owner', 'Restaurant Owner', null);
    f.m = { 38: await addUser('m38', 'Restaurant Admin', 38), 39: await addUser('m39', 'Restaurant Admin', 39) };
    for (const rid of RIDS) await x(`INSERT INTO restaurant_managers (restaurant_id, manager_id, is_primary, relationship_type, assigned_at, createdAt, updatedAt) VALUES (:rid, :o, 0, 'ownership', NOW(), NOW(), NOW())`, { rid, o: f.owner.id });
    f.ok = (name, cond, extra) => { if (!cond) f.bad.push(`${name}${extra !== undefined ? ` ${JSON.stringify(extra).slice(0, 220)}` : ''}`); };
    f.supplier = async (rid, more = {}) => {
      const r = await request('POST', '/external-suppliers', { name: `${tag} Mart`, ...more }, f.m[rid].auth);
      const id = r.body?.data?.supplier?.id; if (!id) throw new Error(`supplier ${r.status} ${JSON.stringify(r.body)}`);
      f.suppliers.push(id); return id;
    };
    f.product = async (auth, sid, name, price, more = {}) => {
      const r = await request('POST', `/external-suppliers/${sid}/products`, { name, unit: 'kg', base_quantity: 1, unit_price: price, ...more }, auth);
      if (!r.body?.data?.id) throw new Error(`product ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.data.id;
    };
    f.link = async (rid, pid) => {
      const r = await request('POST', `/restaurants/${rid}/ingredients/from-catalog`, { supplier_product_id: pid }, f.m[rid].auth);
      const id = r.body?.data?.ingredient?.id; if (!id) throw new Error(`link ${r.status} ${JSON.stringify(r.body)}`);
      f.ings.push(id); return id;
    };
    // 발주는 진짜 길(만들기 API)로 — 단가를 보내지 않아 연결 가격을 그대로 받는다. 승인 설정과 무관하게 상태만 «확정» 으로 둔다.
    f.order = async (rid, sid, ingId, qty) => {
      const [l] = await q(`SELECT id FROM ingredient_seller_products WHERE ingredient_id = :i AND seller_entity_id = :s AND is_active = 1`, { i: ingId, s: sid });
      const r = await request('POST', '/purchase-orders', { seller_type: 'supplier', seller_entity_id: sid, items: [{ ingredient_id: ingId, ingredient_seller_product_id: l && l.id, quantity_ordered: qty }] }, f.m[rid].auth);
      const po = r.body?.data; if (!po?.id) throw new Error(`order ${r.status} ${JSON.stringify(r.body)}`);
      f.pos.push(po.id);
      await x(`UPDATE purchase_orders SET status = 'confirmed', submitted_at = NOW() WHERE id = :id`, { id: po.id });
      return po;
    };
    f.receive = (rid, po, qty) => request('POST', `/purchase-orders/${po.id}/receive`, { items: [{ item_id: po.items[0].id, quantity_received: qty }] }, f.m[rid].auth);
    f.merge = (body, auth = f.owner.auth, qs = '') => request('POST', `/external-suppliers/merge-to-owner${qs}`, body, auth);
    f.setPrice = (auth, sid, pid, name, price, more = {}) => request('PUT', `/external-suppliers/${sid}/products/${pid}`, { name, unit: 'kg', base_quantity: 1, unit_price: price, ...more }, auth);
    f.shot = async () => ({
      orders: await q(`SELECT entity_id, COUNT(*) n, SUM(total_amount) total, MIN(created_at) a, MAX(created_at) b FROM purchase_orders WHERE id IN (:p) GROUP BY entity_id ORDER BY entity_id`, { p: f.pos }),
      lines: await q(`SELECT id, purchase_order_id, ingredient_seller_product_id, quantity_ordered, quantity_received, unit_price, line_total FROM purchase_order_items WHERE purchase_order_id IN (:p) ORDER BY id`, { p: f.pos }),
      invoices: await q(`SELECT i.id, i.restaurant_id, i.total_amount, i.status, i.createdAt FROM invoices i JOIN purchase_orders o ON o.trade_invoice_id = i.id WHERE o.id IN (:p) ORDER BY i.id`, { p: f.pos }),
      stock: await q(`SELECT id, current_stock, unit_cost FROM ingredients WHERE id IN (:i) ORDER BY id`, { i: f.ings }),
      lots: await q(`SELECT id, ingredient_id, initial_quantity, remaining_quantity, unit_cost, supplier_id, purchase_order_id FROM inventory_batches WHERE ingredient_id IN (:i) ORDER BY id`, { i: f.ings }),
      ledger: await q(`SELECT id, quantity_change, unit_cost, cost_value FROM inventory_transactions WHERE ingredient_id IN (:i) ORDER BY id`, { i: f.ings }),
      store: await q(`SELECT * FROM restaurant_ingredient_costs WHERE ingredient_id IN (:i) ORDER BY id`, { i: f.ings }),
    });
    f.stop = async () => {
      if (f.pos.length) {
        const inv = await q('SELECT credit_invoice_id id FROM purchase_order_returns WHERE purchase_order_id IN (:p) AND credit_invoice_id IS NOT NULL', { p: f.pos });
        await cleanupOrders(f.pos, { waitMs: 1500 });
        if (inv.length) await x('DELETE FROM invoices WHERE id IN (:i)', { i: inv.map(r => r.id) });
      }
      if (f.ings.length) {
        for (const tb of ['restaurant_ingredient_costs', 'restaurant_ingredient_stocks', 'inventory_batches', 'inventory_transactions', 'ingredient_seller_products', 'stock_alerts']) await x(`DELETE FROM ${tb} WHERE ingredient_id IN (:i)`, { i: f.ings }).catch(() => {});
        await x("DELETE FROM cost_change_logs WHERE subject_type = 'ingredient' AND subject_id IN (:i)", { i: f.ings });
        await x('DELETE FROM ingredients WHERE id IN (:i)', { i: f.ings });
      }
      if (f.suppliers.length) {
        const s = { s: f.suppliers };
        await x("DELETE FROM ingredient_seller_products WHERE seller_type = 'supplier' AND seller_entity_id IN (:s)", s);
        await x("DELETE FROM cost_change_logs WHERE seller_type = 'supplier' AND seller_entity_id IN (:s)", s);
        await x("DELETE FROM invoices WHERE issuer_type = 'supplier' AND issuer_id IN (:s)", s);
        await x('DELETE FROM suppliers WHERE supplier_company_id IN (:s)', s).catch(() => {});
        for (const tb of ['supplier_contracts', 'supplier_products', 'supplier_product_categories']) await x(`DELETE FROM ${tb} WHERE supplier_company_id IN (:s)`, s);
        await x('DELETE FROM supplier_companies WHERE id IN (:s)', s);
      }
      await x('DELETE FROM activity_logs WHERE user_id IN (:u)', { u: f.users });
      await x('DELETE FROM restaurant_managers WHERE manager_id = :o', { o: f.owner.id });
      await x('DELETE FROM users WHERE id IN (:u)', { u: f.users });
    };
    return f;
  }
  const run = (prefix, body) => async () => {
    const f = await fixture(prefix);
    try { await body(f); } catch (e) { f.bad.push(`오류 ${e.message}`); } finally { await f.stop(); }
    if (f.bad.length) console.log('      ' + f.bad.join('\n      '));
    return f.bad.length === 0;
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  test('po', '오너 공급업체 합치기 ①②③④⑧ — 건수·합계·재고·원가 그대로 · 부분 입고 이어서 · 크레딧 노트·반품 · 단위 다르면 따로 · 두 번 실행 안전', run('mrg', async (f) => {
    const A = await f.supplier(38, { phone: '03-1111' }); const B = await f.supplier(39, { phone: '03-2222' });
    const flourA = await f.product(f.m[38].auth, A, 'Flour', 10); const flourB = await f.product(f.m[39].auth, B, ' flour ', 12);
    await f.product(f.m[38].auth, A, 'Sugar', 5); const sugarB = await f.product(f.m[39].auth, B, 'Sugar', 24, { base_quantity: 5, package_unit: 'bag' });
    const saltB = await f.product(f.m[39].auth, B, 'Salt', 3);
    const iA = await f.link(38, flourA); const iB = await f.link(39, flourB); const iSugar = await f.link(39, sugarB);
    const poA = await f.order(38, A, iA, 4); const poB = await f.order(39, B, iB, 5); const poS = await f.order(39, B, iSugar, 2);
    f.ok('입고 준비', (await f.receive(38, poA, 4)).status === 200);
    f.ok('부분 입고 준비', (await f.receive(39, poB, 2)).status === 200);
    f.ok('입고 준비 2', (await f.receive(39, poS, 2)).status === 200);
    await new Promise(r => setTimeout(r, 1200));   // 거래 청구서는 입고 뒤 뒤에서 난다
    // 옛 방식 크레딧 노트 1장(2026-11-17 전 데이터 모양) — 발행자가 닫히는 업체
    const [cn] = await x(`INSERT INTO invoices (invoice_number, restaurant_id, issuer_type, issuer_id, invoice_category, status, total_amount, issued_by, createdAt, updatedAt)
      SELECT :n, 39, 'supplier', :b, 'trade', 'paid', -12, :u, NOW(), NOW()`, { u: f.owner.id, n: `CN-${f.tag}`, b: B });
    await x(`INSERT INTO purchase_order_returns (purchase_order_id, purchase_order_item_id, ingredient_id, quantity, unit_price, status, credit_invoice_id, requested_by_user_id, created_at, updated_at) VALUES (:p, :i, :g, 1, 12, 'approved', :cn, :u, NOW(), NOW())`,
      { p: poS.id, i: poS.items[0].id, g: iSugar, cn, u: f.m[39].id }).catch(e => f.ok('크레딧 노트 준비', false, e.message));
    const before = await f.shot();

    // 권한 — 매장 관리자·매장으로 전환한 오너·남의 매장 업체
    f.ok('매니저 합치기 403', (await f.merge({ keeper_id: A, dup_ids: [B], dry_run: false }, f.m[38].auth)).status === 403);
    f.ok('매장 전환 합치기 403', (await f.merge({ keeper_id: A, dup_ids: [B], dry_run: false }, f.owner.auth, '?entity_type=restaurant&entity_id=38')).status === 403);
    const cand = await request('GET', '/external-suppliers/merge-candidates', null, f.owner.auth);
    f.ok('후보에 보임', JSON.stringify(cand.body?.data || []).includes(`"id":${B}`), cand.body);
    const pre = await f.merge({ keeper_id: A, dup_ids: [B] });
    const p0 = pre.body?.data?.results?.[0];
    f.ok('미리보기', pre.status === 200 && pre.body.data.dry_run === true && pre.body.data.can_merge && p0.products_matched === 1 && p0.products_moved === 2 && p0.orders === 2, pre.body);
    f.ok('④ 단위 다름 목록', p0?.unit_differs?.length === 1 && p0.unit_differs[0].name === 'Sugar', p0);
    f.ok('연락처 충돌', pre.body?.data?.detail_conflicts?.some(c => c.group === 'contact'), pre.body?.data?.detail_conflicts);
    f.ok('미리보기는 안 바꿈', same(before, await f.shot()) && (await q('SELECT registered_by_entity_type t FROM supplier_companies WHERE id = :a', { a: A }))[0].t === 'restaurant');
    const nochoice = await f.merge({ keeper_id: A, dup_ids: [B], dry_run: false });
    f.ok('안 고르면 400', nochoice.status === 400 && nochoice.body.code === 'CHOOSE_DETAILS', nochoice.body);

    const [m1, m2] = await Promise.all([1, 2].map(() => f.merge({ keeper_id: A, dup_ids: [B], dry_run: false, details: { contact: B } })));   // 동시에 두 번
    f.ok('⑧ 동시 두 번', m1.status === 200 && m2.status === 200 && [m1, m2].filter(r => r.body.data.results[0].merged).length === 1 && [m1, m2].filter(r => r.body.data.results[0].already_merged).length === 1, [m1.body, m2.body]);
    const again = await f.merge({ keeper_id: A, dup_ids: [B], dry_run: false });
    f.ok('⑧ 다시 실행 = 그대로', again.status === 200 && again.body.data.results[0].already_merged === true, again.body);
    const after = await f.shot();
    for (const k of Object.keys(before)) f.ok(`①③ 그대로: ${k}`, same(before[k], after[k]), { before: before[k], after: after[k] });
    const ref = (await q(`SELECT (SELECT COUNT(*) FROM purchase_orders WHERE id IN (:p) AND seller_entity_id <> :a) po, (SELECT COUNT(*) FROM invoices WHERE issuer_type='supplier' AND issuer_id = :b) inv,
      (SELECT COUNT(*) FROM ingredient_seller_products WHERE seller_type='supplier' AND seller_entity_id = :b) l, (SELECT issuer_id FROM invoices WHERE id = :cn) cn`, { p: f.pos, a: A, b: B, cn }))[0];
    f.ok('연결 전부 옮겨짐', ref.po === 0 && ref.inv === 0 && ref.l === 0 && ref.cn === A, ref);
    const [dead] = await q(`SELECT deleted_at, status FROM supplier_companies WHERE id = :b`, { b: B });
    f.ok('업체는 지우지 않고 숨김', !!dead?.deleted_at);
    f.ok('계약 기록 남음(끝남)', (await q(`SELECT status FROM supplier_contracts WHERE supplier_company_id = :b AND deleted_at IS NULL`, { b: B })).some(r => r.status === 'terminated'));
    f.ok('고른 연락처', (await q('SELECT phone FROM supplier_companies WHERE id = :a', { a: A }))[0].phone === '03-2222');
    const prods = await q('SELECT id, name, unit_price FROM supplier_products WHERE supplier_company_id = :a AND deleted_at IS NULL ORDER BY id', { a: A });
    f.ok('④ Sugar 두 줄 · Salt 옮겨짐', prods.filter(p => p.name === 'Sugar').length === 2 && prods.some(p => p.id === saltB) && prods.length === 4, prods);
    f.ok('가격 = 최근 입고가 12', Number(prods.find(p => p.id === flourA).unit_price) === 12, prods);
    // 두 매장 다음 발주 = 같은 가격
    const nA = await f.order(38, A, iA, 1); const nB = await f.order(39, A, iB, 1);
    f.ok('다음 발주 가격 12', Number(nA.items[0].unit_price) === 12 && Number(nB.items[0].unit_price) === 12, [nA.items[0].unit_price, nB.items[0].unit_price]);
    // ② 부분 입고 나머지
    const rest = await f.receive(39, poB, 3);
    const [line] = await q('SELECT quantity_received FROM purchase_order_items WHERE id = :i', { i: poB.items[0].id });
    const [ib] = await q('SELECT current_stock FROM ingredients WHERE id = :i', { i: iB });
    f.ok('② 나머지 입고', rest.status === 200 && Number(line.quantity_received) === 5 && Number(ib.current_stock) === 5, [rest.body, line, ib]);
    const ret = await request('POST', `/purchase-orders/${poB.id}/returns`, { items: [{ purchase_order_item_id: poB.items[0].id, quantity: 1, reason: 'damaged' }] }, f.m[39].auth);
    f.ok('② 합친 뒤 반품 신청', ret.status === 201, ret.body);
    const [log] = await q("SELECT changes FROM activity_logs WHERE user_id = :u AND entity_type = 'supplier_merge' AND entity_id = :b", { u: f.owner.id, b: String(B) });
    f.ok('합치기 기록 1줄', !!log && JSON.stringify(log.changes).includes('product_map'));
  }));

  test('po', '오너 공급업체 합치기 ⑧ — 중간에 실패하면 전부 취소(가격·연결·발주·업체 그대로) · 백업 실패면 시작 안 함', run('mrx', async (f) => {
    const svc = require('../services/ownerSupplierMerge'); const bk = require('../services/supplierMergeBackup');
    const M = require('../models');
    const A = await f.supplier(38); const B = await f.supplier(39);
    const pA = await f.product(f.m[38].auth, A, 'Rice', 10); const pB = await f.product(f.m[39].auth, B, 'Rice', 14);
    const iA = await f.link(38, pA); const iB = await f.link(39, pB);
    await f.order(38, A, iA, 1); await f.order(39, B, iB, 1);
    const all = async () => [await f.shot(), await q('SELECT * FROM supplier_companies WHERE id IN (:s) ORDER BY id', { s: [A, B] }), await q('SELECT * FROM supplier_products WHERE supplier_company_id IN (:s) ORDER BY id', { s: [A, B] }),
      await q('SELECT * FROM ingredient_seller_products WHERE ingredient_id IN (:i) ORDER BY id', { i: f.ings }), await q('SELECT * FROM supplier_contracts WHERE supplier_company_id IN (:s) ORDER BY id', { s: [A, B] }),
      await q('SELECT id, seller_entity_id FROM purchase_orders WHERE id IN (:p) ORDER BY id', { p: f.pos })];
    const before = await all();
    const args = { ownerUserId: f.owner.id, keeperId: A, dupIds: [B], dryRun: false, user: { id: f.owner.id, username: 'x' } };
    const realBackup = bk.backupBeforeMerge; const realDestroy = M.SupplierCompany.prototype.destroy;
    try {
      bk.backupBeforeMerge = async () => { throw new Error('disk full (test)'); };
      let e1; await svc.mergeIntoOwnerSupplier(args).catch(e => { e1 = e; });
      f.ok('백업 실패 → 503', e1 && e1.code === 'BACKUP_FAILED', e1 && e1.message);
      f.ok('백업 실패 → 그대로', same(before, await all()));
      // 마지막 단계(업체 닫기)에서 터뜨린다 — 앞의 모든 쓰기가 되돌아가야 한다. 미리 해 보기(1번째)는 지나가고 실제 실행(2번째)에서만.
      let n = 0; bk.backupBeforeMerge = async () => ({});
      M.SupplierCompany.prototype.destroy = function (...a) { n += 1; if (n === 2) throw new Error('boom (test)'); return realDestroy.apply(this, a); };
      let e2; await svc.mergeIntoOwnerSupplier(args).catch(e => { e2 = e; });
      f.ok('중간 실패가 실제로 났다', n === 2 && e2 && /boom/.test(e2.message), [n, e2 && e2.message]);
      f.ok('중간 실패 → 전부 그대로', same(before, await all()));
    } finally { bk.backupBeforeMerge = realBackup; M.SupplierCompany.prototype.destroy = realDestroy; }
    const r = await f.merge({ keeper_id: A, dup_ids: [B], dry_run: false });
    f.ok('실패 뒤 다시 하면 됨', r.status === 200 && r.body.data.results[0].merged, r.body);
  }));

  test('po', '공통 공급업체 가격 ⑤⑥⑦ — 지난 발주·재고 원가 그대로·새 발주만 · 매니저 막힘 4가지 · 29%/30% 경계 · 기록·오너 알림·되돌리기', run('prc', async (f) => {
    const price = require('../services/supplierPriceEdit');
    const A = await f.supplier(38);
    const up = await request('POST', `/external-suppliers/${A}/promote-to-owner?entity_type=restaurant&entity_id=38`, {}, f.owner.auth);
    f.ok('공유', up.status === 200, up.body);
    const pid = await f.product(f.m[38].auth, A, 'Flour', 100);   // ②B 매장 관리자가 공통 업체에 상품 추가
    const i38 = await f.link(38, pid); const i39 = await f.link(39, pid);
    const old = await f.order(39, A, i39, 2);
    f.ok('입고', (await f.receive(39, old, 2)).status === 200);
    await new Promise(r => setTimeout(r, 1200));
    const before = await f.shot();
    // ⑦ 경계
    const p29 = await f.setPrice(f.m[38].auth, A, pid, 'Flour', 129);
    f.ok('29% 바로 저장', p29.status === 200, p29.body);
    f.ok('⑤ 지난 발주·입고·재고·원가 그대로', same(before, await f.shot()), { b: before.stock, a: (await f.shot()).stock });
    const next = await f.order(39, A, i39, 1);
    f.ok('⑤ 새 발주만 새 가격', Number(next.items[0].unit_price) === 129, next.items[0]);
    await f.setPrice(f.owner.auth, A, pid, 'Flour', 100);
    const p30 = await f.setPrice(f.m[38].auth, A, pid, 'Flour', 130);
    f.ok('30% 확인 요구', p30.status === 409 && p30.body.code === 'PRICE_CONFIRM_REQUIRED' && p30.body.data.from === 100 && p30.body.data.to === 130, p30.body);
    f.ok('확인 전엔 안 바뀜', Number((await q('SELECT unit_price p FROM supplier_products WHERE id = :p', { p: pid }))[0].p) === 100);
    f.ok('-30% 도 확인', (await f.setPrice(f.m[38].auth, A, pid, 'Flour', 70)).status === 409);
    f.ok('-29% 는 통과', (await f.setPrice(f.m[38].auth, A, pid, 'Flour', 71)).status === 200);
    await f.setPrice(f.owner.auth, A, pid, 'Flour', 100, { confirm_price_change: true });
    f.ok('확인하면 저장', (await f.setPrice(f.m[38].auth, A, pid, 'Flour', 130, { confirm_price_change: true })).status === 200);
    // 기록
    const h = (await request('GET', `/external-suppliers/${A}/price-changes`, null, f.owner.auth)).body?.data || [];
    f.ok('기록 — 누가·어느 매장·이전→새', h[0]?.from === 100 && h[0]?.to === 130 && h[0]?.changed_by === `${f.tag}-m38` && !!h[0]?.restaurant_name && !!h[0]?.changed_at && h[0]?.can_revert === true, h[0]);
    f.ok('추가도 기록', h[h.length - 1]?.kind === 'added' && h[h.length - 1]?.can_revert === false, h[h.length - 1]);
    // 되돌리기 — 옛 기록은 거절, 최근 것만
    f.ok('지난 기록 되돌리기 409', (await request('POST', `/external-suppliers/${A}/price-changes/${h[1].id}/revert`, {}, f.owner.auth)).status === 409);
    const rv = await request('POST', `/external-suppliers/${A}/price-changes/${h[0].id}/revert`, {}, f.owner.auth);
    f.ok('되돌리기', rv.status === 200 && rv.body.data.to === 100, rv.body);
    const [links] = await q("SELECT MIN(unit_price) a, MAX(unit_price) b, COUNT(*) n FROM ingredient_seller_products WHERE seller_type='supplier' AND seller_product_id = :p", { p: pid });
    f.ok('되돌린 가격이 두 매장 다음 발주에', Number(links.a) === 100 && Number(links.b) === 100 && links.n === 2, links);
    // 오너 알림 대상 판정
    const M = require('../models');
    const company = await M.SupplierCompany.findByPk(A); const product = await M.SupplierProduct.findByPk(pid);
    const ch = { changed: true, from: 100, to: 110 };
    const n1 = await price.notifyOwner({ company, product, change: ch, buyerEntity: { type: 'restaurant', id: 38 }, user: { id: f.m[38].id, username: 'm' } });
    f.ok('⑦ 오너 알림 — 다른 매장 39 에 영향', n1.notified === true && n1.owner_id === f.owner.id && same(n1.stores, [39]), n1);
    f.ok('오너 본인이 바꾸면 알림 없음', (await price.notifyOwner({ company, product, change: ch, buyerEntity: { type: 'owner', id: f.owner.id }, user: { id: f.owner.id } })).notified === false);
    const lone = await f.product(f.m[38].auth, A, 'Only here', 10); await f.link(38, lone);
    f.ok('다른 매장이 안 쓰면 알림 없음', (await price.notifyOwner({ company, product: await M.SupplierProduct.findByPk(lone), change: ch, buyerEntity: { type: 'restaurant', id: 38 }, user: { id: f.m[38].id } })).notified === false);
    for (const lang of ['en', 'ko', 'zh', 'ms']) {
      const mail = require('../utils/notificationTemplates').sharedPriceChangedEmail({ supplierId: A, supplierName: '<b>S</b>', productName: 'Flour', from: 100, to: 130, currency: 'MYR', changedBy: 'M', storeName: 'S38', otherStores: ['S39'] }, lang);
      f.ok(`알림 문구 ${lang}`, /100/.test(mail.subject) && /130/.test(mail.html) && !/po\.sharedPriceChanged/.test(mail.html + mail.subject) && !mail.html.includes('<b>S</b>'), mail.subject);
    }
    // ⑥ 매니저가 못 하는 것 — 그리고 정말 안 바뀌었는지
    const a = f.m[38].auth;
    const deny = {
      rename: await request('PUT', `/external-suppliers/${A}`, { name: 'Hacked' }, a), remove: await request('DELETE', `/external-suppliers/${A}`, null, a),
      productDelete: await request('DELETE', `/external-suppliers/${A}/products/${pid}`, null, a), productRename: await f.setPrice(a, A, pid, 'Renamed', 100),
      unit: await request('PUT', `/external-suppliers/${A}/products/${pid}`, { name: 'Flour', unit: 'g', base_quantity: 1, unit_price: 100 }, a),
    };
    for (const [k, r] of Object.entries(deny)) f.ok(`⑥ 매니저 ${k} 403`, r.status === 403, [r.status, r.body]);
    await f.setPrice(a, A, pid, 'Flour', 100, { is_active: false });
    await request('PUT', `/external-suppliers/${A}/active`, { is_active: false }, a);   // 매니저의 «끄기» = 자기 매장만
    const [st] = await q('SELECT c.name, c.status, c.deleted_at, p.name pn, p.is_active, p.deleted_at pd, p.unit FROM supplier_companies c JOIN supplier_products p ON p.id = :p WHERE c.id = :a', { a: A, p: pid });
    f.ok('⑥ 그대로', st.name === `${f.tag} Mart` && st.status === 'active' && !st.deleted_at && st.pn === 'Flour' && Number(st.is_active) === 1 && !st.pd && st.unit === 'kg', st);
    f.ok('⑥ 매니저 끄기는 다른 매장에 영향 없음', (await f.setPrice(f.m[39].auth, A, pid, 'Flour', 101)).status === 200 && (await f.setPrice(a, A, pid, 'Flour', 102)).status === 403);
    // 내 것이 아닌 매장의 관리자
    await x('DELETE FROM restaurant_managers WHERE manager_id = :o AND restaurant_id = 39', { o: f.owner.id });
    f.ok('소유가 아닌 매장은 가격 수정 403', [403, 404].includes((await f.setPrice(f.m[39].auth, A, pid, 'Flour', 103)).status));
  }));
};
