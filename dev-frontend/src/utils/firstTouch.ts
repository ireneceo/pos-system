// 방문 집계 전송 + 처음 들어온 곳 기록 (설계 .claude/fable-design-20261228-growth-analytics.md §4-1)
// - 쿠키 없음 · 개인을 알아볼 값 없음. 판정은 서버(services/trafficSource.js) 한 곳에서만 한다.
// - 처음 들어온 곳은 이 브라우저에 30일 두고 가입·문의 요청에 실어 보낸다. 가입하면 지운다.
import i18n from '../i18n';
import { getAuthToken } from './auth';

const KEY = 'ph:first-touch';
const TTL_MS = 30 * 24 * 3600 * 1000;
const UTM_KEYS = ['source', 'medium', 'campaign', 'content', 'term'];
const CLICK_KINDS = ['gclid', 'gbraid', 'wbraid', 'fbclid'];

interface Touch { r: string; u: Record<string, string>; c?: string; p: string; at: number }

let sentOnThisLoad = false;

const lang = () => (i18n.language || 'en').slice(0, 2);

/** 리퍼러의 주소 머리만(경로·쿼리에는 비밀 값이 섞일 수 있어 버림). 같은 사이트면 'internal' */
function referrerHead(): string {
  try {
    if (!document.referrer) return '';
    const u = new URL(document.referrer);
    if (u.host === window.location.host) return 'internal';
    // u.origin 은 android-app:// 에서 'null' 이 되어 구글 앱·페이스북 앱 유입이 사라진다
    return `${u.protocol}//${u.host || u.pathname.replace(/^\/+/, '').split('/')[0]}`;
  } catch {
    return '';
  }
}

function touchHere(): Touch {
  const q = new URLSearchParams(window.location.search);
  const u: Record<string, string> = {};
  UTM_KEYS.forEach((k) => {
    const v = (q.get(`utm_${k}`) || '').trim().toLowerCase().slice(0, 60);
    if (v) u[k] = v;
  });
  const c = CLICK_KINDS.find((k) => q.get(k));
  return { r: referrerHead(), u, ...(c ? { c } : {}), p: window.location.pathname, at: Date.now() };
}

function readTouch(): Touch | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as Touch | null;
    return v && typeof v.at === 'number' && Date.now() - v.at < TTL_MS ? v : null;
  } catch {
    return null;
  }
}

/** 소개 화면을 열 때마다 한 번(PageViewTracker). 로그인된 브라우저(기존 고객·직원)와 공유 상점은 세지 않는다. */
export function recordVisit(pathname: string): void {
  try {
    if (getAuthToken() || pathname.startsWith('/shop/')) return;
    const first = !sentOnThisLoad;
    sentOnThisLoad = true;
    const here = touchHere();
    if (first && !readTouch()) localStorage.setItem(KEY, JSON.stringify(here));
    const body = JSON.stringify(first
      ? { p: pathname, r: here.r, u: here.u, c: here.c, l: lang() }
      : { p: pathname, r: 'internal', l: lang() });
    fetch('/api/landing-visits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch {
    // 집계는 화면을 막지 않는다
  }
}

/** 가입·문의 요청의 `src` 칸 */
export function touchPayload(): { first?: Touch; l: string } {
  const first = readTouch();
  return first ? { first, l: lang() } : { l: lang() };
}

export function clearTouch(): void {
  try { localStorage.removeItem(KEY); } catch { /* 저장소를 못 쓰면 지울 것도 없다 */ }
}
