/**
 * 발주 수령 — 재고 반영 **단일 소스** (P4-2, 2026-09-02).
 *
 * 왜 뺐나: 같은 일을 `/purchase-orders/:id/receive`(385줄)와 `mark-received`(155줄)가
 * **따로 적고 있었다.** 프로덕트 분기·BG 재고아이템 분기·재료(배치+원장+가중평균원가+오버레이)
 * 세 갈래가 두 벌씩 있어, 한쪽만 고치면 조용히 갈라진다
 * (실제로 P1 에서 `track_stock` 게이트를 지울 때 두 곳을 따로 고쳐야 했다).
 * 설계: docs/PURCHASE_ORDER_SYSTEM.md §5-3 "receive 본체를 서비스로 빼서 공유(복제 금지)".
 *
 * ⚠ 이 추출은 **동작 변경 0** 이 목적이다. 두 호출부의 다른 점은 **인자로** 남긴다:
 *   - note        : "PO x mark-received" / "PO x receive" (원장·배치 메모 문구가 다르다)
 *   - lockIngredient: receive 만 재료 행을 잠근다(FIFO 차감과의 경합 방지). mark-received 는
 *                     원래 안 잠갔다 — 여기서 임의로 잠그면 그게 동작 변경이다.
 *   - currentStock : receive 는 한 아이템의 여러 split 을 이어 처리하므로 직전 결과를 물려준다.
 * 결제(P4-3)는 이 파일에 넣지 않는다 — 수령과 결제는 다른 계약이다.
 */
const {
  Ingredient,
  ProductIngredient,
  InventoryBatch,
  InventoryTransaction,
  RestaurantIngredientCost,
} = require('../models');
const { stockFor, applyStock } = require('../utils/brandStockAccess');
const stockLedger = require('./stockLedger');

/** 이 줄로 들어온 가격(청구가 우선) ÷ 환산 = 취급단위 1 의 값 */
const incomingPerStockUnit = (item) => {
  const price = item.invoiced_unit_price != null ? item.invoiced_unit_price : item.unit_price;
  return (parseFloat(price) || 0) / (parseFloat(item.unit_conversion) || 1);
};

/**
 * 레시피 없는 프로덕트로 입고 — 수량이 프로덕트 행에 산다(2026-09-01 P1).
 * 소유권을 여기서 다시 검사한다: 남의 프로덕트로 입고가 흘러가면 재고가 조용히 남에게 간다.
 */
async function receiveIntoProduct({ item, po, delta, userId, t, note }) {
  const isBrandSide = !!item.brand_product_id;
  const id = isBrandSide ? item.brand_product_id : item.product_id;
  const Model = require(isBrandSide ? '../models/BrandProduct' : '../models/Product');
  const prod = await Model.findByPk(id, { lock: t.LOCK.UPDATE, transaction: t });
  if (!prod) return { ok: false, message: `Product ${id} not found` };

  if (isBrandSide) {
    if (po.entity_type !== 'brand') return { ok: false, message: `Product ${id} is a brand product but PO buyer is ${po.entity_type}` };
    const Brand = require('../models/Brand');
    const brand = await Brand.findByPk(po.entity_id, { transaction: t });
    const ownerOk = brand && prod.owner_user_id != null && parseInt(brand.owner_id, 10) === parseInt(prod.owner_user_id, 10);
    if (!ownerOk) return { ok: false, message: `Product ${id} does not belong to this buyer` };
  } else {
    if (po.entity_type !== 'restaurant' || parseInt(prod.restaurant_id, 10) !== parseInt(po.entity_id, 10)) {
      return { ok: false, message: `Product ${id} does not belong to this buyer` };
    }
  }

  // 브랜드 프로덕트 자체 재고는 주문 단위(포장단위)로 센다 — «재고 단위» 칸이 비면 포장단위 라벨(§5-12 A).
  //   매장 프로덕트(products)는 stock_unit 이 늘 차 있어 종전 그대로다.
  const unit = isBrandSide ? require('../utils/poLineSpec').selfStockUnit(prod, prod.unit || null) : (prod.stock_unit || prod.unit || null);
  // 재고 + 장부(금액 = 들어온 가격) — services/stockLedger 단일 함수
  const { after: next } = await stockLedger.record({
    target: { kind: isBrandSide ? 'brand_product' : 'product', row: prod },
    entity: { type: po.entity_type, id: po.entity_id }, type: 'purchase', delta,
    unit, cost: { unit_cost: incomingPerStockUnit(item), base_quantity: 1 },
    refs: { purchase_order_id: po.id }, notes: note, userId, transaction: t,
  });
  return { ok: true, stockAfter: next };
}

