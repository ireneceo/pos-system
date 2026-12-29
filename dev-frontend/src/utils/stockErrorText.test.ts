import fs from 'fs';
import path from 'path';
import { STOCK_ERROR_KEYS, stockErrorText } from './stockErrorText';

const root = path.resolve(__dirname, '../../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const locale = (l: string) => JSON.parse(read(`dev-frontend/public/locales/${l}/inventory.json`));
const tOf = (l: string) => (key: string, o: any = {}) =>
  String(locale(l)[key.replace('inventory:', '')] ?? key).replace(/\{\{(\w+)\}\}/g, (_, k) => o[k]);

test('서버가 실제로 쓰는 문장만 표에 있고, 4개 언어에 모두 번역이 있다', () => {
  const server = read('dev-backend/utils/stockInput.js') + read('dev-backend/routes/inventory-core.js');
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
  expect(stockErrorText({ message: 'Insufficient stock' }, t, 'x')).toBe('Insufficient stock');
  expect(stockErrorText(null, t, '기본')).toBe('기본');
});
