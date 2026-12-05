#!/usr/bin/env node
'use strict';
/*
 * 개발 전용 — 화면 우측 위 알림 카드를 여러 장 띄운다(«모두 지우기 (N)» 단추 확인용 · 2026-12-05).
 *
 *   cd /var/www/dev-backend && node scripts/dev-send-test-alerts.js            # 데모 매장 관리자에게 3장
 *   node scripts/dev-send-test-alerts.js --as owner --count 4                  # 다른 시험 역할 · 최대 5장
 *
 * 순서: 그 역할 시험 계정으로 화면을 먼저 열어 둔다(상황판 «시험 계정으로 열기») → 이 명령 → 우측 위에 카드 N장.
 * 카드는 «주문» 종류로 보내 저절로 닫히지 않는다 → 맨 위 «모두 지우기 (N)» 로 한 번에 지워지는지 본다.
 *
 * 하는 일: dev-login 코드로 시험 계정 토큰을 받고(utils/devLoginAccounts 맵 — 데모 계정만) 기존 POST /api/push/test 를 N번.
 * 데이터는 안 만든다(주문·DB 쓰기 0 · 알림 기록 PushLog 만). 운영에서는 dev-login 라우트가 없어 동작하지 않고, 여기서도 막는다.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const crypto = require('crypto');
const { DEV_LOGIN_ROLE_TO_EMAIL } = require('../utils/devLoginAccounts');

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const as = arg('as', 'restaurant');
const count = Math.min(Math.max(parseInt(arg('count', '3'), 10) || 3, 1), 5); // /api/push/test 는 1분에 5번까지
const base = `http://127.0.0.1:${process.env.PORT || 3001}`;
const S = process.env.DEV_LOGIN_SECRET || '';

if (process.env.NODE_ENV !== 'development' || S.length < 32) {
  console.error('개발서버 전용입니다(NODE_ENV=development + DEV_LOGIN_SECRET 필요).');
  process.exit(1);
}
if (!DEV_LOGIN_ROLE_TO_EMAIL[as]) {
  console.error(`모르는 역할: ${as} — 쓸 수 있는 것: ${Object.keys(DEV_LOGIN_ROLE_TO_EMAIL).join(', ')}`);
  process.exit(1);
}

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function devLoginCode() {
  const p = b64u(JSON.stringify({ as, scope: {}, next: '/', exp: Date.now() + 60000, n: crypto.randomBytes(8).toString('hex') }));
  return `v1.${p}.${b64u(crypto.createHmac('sha256', S).update(p).digest())}`;
}

(async () => {
  const lr = await fetch(`${base}/api/auth/dev-login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: devLoginCode() })
  });
  const lj = await lr.json().catch(() => ({}));
  const d = lj.data || lj;
  const token = d.token || d.accessToken || d.access_token;
  if (!lr.ok || !token) {
    console.error(`시험 계정 로그인 실패 (${lr.status}):`, JSON.stringify(lj).slice(0, 200));
    process.exit(1);
  }
  let sent = 0;
  for (let i = 0; i < count; i++) {
    const r = await fetch(`${base}/api/push/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ category: 'order_new' })
    });
    if (r.ok) sent++;
    else console.error(`${i + 1}번째 실패 (${r.status}) — 1분에 5번까지라 잠시 뒤 다시`);
    await new Promise((res) => setTimeout(res, 300));
  }
  console.log(`보냄 ${sent}/${count} → ${DEV_LOGIN_ROLE_TO_EMAIL[as]} 로 열려 있는 화면 우측 위에 카드 ${sent}장`);
  process.exit(sent === count ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
