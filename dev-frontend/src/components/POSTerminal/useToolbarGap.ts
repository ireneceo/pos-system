/**
 * POS 검색줄의 빈 칸(정렬 칸과 Image/Compact 사이)을 실행 중에 잰다 — 창 크기·언어·전체화면마다 폭이 달라서.
 * 🔒 POSTerminalPage 를 고치지 않으려고, 번역되지 않는 aria-label(Enter/Exit fullscreen)로 그 줄을 찾는다.
 * 못 찾으면 null — 부품은 숨는다(다른 자리로 옮겨 그리지 않는다 · docs/STORE_TASKS_DESIGN.md §15-3).
 */
import { useEffect, useState } from 'react';

export interface Gap { left: number; top: number; width: number }

const FULLSCREEN_BUTTON = 'button[aria-label="Enter fullscreen"], button[aria-label="Exit fullscreen"]';
const WARN_AFTER_MS = 20000;   // 메뉴를 받는 동안은 줄이 아직 없다

export function measureToolbarGap(size: number): Gap | null {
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
    const run = () => {
      const g = measureToolbarGap(size);
      if (!g && !warned && Date.now() - born > WARN_AFTER_MS) { warned = true; console.warn('[pos-tasks] toolbar gap not found, dock hidden'); }
      setGap(old => (old?.left === g?.left && old?.top === g?.top && old?.width === g?.width ? old : g));
    };
    const soon = () => { window.setTimeout(run, 60); };
    run();
    const iv = window.setInterval(run, 1000);
    window.addEventListener('resize', run);
    window.addEventListener('click', soon);   // 전체화면 단추 등으로 줄이 움직인 직후
    return () => { window.clearInterval(iv); window.removeEventListener('resize', run); window.removeEventListener('click', soon); };
  }, [size]);
  return gap;
}
