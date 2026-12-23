/**
 * 예시 메뉴 — 새 매장이 «눌렀을 때만» 보통 메뉴 9개를 넣어 바로 시험 주문을 해 보게 한다 (2026-12-23 · D58)
 * 설계 .claude/fable-design-20261223-signup-trial-seo.md §3 E.
 *
 * - 카테고리 0 · 메뉴 0 인 매장만. 재료·레시피·재고는 만들지 않는다 — 새 목록이 아니라 보통 메뉴 줄이다.
 * - 표식은 상품 code SAMPLE-<번호> 하나. 빼기: 안 쓴 것은 지우고 · 주문에 쓰인 것은 끄고 · 이름이나 값을 고친 것은 손님 메뉴로 남긴다(표식만 뗌).
 * - 브랜드 소속 매장은 받지 않는다 — 메뉴가 브랜드에서 내려온다.
 */
const { sequelize } = require('../db');
const Restaurant = require('../models/Restaurant');
const Category = require('../models/Category');
const Product = require('../models/Product');
const Order = require('../models/Order');
const { Op } = require('sequelize');

const SAMPLE_PREFIX = 'SAMPLE-';

// 가격은 MYR 기준
const SAMPLE_MENU = [
  { name: 'Mains', emoji: '🍛', items: [['Nasi Lemak', 12, '🍛'], ['Chicken Fried Rice', 14, '🍚'], ['Mee Goreng', 13, '🍜'], ['Grilled Chicken Chop', 22, '🍗']] },
  { name: 'Drinks', emoji: '🥤', items: [['Teh Tarik', 4, '🍵'], ['Iced Coffee', 6, '🧋'], ['Fresh Orange Juice', 8, '🍊']] },
  { name: 'Desserts', emoji: '🍨', items: [['Cendol', 7, '🍧'], ['Ice Cream', 6, '🍨']] },
];

// 통화별 대략 배수와 반올림 단위 — 시험용 값이라 환율이 아니다. 모르는 통화는 MYR 숫자 그대로.
const PRICE_SCALE = { SGD: [0.5, 0.5], USD: [0.35, 0.5], AUD: [0.5, 0.5], EUR: [0.35, 0.5], CNY: [1.6, 1], THB: [8, 5], PHP: [13, 5], JPY: [35, 10], KRW: [300, 100], IDR: [3500, 1000], VND: [5500, 1000] };

function samplePrice(myr, currency) {
  const scale = PRICE_SCALE[currency];
  if (!scale) return myr;
  return Math.max(scale[1], Math.round((myr * scale[0]) / scale[1]) * scale[1]);
}

const SAMPLE_CODE = /^SAMPLE-\d+$/;

/** 손님이 이름이나 값을 고쳤나 — 매장 통화가 나중에 바뀌었을 수 있어 통화별 처음 값 전부와 견준다 */
function isEdited(product) {
  const original = SAMPLE_MENU.flatMap((c) => c.items)[Number(String(product.code).slice(SAMPLE_PREFIX.length)) - 1];
  if (!original || original[0] !== product.name) return true;
  return !['MYR', ...Object.keys(PRICE_SCALE)].some((cur) => samplePrice(original[1], cur) === Number(product.price));
}

class SampleMenuError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function addSampleMenu(restaurantId) {
  return sequelize.transaction(async (transaction) => {
    // 두 번 눌러도 한 벌만 — 매장 줄을 잠그고 센다
    const restaurant = await Restaurant.findByPk(restaurantId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!restaurant) throw new SampleMenuError(404, 'NOT_FOUND', 'Restaurant not found');
    if (restaurant.brand_id) throw new SampleMenuError(409, 'BRAND_STORE', 'This store gets its menu from its brand');
    const where = { restaurant_id: restaurantId };
    const [categories, products] = [await Category.count({ where, transaction }), await Product.count({ where, transaction })];
    if (categories > 0 || products > 0) {
      throw new SampleMenuError(409, 'MENU_NOT_EMPTY', 'Sample menu can only be added to an empty menu');
    }
    const total = SAMPLE_MENU.reduce((n, c) => n + c.items.length, 0);
    if (restaurant.menu_item_limit > 0 && restaurant.menu_item_limit < total) {
      throw new SampleMenuError(403, 'MENU_LIMIT', `Your plan allows up to ${restaurant.menu_item_limit} menu items`);
    }
    let n = 0;
    for (const [index, c] of SAMPLE_MENU.entries()) {
      await Category.create({ name: c.name, description: '', emoji: c.emoji, displayOrder: index, isActive: true, restaurant_id: restaurantId }, { transaction });
      for (const [name, myr, emoji] of c.items) {
        n += 1;
        await Product.create({
          restaurant_id: restaurantId, code: `${SAMPLE_PREFIX}${String(n).padStart(2, '0')}`,
          name, emoji, category: c.name, price: samplePrice(myr, restaurant.currency || 'MYR'),
        }, { transaction });
      }
    }
    return { categories: SAMPLE_MENU.length, products: n };
  });
}

/** 주문 줄이 가리키는 메뉴 번호들 (order_items 는 JSON 문자열 — menuItem.id · id · product_id) */
function orderedProductIds(orders) {
  const ids = new Set();
  for (const o of orders) {
    let lines = o.order_items;
    for (let i = 0; i < 2 && typeof lines === 'string'; i += 1) { try { lines = JSON.parse(lines); } catch { lines = []; } }
    for (const l of Array.isArray(lines) ? lines : []) {
      [l?.menuItem?.id, l?.product_id, l?.menu_item_id, l?.id].forEach((v) => { if (v != null) ids.add(String(v)); });
    }
  }
  return ids;
}

async function removeSampleMenu(restaurantId) {
  return sequelize.transaction(async (transaction) => {
    const where = { restaurant_id: restaurantId };
    const samples = (await Product.findAll({ where: { ...where, code: { [Op.like]: `${SAMPLE_PREFIX}%` } }, transaction, lock: transaction.LOCK.UPDATE }))
      .filter((p) => SAMPLE_CODE.test(p.code)); // 복제본(SAMPLE-01-COPY)은 손님 메뉴
    if (!samples.length) return { removed: 0, turned_off: 0, kept: 0 };
    const used = orderedProductIds(await Order.findAll({ where, attributes: ['id', 'order_items'], raw: true, transaction }));
    const result = { removed: 0, turned_off: 0, kept: 0 };
    for (const p of samples) {
      if (isEdited(p)) { await p.update({ code: null }, { transaction }); result.kept += 1; }
      else if (used.has(String(p.id))) { await p.update({ code: null, is_active: false }, { transaction }); result.turned_off += 1; }
      else { await p.destroy({ transaction }); result.removed += 1; }
    }
    // 예시 카테고리는 비었을 때만
    for (const c of SAMPLE_MENU) {
      const left = await Product.count({ where: { ...where, category: c.name }, transaction });
      if (left > 0) continue;
      try {
        await Category.destroy({ where: { ...where, name: c.name, emoji: c.emoji }, transaction });
      } catch (e) {
        // products.category → categories.name 연결이 매장을 가리지 않아, 다른 매장이 같은 이름을 쓰면 DB 가 막는다.
        //   빈 카테고리 하나 남는 것뿐이라 예시 빼기를 실패로 만들지 않는다.
        if (e.name !== 'SequelizeForeignKeyConstraintError') throw e;
      }
    }
    return result;
  });
}

module.exports = { addSampleMenu, removeSampleMenu, samplePrice, isEdited, orderedProductIds, SAMPLE_PREFIX, SAMPLE_MENU };
