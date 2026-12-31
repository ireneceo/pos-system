/**
 * brand-manager-hat-permissions.test.js — 멀티아이디(브랜드 매니저 모자) 메뉴 권한 (2026-10-26 Fable 설계).
 *
 * 계약:
 *   · 모자 행(user_contexts.permissions)에 저장한 권한이 그대로 실린다 — NULL·깨진 값이면 기본 2키(예전 행 무회귀).
 *   · 키 집합 = 일반 매니저와 같은 7개 · dashboard 는 항상 · 집합 밖 키는 거부.
 *   · 투영(middleware/auth.js)과 전환 응답(routes/auth.js)은 같은 함수 hatPermissions 하나를 부른다.
 *   · 서버 키 집합 ↔ 프론트 utils/brandManagerPermissions.ts 가 같다.
 */
const fs = require('fs');
const path = require('path');
const uc = require('../services/userContexts');

const ALL = ['dashboard', 'management', 'products', 'operations', 'reports', 'communication', 'plans_payments'];

afterAll(async () => { await require('../config/database').sequelize.close(); });

describe('① 정규화', () => {
  test('7키 그대로 · 중복 제거 · dashboard 는 항상', () => {
    expect(uc.normalizeBrandManagerPermissions(ALL).permissions.sort()).toEqual([...ALL].sort());
    expect(uc.normalizeBrandManagerPermissions(['products', 'products']).permissions).toEqual(['dashboard', 'products']);
    expect(uc.normalizeBrandManagerPermissions([]).permissions).toEqual(['dashboard']);
  });
  test('집합 밖 키·배열 아님 → error', () => {
    expect(uc.normalizeBrandManagerPermissions(['admin_all']).error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions('dashboard').error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions(null).error).toBeTruthy();
  });
  test('보기만(k:view) — 허용 · 같은 묶음 둘 다 = error · dashboard:view = error (2026-12-15)', () => {
    expect(uc.normalizeBrandManagerPermissions(['products:view', 'reports']).permissions).toEqual(['dashboard', 'products:view', 'reports']);
    expect(uc.normalizeBrandManagerPermissions(['products', 'products:view']).error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions(['products:view', 'products']).error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions(['dashboard:view']).error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions(['admin:view']).error).toBeTruthy();
    expect(uc.normalizeBrandManagerPermissions(['products:edit']).error).toBeTruthy();
  });
  test('모자 종류별 정규화 선택 — Staff·브랜드 매니저만', () => {
    expect(uc.permissionNormalizerFor('brand', 'Brand Manager')).toBe(uc.normalizeBrandManagerPermissions);
    expect(uc.permissionNormalizerFor('restaurant', 'Staff')).toBe(uc.normalizeStaffPermissions);
    expect(uc.permissionNormalizerFor('restaurant', 'Restaurant Admin')).toBeNull();
  });
});

describe('② 들어갔을 때 실리는 권한 (hatPermissions)', () => {
  test('브랜드 매니저 모자 = 행 값', () => {
    expect(uc.hatPermissions('brand', 'Brand Manager', ALL)).toEqual(uc.normalizeBrandManagerPermissions(ALL).permissions);
    expect(uc.hatPermissions('brand', 'Brand Manager', ['reports'])).toEqual(['dashboard', 'reports']);
  });
  test('NULL·깨진 값 → 기본 2키(예전 모자 행 무회귀)', () => {
    expect(uc.hatPermissions('brand', 'Brand Manager', null)).toEqual(['dashboard', 'products']);
    expect(uc.hatPermissions('brand', 'Brand Manager', ['admin_all'])).toEqual(['dashboard', 'products']);
  });
  test('Staff 모자 = 행 값 · 나머지 모자 = []', () => {
    expect(uc.hatPermissions('restaurant', 'Staff', ['access_pos'])).toEqual(['access_pos']);
    expect(uc.hatPermissions('restaurant', 'Staff', null)).toEqual([]);
    expect(uc.hatPermissions('restaurant', 'Restaurant Admin', ALL)).toEqual([]);
    expect(uc.hatPermissions('owner', 'Restaurant Owner', null)).toEqual([]);
  });
});

