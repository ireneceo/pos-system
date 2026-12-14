// supplier_products.order_url 검사 (2026-12-14) — 화면이 이 값을 링크로 열기 때문에 http/https 만 받아야 한다.
const { normalizeOrderUrl } = require('../utils/orderUrl');

describe('normalizeOrderUrl', () => {
  test('칸을 안 보내면 건너뛴다(PUT 은 그대로)', () => expect(normalizeOrderUrl(undefined)).toEqual({ skip: true }));
  test('빈 값·null 은 지우기', () => {
    expect(normalizeOrderUrl('')).toEqual({ value: null });
    expect(normalizeOrderUrl('   ')).toEqual({ value: null });
    expect(normalizeOrderUrl(null)).toEqual({ value: null });
  });
  test('앞에 아무것도 없으면 https:// 를 붙인다', () =>
    expect(normalizeOrderUrl(' www.makcik.com/p/croissant ')).toEqual({ value: 'https://www.makcik.com/p/croissant' }));
  test('http/https 는 그대로', () => {
    expect(normalizeOrderUrl('https://shop.makcik.my/x?a=1').value).toBe('https://shop.makcik.my/x?a=1');
    expect(normalizeOrderUrl('http://a.com/').value).toBe('http://a.com/');
  });
  test.each(['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'ftp://a.com', 'vbscript:x', 'localhost', 'https://nodot'])(
    '%s 는 거부', (v) => expect(normalizeOrderUrl(v).error).toBeTruthy());
  test('1000자 넘으면 거부', () => expect(normalizeOrderUrl('https://a.com/' + 'x'.repeat(1000)).error).toBeTruthy());
});
