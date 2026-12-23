#!/usr/bin/env node
/**
 * IndexNow — 운영 sitemap 의 주소를 Bing 계열 검색(Bing·Copilot·ChatGPT 검색이 쓰는 색인)에 바로 알린다
 * (2026-12-23 · docs/SEO_OPERATIONS.md §5-3)
 *
 * 보내는 것: 이미 공개된 https://purplehere.com/sitemap.xml 의 주소 목록뿐. 구글은 IndexNow 를 쓰지 않는다(서치콘솔 sitemap 그대로).
 * 기본은 **보내지 않고 보여 주기만** 한다. 실제 전송은 --send (외부 발송 — Irene 지시·배포 연결 승인 뒤에만).
 * 열쇠 파일(https://purplehere.com/<열쇠>.txt)이 운영에 없으면 보내지 않는다 — 먼저 배포해야 한다.
 * 사용: node scripts/indexnow-ping.js [--send]
 */
const { SITE, INDEXNOW_KEY } = require('../config/seoPages');

const HOST = 'purplehere.com';
const keyLocation = `${SITE}/${INDEXNOW_KEY}.txt`;

async function text(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'purplehere-indexnow' } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}

async function main() {
  if (new URL(SITE).host !== HOST) throw new Error(`운영 주소(${HOST})가 아니다: ${SITE}`);
  const xml = await text(`${SITE}/sitemap.xml`);
  const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  if (!urlList.length) throw new Error('운영 sitemap 에 주소가 없다');
  const outside = urlList.filter((u) => new URL(u).host !== HOST);
  if (outside.length) throw new Error(`운영 주소가 아닌 것이 섞여 있다: ${outside.slice(0, 3).join(' ')}`);

  // 없는 .txt 도 앱 HTML 을 200 으로 돌려줄 수 있어 내용까지 본다
  let keyLive = false;
  try { keyLive = (await text(keyLocation)).trim() === INDEXNOW_KEY; } catch { /* 아래에서 알림 */ }
  console.log(`주소 ${urlList.length}개 · 열쇠 파일 ${keyLive ? '운영에 있음' : '운영에 아직 없음(배포 필요)'}`);

  if (!process.argv.includes('--send')) {
    console.log(`보내지 않음(미리보기) — 예: ${urlList.slice(0, 3).join(' · ')}\n실제 전송은 --send`);
    return;
  }
  if (!keyLive) throw new Error(`열쇠 파일이 없어 보내지 않는다: ${keyLocation}`);
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: INDEXNOW_KEY, keyLocation, urlList }),
  });
  if (res.status !== 200 && res.status !== 202) throw new Error(`IndexNow HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  console.log(`✓ IndexNow ${res.status}: ${urlList.length}개 알림`);
}

main().catch((e) => { console.error('✗', e.message); process.exit(1); });
