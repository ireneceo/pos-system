/** migrate-po480-portion-stock-20261226 — 데모 매장 38 에 같은 상황을 만들고 전부 롤백한다(개발 DB 에 남기지 않음). */
require('dotenv').config({ quiet: true });
const { sequelize } = require('../config/database');
const M = require('../models');
const ledger = require('../services/stockLedger');
const { receiveIntoIngredient } = require('../services/purchaseOrderReceive');
const { fixReceipt } = require('../scripts/migrate-po480-portion-stock-20261226');

afterAll(() => sequelize.close());
const RID = 38; let UID;
beforeAll(async () => { UID = (await M.User.findOne({ where: { email: 'demo-restaurant@purplehere.com' } })).id; });
async function scene(fn) {
  const t = await sequelize.transaction();
  try {
    const no = `T480-${Date.now()}`;
    const bp = await M.BrandProduct.findByPk(54362, { transaction: t });   // 확인용 60 g/pack 상품
    const src = await M.Ingredient.findByPk(104616, { transaction: t });
    const link = await M.IngredientSellerProduct.findOne({ where: { ingredient_id: src.id, seller_product_id: bp.id }, transaction: t });
    const v = { ...src.toJSON() }; delete v.id; delete v.created_at; delete v.updated_at; v.name = `T480 ${no}`; v.source_brand_product_id = null; v.current_stock = 0;
    const ing = await M.Ingredient.create(v, { transaction: t, hooks: false });
    const po = await M.PurchaseOrder.create({ po_number: no, entity_type: 'restaurant', entity_id: RID, seller_type: 'brand', seller_entity_id: 17, status: 'received', subtotal: 50, tax_amount: 0, total_amount: 50, currency: 'MYR', payment_status: 'paid', created_by_user_id: UID }, { transaction: t });
    const item = await M.PurchaseOrderItem.create({ purchase_order_id: po.id, ingredient_id: ing.id, ingredient_seller_product_id: link.id, quantity_ordered: 10, quantity_received: 10, unit: 'pack', base_quantity: 20, base_unit: 'g', unit_price: 5, line_total: 50, unit_conversion: 20 }, { transaction: t });
    await receiveIntoIngredient({ item, po, quantity: 10, t, userId: UID, note: 'test', ingredient: ing });
    const target = { po_number: no, restaurant_id: RID, skus: [bp.sku], from: 20, to: 60 };
    const read = async () => ({
      stock: await ledger.currentStockOf({ kind: 'ingredient', row: ing }, RID, t),
      cost: Number((await M.RestaurantIngredientCost.findOne({ where: { restaurant_id: RID, ingredient_id: ing.id }, transaction: t })).unit_cost),
      batch: Number((await M.InventoryBatch.findOne({ where: { purchase_order_id: po.id }, transaction: t })).remaining_quantity),
      conv: Number((await item.reload({ transaction: t })).unit_conversion),
      value: (await M.InventoryTransaction.findAll({ where: { ingredient_id: ing.id }, transaction: t })).reduce((a, x) => a + Number(x.cost_value), 0),
    });
    await fn({ t, ing, po, target, read, move: (type, delta) => ledger.record({ target: { kind: 'ingredient', row: ing }, restaurantId: RID, type, delta, transaction: t }) });
  } finally { await t.rollback(); }
}

test('받은 그대로 — 200 → 600 g · 원가 15 → 5 · 장부 금액 50 그대로 · 두 번 돌려도 같음', () => scene(async ({ t, target, read }) => {
  expect(await read()).toMatchObject({ stock: 200, cost: 15, batch: 200, conv: 20, value: 50 });
  expect((await fixReceipt({ target, transaction: t })).done).toHaveLength(1);
  const after = await read();
  expect(after).toMatchObject({ stock: 600, cost: 5, batch: 600, conv: 60, value: 50 });
  expect((await fixReceipt({ target, transaction: t })).done).toHaveLength(0);
  expect(await read()).toEqual(after);
}), 30000);

test('그 사이 120 g 팔렸으면 480 g', () => scene(async ({ t, target, read, move }) => {
  await move('order_deduct', -120);
  await fixReceipt({ target, transaction: t });
  expect((await read()).stock).toBe(480);
}), 30000);

test('받은 뒤 매장이 실사했으면 손대지 않음', () => scene(async ({ t, target, read, move }) => {
  await move('stock_take', 390);
  const r = await fixReceipt({ target, transaction: t });
  expect(r.done).toHaveLength(0);
  expect(await read()).toMatchObject({ stock: 590, cost: 15, conv: 20 });
}), 30000);
