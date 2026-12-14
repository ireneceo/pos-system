/**
 * OrderOnlineLink — 외부 공급업체 상품의 «온라인 주문» 링크 (2026-12-14 · supplier_products.order_url)
 *   Irene: «외부공급업체 중 온라인발주를 받는 곳에는 상품주문링크 넣어야 하는데 … Mak'Cik 여기에서 상품링크 넣어야 하거든»
 * 쓰는 곳: 공급업체 상세 상품 카드 · 발주 대기 줄 · 발주 상세 줄. 값은 서버가 http/https 만 저장한다(utils/orderUrl.js) —
 * 그래도 화면에서 한 번 더 거른다(옛 값·다른 경로로 들어온 값이 javascript: 로 열리지 않게).
 */
import React from 'react';
import { useTranslation } from 'react-i18next';

export function safeOrderUrl(url?: string | null): string | null {
  if (!url) return null;
  const s = String(url).trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

export default function OrderOnlineLink({ url, compact }: { url?: string | null; compact?: boolean }) {
  const { t } = useTranslation('supplierDirectory');
  const href = safeOrderUrl(url);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={href}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, color: '#635BFF', fontWeight: 600,
        fontSize: compact ? 12 : 13, textDecoration: 'none', whiteSpace: 'nowrap',
        marginLeft: compact ? 6 : 0,
      }}>
      {t('extProduct.orderOnline', { defaultValue: 'Order online' })} ↗
    </a>
  );
}
