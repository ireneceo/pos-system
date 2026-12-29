/**
 * Inventory Deduction Service
 * Handles automatic inventory deduction when orders are completed
 */

const { Op, QueryTypes } = require('sequelize');
const database = require('../config/database');
// 브랜드 공유 재료의 재고는 매장별 오버레이가 단일 소스 (docs/BRAND_STOCK_SHARING_DESIGN.md)
const { stockFor, applyStock, effectiveMinStock } = require('../utils/brandStockAccess');
// 주문 라인 → 상품 id 해석은 인쇄(스테이션 라우팅)와 **같은 함수**를 쓴다.
// 2026-09-02: 여기만 `item.product_id || item.id` 를 쓰고 있었고, POS 라인은
// product_id 를 안 싣고 menuItem.id 에 상품을 담는다. 그래서 카트 임시 id
// (`order-<ts>`)를 상품 id 로 오인해 **POS 로 들어온 모든 주문이 전 매장에서
// 한 번도 재고를 깎지 못했다**(운영 실측: 완료 라인 1,444건 중 product_id 0건).
// 규칙을 새로 만들지 않고 기존 단일 소스를 그대로 쓴다.
const { resolveProductId } = require('../utils/stationEnrichment');
const stockLedger = require('./stockLedger');
const { convertQuantity } = require('../utils/recipeCost');   // 원가와 같은 환산표 — 차감량과 원가 기준량이 갈리지 않게
const { perSaleFactor } = require('../utils/recipeYield');
const round4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
const {
  Product,
  Recipe,
  RecipeIngredient,
  Ingredient,
  InventoryBatch,
  InventoryTransaction,
  StockAlert,
  Option,
  OptionIngredient,
  Order
} = require('../models');

/**
 * FIFO deduction from inventory batches
 */
async function deductStockFIFO(ingredientId, quantityToDeduct, transaction, restaurantId = null) {
  let remainingToDeduct = parseFloat(quantityToDeduct);
  const deductedBatches = [];

  const batches = await InventoryBatch.findAll({
    where: {
      ingredient_id: ingredientId,
      // 브랜드 공유 재료는 형제 매장이 같은 ingredient_id 로 배치를 만든다 → 매장 스코프 필수
      // (안 걸면 남의 매장 배치를 소진한다)
      ...(restaurantId ? { restaurant_id: restaurantId } : {}),
      status: 'active',
      remaining_quantity: { [Op.gt]: 0 }
    },
    order: [
      ['expiry_date', 'ASC'],
      ['received_date', 'ASC']
    ],
    transaction
  });

  for (const batch of batches) {
    if (remainingToDeduct <= 0) break;

    const batchRemaining = parseFloat(batch.remaining_quantity);
    const deductFromBatch = Math.min(batchRemaining, remainingToDeduct);

    const newRemaining = batchRemaining - deductFromBatch;
    const newStatus = newRemaining <= 0 ? 'depleted' : 'active';

    await InventoryBatch.update({
      remaining_quantity: newRemaining,
      status: newStatus
    }, {
      where: { id: batch.id },
      transaction
    });

    deductedBatches.push({
      batch_id: batch.id,
      batch_number: batch.batch_number,
      quantity_deducted: deductFromBatch,
      expiry_date: batch.expiry_date
    });

    remainingToDeduct -= deductFromBatch;
  }

  return {
    success: remainingToDeduct <= 0,
    deducted_quantity: parseFloat(quantityToDeduct) - remainingToDeduct,
    remaining_to_deduct: remainingToDeduct,
    batches: deductedBatches
  };
}

// 재고 알림은 utils/stockAlerts 한 곳(2026-10-08 · Fable 판정 Ⅱ-4 — 여기 있던 사본을 없앴다. 임계치는 그쪽이 매장별로 읽는다)
const { checkAndCreateAlert: syncStockAlert } = require('../utils/stockAlerts');
const checkAndCreateAlert = (restaurantId, ingredientId, currentStock, _minStock, transaction) =>
  syncStockAlert(ingredientId, restaurantId, currentStock, transaction);

