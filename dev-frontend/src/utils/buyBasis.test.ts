// 구매 기준 표시 — Fable 설계 .claude/fable-design-20261212-supplier-basis-stock.md §5 검산 사례
import { buyBasisOf, buyBasisSpecText, buyBasisStockText, stockSpecLabel } from './unitConversion';
import { costPerBaseText } from './costDisplay';

const leek = { unit: 'g', base_quantity: 1000, package_unit: 'g', package_quantity: 1000 };
const leekSeller = { seller_unit: 'kg', base_quantity: 1, order_mode: 'measure', unit_conversion: 1000 };
const cost = (v: number, item: any, b: any) => costPerBaseText(v, 'MYR', 'Not set', item, undefined, b);

describe('buyBasisOf · 구매 기준 표시', () => {
  it('대파(무게 주문)', () => {
    const b = buyBasisOf(leek, [leekSeller]);
    expect(cost(10, leek, b)).toBe('RM 10.00 / kg');
    expect(buyBasisSpecText(b)).toBe('1 kg = 1,000 g');
    expect(buyBasisStockText(4000, b)).toBe('4 kg');
  });
  it('치즈(pack)', () => {
    const item = { unit: 'g', base_quantity: 2000, package_unit: 'pack', package_quantity: 1 };
    const b = buyBasisOf(item, [{ seller_unit: 'kg', base_quantity: 2, order_mode: 'pack', unit_conversion: 2000 }]);
    expect(cost(93, item, b)).toBe('RM 93.00 / pack');
    expect(buyBasisSpecText(b)).toBe('1 pack = 2,000 g');
  });
  it('원가와 기준이 다른 양 (10 kg/BOX)', () => {
    const b = buyBasisOf(leek, [{ seller_unit: 'kg', base_quantity: 10, seller_package_unit: 'BOX', order_mode: 'pack', unit_conversion: 10000 }]);
    expect(cost(10, leek, b)).toBe('RM 100.00 / BOX');
    expect(buyBasisSpecText(b)).toBe('1 BOX = 10,000 g');
  });
  it('공급업체 2곳 → 구매 기준 없음 · 규격 접힘', () => {
    expect(buyBasisOf(leek, [leekSeller, { ...leekSeller }])).toBeNull();
    expect(stockSpecLabel(leek)).toBe('1000 g');
  });
  it('공급업체 0곳 · 임시값 → «1000 g»', () => {
    expect(buyBasisOf(leek, [])).toBeNull();
    expect(stockSpecLabel(leek)).not.toBe('1000 g/1000 g');
    expect(stockSpecLabel(leek)).toBe('1000 g');
  });
  it('같은 단위 kg·1 / measure kg·환산 1 → 지금 문구', () => {
    const item = { unit: 'kg', base_quantity: 1 };
    expect(buyBasisOf(item, [{ seller_unit: 'kg', base_quantity: 1, order_mode: 'measure', unit_conversion: 1 }])).toBeNull();
    expect(cost(12, item, null)).toBe('RM 12.00 / 1 kg');
  });
  it('환산 0·빈 값 → 없음', () => {
    expect(buyBasisOf(leek, [{ ...leekSeller, unit_conversion: 0 }])).toBeNull();
    expect(buyBasisOf(leek, [{ ...leekSeller, unit_conversion: null }])).toBeNull();
  });
  it('원가 0 → 원가 미설정', () => {
    expect(cost(0, leek, buyBasisOf(leek, [leekSeller]))).toBe('Not set');
  });
});
