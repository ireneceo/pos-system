/**
 * utils/supplierTodoSignals.js — 공급업체 «기다리는 일» 판정 한 곳.
 * 공급업체 대시보드(routes/supplier.js GET /dashboard)와 «할 일» 메뉴(services/todos)가 같은 판정을 쓴다
 * (2026-12-09 .claude/fable-design-20261209-all-todos.md §4-5 — 대시보드와 할 일이 다른 말을 하지 않게).
 * 판정은 대시보드에 있던 식 그대로 옮겼다.
 */

/** 재고 부족 상품 — 켜져 있고, 재고를 세는 상품(주문제작·서비스 제외)이며, 0 이하이거나 기준 이하 */
function isLowStockProduct(p) {
  if (!p || !p.is_active) return false;
  const counted = !p.product_kind || p.product_kind === 'stock';
  if (!counted) return false;
  const stock = parseFloat(p.current_stock) || 0;
  const threshold = parseFloat(p.low_stock_threshold) || 0;
  return stock <= 0 || (threshold > 0 && stock <= threshold);
}

/** 받을 돈 연체 — 거래 청구서가 결제 대기인데 마감일이 지남 */
function isOverdueReceivable(inv, now = new Date()) {
  return !!inv && inv.status === 'pending_payment' && !!inv.due_date && new Date(inv.due_date) < now;
}

module.exports = { isLowStockProduct, isOverdueReceivable };
