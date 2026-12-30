/**
 * 공통 공급업체 «가격 변경 기록» — 누가·어느 매장에서·언제·이전 → 새 가격, 그리고 «이전 가격으로 되돌리기» (2026-12-26 Irene)
 *   GET /api/external-suppliers/:id/price-changes · POST …/:changeId/revert — 되돌리기는 그 상품의 가장 최근 변경만(서버 can_revert).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DataTableContainer, DataTable, DataTableHead, DataTableRow, DataTableCell, DataTableHeaderCell, DataTableEmpty } from '../UI/DataTable';
import { Button } from '../UI/Button';
import ConfirmModal from '../ConfirmModal';
import { getAuthToken } from '../../utils/auth';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/dateFormat';
import { useStore } from '../../contexts/StoreContext';

interface Change {
  id: number; product_id: number; product_name: string; from: number | null; to: number; changed_at: string;
  changed_by: string | null; restaurant_name: string | null; kind: 'edit' | 'added' | 'revert' | 'merge'; can_revert: boolean;
}
interface Props { supplierId: number; currency?: string | null; canEdit: boolean; scopeUrl: (u: string) => string; reloadKey: number; onReverted: () => void }

export default function SharedPriceHistory({ supplierId, currency, canEdit, scopeUrl, reloadKey, onReverted }: Props) {
  const { t } = useTranslation(['supplier', 'common']);
  const { operationSettings } = useStore();
  const tz = operationSettings?.timeZone;
  const [rows, setRows] = useState<Change[]>([]);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<Change | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const money = (n: number) => formatCurrency(n, currency || 'MYR');

  const load = useCallback(async () => {
    try {
      const res = await fetch(scopeUrl(`/api/external-suppliers/${supplierId}/price-changes`), { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const j = await res.json().catch(() => null);
      setFailed(!res.ok || !j?.success);
      setRows(res.ok && Array.isArray(j?.data) ? j.data : []);
    } catch { setFailed(true); }
  }, [supplierId, scopeUrl]);
  useEffect(() => { load(); }, [load, reloadKey]);

  const revert = async () => {
    if (!asking || saving) return;
    setSaving(true); setError(null);
    try {
      const res = await fetch(scopeUrl(`/api/external-suppliers/${supplierId}/price-changes/${asking.id}/revert`), { method: 'POST', headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) {
        setError((j?.code === 'PRICE_CHANGED_AGAIN' ? t('supplier:sharedPrice.changedAgain', 'The price has changed again since then. Check the latest price first.') : t('supplier:sharedPrice.revertFailed', 'Could not restore the previous price. Please try again.')) as string);
        load();
      } else onReverted();
    } catch { setError(t('supplier:sharedPrice.revertFailed', 'Could not restore the previous price. Please try again.') as string); } finally { setSaving(false); setAsking(null); }
  };

  const L = {
    date: t('supplier:sharedPrice.date', 'Date') as string, product: t('supplier:sharedPrice.product', 'Product') as string,
    price: t('supplier:sharedPrice.price', 'Price') as string, by: t('supplier:sharedPrice.by', 'Changed by') as string,
  };
  return (
    <div>
      {error && <div role="alert" style={{ color: '#B91C1C', fontSize: 13, marginBottom: 8 }}>{error}</div>}
      <DataTableContainer>
        <DataTable>
          <DataTableHead>
            <tr>
              <DataTableHeaderCell>{L.date}</DataTableHeaderCell>
              <DataTableHeaderCell>{L.product}</DataTableHeaderCell>
              <DataTableHeaderCell>{L.price}</DataTableHeaderCell>
              <DataTableHeaderCell>{L.by}</DataTableHeaderCell>
              {canEdit && <DataTableHeaderCell align="right" />}
            </tr>
          </DataTableHead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={canEdit ? 5 : 4}><DataTableEmpty>{failed ? t('supplier:sharedPrice.loadFailed', 'Could not load the price changes.') : t('supplier:sharedPrice.empty', 'No price changes yet.')}</DataTableEmpty></td></tr>
            ) : rows.map(r => (
              <DataTableRow key={r.id}>
                <DataTableCell data-label={L.date}>{formatDateTime(r.changed_at, tz)}</DataTableCell>
                <DataTableCell data-label={L.product}>{r.product_name}</DataTableCell>
                <DataTableCell data-label={L.price}>
                  <div>{r.from === null ? money(r.to) : `${money(r.from)} → ${money(r.to)}`}</div>
                  {r.kind !== 'edit' && (
                    <div style={{ fontSize: 12, color: '#4B5563' }}>
                      {r.kind === 'added' ? t('supplier:sharedPrice.kindAdded', 'Product added') : r.kind === 'revert' ? t('supplier:sharedPrice.kindRevert', 'Previous price restored') : t('supplier:sharedPrice.kindMerge', 'Suppliers merged')}
                    </div>
                  )}
                </DataTableCell>
                <DataTableCell data-label={L.by}>
                  <div>{r.changed_by || '—'}</div>
                  <div style={{ fontSize: 12, color: '#4B5563' }}>{r.restaurant_name || t('supplier:sharedPrice.owner', 'Owner')}</div>
                </DataTableCell>
                {canEdit && (
                  <DataTableCell align="right" mobileFullWidth data-label="">
                    {r.can_revert && <Button size="small" variant="outline" onClick={() => { setError(null); setAsking(r); }}>{t('supplier:sharedPrice.revert', 'Restore previous price')}</Button>}
                  </DataTableCell>
                )}
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      </DataTableContainer>
      {asking && (
        <ConfirmModal
          isOpen
          type="warning"
          title={t('supplier:sharedPrice.revertTitle', 'Restore the previous price?') as string}
          message={t('supplier:sharedPrice.revertBody', '{{name}}: {{from}} → {{to}}\n\nThis applies to the next orders of every restaurant that uses this supplier.', { name: asking.product_name, from: money(asking.to), to: money(asking.from || 0) }) as string}
          confirmText={(saving ? '…' : t('supplier:sharedPrice.revert', 'Restore previous price')) as string}
          cancelText={t('common:button.cancel', { defaultValue: 'Cancel' }) as string}
          onConfirm={revert}
          onCancel={() => !saving && setAsking(null)}
        />
      )}
    </div>
  );
}
