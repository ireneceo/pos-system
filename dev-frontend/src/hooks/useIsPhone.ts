import { useEffect, useState } from 'react';

/**
 * useIsPhone — 폰 폭(≤768px)인지. 폰 요약 카드 규칙(2026-11-30 Fable 설계
 * `.claude/fable-design-20261130-mobile-sales-stock-products.md` §2)의 단일 기준점.
 * 769px 이상(태블릿·PC)은 기존 표·화면 그대로 둔다.
 */
export const PHONE_QUERY = '(max-width: 768px)';

function read(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia(PHONE_QUERY).matches;
}

export default function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState<boolean>(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    // 옛 Safari
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);
  return isPhone;
}
