/**
 * services/sellerSpecFollow.js — 판매 상품의 **규격**(1팩에 든 양·단위)이 바뀌면 연결의 환산과 안 받은 발주가 따라간다.
 *
 * ## 왜 (2026-12-26 Irene «GIT consulting에서 수정을 60g 기본으로 했는데 왜 20g으로 그냥 나오는 곳이 있는거야? … 브랜드제너럴이 바꾸면 바뀌는 거 아니야?»)
 *   규격은 세 곳에 산다: 상품(brand_products) → 재료 거울(ingredients) · 연결의 환산(`unit_conversion`) → 발주 줄 사본.
 *   상품을 고치면 거울은 따라갔지만(stockItemMirror) **연결의 환산은 처음 연결할 때 값 그대로** 남았다.
 *   그래서 «60 g/pack» 상품이 매장 화면에 «1 pack = 20 g»·«RM 1.67/pack» 으로 나오고, 1팩을 받으면 재고가 20 g 만 늘었다.
 *
 * ## 규칙
 *   - 환산값의 계산은 `sellerLinkConversion.linkConversionOf` 한 곳 — 여기서 식을 다시 쓰지 않는다.
 *   - **출처 연결**(거울 ↔ 바로 그 상품 · 공용): 같은 물건이므로 늘 상품 규격대로. 사람이 확인한 값만 예외.
 *   - 그 밖의 연결(매장이 자기 재료에 붙인 것): 바뀌기 **전** 규격으로 계산한 값과 같을 때만 따라간다.
 *     다르면 사람이 맞춰 둔 값이다 — 건드리지 않는다.
 *   - 단위가 환산 안 되는 쌍(g ↔ piece)은 건너뛴다. 기계가 추측하지 않는다.
 *   - 발주 줄: 판매자가 아직 확정하지 않았고 받은 수량 0 인 줄만(`catalogSpecParser.poLineWritableFields`)
 *     환산과 규격 문구를 함께 맞춘다. 수량·단가는 그대로. 확정·발송·입고된 발주는 무접촉.
 *   - **주문 수량의 뜻이 바뀌는 저장**(주문 방식 팩 ↔ 무게 · 무게 주문의 단위 g → kg)이면 연결만 따라가고 발주 줄은 그대로 둔다
 *     — «10 pack» 이 «10 g» 이 되면 받을 양이 조용히 틀어진다 (2027-01-01 Fable 조건 1).
 *   - 저장 뒤 상품 단위가 빈칸이면 아무것도 따라가지 않는다 — 모르는 것을 1 로 읽지 않는다 (같은 판정 조건 2).
 *   - 현재고·지난 장부는 바꾸지 않는다.
 */
const { linkConversionOf, SELLER_MODEL_BY_TYPE } = require('./sellerLinkConversion');
const { poLineWritableFields, assertPoLineWrite, sameValue } = require('../utils/catalogSpecParser');
const { sellerOrderLine } = require('../utils/poLineSpec');
const { sameUnit } = require('../utils/unitConversionRule');

const same = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
const specOf = (p) => ({ unit: p.unit, base_quantity: p.base_quantity, order_mode: p.order_mode });

/** 이 저장으로 발주 수량 1 의 뜻이 바뀌었나 — 주문 방식이 바뀜, 또는 무게 주문의 단위가 바뀜. */
function orderUnitChanged(before, after) {
  if (!before) return false;
  const mode = (s) => (s.order_mode === 'measure' ? 'measure' : 'pack');
  return mode(before) !== mode(after) || (mode(after) === 'measure' && !sameUnit(before.unit, after.unit));
}

async function stockOf(models, link, transaction) {
  if (link.ingredient_id) return models.Ingredient.findByPk(link.ingredient_id, { transaction });
  if (link.product_ingredient_id) return models.ProductIngredient.findByPk(link.product_ingredient_id, { transaction });
  return null;
}

const isSourceLink = (link, stock) => link.seller_type === 'brand' && link.buyer_restaurant_id == null
  && !!link.ingredient_id && stock.owner_type === 'brand' && stock.source_brand_product_id != null
  && Number(stock.source_brand_product_id) === Number(link.seller_product_id);