/** BG 재고아이템(ProductIngredient) 입고 — 배치·가중평균 없이 수량과 원장만. */
async function receiveIntoProductIngredient({ item, po, quantity, userId, t, note, pIng }) {
  const target = pIng || await ProductIngredient.findByPk(item.product_ingredient_id, { transaction: t });
  // 타깃 행이 없으면 **호출부가 정책을 정한다**: mark-received 는 예전처럼 건너뛰고(옛 발주에서
  // 삭제된 재고아이템 하나 때문에 수령 전체가 막히면 안 된다), /receive 는 400 으로 끊는다.
  // 재료 경로와 같은 플래그 이름을 쓴다 — 의미는 "타깃 행이 없다" 하나다.
  if (!target) return { ok: false, missingIngredient: true, message: `Product ingredient ${item.product_ingredient_id} not found` };
  const conv = parseFloat(item.unit_conversion) || 1;
  const qty = parseFloat(quantity) || 0;
  if (qty <= 0) return { ok: true, skipped: true };
  const delta = Math.round(qty * conv * 10000) / 10000;
  // 2026-09-01: track_stock 스위치 제거 — 항상 추적한다. 재고 + 장부(금액 = 들어온 가격, 기준양 가격으로)
  const base = parseFloat(target.base_quantity) || 1;
  const { after: next } = await stockLedger.record({
    target: { kind: 'product_ingredient', row: target },
    entity: { type: po.entity_type, id: po.entity_id }, type: 'purchase', delta,
    cost: { unit_cost: incomingPerStockUnit(item) * base, base_quantity: base },
    refs: { purchase_order_id: po.id }, notes: note, userId, transaction: t,
  });
  // 본사 재고아이템 원가 = **마지막 실제 매입가** (2026-10-09 Fable §3-2 · Irene «권고대로») — 매장 재료 경로와 같은 규칙.
  //   들어온 값 = 청구가 우선(대조를 먼저 했으면 청구가) · 기준양 가격. 거울(브랜드 공유 재료)까지 storeCost 가 옮긴다.
  const incomingPerBase = incomingPerStockUnit(item) * base;
  if (incomingPerBase > 0) {
    const { writeStockItemCost } = require('./storeCost');
    await writeStockItemCost(target, incomingPerBase, {
      transaction: t, userId, notes: note,
      log: { source: 'receive', entity_type: po.entity_type, entity_id: po.entity_id, purchase_order_id: po.id,
        seller_type: po.seller_type || null, seller_entity_id: po.seller_entity_id || null },
    });
  }
  return { ok: true, stockAfter: next, normalQty: qty };
}

/**
 * 재료(Ingredient) 입고 — 배치 + 원장 + 매장 가중평균 원가 + (매장이면) 오버레이 반영.
 * @param currentStock 직전 재고. 안 주면 조회한다(receive 는 split 사이에서 물려준다).
 */
