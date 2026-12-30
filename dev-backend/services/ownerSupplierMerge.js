/**
 * 오너 공급업체 — «모든 내 매장에 공유»(올리기) 와 «따로 있는 같은 업체를 하나로 합치기».
 *   설계: /var/www/.claude/fable-design-20261226-owner-supplier-merge.md §3 (Irene 2026-12-26 «권고대로» ①A · ②B)
 *   문서: docs/SUPPLIER_CONTRACT_SYSTEM.md §H-4 · §H-5
 *
 * - 자동 병합 없음 — 오너가 짝을 보고 누른 것만. 새 표·새 사본 없음: 남는 쪽(keeper) 한 줄로 모으고 중복(dup)을 닫는다.
 * - 상품 짝은 **이름 + 단위(내용물 단위·양·포장·주문방식)가 모두 같을 때만**(2026-12-26 Irene — 판정문의 «계보만» 을 바꿈).
 *   단위가 다르면 이름이 같아도 따로 둔다. 가격만 다르면 합치고 **최근 입고가**를 쓴다(입고가 없으면 남는 쪽 값).
 * - 연결 줄(ingredient_seller_products)은 id·값·환산 그대로, 가리키는 업체·상품 번호만 바뀐다 → 발주 이력(FK) 안 깨짐.
 * - 지난 기록은 지우지 않는다: 중복 업체·상품은 숨김(소프트 삭제), 계약 행은 «끝남» 으로 남는다. 재고 수량·로트·원가 무접촉.
 * - 전부 성공 아니면 전부 취소 — 하나라도 막히면 아무것도 안 바뀐다.
 * - 미리보기(dryRun) = 똑같이 해 보고 롤백. 숫자가 실제와 다를 수 없다.
 */
