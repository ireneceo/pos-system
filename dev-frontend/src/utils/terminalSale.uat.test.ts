/** GHL 인증 시험 판매 — uat 를 주면 /uat/sale 로만 가고, 안 주면 평소 판매와 똑같다(필드도 안 늘어난다). */
import { runTerminalSale, roundTrip } from './terminalSale';
import * as nativeEcr from './nativeEcr';

jest.mock('./auth', () => ({ getAuthToken: () => 't' }));

describe('runTerminalSale — 인증 시험', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  function setup() {
    const made: { path: string; body: any }[] = [];
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      const path = String(url).replace('/api/terminal', '');
      if (/\/response$/.test(path)) return { ok: true, status: 200, json: async () => ({ success: true, data: { id: 1, status: 'approved' } }) };
      made.push({ path, body: JSON.parse(init.body) });
      return { ok: true, status: 201, json: async () => ({ success: true, data: { id: 1, request_hex: 'AA', timeout_ms: 1000, connection: { host: 'h', port: 1, transport: 'http-hex' } } }) };
    });
    jest.spyOn(nativeEcr, 'ecrExchange').mockResolvedValue({ ok: true, responseHex: 'BB' } as any);
    return made;
  }
  it('uat → /uat/sale + case + account_type', async () => {
    const made = setup();
    await runTerminalSale({ restaurantId: 1, amount: 1, uat: { case: '3.1', accountType: 'saving' } });
    expect(made).toEqual([{ path: '/uat/sale', body: { restaurant_id: 1, amount: '1.00', case: '3.1', account_type: 'saving' } }]);
  });
  it('서버가 422 로 거절한 응답은 원본(raw_hex)을 붙여 다시 올린다', async () => {
    const ups: any[] = [];
    (global as any).fetch = jest.fn(async (_url: string, init: any) => {
      ups.push(JSON.parse(init.body));
      return ups.length === 1
        ? { ok: false, status: 422, json: async () => ({ success: false }) }
        : { ok: true, status: 200, json: async () => ({ success: true, data: { id: 1, status: 'comm_error' } }) };
    });
    jest.spyOn(nativeEcr, 'ecrExchange').mockResolvedValue({ ok: true, responseHex: 'BB' } as any);
    await roundTrip({ id: 1, request_hex: 'AA', timeout_ms: 1, connection: { host: 'h', port: 1, transport: 'http-hex' } }, 1);
    expect(ups).toEqual([{ response_hex: 'BB' }, { error: 'BAD_RESPONSE', raw_hex: 'BB' }]);
  });
  it('없으면 /transactions — case·account_type 없음', async () => {
    const made = setup();
    await runTerminalSale({ restaurantId: 1, amount: 1 });
    expect(made).toEqual([{ path: '/transactions', body: { restaurant_id: 1, amount: '1.00' } }]);
  });
});
