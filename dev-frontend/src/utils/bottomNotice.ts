/**
 * 화면 아래에 뜨는 안내(설치·새 버전 카드 · «프린터 미지정» 알림)의 자리 계산 — 한 곳 (2026-12-29 Irene «고쳐 줘»).
 * 아래부터 «단추 줄(data-bottom-bar) → 안내 카드(data-bottom-notice) → 프린터 알림» 순서로 쌓아 서로 덮지 않는다.
 */
export const NOTICE_GAP = 16;
export const NOTICE_COMPACT_MAX = 1024;
const STACK_GAP = 8;
const POS_PAY_BAR = 100;
// 본문 끝까지 내리면 붙은 줄도 본문 아래 여백(폰 20 · 그 밖 32)만큼 뜬다 — 그래도 바닥 줄로 본다
const NEAR_BOTTOM = 40;

/**
 * 안내가 떠야 할 바닥 높이(px). 바닥에 닿은(40px 안) `data-bottom-bar` 줄이 있으면 그 위, 없으면 16.
 * span = 안내의 가로 자리. 넓은 화면(1024 초과)은 단추 줄이 오른쪽 칸에만 있을 수 있어 가로로 겹칠 때만 비켜난다.
 */
export const noticeBottom = (pathname: string, span: { left: number; right: number }): number => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // 폰 POS 화면(≤768)은 맨 아래가 결제 단추 줄(🔒 보호 파일이라 표시를 붙이지 않고 고정값)
  if (vw <= 768 && /\/pos-terminal/.test(pathname)) return POS_PAY_BAR;
  let bottom = NOTICE_GAP;
  for (const el of Array.from(document.querySelectorAll('[data-bottom-bar]'))) {
    const r = el.getBoundingClientRect();
    if (vw > NOTICE_COMPACT_MAX && (r.right <= span.left || r.left >= span.right)) continue;
    if (r.height > 0 && r.top > vh * 0.4 && r.bottom > vh - NEAR_BOTTOM) bottom = Math.max(bottom, Math.round(vh - r.top) + STACK_GAP);
  }
  return bottom;
};

export type NoticeCard = { left: number; lift: number };

/** 지금 떠 있는 안내 카드의 왼쪽 끝과, 그 위로 올라가려면 더할 높이. 없으면 null. */
export const noticeCard = (): NoticeCard | null => {
  const r = document.querySelector('[data-bottom-notice]')?.getBoundingClientRect();
  return r && r.height > 0 ? { left: Math.round(r.left), lift: Math.ceil(r.height) + STACK_GAP } : null;
};

/** 지금 떠 있는 안내들(카드 · 프린터 알림)이 화면 바닥에서 차지하는 높이. 없으면 0. span 을 주면 그 가로 자리와 겹치는 것만. */
export const noticeStackHeight = (span?: { left: number; right: number }): number => {
  let height = 0;
  for (const el of Array.from(document.querySelectorAll('[data-bottom-notice], [data-printer-notice]'))) {
    const r = el.getBoundingClientRect();
    if (span && (r.right <= span.left || r.left >= span.right)) continue;
    if (r.height > 0) height = Math.max(height, Math.ceil(window.innerHeight - r.top));
  }
  return height;
};

/**
 * 안내들이 바닥 단추 줄 위로 올라간 높이 — 그 줄 바로 위 내용이 가려지는 만큼. 안내가 없으면 0.
 * 표시한 줄이 여럿이면(펼친 장바구니 = 머리줄 + 단추 줄) 보이는 것 중 가장 아래 줄이 기준.
 */
export const noticeHeightAboveBar = (span?: { left: number; right: number }): number => {
  let bar: DOMRect | null = null;
  for (const el of Array.from(document.querySelectorAll('[data-bottom-bar]'))) {
    const r = el.getBoundingClientRect();
    if (r.height > 0 && (!bar || r.bottom > bar.bottom)) bar = r;
  }
  return Math.max(0, noticeStackHeight(span) - (bar ? Math.floor(window.innerHeight - bar.top) : 0));
};

/**
 * 안내 카드(설치·새 버전)를 잠깐 숨길 때인지 — 폰·태블릿에서 `data-hide-notice-card` 가 붙은 칸(펼친 장바구니)이 열려 있는 동안.
 * 카드 높이까지 비우면 낮은 폰은 담은 줄이 한 줄도 안 남는다. 칸을 접으면 다시 보인다.
 */
export const noticeCardHidden = (): boolean =>
  window.innerWidth <= NOTICE_COMPACT_MAX && !!document.querySelector('[data-hide-notice-card]');

/** 0.4초마다 + 누른 직후 + 창 크기 바뀔 때 다시 잰다(단추 줄은 누르는 순간 열리고 닫힌다). 돌려주는 함수로 멈춘다. */
export const watchBottom = (measure: () => void): (() => void) => {
  const afterClick = () => window.requestAnimationFrame(measure);
  const id = window.setInterval(measure, 400);
  document.addEventListener('click', afterClick);
  window.addEventListener('resize', measure);
  return () => {
    window.clearInterval(id);
    document.removeEventListener('click', afterClick);
    window.removeEventListener('resize', measure);
  };
};