async function receiveIntoIngredient({
  item, po, quantity, unitCost, batchNumber, expiryDate,
  userId, t, note, ingredient, currentStock,
}) {
  const conv = parseFloat(item.unit_conversion) || 1;
  const qty = parseFloat(quantity) || 0;
  if (qty <= 0) return { ok: true, skipped: true, stockAfter: currentStock };

  const stockDelta = Math.round(qty * conv * 10000) / 10000;
  const cost = unitCost != null ? parseFloat(unitCost) : (parseFloat(item.unit_price) || 0);

  await InventoryBatch.create({
    entity_type: po.entity_type, entity_id: po.entity_id,
    ingredient_id: item.ingredient_id,
    batch_number: batchNumber || null,
    initial_quantity: stockDelta, remaining_quantity: stockDelta,
    unit: ingredient.unit, unit_cost: cost,
    expiry_date: expiryDate || null, received_date: new Date(), status: 'active',
    purchase_order_id: po.id, created_by: userId
  }, { transaction: t });

  // 들어온 값(기준양 가격) — 청구가 우선. 대조를 먼저 했으면 **청구가**로 들어온다 (2026-09-11 §8-4 D-2)
  //   저장하는 값의 뜻 = **기준양(base_quantity)의 가격** — 재료 행 unit_cost 와 같은 뜻(2026-10-04 Fable 판정 E · TRADE_STRUCTURE §2-2).
  const baseQty = parseFloat(ingredient.base_quantity) || 1;
  const incomingCostPerIng = incomingPerStockUnit(item) * baseQty;

  // 재고 + 장부(금액 = 들어온 값) — services/stockLedger 단일 함수.
  //   매장 구매자: 브랜드 공유 재료 → 매장 오버레이 / 매장 재료 → 재료 행 (형제 매장 재고 오염 방지)
  const isStore = po.entity_type === 'restaurant';
  const { after: newStock } = await stockLedger.record({
    target: { kind: 'ingredient', row: ingredient },
    restaurantId: isStore ? po.entity_id : null,
    entity: { type: po.entity_type, id: po.entity_id }, type: 'purchase', delta: stockDelta,
    applyOpts: { stockTake: true },
    cost: { unit_cost: incomingCostPerIng, base_quantity: baseQty },
    refs: { purchase_order_id: po.id }, notes: note, userId, transaction: t,
  });

  // 매장 원가 = **마지막 실제 매입가** (2026-10-08 Irene 컨펌 ③ · Fable 판정 Ⅱ-2-D).
  //   예전 가중평균은 아무도 낸 적 없는 숫자였다(GIT 15.00 인데 원가 15.06). 재고 총액은 장부 금액 스냅샷으로 센다.
  //   매장 층의 자리는 재료 소유자가 정한다 (2026-09-11 §8-4 D-5 · services/storeCost.js 단일 소스).
  if (isStore && incomingCostPerIng > 0) {
    const { writeStoreCost } = require('./storeCost');
    await writeStoreCost(po.entity_id, ingredient, Math.round(incomingCostPerIng * 10000) / 10000, {
      transaction: t, userId, notes: note,
      log: { source: 'receive', purchase_order_id: po.id, seller_type: po.seller_type || null, seller_entity_id: po.seller_entity_id || null },
    });
  }

  return { ok: true, stockAfter: newStock, normalQty: qty };
}

/**
 * 한 라인의 "정상 수령분" 하나를 재고에 반영한다 — **타깃 종류를 여기서 가른다.**
 * 라인은 ingredient / product_ingredient / product / brand_product **넷 중 하나**를 가리킨다
 * (utils/stockTarget 이 쓰기 시점에 강제하는 불변식).
 */
async function applyReceipt(args) {
  const r = await applyReceiptToStock(args);
  // ── 라인 수령량의 **유일한** 쓰기 지점 ────────────────────────────────
  // 재고를 올리는 그 트랜잭션에서 같이 쓴다. 예전엔 분할수령 라우트만 자기 손으로
  // 갱신하고 `markAllReceived`(mark-received·receive-and-pay)는 안 써서, 운영에서
  // **수령 완료 PO 9건 전부 `quantity_received=0`** 이었다(재고는 정상). 경로가 갈리지
  // 못하도록 여기 한 곳으로 모은다 — 패치가 아니라 단일화.
  // 저장값은 **라인 단위(환산 전)**. 재고는 `× unit_conversion` 이지만 이 칸은 주문 단위다.
  if (r && r.ok && !r.skipped) {
    const add = parseFloat(args.quantity) || 0;
    if (add > 0) {
      const prev = parseFloat(args.item.quantity_received) || 0;
      const next = Math.round((prev + add) * 100) / 100;
      await args.item.update({ quantity_received: next }, { transaction: args.t });
    }
  }
  return r;
}

