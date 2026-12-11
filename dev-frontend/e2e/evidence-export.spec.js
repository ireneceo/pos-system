// @ts-check
/**
 * 증빙 자료 — 실브라우저 (설계 .claude/fable-design-20261206-evidence-export.md §10-5)
 * 데모 매장 38 의 CHK-EVD-* 시험 발주(dev-backend/scripts/seed-evidence-demo.js)만 본다. 읽기 전용 — DB 쓰기 0.
 * 보는 것: 1280·390 화면 열림(콘솔 오류 0 · 가로 넘침 0) · 지난달(2026-11) 합계 · ZIP 내려받기 →
 *          ① 폴더 구조 ② 파일 수 = manifest ③ 폴더 이름 금액 = 안의 파일 이름 금액 합 ④ 요약.csv 합계 ⑤ 한글 이름 보존
 *          · 오너 화면 열림 · 인보이스 탭 전환.
 */
const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { apiBase, assertDevBaseURL } = require('./fixtures/demo-guard');

const RA = 23;          // demo-restaurant (매장 38)
const OUT = process.env.EVIDENCE_E2E_OUT || '/tmp/evidence-e2e';

const tokenFor = (id) => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const jwt = require('/var/www/dev-backend/node_modules/jsonwebtoken');
  process.stdout.write(jwt.sign({ userId: ${Number(id)} }, process.env.JWT_SECRET, { expiresIn: '30m' }));
  process.exit(0);`], { encoding: 'utf8', cwd: '/var/www/dev-backend' }).trim().split('\n').pop();
const ownerId = () => execFileSync('node', ['-e', `
  require('dotenv').config({ path: '/var/www/dev-backend/.env', quiet: true });
  const { sequelize } = require('/var/www/dev-backend/config/database');
  sequelize.query("SELECT id FROM users WHERE email='demo-owner@purplehere.com' LIMIT 1").then(([r]) => { process.stdout.write('ID=' + r[0].id); process.exit(0); });`],
{ encoding: 'utf8', cwd: '/var/www/dev-backend' }).match(/ID=(\d+)/)[1];

async function pageAs(browser, token, role, vp, lang, errors) {
  const ctx = await browser.newContext({ viewport: vp, acceptDownloads: true });
  await ctx.addInitScript(([t, r, l]) => { localStorage.setItem('auth_token', t); localStorage.setItem('currentUserRole', r); localStorage.setItem('i18nextLng', l); }, [token, role, lang]);
  const page = await ctx.newPage();
  const ENV_NOISE = /favicon|Failed to load resource|behind a redirect|ServiceWorker|x-board-gate-test|WebSocket connection|\[poll\] cycle error: TypeError: Failed to fetch/;
  page.on('console', m => { if (m.type() === 'error' && !ENV_NOISE.test(m.text())) errors.push(`${role}@${vp.width}: ${m.text()}`); });
  page.on('pageerror', e => errors.push(`${role}@${vp.width} pageerror: ${e.message}`));
  return { ctx, page };
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// ZIP 안 이름 목록 — 파이썬 zipfile(UTF-8 표식 읽음)로. 압축 풀기는 하지 않는다.
function zipEntries(zipPath) {
  const py = 'import sys,zipfile,json\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps([[i.filename,i.file_size,bool(i.flag_bits & 0x800)] for i in z.infolist()]))';
  return JSON.parse(execFileSync('python3', ['-I', '-c', py, zipPath], { encoding: 'utf8' }));
}
function zipText(zipPath, name) {
  const py = 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nsys.stdout.write(z.read(sys.argv[2]).decode("utf-8-sig"))';
  return execFileSync('python3', ['-I', '-c', py, zipPath, name], { encoding: 'utf8' });
}
const cents = (s) => Math.round(Number(s) * 100);

test.describe.configure({ mode: 'serial' });

test('증빙 자료 — 화면 2폭 · ZIP 폴더 금액 = 파일 이름 금액 합 · 오너 화면', async ({ browser, request, baseURL }) => {
  test.setTimeout(240000);
  assertDevBaseURL(baseURL);
  fs.mkdirSync(OUT, { recursive: true });
  const api = apiBase(baseURL);
  const ra = tokenFor(RA);
  const errors = [];

  // 서버가 정한 manifest(같은 언어) — 화면·ZIP 이 이것과 같아야 한다
  const mRes = await request.get(`${api}/evidence-export/manifest?kind=receipt&start=2026-11-01&end=2026-11-30&lang=ko`, { headers: { Authorization: `Bearer ${ra}` } });
  expect(mRes.status()).toBe(200);
  const m = (await mRes.json()).data;
  expect(m.rows.some(r => r.po_numbers.includes('CHK-EVD-A'))).toBe(true); // 시험 자료 있음(0건 통과 금지)

  for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const { ctx, page } = await pageAs(browser, ra, 'Restaurant Admin', vp, 'ko', errors);
    await page.goto(`${baseURL}/pos/purchase-orders/evidence`);
    await expect(page.getByRole('heading', { name: '증빙 자료' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByText(`영수증 합계 · ${m.totals.count}건`)).toBeVisible({ timeout: 30000 });
    await expect(page.getByText('CHK-EVD-A').first()).toBeVisible();
    await expect(page.getByText('영수증 없는 결제', { exact: true })).toBeVisible();
    expect(await overflowX(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${OUT}/evidence-${vp.width}.png`, fullPage: true }).catch(() => {});

    if (vp.width === 1280) {
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 120000 }),
        page.getByRole('button', { name: 'ZIP 내려받기' }).click(),
      ]);
      const zipPath = path.join(OUT, 'evidence.zip');
      await dl.saveAs(zipPath);
      expect(dl.suggestedFilename()).toBe(`${m.root}.zip`);
      const entries = zipEntries(zipPath);
      const names = entries.map(e => e[0]);

      // ① 구조 — 맨 위 폴더 아래 종류·달·날
      expect(names.every(n => n.startsWith(`${m.root}/`))).toBe(true);
      // ② 파일 수 = manifest(포함 + 제외 폴더) + CSV 2개
      const expected = [...m.rows, ...m.excluded].filter(r => r.zip_path).map(r => r.zip_path).sort();
      const files = names.filter(n => !n.endsWith('.csv')).sort();
      expect(files).toEqual(expected);
      expect(names).toContain(m.csv.summary.path);
      expect(names).toContain(m.csv.list.path);
      // ③ 폴더 이름 금액 = 그 아래 파일 이름 금액 합 (종류·달·날 전부)
      const counted = files.filter(n => n.includes(`/${m.kind_folder}/`));
      const folders = new Set();
      for (const f of counted) {
        const parts = f.split('/');
        for (let i = 2; i < parts.length; i += 1) folders.add(parts.slice(0, i).join('/'));
      }
      expect(folders.size).toBeGreaterThanOrEqual(3);
      for (const dir of folders) {
        const own = /\((?:[^\d\s(]*?)(\d+\.\d{2}) · (\d+)/.exec(dir.split('/').pop());
        expect(own, dir).not.toBeNull();
        const under = counted.filter(n => n.startsWith(dir + '/'));
        const sum = under.reduce((s, n) => s + cents(/^\d{4}-\d{2}-\d{2}_[^\d_]*?(\d+\.\d{2})_/.exec(n.split('/').pop())[1]), 0);
        expect(cents(own[1]), dir).toBe(sum);
        expect(Number(own[2]), dir).toBe(under.length);
      }
      // ④ 요약.csv 합계 = 화면 합계
      const summary = zipText(zipPath, m.csv.summary.path);
      expect(summary).toContain(`합계,${m.totals.amount},MYR`);
      // ⑤ 한글 이름 보존 + UTF-8 표식
      const ko = entries.filter(e => /[가-힣]/.test(e[0]));
      expect(ko.length).toBeGreaterThan(0);
      expect(ko.every(e => e[2] === true)).toBe(true);
      expect(names.some(n => n.includes('/영수증 ('))).toBe(true);

      // 인보이스 탭으로 바꾸면 인보이스 합계
      await page.getByRole('button', { name: '인보이스' }).first().click();
      await expect(page.getByText(/인보이스 합계 · \d+건/)).toBeVisible({ timeout: 30000 });
      await expect(page.getByText('CHK-EVD-E').first()).toBeVisible();
    }
    await ctx.close();
  }

  // 오너 — 화면이 열리고 매장 고르기가 있다(데모 오너 매장 2·3 — 시험 자료 없음 → 빈 상태 글)
  {
    const { ctx, page } = await pageAs(browser, tokenFor(ownerId()), 'Restaurant Owner', { width: 1280, height: 900 }, 'en', errors);
    await page.goto(`${baseURL}/pos/purchase-orders/evidence`);
    await expect(page.getByRole('heading', { name: 'Receipts & invoices' })).toBeVisible({ timeout: 30000 });
    await expect(page.getByLabel('Restaurant')).toBeVisible();
    await expect(page.getByText(/Receipts total · \d+|No receipts attached in this period\./).first()).toBeVisible({ timeout: 30000 });
    await ctx.close();
  }

  expect(errors).toEqual([]);
});