const { Op, QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { ISSUER_MISMATCH_SQL } = require('../utils/supplierShare');

class OwnerSupplierError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

/** 업체 이름 비교 — 앞뒤·겹친 공백과 대소문자 무시. 짝 «후보» 와 같은 이름 공유 막기에만 쓴다. */
const nameKey = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();

const isMonthly = (row) => {
  const pt = row && row.payment_terms && typeof row.payment_terms === 'object' ? row.payment_terms : null;
  return !!(pt && pt.invoice_cycle === 'monthly_soa');
};

/**
 * 업체·상품 번호를 가리키지만 **외부 업체에는 0행**인 칸 (2026-12-26 information_schema 전수 + 개발·운영 실측 0).
 * 한 줄이라도 있으면 합치지 않는다 — 조용히 남겨 두면 닫힌 업체를 가리키게 된다.
 * 옮기는 칸은 mergeOne 안에 있다: 연결 · 발주 · 정기 발주 · 청구서 발행자 · 원가 이력 · 승인 예외 · 옛 suppliers · 상품 · 분류 · 계약.
 */
const ZERO_REFS_COMPANY = [
  ['supplier_product_option_groups', 'supplier_company_id'], ['supplier_customers', 'supplier_company_id'],
  ['supplier_delivery_zones', 'supplier_company_id'], ['supplier_inventory_transactions', 'supplier_company_id'],
  ['supplier_shop_orders', 'supplier_company_id'], ['supplier_subscriptions', 'supplier_company_id'],
  ['users', 'supplier_company_id'], ['supplier_companies', 'copied_from_supplier_company_id'],
  ['payment_customers', 'issuer_id', "issuer_type = 'supplier'"], ['payment_subscriptions', 'issuer_id', "issuer_type = 'supplier'"],
  ['payment_subscriptions', 'payer_id', "payer_type = 'supplier'"], ['user_contexts', 'entity_id', "entity_type = 'supplier'"],
];
const ZERO_REFS_PRODUCT = [
  ['supplier_product_buyers', 'supplier_product_id'], ['supplier_inventory_transactions', 'supplier_product_id'],
  ['supplier_shop_order_items', 'supplier_product_id'], ['supplier_subscriptions', 'supplier_product_id'],
  ['supplier_product_option_group_products', 'product_id'],
];

const sel = (sql, replacements, transaction) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const run = async (sql, replacements, transaction) => {
  const [r] = await sequelize.query(sql, { replacements, transaction });
  return (r && r.affectedRows) || 0;
};

async function ownedRestaurantIds(ownerUserId, transaction) {
  const rows = await sel("SELECT DISTINCT restaurant_id id FROM restaurant_managers WHERE manager_id = :u AND relationship_type = 'ownership'", { u: ownerUserId }, transaction);
  return rows.map(r => Number(r.id));
}

/** 그 매장의 이 업체 마지막 계약 행 상태(없으면 null). */
async function lastStoreRow(companyId, restaurantId, transaction) {
  const { SupplierContract } = require('../models');
  return SupplierContract.findOne({ where: { supplier_company_id: companyId, entity_type: 'restaurant', entity_id: restaurantId }, order: [['id', 'DESC']], transaction });
}

/**
 * 매장 업체를 «오너 공통»으로 올린다 — 호출자가 연 트랜잭션 안에서. 거부는 OwnerSupplierError.
 *   사본을 만들지 않는다: 업체 행 id 는 그대로, 주인만 매장 → 오너(§H-4). 라우트 promote-to-owner 와 합치기가 같이 쓴다.
 */
async function promoteToOwner({ company: sc, restaurantId, ownerUserId, transaction: t }) {
  const { SupplierCompany, SupplierContract, User } = require('../models');
  if (sc.is_system_registered) {
    // 가입 공급업체는 계약이 매장마다 따로다(청구 상대 = 계약 주체) — 상속하지 않는다(§H-3)
    throw new OwnerSupplierError(400, 'MEMBER_SUPPLIER_NOT_PROMOTABLE', 'Platform suppliers keep a contract per restaurant and cannot be shared to all your restaurants');
  }
  if (sc.registered_by_entity_type === 'owner') {
    throw new OwnerSupplierError(400, 'ALREADY_SHARED', 'This supplier is already shared to all your restaurants');
  }
  if (sc.registered_by_entity_type !== 'restaurant' || Number(sc.registered_by_entity_id) !== Number(restaurantId)) {
    throw new OwnerSupplierError(403, 'NOT_YOUR_SUPPLIER', 'Not a supplier of this restaurant');
  }
  // 같은 이름의 켜진 공통 업체가 이미 있으면 막는다 — 두 번째도 올라가면 모든 매장에 같은 업체가 두 장 보인다(§4 G1).
  //   오너 행을 잠가 동시 요청도 하나만 통과.
  await User.findByPk(ownerUserId, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });
  const shared = await SupplierCompany.findAll({
    where: { registered_by_entity_type: 'owner', registered_by_entity_id: ownerUserId, is_system_registered: false, status: 'active' },
    attributes: ['id', 'name'], transaction: t,
  });
  const sameIds = shared.filter(s => nameKey(s.name) === nameKey(sc.name)).map(s => s.id);
  if (sameIds.length && await SupplierContract.count({ where: { supplier_company_id: { [Op.in]: sameIds }, entity_type: 'owner', entity_id: ownerUserId, status: 'active' }, transaction: t })) {
    throw new OwnerSupplierError(409, 'SAME_NAME_ALREADY_SHARED', 'A supplier with the same name is already shared to all your restaurants. Sharing this one too would show it twice in every restaurant.');
  }
  const storeRows = await SupplierContract.findAll({
    where: { supplier_company_id: sc.id, entity_type: 'restaurant', entity_id: restaurantId }, order: [['id', 'DESC']], transaction: t,
  });
  const active = storeRows.find(r => r.status === 'active') || null;
  if (isMonthly(active)) {
    // 오너 등록 업체는 월 정산서를 지원하지 않는다(계약 행이 오너 것 하나라 발행기가 매장을 못 찾는다 — Irene 컨펌 ⑥)
    throw new OwnerSupplierError(400, 'MONTHLY_BILLING_STORE_ONLY', 'This supplier bills this restaurant by monthly statement. Monthly billing stays per restaurant, so it cannot be shared.');
  }
  const pt = (active && active.payment_terms && typeof active.payment_terms === 'object') ? active.payment_terms : null;
  try {
    await sc.update({ registered_by_entity_type: 'owner', registered_by_entity_id: ownerUserId }, { transaction: t });
  } catch (err) {
    if (err && (err.name === 'SequelizeUniqueConstraintError' || /uq_supplier_company_live_copy/.test(String(err.message)))) {
      // 같은 브랜드 원본의 사본이 이미 오너 공통에 있다 — 자동으로 합치지 않는다(§H-3 §1-C)
      throw new OwnerSupplierError(409, 'ALREADY_PROMOTED_COPY', 'A copy of the same brand supplier is already shared to all your restaurants. Use that one and turn this copy off for this restaurant.');
    }
    throw err;
  }
  const ownerContract = await SupplierContract.create({
    entity_type: 'owner', entity_id: ownerUserId, supplier_company_id: sc.id,
    status: 'active', requested_by_user_id: ownerUserId, ...(pt ? { payment_terms: pt } : {}),
  }, { transaction: t });
  // 매장 자기 행은 모두 지운다(«다시 켜기 = 자기 행 삭제» 와 같은 손 — 남기면 오너가 꺼도 이 매장만 계속 발주한다)
  await SupplierContract.destroy({ where: { supplier_company_id: sc.id, entity_type: 'restaurant', entity_id: restaurantId }, transaction: t });
  return ownerContract;
}

const norm = (v) => String(v || '').trim().toLowerCase();
/** 단위가 같은가 — 내용물 단위 · 포장 1개에 든 양 · 포장 이름 · 주문방식. */
const sameUnit = (a, b) => norm(a.unit) === norm(b.unit) && norm(a.package_unit) === norm(b.package_unit)
  && Number(a.base_quantity || 0) === Number(b.base_quantity || 0)
  && (a.order_mode || 'pack') === (b.order_mode || 'pack');

