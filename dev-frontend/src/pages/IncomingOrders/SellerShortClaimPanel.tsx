import React, { useState } from 'react';
import styled from 'styled-components';
import { Modal } from '../../components/UI';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import { getAuthToken } from '../../utils/auth';
import { formatQuantity } from '../../utils/unitConversion';
import { useManagerAccess } from '../../hooks/useManagerAccess';

/**
 * 판매자 «매장이 덜 받았다고 알렸어요» 구역 (2026-12-25 D63 · Fable 설계 .claude/fable-design-20261225-po-short-seller-confirm.md §4)
 *   무엇이 얼마나 모자란지 + 반영하면 생기는 일(서버 settlement) + «신고대로 반영» / «그대로 둠».
 *   금액·막힘 판정은 서버(short_claim)가 정한다 — 화면은 식과 조건을 갖지 않는다.
 */
export interface SellerShortClaim {
  state: 'open' | 'accepted' | 'declined';
  amount?: number | null;
  reason?: string | null;
  settlement?: 'rewrite' | 'refund' | 'internal' | null;
  blocked?: { code: string; message: string } | null;
  lines?: { item_id: number; name: string | null; unit: string | null; ordered: number; received: number; short: number; reason: string; note: string | null; amount: number }[];
  amount_if_accepted?: number;
  restore_default?: boolean;
}

interface Props {
  poId: number;
  claim: SellerShortClaim;
  currency?: string;
  /** 이 주문이 출고 기록이 있는가 — 없으면 되돌릴 재고도 없다 */
  shipped: boolean;
  /** 청구서 잠김 이유를 가르는 데만 쓴다 — 결제 신고 중 / 그 밖(일부 결제·취소) */
  invoiceStatus?: string | null;
  onDone: () => void;
  tNs: (key: string, fallback?: string, vars?: Record<string, string | number>) => string;
  formatMoney: (amount: number | string | null | undefined, currency?: string) => string;
}

const Box = styled.section`
  border: 1px solid #FCD34D;
  background: #FFFBEB;
  border-radius: 8px;
  padding: 12px 16px;
  color: #0A2540;
  font-size: 14px;
  line-height: 1.5;
`;
const Line = styled.div`
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 2px 16px;
  padding: 8px 0;
  border-top: 1px solid #FDE68A;

  .name { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
  .sub { font-size: 13px; color: #4B5563; }
  .right { text-align: right; margin-left: auto; white-space: nowrap; }
`;
const Choice = styled.label<{ $on: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 8px 12px;
  margin-top: 8px;
  border: 1px solid ${p => (p.$on ? '#635BFF' : '#C7CED6')};
  background: ${p => (p.$on ? '#F0EFFF' : '#FFFFFF')};
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;

  input { width: 18px; height: 18px; flex-shrink: 0; accent-color: #635BFF; }
`;
const ReasonInput = styled.textarea`
  width: 100%;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 16px;
  min-height: 80px;
  resize: vertical;
  &:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99,91,255,0.1); }
