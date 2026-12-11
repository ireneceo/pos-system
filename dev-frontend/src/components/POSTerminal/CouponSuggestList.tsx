// POS 쿠폰 칸 아래(또는 위) 떠 있는 쿠폰 목록 (2026-12-11)
// 운영 매장 안드로이드 태블릿(가로·화면 키보드)에서 «검색해도 목록이 안 보인다» 보고:
// 목록이 장바구니 스크롤 칸 안에서 칸 «아래로만» 펼쳐져, 키보드·스크롤 칸 끝에 가려졌다.
// → body 로 띄워(스크롤 칸에 안 잘림) 화면에 보이는 높이(visualViewport = 키보드 뺀 높이) 기준으로
//    아래 자리가 모자라면 위로 펼친다. 키보드가 오르내리거나 스크롤되면 자리를 다시 잰다.
// 색은 --pos-* (POS 화면이 body 에도 테마 속성을 걸어 둠 — usePosThemeOnBody).
import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

const MAX_H = 280;
const MIN_COMFORT = 160;

interface Props {
  anchorRef: React.RefObject<HTMLElement>;
  open: boolean;
  children: React.ReactNode;
}

interface Place { left: number; width: number; top: number; maxHeight: number; up: boolean }

function visibleBox() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (vv) return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height };
  return { top: 0, bottom: window.innerHeight };
}

export default function CouponSuggestList({ anchorRef, open, children }: Props) {
  const [place, setPlace] = useState<Place | null>(null);

  const measure = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const box = visibleBox();
    const below = box.bottom - r.bottom - 8;
    const above = r.top - box.top - 8;
    const down = below >= Math.min(MAX_H, MIN_COMFORT) || below >= above;
    const room = Math.max(80, Math.min(MAX_H, down ? below : above));
    return { r, place: { left: r.left, width: r.width, top: down ? r.bottom + 4 : r.top - 4, maxHeight: room, up: !down }, below, above };
  }, [anchorRef]);

  const update = useCallback(() => {
    const m = measure();
    if (m) setPlace(m.place);
  }, [measure]);

  useLayoutEffect(() => { if (open) update(); }, [open, update, children]);

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const onMove = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); };
    // 칸이 키보드 뒤로 가면(위·아래 둘 다 자리 모자람) 칸을 화면 가운데로 올린다
    const reveal = () => {
      const m = measure();
      if (m && m.below < MIN_COMFORT && m.above < MIN_COMFORT) anchorRef.current?.scrollIntoView({ block: 'center' });
      onMove();
    };
    const vv = window.visualViewport;
    window.addEventListener('resize', reveal);
    window.addEventListener('scroll', onMove, true);
    vv?.addEventListener('resize', reveal);
    vv?.addEventListener('scroll', onMove);
    const t1 = window.setTimeout(reveal, 50);
    const t2 = window.setTimeout(reveal, 400); // 화면 키보드가 다 올라온 뒤 한 번 더
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1); window.clearTimeout(t2);
      window.removeEventListener('resize', reveal);
      window.removeEventListener('scroll', onMove, true);
      vv?.removeEventListener('resize', reveal);
      vv?.removeEventListener('scroll', onMove);
    };
  }, [open, update, measure, anchorRef]);

  if (!open || !place || typeof document === 'undefined') return null;
  return createPortal(
    <div
      data-testid="pos-coupon-suggest"
      data-placement={place.up ? 'up' : 'down'}
      // 칸의 포커스를 빼앗지 않게 — 터치도 이 mousedown 을 거친다(탭 → mousedown → click)
      onMouseDown={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        left: place.left,
        width: place.width,
        top: place.top,
        transform: place.up ? 'translateY(-100%)' : undefined,
        maxHeight: place.maxHeight,
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        background: 'var(--pos-surface, #FFFFFF)',
        border: '1px solid var(--pos-border, #C7CED6)',
        borderRadius: '8px',
        boxShadow: '0 8px 16px rgba(0,0,0,0.12)',
        zIndex: 1000,
      }}
    >
      {children}
    </div>,
    document.body
  );
}