/**
 * dup 상품마다 keeper 의 어느 상품과 같은지 — 이름과 단위가 **모두** 같고 짝이 하나로 정해질 때만. 읽기만.
 *   같은 이름·단위가 여러 개면 원본 번호(계보)로만 가리고, 그래도 안 정해지면 따로 둔다.
 */
function matchProducts(dupProducts, keepProducts) {
  const same = (a, b) => nameKey(a.name) === nameKey(b.name) && sameUnit(a, b);
  const lineage = (a, b) => Number(a.copied_from_supplier_product_id) === Number(b.id) || Number(b.copied_from_supplier_product_id) === Number(a.id);
  const matched = []; const moved = []; const unitDiffers = []; const used = new Set();
  for (const p of dupProducts) {
    const cands = keepProducts.filter(k => same(p, k));
    let target = null;
    if (cands.length === 1 && dupProducts.filter(d => same(d, cands[0])).length === 1) target = cands[0];
    else if (cands.length) { const l = cands.filter(k => lineage(p, k)); if (l.length === 1) target = l[0]; }
    if (target && !used.has(target.id)) { used.add(target.id); matched.push({ from: p, to: target }); continue; }
    if (!cands.length) {
      const other = keepProducts.find(k => nameKey(k.name) === nameKey(p.name));
      if (other) unitDiffers.push({ name: p.name, from_unit: unitText(p), to_unit: unitText(other) });
    }
    moved.push(p);
  }
  return { matched, moved, unitDiffers };
}
const unitText = (p) => `${Number(p.base_quantity || 1)} ${p.unit || '—'}${p.package_unit ? ` / ${p.package_unit}` : ''}`;

/** 두 상품 중 마지막에 실제로 입고된 단가(대조했으면 청구가). 입고가 없으면 null. */
async function lastReceivedPrice(productIds, t) {
  const [r] = await sel(`SELECT COALESCE(i.invoiced_unit_price, i.unit_price) price, l.seller_product_id product_id, COALESCE(o.received_at, o.updated_at) at
      FROM purchase_order_items i JOIN purchase_orders o ON o.id = i.purchase_order_id AND o.deleted_at IS NULL
      JOIN ingredient_seller_products l ON l.id = i.ingredient_seller_product_id
     WHERE l.seller_type = 'supplier' AND l.seller_product_id IN (:ids) AND i.quantity_received > 0 AND i.options IS NULL AND COALESCE(i.invoiced_unit_price, i.unit_price) > 0
     ORDER BY at DESC, i.id DESC LIMIT 1`, { ids: productIds }, t);
  return r ? Number(r.price) : null;
}

/** 업체 정보 중 오너가 고를 묶음 — 연락처 · 배송 조건 · 결제 정보. */
const DETAIL_GROUPS = {
  contact: ['email', 'phone', 'website', 'address', 'address_line_2', 'city', 'state', 'postal_code', 'country'],
  delivery: ['min_order_amount', 'delivery_fee', 'order_schedule'],
  payment: ['currency', 'bank_name', 'bank_account', 'bank_account_name'],
};
// 기본값만 들어 있어 «적어 둔 것» 이 아닌 칸 — 이것만 있으면 빈 묶음으로 본다
const DETAIL_DEFAULTS = new Set(['country', 'currency']);
function detailValues(row, cols) {
  const o = {};
  for (const c of cols) {
    let v = row[c];
    if (v && typeof v === 'object') v = JSON.stringify(v);
    o[c] = v === null || v === undefined ? '' : (['min_order_amount', 'delivery_fee'].includes(c) && v !== '' ? String(Number(v)) : String(v).trim());
  }
  return o;
}
/**
 * 묶음마다: 적힌 곳이 하나뿐이거나 모두 같으면 그대로(고를 것 없음), 서로 다르면 conflicts 로 — 오너가 고른다.
 * @returns {{ conflicts:[{group, options:[{supplier_id, values}]}], auto:{group:supplier_id} }}
 */
function detailConflicts(rows) {
  const conflicts = []; const auto = {};
  for (const [group, cols] of Object.entries(DETAIL_GROUPS)) {
    const opts = rows.map(r => ({ supplier_id: r.id, values: detailValues(r, cols) }))
      .filter(o => Object.entries(o.values).some(([k, v]) => v !== '' && !DETAIL_DEFAULTS.has(k)));
    const distinct = new Set(opts.map(o => JSON.stringify(o.values).toLowerCase()));
    if (distinct.size > 1) conflicts.push({ group, options: opts });
    else if (opts.length) auto[group] = opts[0].supplier_id;
  }
  return { conflicts, auto };
}

