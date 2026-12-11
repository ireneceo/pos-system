/**
 * 급여명세서 한 장 — 지금 쓰는 급여 파일 1쪽 모양(위: 회사·직원 · 왼쪽 Earnings · 오른쪽 Deductions · 아래 Employer · Net).
 * 관리자 인쇄 화면과 직원 «내 급여명세서» 가 같은 부품을 쓴다. 금액은 서버 값 그대로.
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { num, monthLabel, dateLabel } from './payrollApi';

export interface Payslip {
  month: string; issue_date: string | null; draft: boolean;
  company: { name: string; address: string | null; store_name: string };
  employee: { name: string; position: string | null; id_number: string | null; epf_number: string | null; tax_number: string | null; bank_name: string | null; bank_account_number: string | null; bank_account_holder: string | null };
  pay_type: 'monthly' | 'hourly'; monthly_amount: number; hourly_rate: number; worked_minutes: number;
  summary: { standard: number; sales: { rows: { key: string; label: string; amount: number | null }[]; total: number | null } | null; total_sales: number | null; incentive_pct: number; incentive: number; salary: number; adjustments: number; total_salary: number; advance: number; payment: number; balance: number };
  earnings: { key: string; code?: string | null; label?: string | null; amount: number }[];
  deductions: { key: string; code?: string | null; label?: string | null; days?: number; amount: number }[];
  employer: { key: string; amount: number }[];
  earnings_total: number; deductions_total: number; net: number;
}

const Sheet = styled.div`
  background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 28px; color: #111827; font-size: 13px;
  @media print { border: 0; border-radius: 0; padding: 0; break-after: page; }
  @media (max-width: 560px) { padding: 16px; }
`;
const Top = styled.div` display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; border-bottom: 2px solid #0A2540; padding-bottom: 12px; `;
const Co = styled.div` font-size: 16px; font-weight: 700; color: #0A2540; `;
const Title = styled.div` font-size: 18px; font-weight: 700; letter-spacing: 1px; text-align: right; `;
const Draft = styled.div` color: #B45309; font-weight: 700; text-align: right; `;
const Info = styled.div` display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 24px; padding: 12px 0; border-bottom: 1px solid #E5E7EB; @media (max-width: 560px) { grid-template-columns: 1fr; } `;
const KV = styled.div` display: flex; gap: 8px; & > span:first-child { color: #6B7280; min-width: 110px; } `;
const Cols = styled.div` display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding-top: 12px; @media (max-width: 560px) { grid-template-columns: 1fr; } @media print { grid-template-columns: 1fr 1fr; } `;
const ColTitle = styled.div` font-weight: 700; border-bottom: 1px solid #111827; padding-bottom: 4px; margin-bottom: 4px; `;
const L = styled.div<{ $b?: boolean }>` display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; font-weight: ${p => (p.$b ? 700 : 400)}; ${p => (p.$b ? 'border-top: 1px solid #D1D5DB; margin-top: 4px; padding-top: 6px;' : '')} span:last-child { font-variant-numeric: tabular-nums; } `;
const Sum = styled.div`
  display: grid; grid-template-columns: repeat(auto-fit, minmax(92px, 1fr)); gap: 0; margin-top: 12px; border: 1px solid #D1D5DB; border-radius: 6px; overflow: hidden;
  & > div { padding: 6px 8px; border-right: 1px solid #E5E7EB; border-bottom: 1px solid #E5E7EB; }
  span { display: block; font-size: 11px; color: #6B7280; } strong { font-variant-numeric: tabular-nums; font-size: 13px; }
  @media print { grid-template-columns: repeat(6, 1fr); }
`;
const Net = styled.div` margin-top: 16px; display: flex; justify-content: flex-end; gap: 16px; align-items: baseline; font-size: 16px; font-weight: 700; border-top: 2px solid #0A2540; padding-top: 10px; `;

const PayslipView: React.FC<{ slip: Payslip; currencyLabel?: string }> = ({ slip, currencyLabel = 'RM' }) => {
  const { t, i18n } = useTranslation('payroll');
  const name = (x: { key: string; code?: string | null; label?: string | null; days?: number }) => {
    if (x.key === 'basic') return t('slip.basic', 'Salary (Basic)');
    if (x.key === 'incentive') return t('slip.incentive', 'Incentive ({{pct}}% of {{sales}})', { pct: slip.summary.incentive_pct, sales: num(slip.summary.total_sales) });
    if (x.key === 'unpaid_leave') return t('slip.unpaidLeave', 'Unpaid leave ({{d}} day(s))', { d: x.days });
    if (x.key === 'item') return x.label || t(`codes.${x.code || 'other'}`, x.code || 'Other');
    return t(`stat.${x.key}`, x.key.toUpperCase());
  };
  const e = slip.employee;
  return (
    <Sheet data-testid="payslip">
      <Top>
        <div><Co>{slip.company.name}</Co>{slip.company.address && <div style={{ color: '#6B7280', marginTop: 2, maxWidth: 380 }}>{slip.company.address}</div>}</div>
        <div><Title>{t('slip.title', 'PAYSLIP')}</Title><div style={{ textAlign: 'right' }}>{monthLabel(slip.month, i18n.language)}</div>{slip.draft && <Draft>{t('slip.draft', 'DRAFT — not finalized')}</Draft>}</div>
      </Top>
      {/* 한 줄 요약 — 지금 쓰는 급여 파일 1쪽 첫 줄과 같은 칸(Fable 게이트 ⑤) */}
      <Sum data-testid="payslip-summary">
        <div><span>{t('year.standard', 'Standard')}</span><strong>{num(slip.summary.standard)}</strong></div>
        {slip.summary.sales && slip.summary.sales.rows.map(r => <div key={r.key}><span>{r.key === 'shop' ? t('sales.shop', 'Shop Sales') : r.label}</span><strong>{num(r.amount)}</strong></div>)}
        {slip.summary.sales && <div><span>{t('year.totalSales', 'Total Sales')}</span><strong>{num(slip.summary.total_sales)}</strong></div>}
        {slip.summary.sales && <div><span>{t('year.pct', 'Incentive %')}</span><strong>{slip.summary.incentive_pct}%</strong></div>}
        {slip.summary.sales && <div><span>{t('year.incentive', 'Incentive')}</span><strong>{num(slip.summary.incentive)}</strong></div>}
        <div><span>{t('year.salary', 'Salary')}</span><strong>{num(slip.summary.salary)}</strong></div>
        <div><span>{t('year.adjust', 'Overtime / Adjust')}</span><strong>{num(slip.summary.adjustments)}</strong></div>
        <div><span>{t('year.total', 'Total Salary')}</span><strong>{num(slip.summary.total_salary)}</strong></div>
        <div><span>{t('year.advance', 'Advance')}</span><strong>{num(slip.summary.advance)}</strong></div>
        <div><span>{t('year.payment', 'Payment')}</span><strong>{num(slip.summary.payment)}</strong></div>
        <div><span>{t('year.balance', 'Balance')}</span><strong>{num(slip.summary.balance)}</strong></div>
      </Sum>
      <Info>
        <KV><span>{t('slip.name', 'Name')}</span><strong>{e.name}</strong></KV>
        <KV><span>{t('slip.issueDate', 'Issue date')}</span><span>{slip.issue_date ? dateLabel(slip.issue_date, i18n.language) : '—'}</span></KV>
        <KV><span>{t('slip.position', 'Position')}</span><span>{e.position || '—'}</span></KV>
        <KV><span>{t('slip.idNo', 'ID / Passport')}</span><span>{e.id_number || '—'}</span></KV>
        <KV><span>{t('slip.epfNo', 'EPF No.')}</span><span>{e.epf_number || '—'}</span></KV>
        <KV><span>{t('slip.taxNo', 'Tax No.')}</span><span>{e.tax_number || '—'}</span></KV>
        <KV><span>{t('slip.bank', 'Bank')}</span><span>{[e.bank_name, e.bank_account_number].filter(Boolean).join(' · ') || '—'}</span></KV>
        <KV><span>{t('slip.payType', 'Pay type')}</span><span>{slip.pay_type === 'hourly' ? t('slip.hourly', 'Hourly {{rate}} × {{h}} h', { rate: num(slip.hourly_rate), h: (slip.worked_minutes / 60).toFixed(2) }) : t('slip.monthly', 'Monthly')}</span></KV>
      </Info>
      <Cols>
        <div>
          <ColTitle>{t('slip.earnings', 'Earnings')} ({currencyLabel})</ColTitle>
          {slip.earnings.map((x, i) => <L key={i}><span>{name(x)}</span><span>{num(x.amount)}</span></L>)}
          <L $b><span>{t('slip.totalEarnings', 'Total earnings')}</span><span>{num(slip.earnings_total)}</span></L>
        </div>
        <div>
          <ColTitle>{t('slip.deductions', 'Deductions')} ({currencyLabel})</ColTitle>
          {slip.deductions.map((x, i) => <L key={i}><span>{name(x)}</span><span>{num(x.amount)}</span></L>)}
          <L $b><span>{t('slip.totalDeductions', 'Total deductions')}</span><span>{num(slip.deductions_total)}</span></L>
        </div>
      </Cols>
      <Cols>
        <div>
          <ColTitle>{t('slip.employer', 'Employer contributions')}</ColTitle>
          {slip.employer.map((x, i) => <L key={i}><span>{name(x)}</span><span>{num(x.amount)}</span></L>)}
        </div>
        <div>
          <ColTitle>{t('slip.paid', 'Paid this month')}</ColTitle>
          <L><span>{t('slip.advance', 'Advance')}</span><span>{num(slip.summary.advance)}</span></L>
          <L><span>{t('slip.payment', 'Salary paid')}</span><span>{num(slip.summary.payment)}</span></L>
          <L $b><span>{t('slip.balance', 'Balance')}</span><span>{num(slip.summary.balance)}</span></L>
        </div>
      </Cols>
      <Net><span>{t('slip.net', 'Net pay')}</span><span>{currencyLabel} {num(slip.net)}</span></Net>
    </Sheet>
  );
};

export default PayslipView;
