import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import Toggle from '../Common/Toggle';
import { getAuthToken } from '../../utils/auth';

/**
 * 브랜드 발주 승인 스위치 (2026-12-30 Fable 설계 brand-po-approval §3-2)
 * 브랜드마다 한 줄 — 켜 두면 매니저가 보낸 브랜드 발주가 브랜드 제너럴 승인을 기다린다.
 * 예외 규칙(공급업체·품목)은 브랜드에 없다. 바꾸는 곳은 서버 PUT approval-master/brand 하나.
 */
interface BrandRow { brand_id: number; name: string; on: boolean; has_manager: boolean }

const Card = styled.div`
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
`;
const Line = styled.div`
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px;
  & + & { border-top: 1px solid #E5E7EB; }
`;
const Name = styled.div` font-size: 14px; font-weight: 600; color: #1F2937; `;
const Sub = styled.div` font-size: 13px; color: #4B5563; margin-top: 4px; line-height: 1.5; `;
const ErrorBox = styled.div`
  background: #FEF2F2;
  color: #991B1B;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 13px;
  margin-bottom: 12px;
`;

const BrandApprovalSwitchPanel: React.FC = () => {
  const { t } = useTranslation('purchaseOrders');
  const [rows, setRows] = useState<BrandRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/purchase-orders/approval-master/brands', { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const j = await res.json();
      if (!res.ok || !j?.success) throw new Error('load failed');
      setRows(Array.isArray(j.data) ? j.data : []);
    } catch {
      setError(t('brandApproval.loadFailed') as string);
    } finally {
      setLoading(false);
    }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const save = async (row: BrandRow, on: boolean) => {
    if (busyId !== null) return;
    setBusyId(row.brand_id);
    setError(null);
    try {
      const res = await fetch('/api/purchase-orders/approval-master/brand', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${getAuthToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand_id: row.brand_id, on })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error('save failed');
      setRows(prev => prev.map(r => (r.brand_id === row.brand_id ? { ...r, on } : r)));
    } catch {
      setError(t('brandApproval.saveFailed') as string);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      {error && <ErrorBox role="alert">{error}</ErrorBox>}
      <Card>
        {loading ? (
          <Line><Sub>{t('ownerApprovals.loading')}</Sub></Line>
        ) : rows.map(r => (
          <Line key={r.brand_id}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Name>{r.name}</Name>
              <Sub>{r.on ? t('brandApproval.on') : t('brandApproval.off')}</Sub>
              {!r.has_manager && <Sub>{t('brandApproval.noManager')}</Sub>}
            </div>
            <Toggle checked={r.on} disabled={busyId !== null} onChange={(v) => save(r, v)} ariaLabel={t('brandApproval.toggle', { name: r.name }) as string} />
          </Line>
        ))}
      </Card>
    </div>
  );
};

export default BrandApprovalSwitchPanel;