/** 합칠 업체 하나 — 막힘이면 아무것도 쓰지 않고 { blocked } 를 돌려준다. */
async function mergeOne({ keeper, dup, keeperWasShared, ownerUserId, user, t }) {
  const { SupplierProduct, SupplierProductCategory, SupplierContract } = require('../models');
  const { generateCode } = require('../utils/codeGenerator');
  const rid = Number(dup.registered_by_entity_id);
  const base = { id: dup.id, name: dup.name, restaurant_id: rid };

  const dupProducts = await SupplierProduct.findAll({ where: { supplier_company_id: dup.id }, order: [['id', 'ASC']], transaction: t });
  const keepProducts = await SupplierProduct.findAll({ where: { supplier_company_id: keeper.id }, transaction: t });
  const links = await sel(`SELECT id, ingredient_id, product_ingredient_id, product_id, brand_product_id, buyer_restaurant_id, seller_product_id
      FROM ingredient_seller_products WHERE seller_type = 'supplier' AND seller_entity_id = :d ORDER BY id FOR UPDATE`, { d: dup.id }, t);
  const { matched, moved, unitDiffers } = matchProducts(dupProducts, keepProducts);
  const map = new Map(matched.map(m => [Number(m.from.id), Number(m.to.id)]));

  // ── 막힘 확인 (쓰기 전) ──
  const productIds = (await SupplierProduct.findAll({ where: { supplier_company_id: dup.id }, attributes: ['id'], paranoid: false, raw: true, transaction: t })).map(p => Number(p.id));
  for (const [table, col, extra] of ZERO_REFS_COMPANY) {
    const [r] = await sel(`SELECT COUNT(*) n FROM ${table} WHERE ${extra ? `${extra} AND ` : ''}${col} = :d`, { d: dup.id }, t);
    if (Number(r.n)) return { ...base, blocked: { code: 'UNSUPPORTED_DATA', detail: table } };
  }
  if (productIds.length) for (const [table, col] of ZERO_REFS_PRODUCT) {
    const [r] = await sel(`SELECT COUNT(*) n FROM ${table} WHERE ${col} IN (:ids)`, { ids: productIds }, t);
    if (Number(r.n)) return { ...base, blocked: { code: 'UNSUPPORTED_DATA', detail: table } };
  }
  const own = new Set(productIds);
  const broken = links.filter(l => l.seller_product_id && !own.has(Number(l.seller_product_id)));
  if (broken.length) return { ...base, blocked: { code: 'BROKEN_LINKS', detail: broken.map(l => l.id).join(',') } };
  // 한 재고아이템이 합친 뒤 같은 상품에 두 번 연결되면 사람이 먼저 하나를 고른다 — 자동으로 버리지 않는다
  const linkKey = (l, sp) => [l.ingredient_id, l.product_ingredient_id, l.product_id, l.brand_product_id, l.buyer_restaurant_id].map(v => v || 0).join(':') + `#${sp}`;
  const keepLinks = await sel(`SELECT id, ingredient_id, product_ingredient_id, product_id, brand_product_id, buyer_restaurant_id, seller_product_id
      FROM ingredient_seller_products WHERE seller_type = 'supplier' AND seller_entity_id = :k`, { k: keeper.id }, t);
  const seen = new Set(keepLinks.map(l => linkKey(l, l.seller_product_id)));
  const doubles = [];
  for (const l of links) {
    const to = map.get(Number(l.seller_product_id));
    if (!to) continue;
    const k = linkKey(l, to);
    if (seen.has(k)) doubles.push(l); else seen.add(k);
  }
  if (doubles.length) {
    const names = new Map(dupProducts.map(p => [Number(p.id), p.name]));
    return { ...base, blocked: { code: 'DOUBLE_LINK', products: [...new Set(doubles.map(l => names.get(Number(l.seller_product_id))))] } };
  }

  const [issuerBefore] = await sel(`SELECT COUNT(*) n ${ISSUER_MISMATCH_SQL} AND p.seller_type = 'supplier' AND p.seller_entity_id IN (:ids)`, { ids: [dup.id, keeper.id] }, t);

  // ── 1. 맞추지 못한 상품은 keeper 로 옮긴다 (분류는 같은 이름을 찾거나 만들고, SKU 가 겹치면 새 번호) ──
  const cats = await SupplierProductCategory.findAll({ where: { supplier_company_id: { [Op.in]: [keeper.id, dup.id] } }, transaction: t });
  const keepCats = new Map(cats.filter(c => c.supplier_company_id === keeper.id).map(c => [nameKey(c.name), c.id]));
  const dupCats = new Map(cats.filter(c => c.supplier_company_id === dup.id).map(c => [c.id, c]));
  const skus = new Set(keepProducts.map(p => String(p.sku || '').toLowerCase()).filter(Boolean));
  const newSkus = [];
  for (const p of moved) {
    let category_id = null;
    const c = p.category_id ? dupCats.get(p.category_id) : null;
    if (c) {
      if (!keepCats.has(nameKey(c.name))) {
        const nc = await SupplierProductCategory.create({ supplier_company_id: keeper.id, name: c.name, emoji: c.emoji, sort_order: c.sort_order, is_active: c.is_active }, { transaction: t });
        keepCats.set(nameKey(c.name), nc.id);
      }
      category_id = keepCats.get(nameKey(c.name));
    }
    let sku = p.sku;
    if (sku && skus.has(String(sku).toLowerCase())) {
      sku = await generateCode(SupplierProduct, `SP-${keeper.id}`, { field: 'sku', padLength: 4, whereClause: { supplier_company_id: keeper.id }, transaction: t });
      newSkus.push({ id: p.id, name: p.name, from: p.sku, to: sku });
    }
    if (sku) skus.add(String(sku).toLowerCase());
    await p.update({ supplier_company_id: keeper.id, category_id, sku }, { transaction: t });
  }
  // 이미 지워진 상품을 가리키는 연결 — 지워진 채로 같이 옮긴다(연결의 업체와 상품의 업체가 어긋나지 않게)
  const live = new Set(dupProducts.map(p => Number(p.id)));
  const deadLinked = [...new Set(links.map(l => Number(l.seller_product_id)).filter(id => id && !live.has(id)))];
  if (deadLinked.length) await run('UPDATE supplier_products SET supplier_company_id = :k WHERE id IN (:ids)', { k: keeper.id, ids: deadLinked }, t);

  // ── 2. 연결 줄 — 행 id·값·환산·선호·켜짐 그대로, 가리키는 번호만 ──
  for (const l of links) {
    const sp = l.seller_product_id ? (map.get(Number(l.seller_product_id)) || Number(l.seller_product_id)) : null;
    await run('UPDATE ingredient_seller_products SET seller_entity_id = :k, seller_product_id = :sp WHERE id = :id', { k: keeper.id, sp, id: l.id }, t);
  }

  // ── 2-1. 가격이 다른 짝 — 최근 입고가로(없으면 남는 쪽 값). 다음 발주부터만: 원가·재고·지난 발주는 그대로 ──
  const { changePrice } = require('./supplierPriceEdit');
  const priceDifferences = [];
  for (const m of matched) {
    if (m.to.is_active === false && m.from.is_active !== false) await m.to.update({ is_active: true }, { transaction: t });   // 한쪽이라도 쓰던 상품은 켜 둔다
    const a = Number(m.from.unit_price); const b = Number(m.to.unit_price);
    if (Math.abs(a - b) < 0.0001) continue;
    const received = await lastReceivedPrice([m.from.id, m.to.id], t);
    const use = received !== null ? received : b;
    // 연결 줄도 고른 값으로 — 안 그러면 합친 매장이 옛 사본 가격으로 발주한다
    await run("UPDATE ingredient_seller_products SET unit_price = :p WHERE seller_type = 'supplier' AND seller_product_id = :id", { p: use, id: m.to.id }, t);
    await changePrice({ company: keeper, product: m.to, to: use, buyerEntity: { type: 'owner', id: ownerUserId }, user, note: 'merge', transaction: t });
    priceDifferences.push({ name: m.to.name, sku: m.to.sku, merged: a, kept: b, use, from_receipt: received !== null });
  }

  // ── 3. 업체 번호를 가리키는 나머지 ──
  const idsOf = async (table, where) => (await sel(`SELECT id FROM ${table} WHERE ${where}`, { d: dup.id }, t)).map(r => Number(r.id));
  const SELLER = "seller_type = 'supplier' AND seller_entity_id = :d";
  const undo = {
    orders: await idsOf('purchase_orders', SELLER), schedules: await idsOf('purchase_order_schedules', SELLER),
    invoices: await idsOf('invoices', "issuer_type = 'supplier' AND issuer_id = :d"), cost_logs: await idsOf('cost_change_logs', SELLER),
    legacy_suppliers: await idsOf('suppliers', 'supplier_company_id = :d'),
  };
  const R = { d: dup.id, k: keeper.id };
  const orders = await run(`UPDATE purchase_orders SET seller_entity_id = :k WHERE ${SELLER}`, R, t);
  const schedules = await run(`UPDATE purchase_order_schedules SET seller_entity_id = :k WHERE ${SELLER}`, R, t);
  const invoices = await run("UPDATE invoices SET issuer_id = :k WHERE issuer_type = 'supplier' AND issuer_id = :d", R, t);
  const costLogs = await run(`UPDATE cost_change_logs SET seller_entity_id = :k WHERE ${SELLER}`, R, t);
  await run('UPDATE suppliers SET supplier_company_id = :k WHERE supplier_company_id = :d', R, t);
  // 오너 승인 예외(그 매장의 «이 업체는 안 물어봐도 됨») — 매장마다 업체당 하나(유니크). 이미 있으면 겹치는 줄만 뺀다
  const EX = "scope = 'seller' AND seller_type = 'supplier'";
  const exemptionRows = await sel(`SELECT * FROM po_approval_exemptions WHERE ${EX} AND target_id = :d`, { d: dup.id }, t);   // 겹쳐서 빠지는 줄도 기록에 남는다
  await run(`DELETE d FROM po_approval_exemptions d JOIN po_approval_exemptions k ON k.restaurant_id = d.restaurant_id AND k.scope = d.scope AND k.seller_type = d.seller_type AND k.target_id = :k
      WHERE d.scope = 'seller' AND d.seller_type = 'supplier' AND d.target_id = :d`, R, t);
  const exemptions = await run(`UPDATE po_approval_exemptions SET target_id = :k WHERE ${EX} AND target_id = :d`, R, t);

  const [issuerAfter] = await sel(`SELECT COUNT(*) n ${ISSUER_MISMATCH_SQL} AND p.seller_type = 'supplier' AND p.seller_entity_id = :k`, { k: keeper.id }, t);
  if (Number(issuerAfter.n) > Number(issuerBefore.n)) throw new OwnerSupplierError(409, 'ISSUER_MISMATCH', 'Some orders would point to a different supplier than their invoice — nothing was changed.');

  // ── 4. 켜짐/꺼짐 — 그 매장이 «쓰고 있던 상태» 를 지킨다 ──
  //   dup 을 꺼 뒀으면 합친 뒤에도 그 매장에선 꺼진 채. 단 이미 공유된 keeper 를 그 매장이 켜 두고 있었으면 켜진 채로 둔다.
  //   dup 을 켜 뒀으면 keeper 를 꺼 둔 행이 있어도 지운다(쓰던 업체가 합치기로 사라지지 않게).
  const dupRow = await lastStoreRow(dup.id, rid, t);
  const keepRow = await lastStoreRow(keeper.id, rid, t);
  const dupOff = !!dupRow && dupRow.status !== 'active';
  const keeperOnHere = keeperWasShared && !(keepRow && keepRow.status !== 'active');
  const staysOff = dupOff && !keeperOnHere;
  await SupplierContract.destroy({ where: { supplier_company_id: keeper.id, entity_type: 'restaurant', entity_id: rid }, transaction: t });
  if (staysOff) {
    await SupplierContract.create({
      supplier_company_id: keeper.id, entity_type: 'restaurant', entity_id: rid, status: 'terminated',
      requested_by_user_id: (dupRow && dupRow.requested_by_user_id) || 1, terminated_by: 'buyer',
      terminated_by_user_id: dupRow.terminated_by_user_id || null, terminated_at: dupRow.terminated_at || new Date(),
    }, { transaction: t });
  }
  // 지난 계약 기록은 지우지 않고 «끝남» 으로 남긴다
  await SupplierContract.update({ status: 'terminated', terminated_by: 'system', terminated_at: new Date(), terminated_by_user_id: ownerUserId, termination_reason: `Merged into supplier #${keeper.id}` },
    { where: { supplier_company_id: dup.id, status: { [Op.ne]: 'terminated' } }, transaction: t });

  // ── 5. 닫기 ──
  if (matched.length) await SupplierProduct.destroy({ where: { id: { [Op.in]: matched.map(m => m.from.id) } }, transaction: t });
  await dup.update({ status: 'inactive', operation_settings: { ...(dup.operation_settings || {}), merged_into: keeper.id } }, { transaction: t });
  await dup.destroy({ transaction: t });

  return {
    ...base, merged: true,
    products_matched: matched.length, products_moved: moved.length, unit_differs: unitDiffers,
    links: links.length, orders, schedules, invoices, cost_logs: costLogs, approval_exemptions: exemptions,
    price_differences: priceDifferences,
    new_skus: newSkus, stays_off: staysOff,
    _undo: {
      ...undo, exemptions_before: exemptionRows, product_map: matched.map(m => [m.from.id, m.to.id]), products_moved: moved.map(p => p.id), products_moved_deleted: deadLinked,
      links: links.map(l => [l.id, l.seller_product_id]), new_skus: newSkus, contract: dupRow ? dupRow.get({ plain: true }) : null,
    },
  };
}

