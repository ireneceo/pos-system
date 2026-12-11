/**
 * 1년 표 — 지금 쓰는 급여 파일 2쪽과 같은 칸(Standard · 채널별 매출 · Total Sales · Incentive % · Incentive · Salary · Adjust · Total Salary · Advance · Payment · Balance).
 * 마감한 달만 숫자(얼린 값). 열린 달은 «open» 표시 + 이미 준 돈만.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { payrollApi, num } from './payrollApi';

export interface YearRow {
  month: string; status: 'open' | 'finalized';
  standard?: number; sales?: { key: string; label: string; amount: number | null }[]; total_sales?: number | null;
  incentive_pct?: number; incentive?: number; salary?: number; adjustments?: number; total_salary?: number;
  advance: number; payment: number; balance?: number;
}

export const YearGrid: React.FC<{ rows: YearRow[]; compact?: boolean }> = ({ rows, compact }) => {
  const { t } = useTranslation('payroll');
  const labels: { key: string; label: string }[] = [];
  for (const r of rows) for (const s of r.sales || []) if (!labels.some(l => l.key === s.key)) labels.push({ key: s.key, label: s.label });
  if (!rows.length) return <DataTableEmpty>{t('year.empty', 'No payroll months yet.')}</DataTableEmpty>;
  const c = (v: number | null | undefined) => (v == null ? '' : num(v));
  return (
    <DataTableContainer style={compact ? { fontSize: 12 } : undefined}>
      <DataTable>
        <DataTableHead>
          <tr>
            <DataTableHeaderCell align="left">{t('year.month', 'Month')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.standard', 'Standard')}</DataTableHeaderCell>
            {labels.map(l => <DataTableHeaderCell key={l.key} align="right">{l.key === 'shop' ? t('sales.shop', 'Shop Sales') : l.label}</DataTableHeaderCell>)}
            <DataTableHeaderCell align="right">{t('year.totalSales', 'Total Sales')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.pct', 'Incentive %')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.incentive', 'Incentive')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.salary', 'Salary')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.adjust', 'Overtime / Adjust')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.total', 'Total Salary')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.advance', 'Advance')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.payment', 'Payment')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('year.balance', 'Balance')}</DataTableHeaderCell>
          </tr>
        </DataTableHead>
        <tbody>
          {rows.map(r => (
            <DataTableRow key={r.month}>
              <DataTableCell><strong>{r.month}</strong>{r.status === 'open' && <span style={{ color: '#6B7280' }}> · {t('year.open', 'open')}</span>}</DataTableCell>
              <DataTableCell align="right">{c(r.standard)}</DataTableCell>
              {labels.map(l => <DataTableCell key={l.key} align="right">{c(r.sales?.find(s => s.key === l.key)?.amount)}</DataTableCell>)}
              <DataTableCell align="right">{c(r.total_sales)}</DataTableCell>
              <DataTableCell align="right">{r.incentive_pct != null && r.status === 'finalized' ? `${r.incentive_pct}%` : ''}</DataTableCell>
              <DataTableCell align="right">{c(r.incentive)}</DataTableCell>
              <DataTableCell align="right">{c(r.salary)}</DataTableCell>
              <DataTableCell align="right">{r.adjustments ? c(r.adjustments) : ''}</DataTableCell>
              <DataTableCell align="right"><strong>{c(r.total_salary)}</strong></DataTableCell>
              <DataTableCell align="right">{r.advance ? c(r.advance) : ''}</DataTableCell>
              <DataTableCell align="right">{r.payment ? c(r.payment) : ''}</DataTableCell>
              <DataTableCell align="right" style={{ color: (r.balance || 0) < 0 ? '#B45309' : undefined }}>{c(r.balance)}</DataTableCell>
            </DataTableRow>
          ))}
        </tbody>
      </DataTable>
    </DataTableContainer>
  );
};

const YearTable: React.FC<{ restaurantId: string; userId: number; to: string }> = ({ restaurantId, userId, to }) => {
  const [rows, setRows] = useState<YearRow[] | null>(null);
  useEffect(() => {
    payrollApi<{ rows: YearRow[] }>(restaurantId, `/staff/${userId}/year?to=${to}`).then(r => setRows(r.ok ? r.data.rows : []));
  }, [restaurantId, userId, to]);
  if (!rows) return null;
  return <YearGrid rows={rows} />;
};

export default YearTable;