`;

const SellerShortClaimPanel: React.FC<Props> = ({ poId, claim, currency, shipped, invoiceStatus, onDone, tNs, formatMoney }) => {
  const canWrite = useManagerAccess().canEdit('operations'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const [open, setOpen] = useState<'accept' | 'decline' | null>(null);
  const [restore, setRestore] = useState(claim.restore_default !== false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const k = (key: string, vars?: Record<string, string | number>) => tNs(`orders.shortClaim.${key}`, undefined, vars);
  const money = (n?: number | null) => formatMoney(n ?? 0, currency);

  if (claim.state !== 'open') {
    return (
      <Box data-testid={`seller-short-claim-${claim.state}`} style={{ background: '#F9FAFB', borderColor: '#E5E7EB' }}>
        <strong>{claim.state === 'accepted' ? k('acceptedTitle') : k('declinedTitle')}</strong>
        <div className="sub" style={{ fontSize: 13, color: '#4B5563' }}>
          {claim.state === 'declined' ? claim.reason : claim.settlement === 'refund' ? k('acceptedRefund', { amount: money(claim.amount) }) : k('acceptedLowered', { amount: money(claim.amount) })}
        </div>
      </Box>
    );
  }

  const lines = claim.lines || [];
  const qty = (n: number, unit: string | null) => `${formatQuantity(n)}${unit ? ` ${unit}` : ''}`;
  const blockedText = (code: string, message: string) =>
    tNs(`orders.shortClaim.blocked.${code === 'INVOICE_LOCKED' && invoiceStatus === 'payment_submitted' ? 'INVOICE_SUBMITTED' : code}`, message);
  const effect = claim.blocked
    ? blockedText(claim.blocked.code, claim.blocked.message)
    : k(`effect.${claim.settlement || 'rewrite'}`, { amount: money(claim.amount_if_accepted) });

  const send = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/seller-orders/${poId}/short-claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(open === 'accept' ? { action: 'accept', restore_seller_stock: shipped && restore } : { action: 'decline', reason: reason.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setError(data?.code ? blockedText(data.code, data.message) : k('failed'));
        return;
      }
      setOpen(null);
      onDone();
    } catch {
      setError(k('failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Box data-testid="seller-short-claim-open">
      <strong>{k('title')}</strong>
      <div style={{ marginTop: 8 }}>
        {lines.map(l => (
          <Line key={l.item_id} data-testid="seller-short-line">
            <div style={{ minWidth: 0, flex: '1 1 180px' }}>
              <div className="name">{l.name || '—'}</div>
              <div className="sub">{tNs(`orders.shortClaim.reason.${l.reason}`, l.reason)}{l.note ? ` · ${l.note}` : ''}</div>
            </div>
            <div className="right">
              <div>{k('orderedReceived', { ordered: qty(l.ordered, l.unit), received: qty(l.received, l.unit) })}</div>
              <div className="sub"><strong style={{ color: '#B45309' }}>{k('missing', { qty: qty(l.short, l.unit) })}</strong> · {money(l.amount)}</div>
            </div>
          </Line>
        ))}
      </div>
      <p style={{ margin: '8px 0 12px', fontSize: 13, color: claim.blocked ? '#B91C1C' : '#4B5563' }} data-testid="seller-short-effect">{effect}</p>
      {canWrite && (<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <ThemedButton type="button" variant="primary" disabled={!!claim.blocked} onClick={() => { setError(null); setRestore(claim.restore_default !== false); setOpen('accept'); }}>{k('accept')}</ThemedButton>
        <ThemedButton type="button" variant="outline" onClick={() => { setError(null); setReason(''); setOpen('decline'); }}>{k('decline')}</ThemedButton>
      </div>)}

      <Modal
        isOpen={!!open}
        onClose={() => { if (!busy) setOpen(null); }}
        title={open === 'decline' ? k('declineTitle') : k('acceptTitle')}
        size="small"
        footer={
          <>
            <ThemedButton type="button" variant="outline" disabled={busy} onClick={() => setOpen(null)}>{k('back')}</ThemedButton>
            <ThemedButton type="button" variant="primary" disabled={busy || (open === 'decline' && reason.trim().length < 3)} onClick={send} data-testid="seller-short-send">
              {open === 'decline' ? k('decline') : k('accept')}
            </ThemedButton>
          </>
        }
      >
        {error && <div role="alert" style={{ padding: '10px 14px', marginBottom: 12, borderRadius: 8, background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', fontSize: 13 }}>{error}</div>}
        {open === 'accept' ? (
          <>
            <p style={{ margin: 0, fontSize: 14, color: '#0A2540' }}>{effect}</p>
            {shipped && (
              <div role="radiogroup" aria-label={k('stockTitle')} style={{ marginTop: 16 }}>
                <strong style={{ fontSize: 14 }}>{k('stockTitle')}</strong>
                <Choice $on={restore}><input type="radio" name="short-stock" checked={restore} disabled={busy} onChange={() => setRestore(true)} /><span>{k('stockBack')}</span></Choice>
                <Choice $on={!restore}><input type="radio" name="short-stock" checked={!restore} disabled={busy} onChange={() => setRestore(false)} /><span>{k('stockGone')}</span></Choice>
              </div>
            )}
          </>
        ) : (
          <label style={{ display: 'block', fontSize: 14, color: '#0A2540' }}>
            <span style={{ display: 'block', marginBottom: 8 }}>{k('declineHint')}</span>
            <ReasonInput value={reason} maxLength={1000} disabled={busy} placeholder={k('declinePlaceholder')} onChange={e => setReason(e.target.value)} />
          </label>
        )}
      </Modal>
    </Box>
  );
};

export default SellerShortClaimPanel;
