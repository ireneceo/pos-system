import React from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../UI/Modal';
import { Button } from '../UI/Button';
import { formatCurrency } from '../../utils/currency';

export interface MergeCandidate {
  id: number;
  po_number: string;
  created_at: string;
  created_by_name?: string | null;
  total_amount: number | string;
  currency?: string;
  expected_delivery_date?: string | null;
  delivery_address?: string | null;
  notes?: string | null;
}

/** 남는 발주 = 가장 먼저 만든 것(같으면 번호 작은 것) — 서버 utils/poPendingMerge 와 같은 순서. */
export const mergeOrderOf = <T extends MergeCandidate>(rows: T[]): T[] =>
  [...rows].sort((a, b) => (Date.parse(a.created_at) - Date.parse(b.created_at)) || (a.id - b.id));

/** 승인 대기 발주 합치기 확인 (2027-01-01 Fable 설계 po-reject-merge §B-3). */
const MergePendingModal: React.FC<{
  rows: MergeCandidate[];
  isOpen: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}> = ({ rows, isOpen, busy, onConfirm, onClose }) => {
  const { t } = useTranslation('purchaseOrders');
  const list = mergeOrderOf(rows);
  const kept = list[0];
  // 서로 다른 머리 값만 알린다 — 남는 발주 값, 비어 있으면 나머지 중 처음 있는 값(서버와 같은 규칙)
  const differing = (key: 'expected_delivery_date' | 'delivery_address') => {
    const from = list.find(r => r[key]);
    return from && new Set(list.map(r => r[key] || '')).size > 1 ? { value: from[key] as string, po: from.po_number } : null;
  };
  const date = differing('expected_delivery_date');
  const address = differing('delivery_address');
  const notesDiffer = new Set(list.map(r => (r.notes || '').trim()).filter(Boolean)).size > 1;
  const note: React.CSSProperties = { fontSize: 13, color: '#4B5563', lineHeight: 1.6 };
  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!busy) onClose(); }}
      title={t('ownerApprovals.merge.title', { n: list.length }) as string}
      maxWidth="480px"
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={busy} onClick={onConfirm}>{t('ownerApprovals.merge.confirm')}</Button>
        </>
      }
    >
      <div style={{ border: '1px solid #E5E7EB', borderRadius: 8, marginBottom: 14 }}>
        {list.map((r, i) => (
          <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 12px', fontSize: 14, borderTop: i ? '1px solid #E5E7EB' : 'none' }}>
            <div>
              <strong>{r.po_number}</strong>
              {r.id === kept.id && <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 600, color: '#059669' }}>{t('ownerApprovals.merge.kept')}</span>}
              {r.created_by_name && <div style={{ fontSize: 12, color: '#6B7280' }}>{r.created_by_name}</div>}
            </div>
            <div style={{ whiteSpace: 'nowrap' }}>{formatCurrency(Number(r.total_amount), r.currency || 'MYR')}</div>
          </div>
        ))}
      </div>
      {kept && <div style={note}>{t('ownerApprovals.merge.note1', { po: kept.po_number })}</div>}
      <div style={note}>{t('ownerApprovals.merge.note2')}</div>
      <div style={note}>{t('ownerApprovals.merge.note3')}</div>
      {date && <div style={{ ...note, marginTop: 8 }}>{t('ownerApprovals.merge.date', date)}</div>}
      {address && <div style={{ ...note, marginTop: 8 }}>{t('ownerApprovals.merge.address', address)}</div>}
      {notesDiffer && <div style={{ ...note, marginTop: 8 }}>{t('ownerApprovals.merge.notes')}</div>}
    </Modal>
  );
};

export default MergePendingModal;
