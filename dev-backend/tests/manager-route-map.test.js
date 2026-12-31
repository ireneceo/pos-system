/**
 * manager-route-map.test.js — 브랜드 매니저 쓰기 경로 표가 빠짐없는지 (2026-12-15 · fable-design-20261214-brand-manager-read-write §3-3).
 *
 *   서버에 등록된 /api 쓰기 라우트(POST·PUT·PATCH·DELETE) 전부를 훑어 하나라도 분류가 없으면 실패.
 *   표에 없음 = 게이트가 403 이라, 새 라우트를 분류하지 않으면 어느 날 매니저의 멀쩡한 저장이 막힌다.
 */
const { listApiWriteRoutes } = require('../utils/listApiWriteRoutes');
const { classify } = require('../utils/managerRouteMap');
const { managerWriteGate } = require('../middleware/managerWriteGate');

afterAll(async () => { try { await require('../config/database').sequelize.close(); } catch (_) { /* noop */ } });

const concrete = p => p.replace(/:[A-Za-z_]\w*(\([^)]*\))?\??/g, '1');

describe('① 전수 — 등록된 쓰기 라우트 전부 분류됨', () => {
  const routes = listApiWriteRoutes();
  test('훑은 라우트 수가 0 이 아니다(판정 기계 고장 아님)', () => {
    expect(routes.length).toBeGreaterThan(500);
  });
  test('분류 없는 쓰기 라우트 0', () => {
    const missing = routes.filter(r => classify(r.method, concrete(r.path)) === null).map(r => `${r.method} ${r.path}`);
    expect(missing).toEqual([]);
  });
});

describe('② 대표 분류', () => {
  test.each([
    ['POST', '/api/brand-products', ['products']],
    ['PUT', '/api/brand-menus/5', ['management']],
    ['POST', '/api/brands/10/recipes', ['management']],
    ['POST', '/api/brands/10/plans', ['plans_payments']],
    ['POST', '/api/brands/10/plans/3/restaurants', ['plans_payments', 'management']],
    ['POST', '/api/purchase-orders/bulk', ['operations', 'products']],
    ['POST', '/api/purchase-orders/7/receive', ['operations', 'products']],
    ['POST', '/api/purchase-orders/7/cancel', ['operations']],
    ['POST', '/api/seller-orders/7/ship', ['operations']],
    ['POST', '/api/notices', ['communication']],
    ['POST', '/api/auth/switch-context', 'self'],
    ['PUT', '/api/users/language', 'self'],
    ['POST', '/api/support-tickets', 'self'],
    ['PUT', '/api/support-tickets/4', ['communication']],
    ['POST', '/api/purchase-orders/schedules/preview', 'read'],
    ['PUT', '/api/brands/10/staff/4/permissions', 'pass'],
    ['POST', '/api/supplier-products', 'pass'],
    // 매장 쪽 저장(2026-12-31) — management
    ['PUT', '/api/store/settings', ['management']],
    ['POST', '/api/reservations/restaurant/38', ['management']],
    ['PATCH', '/api/reservations/5/status', ['management']],
    ['PUT', '/api/membership/settings/38', ['management']],
    ['POST', '/api/membership/points/adjust', ['management']],
    ['POST', '/api/customers/38/5/points', ['management']],
    ['POST', '/api/import/execute-menu', ['management']],
    ['POST', '/api/cash/drawers', ['management']],
    ['POST', '/api/ai-serving/38/recognize', ['management']],
    ['POST', '/api/membership/points/calculate-discount', 'read'],
    ['POST', '/api/import/preview', 'read'],
    // 🔒 인쇄 길은 이 표가 막지 않는다
    ['POST', '/api/print-events', 'pass'],
    ['POST', '/api/consolidated-print/1', 'pass'],
    ['POST', '/api/print-diagnostics', 'pass'],
    ['POST', '/api/qz-tray/sign', 'pass'],
    ['POST', '/api/diagnostic', 'pass'],
    ['POST', '/api/store/printer-setup-device', 'pass'],
    ['POST', '/api/store/printer-station-seed', 'pass'],
    ['POST', '/api/store/printer-emergency', 'pass'],
  ])('%s %s', (m, p, want) => {
    expect(classify(m, p)).toEqual(want);
  });
  test.each([
    ['POST', '/api/brands/10/PLANS', ['plans_payments']],
    ['POST', '/api/brands/10/Suppliers', ['products']],
    ['PUT', '/api/brands/10/Stock-Settings', ['products']],
  ])('대소문자를 섞어도 같은 분류: %s %s', (m, p, want) => {
    expect(classify(m, p)).toEqual(want);
    expect(classify(m, p)).toEqual(classify(m, p.toLowerCase()));
  });
  test('표에 없는 주소 = null(닫힘)', () => {
    expect(classify('POST', '/api/zz-unknown/1')).toBeNull();
  });
});

describe('③ 게이트 판정', () => {
  const req = (perms, method = 'POST', url = '/api/brand-products', role = 'Brand Manager') =>
    ({ method, originalUrl: url, user: { id: 1, role, permissions: perms } });
  test('수정까지 = 통과 · 보기만 = 403 · 끔 = 403', () => {
    expect(managerWriteGate(req(['dashboard', 'products']))).toBeNull();
    expect(managerWriteGate(req(['dashboard', 'products:view'])).body.code).toBe('MANAGER_VIEW_ONLY');
    expect(managerWriteGate(req(['dashboard'])).status).toBe(403);
  });
  test('읽기·다른 역할은 안 탄다', () => {
    expect(managerWriteGate(req(['dashboard'], 'GET'))).toBeNull();
    expect(managerWriteGate(req([], 'POST', '/api/brand-products', 'Brand General'))).toBeNull();
    expect(managerWriteGate(req([], 'POST', '/api/brand-products', 'Restaurant Admin'))).toBeNull();
  });
  test('여러 묶음 — 하나라도 수정까지면 통과', () => {
    expect(managerWriteGate(req(['products'], 'POST', '/api/purchase-orders/bulk'))).toBeNull();
    expect(managerWriteGate(req(['operations:view', 'products:view'], 'POST', '/api/purchase-orders/bulk')).status).toBe(403);
  });
  test('본인 일은 보기만이어도 통과 · 표에 없으면 403', () => {
    expect(managerWriteGate(req(['dashboard'], 'POST', '/api/auth/switch-context'))).toBeNull();
    expect(managerWriteGate(req(['dashboard'], 'PUT', '/api/users/language'))).toBeNull();
    expect(managerWriteGate(req(['products'], 'POST', '/api/zz-unknown')).status).toBe(403);
  });
  test('쿼리 붙은 주소도 같은 판정', () => {
    expect(managerWriteGate(req(['products:view'], 'DELETE', '/api/product-ingredients/3?force=true')).status).toBe(403);
  });
});
