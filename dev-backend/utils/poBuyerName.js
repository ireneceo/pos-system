/**
 * 발주 구매자(주문한 쪽) 이름 — 공유 메시지 맨 위에 붙는 이름의 단일 소스.
 *
 * Irene 2026-12-03 «발주하면 붙는 왓츠앱 메시지들 모두 … 상단에 레스토랑 이름 붙일 수 없어?
 *   위치가 달라서 공급업체가 바로 바로 알아야 해.»
 * 구매자는 entity_type/entity_id 로 restaurant · brand · foodcourt 3종(메모리 reference_po_seller_buyer_identity —
 * buyer_entity_type 같은 칸은 없다). 이름만 돌려준다 — 화면·메시지가 같은 이름을 쓰게.
 */
const { Op } = require('sequelize');

const MODEL_NAME = { restaurant: 'Restaurant', brand: 'Brand', foodcourt: 'Foodcourt' };

/**
 * 매장 표시 이름 «매장명 (지점명)» — 지점명이 비었거나 이름에 이미 들어 있으면 매장명만.
 * Irene 2026-12-03 «권고대로»(Fable: 같은 이름 매장이 여럿이면 위치 구분이 안 됨).
 * 받은 주문 쪽(routes/seller-orders resolveBuyerInfo)·매장 고르기 목록(seller-orders /buyers)과 같은 모양.
 */
function restaurantDisplayName(r) {
  const name = String((r && r.name) || '').trim();
  const branch = String((r && r.branch_name) || '').trim();
  if (!name) return branch || null;
  if (!branch || name.toLowerCase().includes(branch.toLowerCase())) return name;
  return `${name} (${branch})`;
}

/** pos: [{ entity_type, entity_id }] → Map('type:id' → name) */
async function resolveBuyerNames(pos) {
  const models = require('../models');
  const byType = {};
  for (const p of pos || []) {
    if (!MODEL_NAME[p.entity_type] || !p.entity_id) continue;
    (byType[p.entity_type] = byType[p.entity_type] || new Set()).add(p.entity_id);
  }
  const out = new Map();
  await Promise.all(Object.entries(byType).map(async ([type, ids]) => {
    const rows = await models[MODEL_NAME[type]].findAll({
      where: { id: { [Op.in]: [...ids] } },
      attributes: type === 'restaurant' ? ['id', 'name', 'branch_name'] : ['id', 'name'], raw: true,
    });
    for (const r of rows) out.set(`${type}:${r.id}`, type === 'restaurant' ? restaurantDisplayName(r) : (r.name || null));
  }));
  return out;
}

function buyerNameOf(map, po) {
  return (po && map.get(`${po.entity_type}:${po.entity_id}`)) || null;
}

module.exports = { resolveBuyerNames, buyerNameOf, restaurantDisplayName };
