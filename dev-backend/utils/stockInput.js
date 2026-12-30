/**
 * 재고·재료·레시피·발주 입력 숫자 검사 — 한 곳 (2026-12-29 Fable 판정 M3·M5)
 *   왜: `parseFloat(x) || 0` 만 쓰던 자리들이 음수·빈 값을 그대로 받았다 — 폐기 −500 이 재고를 늘렸다.
 *   검사 함수는 «문제가 있으면 사람이 읽을 문장, 없으면 null» 을 돌려준다. 거절은 부르는 쪽이 400 으로.
 */
const { STOCK_UNIT_ENUM } = require('./stockUnits');
const { convertQuantity } = require('./recipeCost');

const MAX_STOCK_QTY = 99999999;          // 재고 수량 칸 DECIMAL(12,4) 상한
const MAX_UNIT_COST = 999999.9999;       // 단가 칸 DECIMAL(10,4) 상한 — 넘으면 DB 가 거절해 까닭 없는 500 이 났다
const MAX_NAME_LENGTH = 100;             // 이름 칸 VARCHAR(100)
const MAX_PO_QTY = 1000000;
const MAX_PO_PRICE = 10000000;

const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
/** 빈 값·문자·Infinity 는 NaN */
const strictNumber = (v) => (blank(v) || typeof v === 'boolean' || Array.isArray(v) ? NaN : Number(v));

/** 수량 — mode: 'positive'(> 0) · 'nonneg'(≥ 0) · 'nonzero'(부호 있는 조정) */
function quantityError(value, mode = 'positive') {
  const n = strictNumber(value);
  if (!Number.isFinite(n)) return 'Enter a quantity as a number';
  if (Math.abs(n) > MAX_STOCK_QTY) return 'Quantity is too large';
  if (mode === 'positive' && !(n > 0)) return 'Quantity must be greater than 0';
  if (mode === 'nonneg' && n < 0) return 'Quantity cannot be negative';
  if (mode === 'nonzero' && n === 0) return 'Quantity cannot be 0';
  return null;
}

/** 보낸 칸만 본다(부분 저장). 빈 값은 «안 정함» 이라 통과, 숫자가 아니거나 음수면 거절 */
function nonNegativeFieldError(body, fields) {
  for (const [key, label] of Object.entries(fields)) {
    if (blank(body[key])) continue;
    const n = strictNumber(body[key]);
    if (!Number.isFinite(n) || n < 0) return `${label} must be 0 or more`;
    if (n > (key === 'unit_cost' ? MAX_UNIT_COST : MAX_STOCK_QTY)) return `${label} is too large`;
  }
  return null;
}

/** 재료 저장 — creating=true 면 이름·단위 필수, 아니면 보낸 칸만 */
function ingredientFieldError(body, { creating }) {
  if ((creating || body.name !== undefined) && (typeof body.name !== 'string' || !body.name.trim())) return 'Name is required';
  if (typeof body.name === 'string' && [...body.name.trim()].length > MAX_NAME_LENGTH) return `Name cannot be longer than ${MAX_NAME_LENGTH} characters`;
  if (creating || body.unit !== undefined) {
    if (!STOCK_UNIT_ENUM.includes(body.unit)) return `Unit must be one of: ${STOCK_UNIT_ENUM.join(', ')}`;
  }
  // 0·음수는 저장 경로가 따로 막는다 — 여기는 DB 칸을 넘는 값만
  for (const key of ['base_quantity', 'package_quantity']) {
    if (strictNumber(body[key]) > MAX_STOCK_QTY) return `${key} is too large`;
  }
  return nonNegativeFieldError(body, { unit_cost: 'Cost', min_stock: 'Minimum stock' });
}

/**
 * 레시피 줄 — 수량 > 0 · 단위는 재료 단위로 환산되는 것만(g↔kg · ml↔L).
 * @param {Array|undefined} lines 요청의 재료 줄(없으면 «안 바꿈» 이라 통과)
 * @param {Map<number, object>} ingMap id → 재료 행
 */
function recipeLinesError(lines, ingMap) {
  if (lines === undefined || lines === null) return null;
  if (!Array.isArray(lines)) return 'ingredients must be a list';
  for (const line of lines) {
    const ing = ingMap.get(parseInt(line && line.ingredient_id, 10));
    if (!ing) return 'Choose an ingredient for every line';
    const bad = quantityError(line.quantity, 'positive');
    if (bad) return `${ing.name}: ${bad}`;
    const unit = line.unit || ing.unit;
    if (!STOCK_UNIT_ENUM.includes(unit) || convertQuantity(1, unit, ing.unit) === null) {
      return `${ing.name}: unit ${unit} cannot be converted to ${ing.unit}`;
    }
  }
  return null;
}

const commaNumber = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

/** 발주 줄 — 수량 0 초과·상한, 단가 0 이상·상한(안 보낸 단가는 연결 단가를 쓰므로 통과) */
function poLineError(raw) {
  const q = strictNumber(raw && raw.quantity_ordered);
  if (!(q > 0)) return 'Each item requires quantity_ordered > 0';
  if (!(q <= MAX_PO_QTY)) return `Quantity cannot be more than ${commaNumber(MAX_PO_QTY)}`;
  if (blank(raw.unit_price)) return null;
  const p = strictNumber(raw.unit_price);
  if (!Number.isFinite(p) || p < 0) return 'Unit price must be 0 or more';
  if (p > MAX_PO_PRICE) return `Unit price cannot be more than ${commaNumber(MAX_PO_PRICE)}`;
  return null;
}

module.exports = { quantityError, nonNegativeFieldError, ingredientFieldError, recipeLinesError, poLineError };