async function applyReceiptToStock({
  item, po, quantity, userId, t, note,
  unitCost = null, batchNumber = null, expiryDate = null,
  lockIngredient = false, currentStock = null, pIng = null, ingredientRow = null,
}) {
  if (item.product_id || item.brand_product_id) {
    const conv = parseFloat(item.unit_conversion) || 1;
    const qty = parseFloat(quantity) || 0;
    if (qty <= 0) return { ok: true, skipped: true };
    const delta = Math.round(qty * conv * 10000) / 10000;
    const r = await receiveIntoProduct({ item, po, delta, userId, t, note });
    return r.ok ? { ...r, normalQty: qty } : r;
  }
  if (item.product_ingredient_id) {
    return receiveIntoProductIngredient({ item, po, quantity, userId, t, note, pIng });
  }
  if (!item.ingredient_id) return { ok: true, skipped: true };
  // 서비스 줄(2026-10-01 A안, Irene 「서비스 = 재고관리 안함」) — 판매자 출고 skip 과 대칭으로 구매자 재고도 안 올린다.
  // skipped 가 아니라서 applyReceipt 가 quantity_received 는 적는다. 배치·원장·원가 무접촉. made_to_order 는 물건이 오니 올린다.
  if (item.ingredient_seller_product_id) {
    const { sequelize } = require('../config/database');
    const { serviceLineIdsOf } = require('../utils/orderFulfillment');
    const serviceIds = await serviceLineIdsOf(sequelize, item.purchase_order_id, t);
    if (serviceIds.has(Number(item.id))) {
      const qty = parseFloat(quantity) || 0;
      if (qty <= 0) return { ok: true, skipped: true, stockAfter: currentStock };
      return { ok: true, normalQty: qty, serviceLine: true, stockAfter: currentStock };
    }
  }
  // 호출부가 이미 잠가서 들고 있으면 그 인스턴스를 쓴다(/receive 는 split 루프 앞에서 잠근다) —
  // 다시 읽으면 같은 트랜잭션이라 값은 같지만 쿼리만 늘고 인스턴스가 갈라진다.
  const ingredient = ingredientRow || await Ingredient.findByPk(item.ingredient_id, {
    ...(lockIngredient ? { lock: t.LOCK.UPDATE } : {}),
    transaction: t
  });
  if (!ingredient) return { ok: false, message: `Ingredient ${item.ingredient_id} not found`, missingIngredient: true };
  return receiveIntoIngredient({
    item, po, quantity, unitCost, batchNumber, expiryDate, userId, t, note, ingredient, currentStock
  });
}

/**
 * 발주 **전량 수령 처리** — 라인 재고 반영 + 상태·시각·tracking 갱신까지 한 묶음.
 *
 * `mark-received` 와 `receive-and-pay` 가 **같은 절차**를 쓴다(P4-3).
 * 재고 반영만 공유하고 "전량 수령 처리" 절차를 각자 적으면, P4-2 가 없앤 것과 같은
 * 갈라짐이 그대로 다시 생긴다 — 다음에 mark-received 에 무언가 더할 때 조용히 어긋난다.
 *
 * 알림 발사는 **여기서 하지 않는다** — 커밋 뒤 non-blocking 이어야 하므로 라우트가 한다.
 *
 * @returns {{ok:true}} | {{ok:false, message:string}}  (400 으로 끊어야 하는 경우만 ok:false)
 */
