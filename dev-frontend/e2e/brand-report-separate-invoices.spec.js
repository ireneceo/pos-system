/**
 * 브랜드 매출 통계 «카테고리별» 탭 — 별도 청구서 안내 줄 (2026-12-05 Irene «별도로 인보이스 발행한게 어떻게 되는 거야?» → 권고 A)
 * 데모 브랜드 계정(demo-brand@)만 · 읽기만(데이터 쓰기 0).
 *   ① 카테고리 탭 아래에 «카테고리에 안 들어간 별도 청구서 RM…» 줄이 보인다(이번 달 데모 브랜드에 로열티·마케팅 청구서가 있음)
 *   ② 금액 = 청구·수금 API 의 구독+수수료·기타 합과 같다
 *   ③ «청구서 보기» → 청구·수금 탭으로 간다 ④ 화면 오류 0
 */
const { test, expect } = require('@playwright/test');
require('/var/www/dev-backend/node_modules/dotenv').config({ path: '/var/www/dev-backend/.env' });
const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
const { sequelize } = require('/var/www/dev-backend/config/database');

const BASE = process.env.E2E_BASE || 'https://dev.purplehere.com';
let token;

test.beforeAll(async () => {
  const [[u]] = await sequelize.query("SELECT id FROM users WHERE email = 'demo-brand@purplehere.com'");
  token = jwt.sign({ userId: u.id }, process.env.JWT_SECRET, { expiresIn: '15m' });
});
test.afterAll(async () => { await sequelize.close(); });

for (const lang of ['ko', 'en']) {
  test(`별도 청구서 안내 줄 (${lang})`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(([t, l]) => {
      localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', 'Brand General'); localStorage.setItem('i18nextLng', l);
    }, [token, lang]);
    const revResp = page.waitForResponse((r) => r.url().includes('/api/brand/revenue-report'));
    await page.goto(`${BASE}/pos/brand/general/reports?tab=categories`);
    const rev = await (await revResp).json();
    const b = rev.data.buckets;
    const count = b.subscription_sales.count + b.fees_other.count;
    expect(count).toBeGreaterThan(0);
    const note = page.getByTestId('separate-invoices-note');
    await expect(note).toBeVisible({ timeout: 20000 });
    const amount = Math.round((b.subscription_sales.invoiced + b.fees_other.invoiced) * 100) / 100;
    const text = await note.innerText();
    expect(text.replace(/,/g, '')).toContain(amount.toFixed(2));
    expect(text).toContain(lang === 'ko' ? '카테고리에 안 들어간 별도 청구서' : 'Not in categories');
    await page.screenshot({ path: `/tmp/brand-sep-note-${lang}.png`, fullPage: true });
    await note.getByRole('button').click();
    await expect(page).toHaveURL(/tab=invoices/);
    expect(errors.filter((e) => !/favicon|ResizeObserver/i.test(e))).toEqual([]);
  });
}