/**
 * 따로 있는 같은 업체들을 하나로. 한 트랜잭션.
 * @returns {{ dry_run, keeper:{id,name,promoted}, results:[…] }}
 */
async function mergeIntoOwnerSupplier({ ownerUserId, keeperId, dupIds, details = {}, dryRun = true, user, req }) {
  const { SupplierCompany, SupplierContract, User } = require('../models');
  const ActivityLog = require('../models/ActivityLog');
  const ids = [...new Set((Array.isArray(dupIds) ? dupIds : []).map(Number))];
  if (!Number.isInteger(keeperId) || !ids.length || ids.length > 20 || ids.some(i => !Number.isInteger(i)) || ids.includes(keeperId)) {
    throw new OwnerSupplierError(400, 'BAD_REQUEST', 'Choose one supplier to keep and at least one other to merge into it.');
  }
  if (!dryRun) {
    // 먼저 같은 요청을 해 보고(롤백) 될 때만 백업을 뜬다 — 거절될 요청이 백업을 쌓지 않게
    const pre = await mergeIntoOwnerSupplier({ ownerUserId, keeperId, dupIds, details, dryRun: true, user, req });
    if (pre.can_merge) {
      try { await require('./supplierMergeBackup').backupBeforeMerge(); } catch (e) {
        console.error('[supplier-merge] backup failed — merge not started:', e.message);
        throw new OwnerSupplierError(503, 'BACKUP_FAILED', 'Could not make a backup first, so nothing was merged. Please try again later.');
      }
    }
  }
  const t = await sequelize.transaction();
  try {
    // 오너 행 → 업체 행(번호순) 순서로 잠근다 — 두 번 눌러도 하나씩, 공유(promote)와도 겹치지 않게
    await User.findByPk(ownerUserId, { attributes: ['id'], transaction: t, lock: t.LOCK.UPDATE });
    const rows = await SupplierCompany.findAll({ where: { id: { [Op.in]: [keeperId, ...ids] } }, order: [['id', 'ASC']], paranoid: false, transaction: t, lock: t.LOCK.UPDATE });
    const byId = new Map(rows.map(r => [Number(r.id), r]));
    const owned = new Set(await ownedRestaurantIds(ownerUserId, t));
    const keeper = byId.get(keeperId);
    if (!keeper || keeper.deleted_at) throw new OwnerSupplierError(404, 'NOT_FOUND', 'Supplier not found');
    const mine = (c) => (c.registered_by_entity_type === 'restaurant' && owned.has(Number(c.registered_by_entity_id)));
    const keeperWasShared = keeper.registered_by_entity_type === 'owner' && Number(keeper.registered_by_entity_id) === Number(ownerUserId);
    if (!keeperWasShared && !mine(keeper)) throw new OwnerSupplierError(403, 'NOT_YOUR_SUPPLIER', 'Not your supplier');
    if (keeper.is_system_registered) throw new OwnerSupplierError(400, 'MEMBER_SUPPLIER', 'Platform suppliers keep a contract per restaurant and cannot be merged.');
    if (keeper.status !== 'active') throw new OwnerSupplierError(400, 'KEEPER_INACTIVE', 'The supplier to keep has been removed. Choose another one.');
    const keeperStore = keeperWasShared ? null : Number(keeper.registered_by_entity_id);

    const dups = []; const results = [];
    for (const id of ids.sort((a, b) => a - b)) {
      const d = byId.get(id);
      if (!d) throw new OwnerSupplierError(404, 'NOT_FOUND', 'Supplier not found');
      if (!mine(d)) throw new OwnerSupplierError(403, 'NOT_YOUR_SUPPLIER', 'Only suppliers of your own restaurants can be merged');
      if (d.deleted_at) {
        const into = d.operation_settings && Number(d.operation_settings.merged_into);
        if (into !== keeperId) throw new OwnerSupplierError(404, 'NOT_FOUND', 'Supplier not found');
        results.push({ id: d.id, name: d.name, restaurant_id: Number(d.registered_by_entity_id), already_merged: true });
        continue;
      }
      if (d.is_system_registered) throw new OwnerSupplierError(400, 'MEMBER_SUPPLIER', 'Platform suppliers keep a contract per restaurant and cannot be merged.');
      if (keeperStore && Number(d.registered_by_entity_id) === keeperStore) throw new OwnerSupplierError(400, 'SAME_RESTAURANT', 'Both suppliers belong to the same restaurant.');
      const monthly = await SupplierContract.findAll({ where: { supplier_company_id: d.id, status: 'active' }, transaction: t });
      if (monthly.some(isMonthly)) throw new OwnerSupplierError(400, 'MONTHLY_BILLING_STORE_ONLY', `${d.name} bills a restaurant by monthly statement. Monthly billing stays per restaurant, so it cannot be merged.`);
      dups.push(d);
    }

    // 연락처·배송·결제 정보가 서로 다르면 오너가 어느 쪽을 쓸지 고른다 — 안 고르고는 실행하지 않는다
    const all = [keeper, ...dups];
    const { conflicts, auto } = detailConflicts(all);
    const before = Object.fromEntries(Object.values(DETAIL_GROUPS).flat().map(c => [c, keeper[c]]));
    const chosen = { ...auto };
    for (const c of dups.length ? conflicts : []) {
      const pick = Number(details && details[c.group]);
      if (c.options.some(o => Number(o.supplier_id) === pick)) chosen[c.group] = pick;
      else if (!dryRun) throw new OwnerSupplierError(400, 'CHOOSE_DETAILS', 'The suppliers have different contact, delivery or payment details. Choose which one to keep.');
    }

    let promoted = false;
    if (dups.length && !keeperWasShared) {
      // 남길 업체를 그 매장이 꺼 뒀으면 올린 뒤에도 그 매장에선 꺼진 채로 둔다
      const row = await lastStoreRow(keeper.id, keeperStore, t);
      const off = row && row.status !== 'active' ? row.get({ plain: true }) : null;
      await promoteToOwner({ company: keeper, restaurantId: keeperStore, ownerUserId, transaction: t });
      if (off) {
        await SupplierContract.create({
          supplier_company_id: keeper.id, entity_type: 'restaurant', entity_id: keeperStore, status: 'terminated', requested_by_user_id: off.requested_by_user_id || ownerUserId,
          terminated_by: 'buyer', terminated_by_user_id: off.terminated_by_user_id, terminated_at: off.terminated_at || new Date(),
        }, { transaction: t });
      }
      promoted = true;
    }
    for (const d of dups) {
      const r = await mergeOne({ keeper, dup: d, keeperWasShared, ownerUserId, user, t });
      const { _undo, ...pub } = r;
      results.push(pub);
      if (r.merged && !dryRun) {
        // 되돌림 버튼은 없다 — 되돌려야 하면 이 기록으로 역순 (같은 트랜잭션: 기록 없이 합쳐지는 일이 없게)
        await ActivityLog.create({
          restaurant_id: d.registered_by_entity_id, user_id: ownerUserId, username: (user && (user.username || user.email)) || 'owner', full_name: (user && (user.name || user.full_name)) || null,
          action_type: 'update', entity_type: 'supplier_merge', entity_id: String(d.id), entity_name: String(d.name).slice(0, 200),
          changes: { merged_into: keeper.id, keeper_name: keeper.name, keeper_promoted_from_restaurant: promoted ? keeperStore : null, keeper_details_before: before, ..._undo },
          description: `Supplier «${d.name}» (#${d.id}) merged into shared supplier «${keeper.name}» (#${keeper.id})`,
          ip_address: (req && req.ip) || null, user_agent: (req && req.get && req.get('User-Agent')) || null,
        }, { transaction: t });
      }
    }
    if (dups.length) {
      const patch = {};
      for (const [group, sid] of Object.entries(chosen)) {
        const src = all.find(r => Number(r.id) === Number(sid));
        if (src && src.id !== keeper.id) for (const c of DETAIL_GROUPS[group]) patch[c] = src[c];
      }
      if (Object.keys(patch).length) await keeper.update(patch, { transaction: t });
    }
    // 전부 성공 아니면 전부 취소 — 하나라도 막히면 아무것도 바뀌지 않는다
    const blocked = results.filter(r => r.blocked);
    const any = results.some(r => r.merged);
    if (dryRun || blocked.length || !any) await t.rollback(); else await t.commit();
    if (!dryRun && blocked.length) {
      const e = new OwnerSupplierError(409, 'MERGE_BLOCKED', 'Nothing was changed. Fix the listed items first, then try again.');
      e.data = { results: blocked };
      throw e;
    }
    return { dry_run: !!dryRun, can_merge: any && !blocked.length, keeper: { id: keeper.id, name: keeper.name, promoted: promoted && any && !blocked.length }, detail_conflicts: dups.length ? conflicts : [], results };
  } catch (err) {
    if (!t.finished) await t.rollback();
    throw err;
  }
}