async function markAllReceived(po, { userId, note, trackingSource }, t) {
  const { PurchaseOrderItem } = require('../models');
  const { appendTrackingEvent } = require('./poRealtimeService');
  const items = await PurchaseOrderItem.findAll({ where: { purchase_order_id: po.id }, transaction: t });
  // 판매자가 품목별로 보낸 주문이면(줄 출고 표시가 하나라도 있음) **안 보낸 물건 줄은 받지 않는다** — 오지 않은 물건이
  //   재고에 들어가고 청구서가 전액으로 나던 구멍(2026-12-25 · services/poSplit 설계 §6).
  //   출고 표시가 하나도 없는 주문(«보내기» 없이 바로 받는 공급업체 발주)은 예전 그대로 전량.
  let notSent = new Set();
  if (items.some(i => i.shipped_at)) {
    const svc = await require('../utils/orderFulfillment').serviceLineIdsOf(require('../config/database').sequelize, po.id, t);
    notSent = new Set(items.filter(i => !i.shipped_at && !svc.has(Number(i.id))
      && (parseFloat(i.quantity_received) || 0) < (parseFloat(i.quantity_ordered) || 0)).map(i => i.id));
    if (notSent.size && !items.some(i => !notSent.has(i.id) && (parseFloat(i.quantity_received) || 0) < (parseFloat(i.quantity_ordered) || 0))) {
      return { ok: false, message: 'The remaining items have not been sent yet — if they did arrive, enter the received quantities line by line' };
    }
  }
  for (const item of items) {
    if (notSent.has(item.id)) continue;
    // **남은 양만** 넣는다. 예전엔 `quantity_ordered` 전량을 다시 넣어, 일부 수령된 PO 에
    // "전체 수령"을 누르면 재고가 이중 가산됐다(주문 5 → 분할 3 → 전체수령 = +3 +5 = 8).
    // `RECEIVABLE_STATUSES` 에 `partial_received` 가 있어 실제로 닿는 경로다.
    // 예전엔 `quantity_received` 가 늘 0 이라 "남은 양"을 계산할 수조차 없었다 —
    // 라인 수령량이 참값이 된 지금에야 이 계산이 가능하다.
    // 남은 양 0 이면 applyReceiptToStock 의 `qty <= 0 → skipped` 분기가 알아서 건너뛴다.
    const remaining = Math.max(0,
      Math.round(((parseFloat(item.quantity_ordered) || 0) - (parseFloat(item.quantity_received) || 0)) * 100) / 100);
    const r = await applyReceipt({
      item, po,
      quantity: remaining,
      userId, t, note,
      // 이 라우트는 원래 재료 행을 잠그지 않았다 — 임의로 잠그면 동작 변경이다(P4-2 참조).
      lockIngredient: false,
    });
    // 프로덕트 소유권 실패만 끊는다. 타깃 행이 사라진 라인은 예전처럼 건너뛴다 —
    // 여기서 막으면 옛 발주의 수령이 통째로 불가능해진다.
    if (!r.ok && !r.missingIngredient) return { ok: false, message: r.message };
  }
  const now = new Date();
  // 받은 사람 이름(2026-12-15) — 자동 수령은 사람이 없으니(userId 는 발주 만든 사람이라 그 사람이 받은 게 아님) 붙이지 않는다
  let who = {};
  if (userId && trackingSource !== 'auto_receive') {
    const { User } = require('../models');
    const { actorFields } = require('./poRealtimeService');
    const u = await User.findByPk(userId, { attributes: ['id', 'full_name', 'username'], transaction: t });
    who = actorFields(u);
  }
  if (notSent.size) {
    await po.update({
      status: 'partial_received',
      tracking_info: appendTrackingEvent(po, 'partial_received', 'Order partially received', { source: trackingSource }, who)
    }, { transaction: t });
    return { ok: true, partial: true };
  }
  const tracking = appendTrackingEvent(po, 'received', null, { source: trackingSource }, who);
  await po.update({
    status: 'received', received_at: now, actual_delivery_date: now, tracking_info: tracking
  }, { transaction: t });
  return { ok: true };
}

module.exports = { applyReceipt, markAllReceived, receiveIntoProduct, receiveIntoProductIngredient, receiveIntoIngredient };
