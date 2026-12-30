import fs from 'fs';
import path from 'path';
import { STOCK_ERROR_KEYS, stockErrorText } from './stockErrorText';

const root = path.resolve(__dirname, '../../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const locale = (l: string) => JSON.parse(read(`dev-frontend/public/locales/${l}/inventory.json`));
const tOf = (l: string) => (key: string, o: any = {}) =>
  String(locale(l)[key.replace('inventory:', '')] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => o[k]);

test('서버가 실제로 쓰는 문장만 표에 있고, 4개 언어에 모두 번역이 있다', () => {
  const { ingredientFieldError: e } = require('../../../dev-backend/utils/stockInput');
  const ok = { name: 'a', unit: 'kg' };
  // 값이 섞여 만들어지는 문장은 검사 함수를 실제로 불러 얻는다
  const built = [{ name: ' ' }, { name: 'x'.repeat(101) }, { unit_cost: -3 }, { unit_cost: 1000000 }, { min_stock: -1 }, { min_stock: 1e9 }, { base_quantity: 1e9 }, { package_quantity: 1e9 }]
    .map((x) => `'${e({ ...ok, ...x }, { creating: true })}'`).join();
  expect(e({ ...ok, name: '가'.repeat(100), unit_cost: 999999.9999 }, { creating: true })).toBeNull();
  const server = built + read('dev-backend/utils/stockInput.js') + read('dev-backend/routes/inventory-core.js') + read('dev-backend/routes/restaurants-ingredients.js');
  Object.entries(STOCK_ERROR_KEYS).forEach(([message, key]) => {
    expect(server).toContain(`'${message}'`);
    ['en', 'ko', 'zh', 'ms'].forEach((l) => expect(locale(l)[key]).toBeTruthy());
  });
});

test('음수 거절·레시피가 쓰는 재료는 한국어로, 모르는 문장은 그대로', () => {
  const t = tOf('ko');
  expect(stockErrorText({ message: 'Quantity cannot be negative' }, t, 'x')).toBe('수량은 0보다 작을 수 없어요.');
  const used = stockErrorText({
    code: 'IN_USE_BY_RECIPES', message: 'This ingredient is used by…',
    data: { recipes: [{ id: 1, name: 'Bibimbap' }, { id: 2, name: 'Kimchi Jjigae' }] },
  }, t, 'x');
  expect(used).toContain('레시피 2개');
  expect(used).toContain('Bibimbap, Kimchi Jjigae');
  // 같은 이름 — 이름 안에 따옴표·괄호가 있어도 그대로
  expect(read('dev-backend/routes/restaurants-ingredients.js')).toContain('`"${row.name}" already exists. ');
  const dup = { code: 'DUPLICATE_NAME', message: '"Sauce "A" (Red)" already exists. Use the existing item or choose another name.' };
  expect(stockErrorText(dup, t, 'x')).toBe('«Sauce "A" (Red)» 품목이 이미 있어요. 있는 품목을 쓰거나 다른 이름을 넣어 주세요.');
  ['en', 'ko', 'zh', 'ms'].forEach((l) => ['duplicateName', 'prepReadonly', 'mirrorReadonly'].forEach((k) => expect(locale(l)[`stockError.${k}`]).toBeTruthy()));
  expect(stockErrorText({ error: { code: 'MIRROR_READONLY', message: 'Edit these…' } }, t, 'x')).toContain('브랜드가 공유한');
  expect(stockErrorText({ message: 'Insufficient stock' }, t, 'x')).toBe('Insufficient stock');
  expect(stockErrorText(null, t, '기본')).toBe('기본');
});
