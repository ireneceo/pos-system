#!/usr/bin/env node
/**
 * 문의 답글 길 — 작업방이 쓰는 명령 하나 (2026-12-15 · 설계 .claude/fable-design-20261215-inquiry-reply-path.md §3-4)
 *
 *   node scripts/inquiry-act.js <동작.json>            # 시험 실행(기본) — 아무것도 안 씀·안 보냄
 *   node scripts/inquiry-act.js <동작.json> --apply    # 적용(고객에게 답글·메일)
 *   node scripts/inquiry-act.js --ping                  # 연결·열쇠 확인
 *     --target=dev   개발 백엔드(127.0.0.1:3001) · 기본은 운영 https://purplehere.com
 *     --room=<방 번호>  기록에 남길 방 번호(없으면 CLAUDE_JOB_DIR 끝 폴더)
 *
 * 동작.json: { "ref":"SUPP-…|landing#12", "action":"reply|status|note", "body":"…", "statusTo":"in-progress|resolved (랜딩 in_progress|resolved)",
 *              "memo":"판단 근거(10자 이상 · 머리말 «AI 판단 —» 은 서버가 붙임)", "expectLast":"<읽은 마지막 글 ISO>", "ownerAnswer":"(돈·영업일 때 Irene 답)" }
 * idemKey 는 이 스크립트가 만든다(같은 파일을 두 번 돌려도 한 번만 나감).
 * 열쇠: 개발 .env 의 INQUIRY_AUTOMATION_PROD_KEY(운영용) · INQUIRY_AUTOMATION_KEY(개발용). 화면에 찍지 않는다. ssh 안 씀.
 *
 * 마지막 줄 JSON 한 줄. 끝 코드: 0 됨 · 3 길 없음(열쇠 없음 / 주소 404) · 4 서버가 거절(이유 포함) · 1 그 밖.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => (args.find(a => a.startsWith(`--${n}=`)) || '').split('=').slice(1).join('=') || null;
const target = opt('target') === 'dev' ? 'dev' : 'prod';
const BASE = target === 'dev' ? `http://127.0.0.1:${process.env.PORT || 3001}` : 'https://purplehere.com';
const KEY = target === 'dev' ? process.env.INQUIRY_AUTOMATION_KEY : process.env.INQUIRY_AUTOMATION_PROD_KEY;

function out(code, obj) {
  console.log(JSON.stringify(obj));
  process.exit(code);
}

async function call(method, urlPath, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(BASE + urlPath, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Inquiry-Key': KEY, 'User-Agent': 'purplehere-inquiry-act/1' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    let json = null;
    try { json = await r.json(); } catch (_) { /* 본문 없음 */ }
    return { status: r.status, json };
  } finally {
    clearTimeout(timer);
  }
}

// «길 없음»(끝 코드 3) — 우리 주소에 닿지 못함: 주소 없음(아직 안 나감·열쇠 미설정) · 열쇠 거절 · 허용 주소 밖 · 잠김.
// 404 not_found(문의 번호 없음)는 서버 거절(4)이다.
function noPath(r) {
  const code = r.json?.code || null;
  if (r.status === 404 && code !== 'not_found') return 'endpoint_absent';
  if (r.status === 401 && code === 'unauthorized') return 'key_rejected';
  if (r.status === 403 && code === 'ip_not_allowed') return 'ip_not_allowed';
  if (r.status === 429 && code === 'locked') return 'key_locked';
  if ((r.status === 401 || r.status === 403) && !code) return 'endpoint_absent'; // 이 코드가 아직 없는 서버의 다른 로그인 검사
  return null;
}

(async () => {
  if (!KEY || KEY.length < 40) out(3, { ok: false, path: 'none', target, error: 'key_not_configured' });
  try {
    if (flag('--ping')) {
      const r = await call('GET', '/api/inquiry-automation/ping');
      const np = noPath(r);
      if (np) out(3, { ok: false, path: 'none', target, status: r.status, error: np });
      if (r.status !== 200) out(4, { ok: false, target, status: r.status, code: r.json?.code || null });
      out(0, { ok: true, target, ...r.json.data });
    }

    const file = args.find(a => !a.startsWith('--'));
    if (!file) out(1, { ok: false, error: 'usage: inquiry-act.js <action.json> [--apply] [--target=dev] | --ping' });
    const act = JSON.parse(fs.readFileSync(file, 'utf8'));
    const apply = flag('--apply');
    const hashSrc = act.action === 'reply' ? String(act.body || '') : `${act.action}|${act.statusTo || ''}|${String(act.memo || '').trim()}`;
    const idemKey = `${act.ref}|${act.action}|${act.statusTo || ''}|${crypto.createHash('sha256').update(hashSrc, 'utf8').digest('hex').slice(0, 16)}`;
    const room = opt('room') || (process.env.CLAUDE_JOB_DIR ? path.basename(process.env.CLAUDE_JOB_DIR) : null);

    const r = await call('POST', '/api/inquiry-automation/act', {
      ref: act.ref, action: act.action, body: act.body, statusTo: act.statusTo, memo: act.memo,
      expectLast: act.expectLast, ownerAnswer: act.ownerAnswer, idemKey, room, apply,
    });
    const np = noPath(r);
    if (np) out(3, { ok: false, path: 'none', target, apply, status: r.status, error: np });
    if (r.status === 200 && r.json?.success) out(0, { ok: true, target, apply, ...r.json.data });
    out(r.status >= 500 ? 1 : 4, { ok: false, target, apply, status: r.status, code: r.json?.code || null, message: r.json?.message || null });
  } catch (e) {
    out(1, { ok: false, target, error: String(e.name === 'AbortError' ? 'timeout' : e.message).slice(0, 200) });
  }
})();