describe('③ 투영과 전환 응답이 같은 함수', () => {
  test('middleware/auth.js · routes/auth.js 둘 다 hatPermissions 를 부르고 옛 상수식을 쓰지 않는다', () => {
    const mw = fs.readFileSync(path.resolve(__dirname, '../middleware/auth.js'), 'utf8');
    const rt = fs.readFileSync(path.resolve(__dirname, '../routes/auth.js'), 'utf8');
    expect(mw).toMatch(/permissions:\s*hatPermissionsFor\(/);
    expect(rt).toMatch(/permissions:\s*userContexts\.hatPermissions\(/);
    expect(mw).not.toMatch(/\[\.\.\.BRAND_MANAGER_HAT_PERMISSIONS\]/);
    expect(rt).not.toMatch(/\[\.\.\.userContexts\.BRAND_MANAGER_HAT_PERMISSIONS\]/);
  });
});

describe('⑤ 단계 판정 levelFor (서버 utils/managerAccess ↔ 화면 managerLevel)', () => {
  const { levelFor, LEVELED_KEYS } = require('../utils/managerAccess');
  test('수정까지 · 보기만 · 끔 · dashboard', () => {
    expect(levelFor(['products'], 'products')).toBe('edit');
    expect(levelFor(['products:view'], 'products')).toBe('view');
    expect(levelFor(['reports'], 'products')).toBe('none');
    expect(levelFor([], 'products')).toBe('none');
    expect(levelFor(null, 'products')).toBe('none');
    expect(levelFor(['dashboard'], 'dashboard')).toBe('view');
    expect(levelFor([], 'dashboard')).toBe('none');
  });
  test('옛 모양(평범한 키) = 수정까지 — 배포 뒤 권한이 줄지도 늘지도 않음', () => {
    for (const k of LEVELED_KEYS) expect(levelFor(ALL, k)).toBe('edit');
  });
  test('화면 짝도 같은 규칙(:view 접미사 · dashboard 단계 없음)', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../dev-frontend/src/utils/brandManagerPermissions.ts'), 'utf8');
    expect(src).toMatch(/export function managerLevel\(/);
    expect(src).toMatch(/VIEW_SUFFIX\s*=\s*':view'/);
    const m = src.match(/export const BRAND_MANAGER_PERMISSION_GROUPS[^=]*=\s*\[([\s\S]*?)\];/);
    const leveled = [...m[1].matchAll(/key:\s*'([a-z_]+)'[^}]*levels:\s*true/g)].map(x => x[1]).sort();
    expect(leveled).toEqual([...LEVELED_KEYS].sort());
  });
});

describe('④ 상수 동형 — 서버 BRAND_MANAGER_PERMISSION_KEYS ↔ 프론트 BRAND_MANAGER_PERMISSION_GROUPS', () => {
  test('키 집합이 같다', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../../dev-frontend/src/utils/brandManagerPermissions.ts'), 'utf8');
    const m = src.match(/export const BRAND_MANAGER_PERMISSION_GROUPS[^=]*=\s*\[([\s\S]*?)\];/);
    expect(m).toBeTruthy();
    const fe = [...m[1].matchAll(/key:\s*'([a-z_]+)'/g)].map(x => x[1]).sort();
    expect(fe).toEqual([...uc.BRAND_MANAGER_PERMISSION_KEYS].sort());
  });
});

describe('⑥ 화면 주소 → 묶음 표(BRAND_MANAGER_MENU_PATHS) ↔ 사이드바 MainLayout brandCategories', () => {
  const FE = path.resolve(__dirname, '../../dev-frontend/src');
  const layout = fs.readFileSync(path.join(FE, 'components/Layout/MainLayout.tsx'), 'utf8');
  const block = layout.slice(layout.indexOf('const brandCategories'), layout.indexOf('const foodcourtCategories'));
  // 묶음(최상위 { … }) 하나씩 — 줄에 직접 키가 있으면 그 키, 없으면 그 묶음 visible 의 키
  const sidebar = new Map();
  for (const chunk of block.split(/\n {6}\{\n/).slice(1)) {
    const groupKeys = [...chunk.matchAll(/^ {8}visible:.*?hasManagerPermission\('([a-z_]+)'\)/gm)].map(m => m[1]);
    for (const line of chunk.split('\n')) {
      const p = line.match(/path: '(\/pos\/[^'?]+)/);
      if (!p) continue;
      const own = line.match(/hasManagerPermission\('([a-z_]+)'\)/);
      const key = own ? own[1] : groupKeys[0];
      if (key && key !== 'dashboard') sidebar.set(p[1], key);
    }
  }
  const src = fs.readFileSync(path.join(FE, 'utils/brandManagerPermissions.ts'), 'utf8');
  const table = [...src.match(/BRAND_MANAGER_MENU_PATHS[^=]*=\s*\[([\s\S]*?)\n\];/)[1].matchAll(/\['([^']+)',\s*'([a-z_]+)'\]/g)].map(m => [m[1], m[2]]);
  const keyFor = p => (table.filter(([t]) => p === t || p.startsWith(t + '/')).sort((a, b) => b[0].length - a[0].length)[0] || [])[1];
  test('사이드바에서 뽑은 화면이 충분하다(판정 기계 고장 아님)', () => {
    expect(sidebar.size).toBeGreaterThan(20);
    expect(table.length).toBeGreaterThan(20);
  });
  test('사이드바의 모든 화면이 표에서 같은 묶음', () => {
    // 결제 설정은 소유자 전용(보기만/수정까지 단계 밖)
    const wrong = [...sidebar].filter(([p, k]) => p !== '/pos/brand/payment-settings' && keyFor(p) !== k).map(([p, k]) => `${p}: 사이드바 ${k} · 표 ${keyFor(p)}`);
    expect(wrong).toEqual([]);
  });
  test('사이드바 판정은 단계 함수 하나(includes 직접 비교 금지)', () => {
    const fn = layout.slice(layout.indexOf('const hasManagerPermission'), layout.indexOf('const hasManagerPermission') + 500);
    expect(fn).toMatch(/managerLevel\(user\?\.permissions, permissionKey\) !== 'none'/);
    expect(layout).toMatch(/<ManagerViewOnlyNotice \/>/);
  });
});