/**
 * Get recipe ingredients for a product — 메뉴 **1개** 가 쓰는 양, **재료 단위** 로 (2026-12-29 Fable 판정 M5·M6)
 *   ÷ 수율(utils/recipeYield) → 줄 단위를 재료 단위로 환산. 환산이 안 되면 quantity = null(부르는 쪽이 빼지 않고 경고).
 */
async function getProductRecipeIngredients(productId, transaction = null) {
  const product = await Product.findByPk(productId, {
    transaction,
    include: [{
      model: Recipe,
      as: 'recipe',
      include: [{
        model: RecipeIngredient,
        as: 'recipeIngredients',
        include: [{
          model: Ingredient,
          as: 'ingredient'
        }]
      }]
    }]
  });

  if (!product || !product.recipe || !product.recipe.recipeIngredients) {
    return [];
  }

  const factor = perSaleFactor(product.recipe);
  return product.recipe.recipeIngredients.map(ri => {
    const stockUnit = (ri.ingredient && ri.ingredient.unit) || ri.unit;
    const converted = convertQuantity(ri.quantity, ri.unit || stockUnit, stockUnit);
    return {
      ingredient_id: ri.ingredient_id,
      ingredient: ri.ingredient,
      quantity: converted === null ? null : converted * factor,
      unit: stockUnit,
      line_unit: ri.unit
    };
  });
}

/** 주문 참조 → { id: 주문 행 id | null, label: 장부 메모에 쓸 번호 } */
async function resolveOrderRef(restaurantId, orderId) {
  const raw = orderId === null || orderId === undefined ? '' : String(orderId).trim();
  if (!raw || raw === 'null' || raw === 'undefined') return { id: null, label: 'unknown' };
  try {
    let row = await Order.findOne({ where: { restaurant_id: restaurantId, order_number: raw }, attributes: ['id', 'order_number'], order: [['id', 'DESC']] });
    if (!row && /^\d+$/.test(raw)) {
      row = await Order.findOne({ where: { restaurant_id: restaurantId, id: parseInt(raw, 10) }, attributes: ['id', 'order_number'] });
    }
    return { id: row ? row.id : null, label: (row && row.order_number) || raw };
  } catch (e) {
    return { id: null, label: raw };
  }
}

/**
 * Deduct inventory for a completed order
 * @param {number} restaurantId - Restaurant ID
 * @param {Array} orderItems - Array of order items with product_id and quantity
 * @param {string} orderId - Order ID for reference
 * @returns {Object} Result of deduction
 */
async function deductInventoryForOrder(restaurantId, orderItems, orderId) {
  // 장부 줄에 주문 연결(order_id) — 호출부는 주문번호(또는 id 문자열)만 넘긴다(🔒 orders-crud.js 무접촉).
  //   주문번호로 먼저 찾고, 없으면 id 로. 못 찾아도 차감은 그대로 진행(order_id 만 비움).
  const orderRef = await resolveOrderRef(restaurantId, orderId);
  // 재고 행을 잠그므로(stockLedger 잠금 규칙) 여러 재료를 다른 순서로 잡는 두 주문이 데드락날 수 있다 —
  //   MySQL 이 한쪽을 되돌리면 그 주문 차감을 통째로 다시 한다(최대 3회 · 2026-10-16 Fable 판정 stock-ledger-lock).
  for (let attempt = 1; ; attempt++) {
    try {
      return await deductOnce(restaurantId, orderItems, orderRef);
    } catch (e) {
      if (!isDeadlock(e) || attempt >= 3) {
        console.error('Inventory deduction error:', e);
        return { success: false, error: e.message };
      }
      console.warn(`[INVENTORY] deadlock, retry ${attempt}/3 order ${orderRef.label}`);
      await new Promise(r => setTimeout(r, 50 * attempt));
    }
  }
}

const isDeadlock = (e) => !!e && ['ER_LOCK_DEADLOCK'].includes((e.original && e.original.code) || (e.parent && e.parent.code));

