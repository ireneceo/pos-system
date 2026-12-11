/**
 * 급여명세서 인쇄 — 앱 틀 없는 전체 화면(App.tsx «FULL-SCREEN ROUTES», 근무표 인쇄와 같은 방식 · MainLayout 무접촉).
 *  관리자: /restaurant/:id/attendance/payslip-print?month=YYYY-MM[&user=ID]  — 한 사람이면 2쪽에 1년 표(지금 쓰는 급여 파일과 같은 구성)
 *  직원:   /restaurant/:id/my-attendance/payslip?month=YYYY-MM              — 마감한 내 명세서만(서버가 막음)
 * 브라우저 인쇄(window.print) — 🔒 주방·빌 인쇄 경로와 무관, import 하지 않는다.
 */
import React, { useEffect, useState } from 'react';
import styled, { createGlobalStyle } from 'styled-components';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/UI/Button';
import { payrollApi } from './payrollApi';
import PayslipView, { Payslip } from './PayslipView';
import { YearGrid, YearRow } from './YearTable';

const PrintGlobal = createGlobalStyle`
  @page { size: A4 portrait; margin: 12mm; }
  @media print {
    body { background: #FFFFFF !important; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body, #root, *:has([data-testid='payslip-print']) {
      height: auto !important; min-height: 0 !important; max-height: none !important;
      overflow: visible !important; position: static !important; background: #FFFFFF !important;
    }
    [style*='position: fixed'] { display: none !important; }
    /* 앱이 화면 위에 띄우는 안내(설치 안내·프린터 안내 등)가 종이에 찍히지 않게 — 명세서 영역만 보이게(배너 파일은 무접촉 · Fable 게이트 ④) */
    body * { visibility: hidden !important; }
    [data-testid='payslip-print'], [data-testid='payslip-print'] * { visibility: visible !important; }
    [data-testid='payslip-print'] { position: absolute !important; left: 0; top: 0; width: 100%; }
  }
`;
const Root = styled.div`
  background: #F9FAFB; min-height: 100vh; padding: 24px max(4vw, 12px);
  @media print { background: #FFFFFF; padding: 0; min-height: 0; }
`;
const Wrap = styled.div` max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; `;
const Toolbar = styled.div` display: flex; gap: 8px; justify-content: space-between; flex-wrap: wrap; @media print { display: none; } `;
const YearPage = styled.div`
  background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 20px;
  @media print {
    border: 0; padding: 0; break-before: page;
    /* 12개월 표(칸 15개)가 A4 세로 폭에 다 들어가게 — 글자·여백을 줄이고 줄바꿈 허용 */
    div, table { overflow: visible !important; min-width: 0 !important; }
    table { width: 100% !important; table-layout: fixed; }
    th, td { padding: 3px 3px !important; font-size: 8.5px !important; white-space: normal !important; word-break: break-word; }
  }
  h3 { margin: 0 0 12px; font-size: 15px; }
`;
const Msg = styled.div` background: #FFFFFF; border: 1px solid #E5E7EB; border-radius: 8px; padding: 24px; color: #6B7280; `;

const PayslipPrintPage: React.FC<{ mine?: boolean }> = ({ mine }) => {
  const { t } = useTranslation('payroll');
  const navigate = useNavigate();
  const { restaurantId = '' } = useParams<{ restaurantId: string }>();
  const [params] = useSearchParams();
  const month = params.get('month') || '';
  const user = params.get('user');
  const [slips, setSlips] = useState<Payslip[] | null>(null);
  const [year, setYear] = useState<{ name: string; rows: YearRow[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!/^\d{4}-\d{2}$/.test(month)) { setError(t('errors.badMonth', 'Choose a month.')); return; }
    const path = mine ? `/me/payslips/${month}` : `/months/${month}/payslips${user ? `?user=${encodeURIComponent(user)}` : ''}`;
    payrollApi<{ payslips: Payslip[] }>(restaurantId, path).then(r => {
      if (!r.ok) { setError(r.status === 404 ? t('errors.noPayslip', 'No payslip for this month yet.') : (r.message || t('errors.load', 'Could not load payroll'))); return; }
      setSlips(r.data.payslips || []);
    });
    if (!mine && user && /^\d+$/.test(user)) {
      payrollApi<{ name: string; rows: YearRow[] }>(restaurantId, `/staff/${user}/year?to=${month}`).then(r => { if (r.ok) setYear(r.data); });
    }
  }, [restaurantId, month, user, mine, t]);

  return (
    <Root data-testid="payslip-print">
      <PrintGlobal />
      <Wrap>
        <Toolbar>
          <Button variant="secondary" onClick={() => (window.history.length > 1 ? navigate(-1) : window.close())}>{t('actions.back', 'Back')}</Button>
          {slips && slips.length > 0 && <Button variant="primary" onClick={() => window.print()} data-testid="payslip-print-go">{t('actions.print', 'Print / Save PDF')}</Button>}
        </Toolbar>
        {error && <Msg>{error}</Msg>}
        {slips && slips.length === 0 && <Msg>{t('errors.noPayslip', 'No payslip for this month yet.')}</Msg>}
        {slips?.map(s => <PayslipView key={`${s.employee.name}-${s.month}`} slip={s} />)}
        {year && year.rows.length > 0 && (
          <YearPage>
            <h3>{t('year.title', '{{name}} — 12 months', { name: year.name })}</h3>
            <YearGrid rows={year.rows} compact />
          </YearPage>
        )}
      </Wrap>
    </Root>
  );
};

export default PayslipPrintPage;
