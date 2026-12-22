// @ts-check
/**
 * 2026-11-24 .claude/fable-design-20261124-brand-manager-invite.md §5 — 화면 한 바퀴
 *   브랜드 주인(임시 BG): /pos/brand/manager «Invite existing account» → 이메일·브랜드 2개·메뉴 → 보냄 → «대기» 표 2줄
 *   받는 사람(임시 RA): /pos/select-context 초대 카드 2장(브랜드 매니저 문구) → 하나 수락
 *   주인: 연결 매니저 행 → «Remove from this brand» → 확인 → 행 사라짐
 *   «Add Manager» 에 기존 이메일 → «invite it instead» → 초대 창 이메일 고정
 *   (2026-12-12) «Add Manager» 창 맨 위 길 안내 · 이미 있는 아이디 → «add that account as a manager» → 아이디·브랜드 채워진 초대 → 보냄
 *   (2026-12-14 회사 매니저) 대기 줄·초대 카드는 사람×회사 1장 · 수락 한 번 → 회사 카드 1장 → 누르면 /pos/brand/dashboard ·
 *     두 브랜드가 같이 · 주인 수정 창 «맡을 브랜드» 체크 → 바로 반영 · «Remove from my brands»
 * 데모 계정은 초대 금지라 임시 is_test 사용자·임시 브랜드를 만들고 끝에 지운다(실매장·실브랜드 무접촉).
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const TAG = 'zzbme' + Date.now().toString(36);
const Q = (sql, rep) => sequelize.query(sql, { replacements: rep });
let bg, tgt, brandA, brandB;

const mkUser = async (suffix, role, rid = null) => {
  const [id] = await Q(
    `INSERT INTO users (username, email, password, role, restaurant_id, full_name, is_active, email_verified, is_demo, is_test, createdAt, updatedAt)
     VALUES (?, ?, 'x', ?, ?, ?, 1, 1, 0, 1, NOW(), NOW())`,
    [`${TAG}${suffix}`, `${TAG}${suffix}@example.com`, role, rid, `ZZ E2E ${suffix}`]);
  return id;
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  bg = await mkUser('bg', 'Brand General');
  tgt = await mkUser('tgt', 'Restaurant Admin', 27);
  [brandA] = await Q('INSERT INTO brands (name, owner_id, created_at, updated_at) VALUES (?, ?, NOW(), NOW())', [`ZZ E2E Alpha ${TAG}`, bg]);
  [brandB] = await Q('INSERT INTO brands (name, owner_id, created_at, updated_at) VALUES (?, ?, NOW(), NOW())', [`ZZ E2E Beta ${TAG}`, bg]);
  // 구독 없는 BG 는 «No Active Subscription» 화면에 막힌다 — 임시 주인만 active 로
  await Q("UPDATE users SET brand_id = ?, subscription_status = 'active' WHERE id = ?", [brandA, bg]);
});
test.afterAll(async () => {
  const us = [bg, tgt].filter(Boolean);
  const bs = [brandA, brandB].filter(Boolean);
  if (us.length) {
    await Q('DELETE FROM user_context_requests WHERE user_id IN (?) OR created_by IN (?)', [us, us]);
    await Q('DELETE FROM user_contexts WHERE user_id IN (?)', [us]);
    await Q('DELETE FROM activity_logs WHERE user_id IN (?)', [us]);
  }
  if (bs.length) {
    await Q("DELETE FROM user_context_requests WHERE entity_type='brand' AND entity_id IN (?)", [bs]);
    await Q("DELETE FROM user_contexts WHERE entity_type='brand' AND entity_id IN (?)", [bs]);
    await Q('DELETE FROM brands WHERE id IN (?)', [bs]);
  }
  await Q('DELETE FROM users WHERE username LIKE ?', [`${TAG}%`]);
  await sequelize.close().catch(() => {});
});

const login = async (page, userId, role) => {
  const token = jwt.sign({ userId }, process.env.JWT_SECRET, { expiresIn: '15m' });
  await page.context().addInitScript((x) => {
    localStorage.setItem('auth_token', x.t); localStorage.setItem('currentUserRole', x.r);
    localStorage.setItem('i18nextLng', 'en');
  }, { t: token, r: role });
};
const dismiss = async (page) => {
  const notNow = page.getByRole('button', { name: 'Not now' });
  if (await notNow.isVisible().catch(() => false)) await notNow.click();
};
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('주인 — 기존 계정 초대 → 대기 2줄 (1440 · 390)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await login(page, bg, 'Brand General');
  for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await page.goto('/pos/brand/manager', { waitUntil: 'networkidle' });
    await dismiss(page);
    await expect(page.getByRole('button', { name: 'Add existing account', exact: true })).toBeVisible();
    if (vp.w === 390) {
      await page.getByRole('button', { name: 'Add existing account', exact: true }).click();
      await expect(page.getByText('Username or email of the existing account')).toBeVisible();
      expect(await noHScroll(page)).toBe(true);
      await page.screenshot({ path: `/tmp/e2e-bm-invite-modal-${vp.w}.png` });
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      continue;
    }
    await page.getByRole('button', { name: 'Add existing account', exact: true }).click();
    await page.getByPlaceholder('username or name@example.com').fill(`${TAG}tgt@example.com`);
    // 브랜드 기본 = 전부 체크
    await expect(page.getByLabel(`ZZ E2E Alpha ${TAG}`)).toBeChecked();
    await expect(page.getByLabel(`ZZ E2E Beta ${TAG}`)).toBeChecked();
    await page.getByLabel(/^Products/).check();
    await page.screenshot({ path: `/tmp/e2e-bm-invite-modal-${vp.w}.png` });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByText('Invited — waiting for acceptance')).toBeVisible();
    // 2026-12-12: 수락 전 이메일은 가려서 보인다 — 이름으로 찾고, 진짜 이메일은 화면에 없어야 한다
    // 2026-12-14: 사람당 한 줄 — 두 브랜드 이름이 한 줄에
    const pendRow = page.locator('tr', { hasText: 'ZZ E2E tgt' });
    await expect(pendRow).toHaveCount(1);
    await expect(pendRow).toContainText(`ZZ E2E Alpha ${TAG}`);
    await expect(pendRow).toContainText(`ZZ E2E Beta ${TAG}`);
    await expect(page.getByText(`${TAG}tgt@example.com`)).toHaveCount(0);
    await page.screenshot({ path: `/tmp/e2e-bm-pending-${vp.w}.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});

test('받는 사람 — 초대 카드 1장 · 수락 한 번 → 회사 카드 → 브랜드 관리 화면에서 두 브랜드', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, tgt, 'Restaurant Admin');
  await page.goto('/pos/select-context', { waitUntil: 'networkidle' });
  await dismiss(page);
  // 초대 = 카드 1장(브랜드 이름 나열) · Accept 단추 1개
  await expect(page.getByRole('button', { name: 'Accept' })).toHaveCount(1);
  await expect(page.getByText(/Brand manager · invited by/)).toHaveCount(1);
  await expect(page.getByText(new RegExp(`Brands: .*ZZ E2E Alpha ${TAG}.*ZZ E2E Beta ${TAG}`))).toBeVisible();
  await page.screenshot({ path: '/tmp/e2e-bm-select-context.png', fullPage: true });
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(async () => (await Q(
    "SELECT COUNT(*) c FROM user_contexts WHERE user_id = ? AND entity_type='brand' AND entity_id IN (?, ?) AND role='Brand Manager'", [tgt, brandA, brandB]))[0][0].c).toBe(2);
  // 회사 카드 1장(Brand Manager · 두 브랜드)
  const companyCard = page.getByRole('button').filter({ hasText: 'Brand Manager' }).filter({ hasText: `ZZ E2E Beta ${TAG}` });
  await expect(companyCard).toHaveCount(1);
  await page.screenshot({ path: '/tmp/e2e-bm-company-card.png', fullPage: true });
  await companyCard.click();
  // ① 착지 = 브랜드 관리 화면(매장 화면 아님)
  await page.waitForURL(/\/pos\/brand\//, { timeout: 15000 });
  console.log('LANDING_URL', page.url());
  expect(page.url()).toMatch(/\/pos\/brand\/dashboard/);
  expect(page.url()).not.toMatch(/\/restaurant\//);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: '/tmp/e2e-bm-landing.png', fullPage: true });
  // 두 브랜드가 같이 — 이 토큰으로 브랜드 목록
  const brands = await page.evaluate(async () => {
    const r = await fetch('/api/brands', { headers: { Authorization: `Bearer ${localStorage.getItem('auth_token')}` } });
    const b = await r.json();
    return (Array.isArray(b) ? b : (b.data || [])).map((x) => x.id).sort((a, c) => a - c);
  });
  expect(brands).toEqual([brandA, brandB].sort((a, c) => a - c));
  expect(errors).toEqual([]);
});

test('주인 — 연결 매니저 떼기 · 기존 이메일로 Add → 초대로 잇기', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, bg, 'Brand General');
  await page.goto('/pos/brand/manager', { waitUntil: 'networkidle' });
  await dismiss(page);
  const linkedRow = page.locator('tr', { hasText: 'Linked account' }).filter({ hasText: `${TAG}tgt@example.com` });
  // 사람당 한 줄 · 두 브랜드
  await expect(linkedRow).toHaveCount(1);
  await expect(linkedRow).toContainText(`ZZ E2E Alpha ${TAG}`);
  await expect(linkedRow).toContainText(`ZZ E2E Beta ${TAG}`);
  await page.screenshot({ path: '/tmp/e2e-bm-linked.png', fullPage: true });
  // 수정 창 «맡을 브랜드» 에서 Beta 빼기 → 다시 수락 없이 바로
  await linkedRow.getByRole('button', { name: 'Edit' }).click();
  // (2026-12-22) 자체 계정과 같은 «Brand Access» 칸 — 회사 전체 → 저장 → 목록 «All brands» · 다시 열면 전체
  await expect(page.getByText('Brand Access *')).toBeVisible();
  const allRadio = page.getByLabel(/All company brands/);
  const pickRadio = page.getByLabel(/Selected brands only/);
  await expect(pickRadio).toBeChecked();
  await allRadio.check();
  await page.screenshot({ path: '/tmp/e2e-bm-linked-all.png' });
  await page.getByRole('button', { name: 'Update Manager' }).click();
  await expect(linkedRow).toContainText('All brands');
  await linkedRow.getByRole('button', { name: 'Edit' }).click();
  await expect(allRadio).toBeChecked();
  // 기존 브랜드를 다 빼고 다른 브랜드만 + 메뉴 권한도 같이 → 둘 다 저장(A7)
  await Q("DELETE FROM user_contexts WHERE user_id = ? AND entity_type='brand' AND entity_id = ?", [tgt, brandB]);
  await Q("UPDATE user_contexts SET company_all_owner_id = NULL WHERE user_id = ?", [tgt]);
  await page.reload({ waitUntil: 'networkidle' });
  await dismiss(page);
  await linkedRow.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel(`ZZ E2E Beta ${TAG}`).check();
  await page.getByLabel(`ZZ E2E Alpha ${TAG}`).uncheck();
  await page.getByRole('checkbox', { name: /^Products & Stock/ }).uncheck();
  await page.getByRole('button', { name: 'Update Manager' }).click();
  await expect(linkedRow).not.toContainText(`ZZ E2E Alpha ${TAG}`);
  const [[swapped]] = await Q("SELECT entity_id, permissions FROM user_contexts WHERE user_id = ? AND entity_type='brand'", [tgt]);
  expect(Number(swapped.entity_id)).toBe(brandB);
  expect(JSON.stringify(swapped.permissions)).not.toContain('products');
  // 다시 둘 다
  await linkedRow.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel(`ZZ E2E Alpha ${TAG}`).check();
  await page.getByRole('button', { name: 'Update Manager' }).click();
  await expect(linkedRow).toContainText(`ZZ E2E Alpha ${TAG}`);
  await linkedRow.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel(`ZZ E2E Beta ${TAG}`).uncheck();
  await page.screenshot({ path: '/tmp/e2e-bm-linked-edit.png' });
  await page.getByRole('button', { name: 'Update Manager' }).click();
  await expect.poll(async () => (await Q(
    "SELECT COUNT(*) c FROM user_contexts WHERE user_id = ? AND entity_type='brand' AND entity_id = ? AND role='Brand Manager'", [tgt, brandB]))[0][0].c).toBe(0);
  await expect(linkedRow).not.toContainText(`ZZ E2E Beta ${TAG}`);
  await linkedRow.getByRole('button', { name: 'Remove from my brands' }).click();
  await expect(page.getByText(/only access to these brands ends/)).toBeVisible();
  await page.getByRole('button', { name: 'Remove from my brands' }).last().click();
  await expect(linkedRow).toHaveCount(0);

  await page.getByRole('button', { name: 'Add Manager' }).first().click();
  await page.getByPlaceholder('Enter unique username').fill(`${TAG}newuser`);
  await page.getByPlaceholder('Enter full name').fill('ZZ New');
  await page.getByPlaceholder('Enter email address').fill(`${TAG}tgt@example.com`);
  await page.getByRole('button', { name: 'Add Manager' }).last().click();
  await page.getByRole('button', { name: /invite it instead/ }).click();
  await expect(page.getByPlaceholder('username or name@example.com')).toHaveValue(`${TAG}tgt@example.com`);
  await expect(page.getByPlaceholder('username or name@example.com')).toBeDisabled();
  await page.screenshot({ path: '/tmp/e2e-bm-invite-instead.png' });
  expect(errors).toEqual([]);
});

test('주인 — Add Manager 에 이미 있는 아이디 → 이 아이디를 매니저로 추가 (2026-12-12)', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const vp of [{ w: 1440, h: 900 }, { w: 390, h: 844 }]) {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await login(page, bg, 'Brand General');
    await page.goto('/pos/brand/manager', { waitUntil: 'networkidle' });
    await dismiss(page);
    await page.getByRole('button', { name: 'Add Manager' }).first().click();
    await expect(page.getByText(/already have a PurpleHere username/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add the existing account' })).toBeVisible();
    expect(await noHScroll(page)).toBe(true);
    await page.screenshot({ path: `/tmp/e2e-bm-add-hint-${vp.w}.png` });
    if (vp.w === 390) {
      // 길 안내 단추 → 초대 창(칸 비어 있고 고칠 수 있음)
      await page.getByRole('button', { name: 'Add the existing account' }).click();
      await expect(page.getByPlaceholder('username or name@example.com')).toBeEnabled();
      await expect(page.getByText(/No request is needed first/)).toBeVisible();
      expect(await noHScroll(page)).toBe(true);
      await page.screenshot({ path: `/tmp/e2e-bm-invite-from-hint-${vp.w}.png` });
      continue;
    }
    await page.getByPlaceholder('Enter unique username').fill(`${TAG}tgt`);
    await page.getByPlaceholder('Enter full name').fill('ZZ Dup');
    await page.getByPlaceholder('Enter email address').fill(`${TAG}fresh@example.com`);
    await page.getByRole('button', { name: 'Add Manager' }).last().click();
    const go = page.getByRole('button', { name: /already has an account — add that account as a manager/ });
    await expect(go).toBeVisible();
    await go.click();
    const field = page.getByPlaceholder('username or name@example.com');
    await expect(field).toHaveValue(`${TAG}tgt`);
    await expect(field).toBeDisabled();
    await expect(page.getByLabel(`ZZ E2E Alpha ${TAG}`)).toBeChecked();
    await page.screenshot({ path: `/tmp/e2e-bm-invite-username-${vp.w}.png` });
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect.poll(async () => (await Q(
      "SELECT COUNT(*) c FROM user_context_requests WHERE user_id = ? AND entity_type='brand' AND entity_id = ? AND status='pending'", [tgt, brandA]))[0][0].c).toBe(1);
  }
  // 새 계정은 안 생김
  expect((await Q('SELECT COUNT(*) c FROM users WHERE email = ?', [`${TAG}fresh@example.com`]))[0][0].c).toBe(0);
  expect(errors).toEqual([]);
});
