/**
 * POS 검색줄의 빈 칸(정렬 칸과 Image/Compact 사이)을 실행 중에 잰다 — 창 크기·언어·전체화면마다 폭이 달라서.
 * 🔒 POSTerminalPage 를 고치지 않으려고, 번역되지 않는 aria-label(Enter/Exit fullscreen)로 그 줄을 찾는다.
 * 휴대폰(≤599)은 검색줄에 빈 칸이 없어 «메뉴 | 주문» 막대 오른쪽 끝을 쓴다(자리는 StoreTaskDock 의 PhoneRoom 이 낸다).
 * 못 찾으면 null — 부품은 숨는다(그 밖의 자리로 옮겨 그리지 않는다 · docs/STORE_TASKS_DESIGN.md §15-3).
 */
import { useEffect, useState } from 'react';

export interface Gap { left: number; top: number; width: number }

const FULLSCREEN_BUTTON = 'button[aria-label="Enter fullscreen"], button[aria-label="Exit fullscreen"]';
export const PHONE_QUERY = '(max-width: 599px)';
export const PHONE_BAR = '[data-testid="pos-phone-pane-bar"]';
export const PHONE_EDGE = 12;   // 막대의 원래 옆 여백과 같게
const WARN_AFTER_MS = 20000;   // 메뉴를 받는 동안은 줄이 아직 없다

function measurePhoneBar(size: number): Gap | null {
  const b = document.querySelector(PHONE_BAR)?.getBoundingClientRect();
  if (!b || b.height < size || b.height > 120) return null;
  return { left: Math.round(b.right - PHONE_EDGE - size), top: Math.round(b.top + (b.height - size) / 2), width: size };
}

export function measureToolbarGap(size: number): Gap | null {
  if (window.matchMedia(PHONE_QUERY).matches) return measurePhoneBar(size);
  const anchor = document.querySelector(FULLSCREEN_BUTTON);
  let bar = anchor?.parentElement || null;
  while (bar && !bar.querySelector('input')) bar = bar.parentElement;
  if (!bar) return null;
  const b = bar.getBoundingClientRect();
  if (b.height < size || b.height > 120) return null;   // 줄이 접혀 두 줄이 됐거나 다른 상자
  const spans = Array.from(bar.querySelectorAll('input, select, button'))
    .map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0).sort((x, y) => x.left - y.left);
  let edge = spans.length ? spans[0].right : 0;
  let best = { left: 0, width: 0 };
  for (const r of spans) {
    if (r.left - edge > best.width) best = { left: edge, width: r.left - edge };
    edge = Math.max(edge, r.right);
  }
  if (best.width < size) return null;
  return { left: Math.ceil(best.left), top: Math.round(b.top + (b.height - size) / 2), width: Math.floor(best.width) };
}

export function useToolbarGap(size: number): Gap | null {
  const [gap, setGap] = useState<Gap | null>(null);
  useEffect(() => {
    const born = Date.now();
    let warned = false;
    let watched: Element | null = null;
    // 윗줄 높이가 바뀌면(글꼴·시계가 늦게 옴, 전체화면) 그 아래 본문 크기도 바뀐다 — 1초를 기다리지 않고 바로 다시 잰다
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => run());
    const run = () => {
      const body = document.querySelector(PHONE_BAR)?.nextElementSibling || null;
      if (ro && body !== watched) { ro.disconnect(); if (body) ro.observe(body); watched = body; }
      const g = measureToolbarGap(size);
      if (!g && !warned && Date.now() - born > WARN_AFTER_MS) { warned = true; console.warn('[pos-tasks] toolbar gap not found, dock hidden'); }
      setGap(old => (old?.left === g?.left && old?.top === g?.top && old?.width === g?.width ? old : g));
    };
    const soon = () => { window.setTimeout(run, 60); };
    run();
    const iv = window.setInterval(run, 1000);
    window.addEventListener('resize', run);
    window.addEventListener('click', soon);   // 전체화면 단추 등으로 줄이 움직인 직후
    return () => { ro?.disconnect(); window.clearInterval(iv); window.removeEventListener('resize', run); window.removeEventListener('click', soon); };
  }, [size]);
  return gap;
}
