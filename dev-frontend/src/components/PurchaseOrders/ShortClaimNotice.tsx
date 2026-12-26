import React from 'react';
import { useTranslation } from 'react-i18next';

/**
 * 구매자 화면의 부족 신고 상태 (2026-12-25 D63 · 서버 services/poShortClaim.attachShortClaim).
 *   상세 = 띠 한 줄(확인 대기 / 반영됨 / 그대로 둠), 목록 = 번호 아래 작은 글자(확인 대기만).
 */
export interface ShortClaimInfo {
  state: 'open' | 'accepted' | 'declined';
  amount?: number | null;
  reason?: string | null;
  settlement?: 'rewrite' | 'refund' | 'internal' | null;
  total_before?: number | null;
  total_after?: number | null;
  lines?: unknown[];
  amount_if_accepted?: number;
}

const TONE = {
  open: { background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E' },
  accepted: { background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46' },
  declined: { background: '#F1F4F8', border: '1px solid #C7CED6', color: '#374151' },
} as const;

interface Props {
  claim?: ShortClaimInfo | null;
  formatMoney: (n: number) => string;
}

export const ShortClaimNotice: React.FC<Props> = ({ claim, formatMoney }) => {
  const { t } = useTranslation('purchaseOrders');
  if (!claim) return null;
  const money = (n?: number | null) => formatMoney(Number(n) || 0);
  return (
    <div role="status" data-testid={`short-claim-${claim.state}`} style={{ ...TONE[claim.state], borderRadius: 8, padding: '12px 16px', marginBottom: 16, fontSize: 14, lineHeight: 1.6 }}>
      <strong>{t(`shortClaim.${claim.state}`)}</strong>
      {claim.state === 'open' && (
        <div style={{ fontSize: 13 }}>{t('shortClaim.openDetail', { items: (claim.lines || []).length, amount: money(claim.amount_if_accepted) })}</div>
      )}
      {claim.state === 'accepted' && (
        <div style={{ fontSize: 13 }}>
          {claim.settlement === 'refund'
            ? t('shortClaim.refundDue', { amount: money(claim.amount) })
            : claim.total_before != null && claim.total_after != null
            ? t('shortClaim.totalChanged', { before: money(claim.total_before), after: money(claim.total_after) })
            : t('shortClaim.lowered', { amount: money(claim.amount) })}
        </div>
      )}
      {claim.state === 'declined' && claim.reason && <div style={{ fontSize: 13 }}>{claim.reason}</div>}
    </div>
  );
};

export const ShortClaimTag: React.FC<{ claim?: ShortClaimInfo | null }> = ({ claim }) => {
  const { t } = useTranslation('purchaseOrders');
  if (claim?.state !== 'open') return null;
  return <div data-testid="short-claim-tag" style={{ fontSize: 12, fontWeight: 600, color: '#B45309', marginTop: 2 }}>{t('shortClaim.tag')}</div>;
};