/**
 * 상품을 고치기 **전**에 부른다 — 지금 규격을 그대로 따르고 있는 연결의 번호.
 * (고친 뒤에는 «기계가 넣은 옛 값» 과 «사람이 맞춘 값» 을 가를 수 없다.)
 * @returns {Promise<Set<number> & {before: object}>}  before = 고치기 전 규격(발주 줄을 맞춰도 되는지 followProductSpec 이 본다)
 */
async function linksFollowingSpec({ models, sellerType, product, transaction }) {
  const links = await models.IngredientSellerProduct.findAll({
    where: { seller_type: sellerType, seller_product_id: product.id }, transaction
  });
  const out = new Set();
  out.before = specOf(product);
  for (const link of links) {
    const stock = await stockOf(models, link, transaction);
    if (!stock) continue;
    const { conv, compatible } = linkConversionOf({ stock, sellerProduct: specOf(product) });
    if (compatible && same(conv, link.unit_conversion)) out.add(Number(link.id));
  }
  return out;
}

/** 확정 전·안 받은 발주 줄의 환산과 규격 문구를 새 규격으로. @returns 바뀐 줄 번호 */
async function alignOpenPoLines({ models, link, stock, product, from, conversion, transaction }) {
  const lines = await models.PurchaseOrderItem.findAll({
    where: { ingredient_seller_product_id: link.id },
    include: [{ model: models.PurchaseOrder, as: 'order', attributes: ['id', 'status'], required: true }],
    transaction
  });
  const spec = sellerOrderLine(product, stock);
  const want = { base_quantity: spec.base_quantity, base_unit: spec.base_unit, unit_conversion: conversion };
  if (spec.unit) want.unit = spec.unit;
  const changed = [];
  for (const line of lines) {
    const status = line.order.status;
    if (!poLineWritableFields(status, line.quantity_received).includes('unit_conversion')) continue;
    // 연결의 옛 값과 다른 줄은 예전 주문 방식으로 담긴 것이다(무게로 담고 팩으로 바뀐 뒤 또 저장) — 수량의 뜻이 달라 그대로 둔다
    if (!same(line.unit_conversion, from)) continue;
    const patch = {};
    for (const [k, v] of Object.entries(want)) if (!sameValue(k, line[k], v)) patch[k] = v;
    if (!Object.keys(patch).length) continue;
    assertPoLineWrite(status, line.quantity_received, patch);
    await line.update(patch, { transaction });
    changed.push(line.id);
  }
  return changed;
}

/**
 * 상품과 거울을 고친 **뒤**에 부른다.
 * @param {object} o
 * @param {Set<number>} [o.following]  linksFollowingSpec 의 결과. 없으면 출처 연결만 본다(지난 데이터 정리).
 * @returns {Promise<Array<{link_id, name, from, to, po_lines:number[]}>>} 실제로 바뀐 연결
 */
async function followProductSpec({ models, sellerType, productId, following = new Set(), transaction }) {
  const product = await models[SELLER_MODEL_BY_TYPE[sellerType]].findByPk(productId, { transaction });
  if (!product || !String(product.unit || '').trim()) return [];
  const keepLines = orderUnitChanged(following.before, specOf(product));
  const links = await models.IngredientSellerProduct.findAll({
    where: { seller_type: sellerType, seller_product_id: product.id }, transaction
  });
  const out = [];
  for (const link of links) {
    const stock = await stockOf(models, link, transaction);
    if (!stock) continue;
    const followed = following.has(Number(link.id));
    if (!followed && !(isSourceLink(link, stock) && !link.conversion_confirmed_at)) continue;
    const { conv, compatible } = linkConversionOf({ stock, sellerProduct: specOf(product) });
    if (!compatible || same(conv, link.unit_conversion)) continue;
    const from = Number(link.unit_conversion);
    await link.update({ unit_conversion: conv }, { transaction });
    const po_lines = keepLines ? [] : await alignOpenPoLines({ models, link, stock, product, from, conversion: conv, transaction });
    out.push({ link_id: link.id, name: stock.name, from, to: conv, po_lines });
  }
  return out;
}

module.exports = { linksFollowingSpec, followProductSpec };
