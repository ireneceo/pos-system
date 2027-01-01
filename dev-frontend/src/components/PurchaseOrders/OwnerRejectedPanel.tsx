import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  StatsGrid, StatCard, StatValue, StatLabel,
  DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell,
  DataTableHeaderCell, DataTableActions, DataTableEmpty
} from '../UI';
import { ThemedButton } from '../Theme/ThemedButton';
import { Button } from '../UI/Button';
import AlertDialog from '../Common/AlertDialog';
import ConfirmModal from '../ConfirmModal';
import { getAuthToken } from '../../utils/auth';
import { formatCurrency } from '../../utils/currency';
import { formatDate } from '../../utils/timezone';
import { useStore } from '../../contexts/StoreContext';

export interface RejectedPO {
  id: number;
  po_number: string;
  entity_type?: string;
  entity_id: number;
  buyer_name?: string | null;
  restaurant_name?: string | null;
  created_by_name?: string | null;
  seller_name?: string | null;
  items?: Array<{ id: number }>;
  total_amount: number | string;
  currency?: string;
  rejected_at: string;
  rejected_reason?: string | null;
  rejected_by_name?: string | null;
  /** 결제·입고 기록이 있어 지울 수 없음 — 판정은 서버 utils/poDiscard 하나 */
  discard_block?: string | null;
}

/**
 * 승인 화면 «반려» 탭 — 지금 반려된 상태(초안 + 반려 시각)인 발주 (2027-01-01 Fable 설계 po-reject-merge §A-2).
 * 매장이 다시 보내거나 지우면 저절로 빠진다.
 */
const OwnerRejectedPanel: React.FC<{ brandMode: boolean; onOpen: (row: RejectedPO) => void }> = ({ brandMode, onOpen }) => {
  const { t } = useTranslation(['purchaseOrders', 'common']);
  const { operationSettings } = useStore();
  const [rows, setRows] = useState<RejectedPO[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [target, setTarget] = useState<RejectedPO | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/purchase-orders/rejected', { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error('load failed');
      setRows(json.data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const doDelete = async () => {
    if (!target || busyId !== null) return;
    const po = target;
    setTarget(null);
    setBusyId(po.id);
    try {
      const res = await fetch(`/api/purchase-orders/${po.id}/discard-rejected`, { method: 'POST', headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const json = await res.json().catch(() => null);
      if (!res.ok) setError(json?.code === 'PO_HAS_HISTORY' ? t('ownerApprovals.hasHistory') as string : t('ownerApprovals.actionFailed') as string);
      await load();
    } catch {
      setError(t('ownerApprovals.actionFailed') as string);
    } finally {
      setBusyId(null);
    }
  };

  const storeLabel = t(brandMode ? 'ownerApprovals.table.brand' : 'ownerApprovals.table.restaurant') as string;
  return (
    <>
      <StatsGrid>
        <StatCard>
          <StatValue>{rows.length}</StatValue>
          <StatLabel>{t('ownerApprovals.tabRejected')}</StatLabel>
        </StatCard>
      </StatsGrid>
      <DataTableContainer>
        <DataTable data-card-upto="1280">
          <DataTableHead>
            <tr>
              <DataTableHeaderCell>{t('ownerApprovals.table.poNumber')}</DataTableHeaderCell>
              <DataTableHeaderCell>{storeLabel}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('ownerApprovals.table.seller')}</DataTableHeaderCell>
              <DataTableHeaderCell align="center">{t('ownerApprovals.table.items')}</DataTableHeaderCell>
              <DataTableHeaderCell align="right">{t('ownerApprovals.table.total')}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('ownerApprovals.rejectReasonLabel')}</DataTableHeaderCell>
              <DataTableHeaderCell align="right">{t('ownerApprovals.table.actions')}</DataTableHeaderCell>
            </tr>
          </DataTableHead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <DataTableEmpty>
                    {loading ? t('ownerApprovals.loading') : failed ? t('ownerApprovals.actionFailed') : (
                      <>
                        <div style={{ marginBottom: 8, fontSize: 16, fontWeight: 600, color: '#1F2937' }}>{t('ownerApprovals.rejectedEmpty')}</div>
                        <div style={{ fontSize: 13, color: '#4B5563' }}>{t(brandMode ? 'ownerApprovals.rejectedEmptyHintBrand' : 'ownerApprovals.rejectedEmptyHint')}</div>
                      </>
                    )}
                  </DataTableEmpty>
                </td>
              </tr>
            ) : rows.map(row => (
              <DataTableRow key={row.id}>
                <DataTableCell data-label={t('ownerApprovals.table.poNumber') as string}>
                  <span style={{ fontWeight: 700, color: '#1F2937' }}>{row.po_number}</span>
                </DataTableCell>
                <DataTableCell data-label={storeLabel}>
                  {row.buyer_name || '-'}
                  {row.created_by_name && <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>{row.created_by_name}</div>}
                </DataTableCell>
                <DataTableCell data-label={t('ownerApprovals.table.seller') as string}>{row.seller_name || '-'}</DataTableCell>
                <DataTableCell data-label={t('ownerApprovals.table.items') as string} align="center">{(row.items || []).length}</DataTableCell>
                <DataTableCell data-label={t('ownerApprovals.table.total') as string} align="right">{formatCurrency(Number(row.total_amount), row.currency || 'MYR')}</DataTableCell>
                <DataTableCell data-label={t('ownerApprovals.rejectReasonLabel') as string}>
                  <div style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{row.rejected_reason || '-'}</div>
                  <div style={{ fontSize: 12, color: '#6B7280', marginTop: 2 }}>
                    {[row.rejected_by_name, formatDate(row.rejected_at, operationSettings)].filter(Boolean).join(' · ')}
                  </div>
                </DataTableCell>
                <DataTableCell data-label="" align="right" mobileFullWidth>
                  <DataTableActions>
                    <ThemedButton size="small" variant="outline" onClick={() => onOpen(row)}>{t('ownerApprovals.details')}</ThemedButton>
                    {row.discard_block
                      ? <span style={{ fontSize: 12, color: '#6B7280' }}>{t('ownerApprovals.cannotDelete')}</span>
                      : (
                        <Button size="small" variant="danger-outline" disabled={busyId !== null} onClick={() => setTarget(row)}>
                          {t('ownerApprovals.delete')}
                        </Button>
                      )}
                  </DataTableActions>
                </DataTableCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      </DataTableContainer>
      <ConfirmModal
        isOpen={!!target}
        title={t('ownerApprovals.deleteTitle', { po: target?.po_number || '' }) as string}
        message={t('ownerApprovals.deleteConfirm') as string}
        onConfirm={doDelete}
        onCancel={() => setTarget(null)}
        confirmText={t('ownerApprovals.delete') as string}
        cancelText={t('common.cancel') as string}
        type="danger"
      />
      <AlertDialog isOpen={!!error} onClose={() => setError(null)} title={t('ownerApprovals.delete') as string} message={error || ''} />
    </>
  );
};

export default OwnerRejectedPanel;