/** 한 번의 차감 트랜잭션. 데드락이면 되돌리고 다시 던진다(바깥이 재시도) — 그 밖의 오류는 예전처럼 { success:false } 반환. */
async function deductOnce(restaurantId, orderItems, orderRef) {
  const orderId = orderRef.label;
  const transaction = await database.sequelize.transaction();

  try {
    const results = {
      success: true,
      deductions: [],
      warnings: [],
      errors: [],
      // "레시피가 없어서 아무것도 안 뺐다"는 경고 더미에 묻혀 보이지 않았다.
      // 운영 실측(2026-08-20): 상품 754개 중 레시피가 걸린 것은 1개뿐이라
      // 판매로 인한 차감이 전 기간 0건이었는데도 아무도 몰랐다. 세어서 드러낸다.
      skipped_no_recipe: 0,
      // "상품을 식별하지 못했다" 와 "레시피가 없다" 는 다른 사실이다. 섞으면
      // 위의 계기판이 또 거짓말을 한다(2026-09-02 사고의 관측 구멍).
      unresolved_line: 0
    };

    // ── 주문 1건 = 차감 1번 (2026-12-29 Fable 판정 M1) ─────────────────────────
    // 완료 → 되돌림 → 다시 완료, 또는 완료 요청이 동시에 여러 번 와도 재료는 한 번만 빠진다.
    // 이 트랜잭션의 **첫 문장**으로 주문 행을 잠근다 → 같은 주문의 다음 차감은 앞 것이 끝난 뒤 들어온다.
    // 바로 뒤의 일반 읽기가 이 트랜잭션의 첫 스냅샷이라, 앞 차감이 남긴 장부 줄이 보인다.
    //   (장부 쪽을 FOR UPDATE 로 읽지 않는다 — 없는 order_id 에 갭 잠금이 걸려 서로 다른 주문끼리 데드락난다.)
    if (orderRef.id) {
      await database.sequelize.query('SELECT id FROM orders WHERE id = :id FOR UPDATE',
        { replacements: { id: orderRef.id }, type: QueryTypes.SELECT, transaction });
      const done = await InventoryTransaction.findOne({
        where: { order_id: orderRef.id, transaction_type: 'order_deduct' }, attributes: ['id'], transaction
      });
      if (done) {
        await transaction.commit();
        return { ...results, already_deducted: true };
      }
    }

    // Process each order item
    for (const item of orderItems) {
      const orderQty = item.quantity || 1;

      // 세트면 구성품별 레시피 차감(SET_MENU_REDESIGN §3 — 세트=단일차감 → 구성품 차감).
      // 아니면 상품 자체. 구성품 수량 = 구성품 qty × 주문 수량.
      const targets = (Array.isArray(item.set_components) && item.set_components.length > 0)
        ? item.set_components.map(c => ({ pid: c.product_id || c.id, qty: (parseInt(c.qty) || 1) * orderQty, name: c.name || item.name }))
        : [{ pid: resolveProductId(item), qty: orderQty, name: item.name }];

      for (const tgt of targets) {
        const productId = tgt.pid;
        const tgtQty = tgt.qty;

        // 상품을 못 알아본 라인 — 레시피 없음과 구분해서 센다.
        if (productId == null) {
          results.unresolved_line += 1;
          results.warnings.push({
            product_id: null,
            product_name: tgt.name,
            message: 'Unresolved order line - product not identified, inventory not deducted'
          });
          continue;
        }

        // Get recipe ingredients for this product (component or standalone)
        let recipeIngredients = await getProductRecipeIngredients(productId, transaction);

        // ── 재고아이템 다이렉트 (docs/TRADE_STRUCTURE.md §2-1) ─────────────
        // 메뉴 = 재고아이템: 1개 팔면 그 재료 1개가 빠진다. **수량·단위 환산 없이 1:1**.
        // 레시피가 있으면 레시피가 이긴다(우선순위: 레시피 > 다이렉트 > 프로덕트 자체 재고).
        // 재료 차감 경로를 그대로 타므로 저재고 알림·원장 기록·오버레이(브랜드 공유분) 처리가
        // 레시피 상품과 완전히 같다 — 여기서 새 차감 경로를 만들지 않는다.
        if (recipeIngredients.length === 0) {
          const prodForDirect = await Product.findByPk(productId, { transaction });
          if (prodForDirect && prodForDirect.ingredient_id) {
            const ing = await Ingredient.findByPk(prodForDirect.ingredient_id, { transaction });
            if (ing) {
              recipeIngredients = [{
                ingredient_id: ing.id,
                ingredient: ing,
                quantity: 1,
                unit: ing.unit
              }];
            }
          }
        }

        if (recipeIngredients.length === 0) {
          // ── 레시피가 없는 상품은 **그 상품 자체가 재고 단위**다 ─────────────
          // 캔음료·병맥주·포장재처럼 그대로 파는 물건. 수량이 프로덕트 행에 산다.
          // 2026-09-01: `track_stock` 게이트를 없앴다 — 항상 깎는다.
          //   스위치가 꺼져 있으면 팔려도 조용히 안 깎였고, 그게 GIT 포장재가 안 빠진
          //   직접 원인이었다(포장재 6개 전부 꺼져 있었다). 안 쓰는 품목은 "비활성"으로 끈다.
          // 입고도 같은 자리로 들어온다(purchase-orders-workflow receiveIntoProduct).
          const prod = await Product.findByPk(productId, { transaction, lock: transaction.LOCK.UPDATE });
          if (prod) {
            const cur = parseFloat(prod.current_stock) || 0;
            const take = Math.min(tgtQty, cur);        // 음수 재고 금지(재료 차감과 같은 규칙)
            const short = Math.round((tgtQty - take) * 10000) / 10000;
            const next = Math.round((cur - take) * 10000) / 10000;
            // 스위치를 없애 "재고 0 인 프로덕트"까지 이 경로로 들어온다.
            // 0 에서 0 을 빼는 원장 줄을 남기면 재고 이력이 의미 없는 줄로 덮인다 →
            // 실제로 깎인 경우에만 기록하고, 못 깎은 몫은 부족분(warnings)으로 센다.
            if (take > 0) {
              // 재고 + 장부(금액 = 그 순간 상품 원가) — services/stockLedger 단일 함수
              await stockLedger.record({
                target: { kind: 'product', row: prod }, restaurantId, type: 'order_deduct', delta: -take,
                unit: prod.stock_unit || 'ea', refs: { order_id: orderRef.id },
                notes: `Order #${orderId} - ${tgt.name || 'item'} x${tgtQty}`
                  + (short > 0 ? ` [stock_shortfall ${short}]` : ''),
                userId: null, transaction,
              });
            }
            if (short > 0) {
              results.warnings.push({
                product_id: prod.id,
                product_name: prod.name,
                message: `Insufficient product stock - short ${short} ${prod.stock_unit || 'ea'}`
              });
            }
            results.deductions.push({
              product_id: prod.id,
              ingredient_name: prod.name,
              quantity_deducted: take,
              unit: prod.stock_unit || 'ea',
              new_stock: next,
              source: 'product_stock'
            });
            continue;
          }

          // 프로덕트 행이 없는 경우(삭제 등) — 건너뛰되 **몇 건인지 센다**(조용한 0 차감 방지)
          results.skipped_no_recipe += 1;
          results.warnings.push({
            product_id: productId,
            product_name: tgt.name,
            message: 'No recipe or stock link - inventory not deducted'
          });
          continue;
        }

        // Deduct each ingredient
        for (const ri of recipeIngredients) {
          const ingredient = ri.ingredient;

          if (!ingredient) {
            results.errors.push({
              ingredient_id: ri.ingredient_id,
              message: 'Ingredient not found'
            });
            continue;
          }

          // 레시피 단위를 재료 단위로 못 바꾸면 빼지 않는다 — 숫자를 그대로 빼면 재고가 통째로 사라진다
          if (ri.quantity === null) {
            results.warnings.push({
              ingredient_id: ingredient.id,
              ingredient_name: ingredient.name,
              message: `Unit mismatch (${ri.line_unit} -> ${ingredient.unit}) - not deducted`
            });
            continue;
          }
          const deductQty = round4(ri.quantity * tgtQty);

          // 브랜드 공유 재료면 이 매장의 오버레이 재고가 기준
          const currentStock = await stockLedger.lockAndReadStock({ kind: 'ingredient', row: ingredient }, restaurantId, transaction);

          // Check if we have enough stock
          if (deductQty > currentStock) {
            results.warnings.push({
              ingredient_id: ingredient.id,
              ingredient_name: ingredient.name,
              required: deductQty,
              available: currentStock,
              message: 'Insufficient stock - partial deduction'
            });
          }

          // Deduct what we can (even if partial)
          const actualDeductQty = Math.min(deductQty, currentStock);

          if (actualDeductQty > 0) {
            // FIFO deduction from batches (매장 스코프)
            const fifoResult = await deductStockFIFO(ingredient.id, actualDeductQty, transaction, restaurantId);

            // ── 배치가 모자라도 재고는 실제 소비량만큼 줄인다 ──────────────────
            // 예전에는 `newStock = currentStock - fifoResult.deducted_quantity` 였다.
            // FIFO 는 **배치(입고 로트)** 에서만 빼는데, 배치가 없거나 부족한 매장에서는
            // deducted_quantity 가 0 이 되고, 그러면 팔았는데도 재고가 그대로 남았다.
            // 음식은 나갔다 — 장부만 안 줄어든 것이다. 실제 소비량(actualDeductQty)으로
            // 줄이고, 배치로 못 덮은 몫은 `batch_shortfall` 로 남겨 추적 가능하게 한다.
            const batchCovered = fifoResult.deducted_quantity || 0;
            const shortfall = Math.round((actualDeductQty - batchCovered) * 10000) / 10000;
            const newStock = Math.round((currentStock - actualDeductQty) * 10000) / 10000;

            // 재고 + 장부(금액 = 그 순간 매장 원가) — 브랜드 공유 재료 → 매장 오버레이 / 매장 재료 → 재료 행 (stockLedger 단일 함수)
            await stockLedger.record({
              target: { kind: 'ingredient', row: ingredient }, restaurantId, type: 'order_deduct', delta: -actualDeductQty,
              refs: { order_id: orderRef.id },
              notes: `Order #${orderId} - ${tgt.name || 'item'} x${tgtQty}`
                + (shortfall > 0 ? ` [batch_shortfall ${shortfall}]` : ''),
              userId: null, transaction, // System action
            });

            // Check and create alerts
            await checkAndCreateAlert(
              restaurantId,
              ingredient.id,
              newStock,
              // 임계치는 매장별 — 브랜드 재료면 이 매장의 오버라이드가 우선
              await effectiveMinStock(ingredient, restaurantId, transaction),
              transaction
            );

            results.deductions.push({
              ingredient_id: ingredient.id,
              ingredient_name: ingredient.name,
              quantity_deducted: actualDeductQty,
              batch_covered: batchCovered,
              batch_shortfall: shortfall > 0 ? shortfall : 0,
              unit: ingredient.unit,
              new_stock: newStock,
              batches_affected: fifoResult.batches.length,
              // 어느 분기가 발화했는지 로그에 남긴다 — 서열 검증의 단일 증거
              source: ri.__source || 'recipe'
            });
          }
        }
      }
      // Deduct option ingredients (if selectedOptions with option_id exist)
      const selectedOptions = item.selectedOptions || [];
      for (const selOpt of selectedOptions) {
        if (!selOpt.id) continue;
        const optionId = parseInt(selOpt.id);
        if (isNaN(optionId)) continue;

        const optIngredients = await OptionIngredient.findAll({
          where: { option_id: optionId },
          include: [{ model: Ingredient, as: 'ingredient' }],
          transaction, // 앞 품목이 재고 행을 잠근 뒤라 둘째 연결을 기다리지 않게(풀 고갈 · 2026-10-16)
        });

        for (const oi of optIngredients) {
          if (!oi.ingredient) continue;
          const oiDeductQty = parseFloat(oi.quantity) * orderQty;
          const oiCurrentStock = await stockLedger.lockAndReadStock({ kind: 'ingredient', row: oi.ingredient }, restaurantId, transaction);
          const oiActualDeduct = Math.min(oiDeductQty, oiCurrentStock);

          if (oiActualDeduct > 0) {
            const oiFifo = await deductStockFIFO(oi.ingredient.id, oiActualDeduct, transaction, restaurantId);
            // 레시피 재료와 동일 규칙 — 배치가 모자라도 실제 소비량만큼 줄인다(위 주석 참조).
            const oiCovered = oiFifo.deducted_quantity || 0;
            const oiShortfall = Math.round((oiActualDeduct - oiCovered) * 10000) / 10000;
            const oiNewStock = Math.round((oiCurrentStock - oiActualDeduct) * 10000) / 10000;

            await stockLedger.record({
              target: { kind: 'ingredient', row: oi.ingredient }, restaurantId, type: 'order_deduct', delta: -oiActualDeduct,
              refs: { order_id: orderRef.id },
              notes: `Order #${orderId} - Option "${selOpt.name}" x${orderQty}`
                + (oiShortfall > 0 ? ` [batch_shortfall ${oiShortfall}]` : ''),
              userId: null, transaction,
            });

            await checkAndCreateAlert(restaurantId, oi.ingredient.id, oiNewStock, await effectiveMinStock(oi.ingredient, restaurantId, transaction), transaction);

            results.deductions.push({
              ingredient_id: oi.ingredient.id,
              ingredient_name: oi.ingredient.name,
              quantity_deducted: oiActualDeduct,
              batch_covered: oiCovered,
              batch_shortfall: oiShortfall > 0 ? oiShortfall : 0,
              unit: oi.ingredient.unit,
              new_stock: oiNewStock,
              source: `option: ${selOpt.name}`
            });
          }
        }
      }
    }

    await transaction.commit();
    return results;

  } catch (error) {
    // 데드락(1213)이면 Sequelize 가 이미 되돌려 두었다 — 다시 rollback() 하면 새 오류가 데드락을 덮어 재시도가 안 돈다(2026-10-16 Fable 게이트)
    if (!transaction.finished) await transaction.rollback();
    if (isDeadlock(error)) throw error;
    console.error('Inventory deduction error:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Calculate required ingredients for an order (preview without deducting)
 */
async function calculateRequiredIngredients(orderItems, restaurantId = null) {
  // restaurantId 를 주면 브랜드 공유 재료의 가용재고를 그 매장 오버레이로 본다.
  // (안 주면 재료 행 값 — 매장 소유 재료만 다루던 옛 호출 호환)
  const ingredientMap = new Map();

  for (const item of orderItems) {
    const orderQty = item.quantity || 1;
    // 세트면 구성품별, 아니면 상품 자체
    const targets = (Array.isArray(item.set_components) && item.set_components.length > 0)
      ? item.set_components.map(c => ({ pid: c.product_id || c.id, qty: (parseInt(c.qty) || 1) * orderQty }))
      : [{ pid: resolveProductId(item), qty: orderQty }];

    for (const tgt of targets) {
      if (tgt.pid == null) continue;
      const recipeIngredients = await getProductRecipeIngredients(tgt.pid);

      for (const ri of recipeIngredients) {
        const key = ri.ingredient_id;
        if (ri.quantity === null) continue; // 단위를 못 바꾸는 줄 — 차감도 안 하므로 필요량에도 안 넣는다
        const requiredQty = round4(ri.quantity * tgt.qty);

        if (ingredientMap.has(key)) {
          const existing = ingredientMap.get(key);
          existing.required_quantity += requiredQty;
        } else {
          ingredientMap.set(key, {
            ingredient_id: ri.ingredient_id,
            ingredient_name: ri.ingredient?.name,
            unit: ri.unit,
            required_quantity: requiredQty,
            current_stock: (restaurantId && ri.ingredient)
              ? await stockFor(ri.ingredient, restaurantId)
              : parseFloat(ri.ingredient?.current_stock) || 0
          });
        }
      }
    }
  }

  const ingredients = Array.from(ingredientMap.values());

  // Check availability
  ingredients.forEach(ing => {
    ing.available = ing.current_stock >= ing.required_quantity;
    ing.shortage = ing.available ? 0 : ing.required_quantity - ing.current_stock;
  });

  return ingredients;
}

module.exports = {
  deductInventoryForOrder,
  calculateRequiredIngredients,
  deductStockFIFO,
  checkAndCreateAlert
};