/** 오너 화면 «매장마다 따로 있는 같은 공급업체» — 이름이 같은 외부 업체가 2곳 이상(공통 + 매장, 또는 매장 + 다른 매장). 읽기만. */
async function mergeCandidates(ownerUserId) {
  const { SupplierCompany } = require('../models');
  const owned = await ownedRestaurantIds(ownerUserId);
  if (!owned.length) return [];
  const rows = await SupplierCompany.findAll({
    where: {
      is_system_registered: false, status: 'active',
      [Op.or]: [
        { registered_by_entity_type: 'restaurant', registered_by_entity_id: { [Op.in]: owned } },
        { registered_by_entity_type: 'owner', registered_by_entity_id: ownerUserId },
      ],
    },
    attributes: ['id', 'name', 'registered_by_entity_type', 'registered_by_entity_id'], order: [['id', 'ASC']], raw: true,
  });
  const groups = new Map();
  for (const r of rows) groups.set(nameKey(r.name), [...(groups.get(nameKey(r.name)) || []), r]);
  const picked = [...groups.values()].filter(g => g.some(r => r.registered_by_entity_type === 'restaurant')
    && new Set(g.map(r => `${r.registered_by_entity_type}:${r.registered_by_entity_id}`)).size > 1);
  const ids = picked.flat().map(r => r.id);
  if (!ids.length) return [];
  const count = async (sql) => new Map((await sel(sql, { ids })).map(r => [Number(r.id), Number(r.n)]));
  const products = await count('SELECT supplier_company_id id, COUNT(*) n FROM supplier_products WHERE supplier_company_id IN (:ids) AND deleted_at IS NULL GROUP BY 1');
  const links = await count("SELECT seller_entity_id id, COUNT(*) n FROM ingredient_seller_products WHERE seller_type = 'supplier' AND seller_entity_id IN (:ids) GROUP BY 1");
  const orders = await count("SELECT seller_entity_id id, COUNT(*) n FROM purchase_orders WHERE seller_type = 'supplier' AND seller_entity_id IN (:ids) AND deleted_at IS NULL GROUP BY 1");
  const names = new Map((await sel('SELECT id, name FROM restaurants WHERE id IN (:owned)', { owned })).map(r => [Number(r.id), r.name]));
  return picked.map(g => ({
    name: g[0].name,
    suppliers: g.map(r => ({
      id: r.id, name: r.name, scope: r.registered_by_entity_type === 'owner' ? 'owner' : 'restaurant',
      restaurant_id: r.registered_by_entity_type === 'restaurant' ? r.registered_by_entity_id : null,
      restaurant_name: r.registered_by_entity_type === 'restaurant' ? (names.get(Number(r.registered_by_entity_id)) || null) : null,
      product_count: products.get(r.id) || 0, link_count: links.get(r.id) || 0, order_count: orders.get(r.id) || 0,
    })),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { promoteToOwner, mergeIntoOwnerSupplier, mergeCandidates, matchProducts, detailConflicts, OwnerSupplierError };
