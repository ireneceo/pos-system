/**
 * Attendance › Payroll 탭 — 설계 .claude/fable-design-20261205-payroll.md §4-1.
 * 위→아래: 달 줄 · 순서 줄(①~⑤) · 숫자 카드 4 · «확인할 것» · 매출 · 급여 표(폰은 사람 카드).
 * 마감 전 숫자는 서버가 출퇴근·근무표·휴가에서 그때그때 계산한다(이 화면은 계산하지 않음).
 */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell } from '../../../components/UI/DataTable';
import { Button } from '../../../components/UI/Button';
import { Modal } from '../../../components/UI/Modal';
import { StatsGrid, StatCard, StatValue, StatLabel, StatDescription } from '../../../components/UI/StatCard';
import MobileListCard, { MobileCardList, MobileCardRow, MobileCardTitle, MobileCardValue, MobileCardMeta, MobileButtonRow } from '../../../components/UI/MobileListCard';
import { useStore } from '../../../contexts/StoreContext';
import { getAuthHeaders } from '../../../utils/auth';
import { Card, CardTitle, Muted, Row, Spacer, Badge, ErrorBox, InfoBox, Field, TextInput, TextArea, Toggle } from '../attendanceStyles';
import { payrollApi, MonthView, PersonLine, PayrollIssue, money, num, addMonth, monthLabel, dateLabel, hoursText } from '../payroll/payrollApi';
import SalesCard from '../payroll/SalesCard';
import PayrollLineModal from '../payroll/PayrollLineModal';
import PaySetupView from '../payroll/PaySetupView';

interface Props { restaurantId: string; timeZone: string; onOpenLeave: () => void; onOpenRecords?: () => void; onCountChanged?: () => void; }

const StepsLine = styled.ol`
  list-style: none; margin: 0 0 16px; padding: 0; display: flex; flex-wrap: wrap; gap: 6px 14px;
  font-size: 13px; color: #6B7280;
`;
const StepItem = styled.li<{ $state: 'done' | 'now' | 'todo' }>`
  display: inline-flex; align-items: center; gap: 6px;
  color: ${p => (p.$state === 'now' ? '#4F46E5' : p.$state === 'done' ? '#047857' : '#6B7280')};
  font-weight: ${p => (p.$state === 'now' ? 700 : 500)};
`;
const IssueRow = styled.div<{ $red: boolean }>`
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 10px 12px; border-radius: 8px; margin-top: 8px; font-size: 14px;
  background: ${p => (p.$red ? '#FEF2F2' : '#FFFBEB')};
  border: 1px solid ${p => (p.$red ? '#FECACA' : '#FDE68A')};
  color: ${p => (p.$red ? '#991B1B' : '#92400E')};
`;
const Wide = styled.div` @media (max-width: 1024px) { display: none; } `;
const Narrow = styled.div` display: none; @media (max-width: 1024px) { display: block; } `;
const Small = styled.div` font-size: 12px; color: #6B7280; margin-top: 2px; `;

const PayrollTab: React.FC<Props> = ({ restaurantId, timeZone, onOpenLeave, onOpenRecords, onCountChanged }) => {
  const { t, i18n } = useTranslation(['payroll', 'attendance']);
  const { operationSettings } = useStore();
  const cur = (operationSettings as any)?.currency || 'MYR';
  const [params, setParams] = useSearchParams();
  const thisMonth = new Date().toLocaleDateString('en-CA', { timeZone }).slice(0, 7);
  const [month, setMonthState] = useState<string>(params.get('month') || '');
  const [view, setView] = useState<'month' | 'setup'>(params.get('view') === 'setup' ? 'setup' : 'month');
  const [data, setData] = useState<MonthView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openUser, setOpenUser] = useState<{ id: number; focus?: 'days' | 'payments' } | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const setMonth = (m: string) => {
    setMonthState(m);
    const next = new URLSearchParams(params); next.set('month', m); setParams(next, { replace: true });
  };
  const setViewParam = (v: 'month' | 'setup') => {
    setView(v);
    const next = new URLSearchParams(params); if (v === 'setup') next.set('view', 'setup'); else next.delete('view'); setParams(next, { replace: true });
  };

  // 처음 달 = 마감 안 한 지난 달(급여를 줄 달) → 아니면 이번 달
  useEffect(() => {
    if (month) return;
    payrollApi<{ month: string | null }>(restaurantId, '/issues/count').then(r => setMonthState(r.ok && r.data?.month ? r.data.month : addMonth(thisMonth, -1)));
  }, [restaurantId, month, thisMonth]);

  const load = useCallback(async () => {
    if (!month) return;
    const r = await payrollApi<MonthView>(restaurantId, `/months/${month}`);
    if (!r.ok) { setError(r.status === 403 && r.code === 'PAYROLL_FORBIDDEN' ? t('payroll:errors.forbidden', 'Payroll is limited to the people chosen in Pay setup › Who can open payroll.') : (r.message || t('payroll:errors.load', 'Could not load payroll'))); setData(null); return; }
    setError(''); setData(r.data);
  }, [restaurantId, month, t]);
  useEffect(() => { load(); }, [load]);
  const reload = () => { load(); onCountChanged?.(); };

  const lang = i18n.language || 'en';
  const finalized = data?.status === 'finalized';
  const red = data?.issues.filter(i => i.level === 'red') || [];
  const yellow = data?.issues.filter(i => i.level === 'yellow') || [];
  const salesNeeded = !!data?.people.some(p => p.incentive_pct > 0);

  const step = (() => {
    if (!data) return 1;
    if (finalized) return data.totals.paid >= data.totals.net && data.totals.net > 0 ? 6 : 5;
    if (red.some(i => i.code === 'OPEN_RECORDS' || i.code === 'PENDING_LEAVE' || i.code === 'PENDING_CORRECTIONS')) return 1;
    if (red.some(i => i.code === 'SALES_REQUIRED')) return 2;
    if (!data.month_ended) return 3;
    return 4;
  })();
  const steps = [
    t('payroll:steps.attendance', 'Check attendance'), t('payroll:steps.sales', 'Enter sales'), t('payroll:steps.review', 'Review'),
    t('payroll:steps.finalize', 'Finalize'), t('payroll:steps.pay', 'Record payments'),
  ];

  const issueText = (i: PayrollIssue) => {
    switch (i.code) {
      case 'OPEN_RECORDS': return t('payroll:issues.open', '{{name}}: no clock-out on {{dates}}', { name: i.name, dates: (i.dates || []).join(', ') });
      case 'PENDING_LEAVE': return t('payroll:issues.pendingLeave', '{{name}}: {{count}} leave request(s) waiting for a decision', { name: i.name, count: i.count });
      case 'PENDING_CORRECTIONS': return t('payroll:issues.pendingFixes', '{{name}}: {{count}} clock fix request(s) waiting for a decision', { name: i.name, count: i.count });
      case 'LONG_RECORDS': return t('payroll:issues.longRecords', '{{name}}: unusually long record on {{dates}} — check the clock-out', { name: i.name, dates: (i.dates || []).join(', ') });
      case 'SALES_REQUIRED': return t('payroll:issues.sales', 'Sales are not entered yet — staff with a sales incentive need them');
      case 'NEGATIVE_NET': return t('payroll:issues.negative', '{{name}}: deductions are larger than pay', { name: i.name });
      case 'ABSENT_DAYS': return t('payroll:issues.absent', '{{name}}: no clock-in on {{count}} work day(s) ({{dates}})', { name: i.name, count: i.count, dates: (i.dates || []).join(', ') });
      case 'STAFF_SAYS_WRONG': return t('payroll:issues.staffWrong', '{{name}} says the hours look wrong: “{{note}}”', { name: i.name, note: i.note || '' });
      case 'SUGGESTIONS': return t('payroll:issues.suggestions', '{{name}}: {{count}} suggestion(s) to add or dismiss', { name: i.name, count: i.count });
      case 'NOT_ON_PAYROLL': return t('payroll:issues.notOnPayroll', 'Not on payroll ({{count}}): {{names}}', { count: i.count, names: (i.people || []).map(p => p.name).join(', ') });
      default: return i.code;
    }
  };
  const issueAction = (i: PayrollIssue) => {
    if (i.code === 'PENDING_CORRECTIONS' && onOpenRecords) return <Button size="small" variant="secondary" onClick={onOpenRecords}>{t('payroll:actions.openRecords', 'Open Records')}</Button>;
    if (i.code === 'PENDING_LEAVE') return <Button size="small" variant="secondary" onClick={onOpenLeave}>{t('payroll:actions.openLeave', 'Open Leave')}</Button>;
    if (i.code === 'SALES_REQUIRED') return <Button size="small" variant="secondary" onClick={() => document.getElementById('payroll-sales')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{t('payroll:actions.enterSales', 'Enter sales')}</Button>;
    if (i.code === 'NOT_ON_PAYROLL') return <Button size="small" variant="secondary" onClick={() => setViewParam('setup')}>{t('payroll:actions.setUpPay', 'Set up pay')}</Button>;
    if (i.user_id) return <Button size="small" variant="secondary" onClick={() => setOpenUser({ id: i.user_id!, focus: i.code === 'OPEN_RECORDS' || i.code === 'ABSENT_DAYS' || i.code === 'LONG_RECORDS' ? 'days' : undefined })}>{i.code === 'OPEN_RECORDS' ? t('payroll:actions.fix', 'Fix') : t('payroll:actions.open', 'Open')}</Button>;
    return null;
  };

  const exportCsv = async () => {
    const res = await fetch(`/api/restaurants/${restaurantId}/payroll/months/${month}/export.csv`, { headers: { ...getAuthHeaders() } });
    if (!res.ok) { setError(t('payroll:errors.load', 'Could not load payroll')); return; }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = `payroll-${month}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  const openPayslips = (userId?: number) => {
    const q = new URLSearchParams({ month }); if (userId) q.set('user', String(userId));
    window.open(`/restaurant/${restaurantId}/attendance/payslip-print?${q}`, '_blank');
  };

  if (view === 'setup') return <PaySetupView restaurantId={restaurantId} onBack={() => { setViewParam('month'); reload(); }} />;

  const statusChip = finalized
    ? <Badge tone="gray">{t('payroll:status.finalized', 'Finalized')}{data?.issue_date ? ` · ${dateLabel(data.issue_date, lang)}` : ''}</Badge>
    : <Badge tone="green">{t('payroll:status.open', 'Open — live')}</Badge>;

  const confirmMark = (p: PersonLine) => p.staff_confirm === 'ok' ? <Badge tone="green">{t('payroll:confirm.ok', 'Staff: looks right')}</Badge>
    : p.staff_confirm === 'issue' ? <Badge tone="amber">{t('payroll:confirm.issue', 'Staff: something is wrong')}</Badge> : null;

  const attnText = (p: PersonLine) => {
    const f = p.facts; const parts: string[] = [];
    if (f.late_count) parts.push(t('payroll:table.late', 'Late {{count}}×', { count: f.late_count }));
    if (f.absent_days) parts.push(t('payroll:table.absent', 'Absent {{count}}', { count: f.absent_days }));
    if (f.open_count) parts.push(t('payroll:table.noOut', 'No clock-out {{count}}', { count: f.open_count }));
    return parts.length ? parts.join(' · ') : '—';
  };
  const leaveText = (p: PersonLine) => {
    const paid = p.facts.paid_leave_days; const unpaid = p.facts.unpaid_leave_half_days / 2;
    return paid || unpaid ? t('payroll:table.leave', 'Paid {{paid}} · Unpaid {{unpaid}}', { paid, unpaid }) : '—';
  };

  return (
    <>
      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && <InfoBox>{notice}</InfoBox>}
      <Card>
        <Row>
          <Button size="small" variant="secondary" aria-label={t('payroll:actions.prev', 'Previous month')} onClick={() => setMonth(addMonth(month, -1))}>‹</Button>
          <strong style={{ minWidth: 92, textAlign: 'center', fontSize: 16 }} data-testid="payroll-month">{month ? monthLabel(month, lang) : ''}</strong>
          <Button size="small" variant="secondary" aria-label={t('payroll:actions.next', 'Next month')} onClick={() => setMonth(addMonth(month, 1))} disabled={!!month && month >= thisMonth}>›</Button>
          {data && statusChip}
          <Spacer />
          <Button size="small" variant="secondary" onClick={() => setViewParam('setup')}>{t('payroll:actions.paySetup', 'Pay setup')}</Button>
          {data && data.people.length > 0 && <Button size="small" variant="secondary" onClick={exportCsv}>{t('payroll:actions.csv', 'Export CSV')}</Button>}
          {data && finalized && <Button size="small" variant="secondary" onClick={() => openPayslips()}>{t('payroll:actions.payslips', 'Payslips')}</Button>}
          {data && !finalized && data.people.length > 0 && (
            <Button size="small" variant="primary" disabled={!data.month_ended || red.length > 0} onClick={() => setFinalizing(true)} data-testid="payroll-finalize">
              {t('payroll:actions.finalize', 'Finalize month')}
            </Button>
          )}
        </Row>
        {data && finalized && (
          // 다시 열기는 자주 쓰는 단추 옆이 아니라 아래 줄 끝에 작게(Fable 화면 점검 4)
          <Row style={{ marginTop: 10 }}>
            <Muted>{t('payroll:hint.finalizedOn', 'Finalized — payslips issued {{date}}.', { date: dateLabel(data.issue_date, lang) })}</Muted>
            <Spacer />
            <Button size="small" variant="secondary" onClick={() => setReopening(true)} data-testid="payroll-reopen">{t('payroll:actions.reopenMonth', 'Reopen month…')}</Button>
          </Row>
        )}
        {data && !finalized && !data.month_ended && <Muted style={{ marginTop: 8 }}>{t('payroll:hint.notEnded', 'This month is still running — numbers update as staff clock in and out. You can finalize after {{date}}.', { date: dateLabel(data.to, lang) })}</Muted>}
        {data && !finalized && data.month_ended && red.length > 0 && <Muted style={{ marginTop: 8 }}>{t('payroll:hint.fixRed', 'Fix the red items below to finalize.')}</Muted>}
      </Card>

      {data && (
        <StepsLine aria-label={t('payroll:steps.title', 'Steps')}>
          {steps.map((s, i) => {
            const st = i + 1 < step ? 'done' : i + 1 === step ? 'now' : 'todo';
            return <StepItem key={s} $state={st}>{st === 'done' ? '✓' : `${i + 1}.`} {s}</StepItem>;
          })}
        </StepsLine>
      )}

      {data && data.changed_after_finalize.length > 0 && (
        <InfoBox data-testid="payroll-changed">
          {t('payroll:hint.changedAfter', 'Attendance changed after this month was finalized — {{names}}. Payroll did not change. Reopen if pay should follow.', { names: data.changed_after_finalize.map(c => c.name).join(', ') })}
        </InfoBox>
      )}

      {data && data.people.length === 0 && (
        <Card>
          <CardTitle>{t('payroll:empty.title', 'Nobody is on payroll yet')}</CardTitle>
          <Muted>{t('payroll:empty.body', 'Open Pay setup and enter a monthly salary or an hourly rate for each staff member. Hours, lateness and leave come from attendance automatically.')}</Muted>
          <div style={{ marginTop: 12 }}><Button variant="primary" onClick={() => setViewParam('setup')}>{t('payroll:actions.paySetup', 'Pay setup')}</Button></div>
        </Card>
      )}

      {data && data.people.length > 0 && (
        <>
          <StatsGrid>
            <StatCard color="#635BFF">
              <StatLabel>{t('payroll:stats.net', 'Total salary')}</StatLabel>
              <StatValue data-testid="payroll-total">{money(data.totals.net, cur)}</StatValue>
              <StatDescription>{finalized ? t('payroll:stats.fixed', 'Fixed at finalize') : t('payroll:stats.live', 'Live from attendance')}</StatDescription>
            </StatCard>
            <StatCard color="#10B981">
              <StatLabel>{t('payroll:stats.people', 'Staff on payroll')}</StatLabel>
              <StatValue>{data.people.length}</StatValue>
              <StatDescription>{t('payroll:stats.peopleSplit', 'Monthly {{m}} · Hourly {{h}}', { m: data.totals.monthly_count, h: data.totals.hourly_count })}</StatDescription>
            </StatCard>
            <StatCard color={finalized ? (data.changed_after_finalize.length ? '#F59E0B' : '#10B981') : red.length ? '#EF4444' : yellow.length ? '#F59E0B' : '#10B981'}>
              <StatLabel>{t('payroll:stats.check', 'To check')}</StatLabel>
              <StatValue>{finalized ? data.changed_after_finalize.length : red.length + yellow.length}</StatValue>
              <StatDescription>{finalized
                ? (data.changed_after_finalize.length ? t('payroll:stats.changedAfter', 'Attendance changed after finalize') : t('payroll:stats.none', 'Nothing — month is closed'))
                : t('payroll:stats.checkSplit', 'Must fix {{r}} · Good to know {{y}}', { r: red.length, y: yellow.length })}</StatDescription>
            </StatCard>
            <StatCard color="#0EA5E9">
              <StatLabel>{t('payroll:stats.paid', 'Paid out')}</StatLabel>
              <StatValue>{money(data.totals.paid, cur)}</StatValue>
              <StatDescription>{t('payroll:stats.paidHint', 'Advances + salary payments recorded')}</StatDescription>
            </StatCard>
          </StatsGrid>

          {!finalized && (
            <Card data-testid="payroll-issues">
              <CardTitle style={{ marginBottom: 4 }}>{t('payroll:issues.title', 'To check before payday')}</CardTitle>
              {data.issues.length === 0
                ? <Muted>{t('payroll:issues.none', 'Nothing to check — you can finalize this month.')}</Muted>
                : data.issues.map((i, k) => (
                  <IssueRow key={`${i.code}-${i.user_id || k}`} $red={i.level === 'red'}>
                    <strong>{i.level === 'red' ? t('payroll:issues.must', 'Must fix') : t('payroll:issues.know', 'Good to know')}</strong>
                    <span style={{ flex: 1, minWidth: 200 }}>{issueText(i)}</span>
                    {issueAction(i)}
                  </IssueRow>
                ))}
            </Card>
          )}

          {(salesNeeded || data.sales.total != null) && (
            <SalesCard restaurantId={restaurantId} month={month} sales={data.sales} locked={finalized} currency={cur} onSaved={reload} />
          )}

          <Card data-testid="payroll-table">
            <Row><CardTitle style={{ margin: 0 }}>{t('payroll:table.title', 'Pay this month')}</CardTitle><Spacer /><Muted>{t('payroll:table.hint', 'Tap a person to see days, add or deduct, and record payments.')}</Muted></Row>
            <Wide style={{ marginTop: 12 }}>
              <DataTableContainer>
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left">{t('payroll:table.staff', 'Staff')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('payroll:table.work', 'Work')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('payroll:table.attendance', 'Attendance')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('payroll:table.leaveCol', 'Leave')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('payroll:table.base', 'Base')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('payroll:table.incentive', 'Incentive')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('payroll:table.adjust', 'Adjust')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('payroll:table.net', 'Total salary')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('payroll:table.balance', 'Paid · Balance')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{' '}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {data.people.map(p => (
                      <DataTableRow key={p.user_id} onClick={() => setOpenUser({ id: p.user_id })} style={{ cursor: 'pointer' }} data-testid={`payroll-row-${p.user_id}`}>
                        <DataTableCell>
                          <strong>{p.name}</strong>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                            <Badge tone={p.pay_type === 'hourly' ? 'blue' : 'purple'}>{p.pay_type === 'hourly' ? t('payroll:type.hourly', 'Hourly') : t('payroll:type.monthly', 'Monthly')}</Badge>
                            {confirmMark(p)}
                          </div>
                        </DataTableCell>
                        <DataTableCell>
                          <span style={{ fontWeight: p.pay_type === 'hourly' ? 700 : 400 }}>{t('payroll:table.workText', '{{days}} d · {{hours}}', { days: p.facts.work_days, hours: hoursText(p.facts.worked_minutes) })}</span>
                        </DataTableCell>
                        <DataTableCell style={{ color: p.facts.open_count ? '#B91C1C' : undefined }}>{attnText(p)}</DataTableCell>
                        <DataTableCell>{leaveText(p)}</DataTableCell>
                        <DataTableCell align="right">{num(p.base)}{p.pay_type === 'hourly' && <Small>{t('payroll:table.rate', '× {{rate}}/h', { rate: num(p.hourly_rate) })}</Small>}</DataTableCell>
                        <DataTableCell align="right">{p.incentive ? num(p.incentive) : '—'}{p.incentive_pct > 0 && data.sales.total != null && <Small>{t('payroll:table.incentiveOf', '{{pct}}% of {{sales}}', { pct: p.incentive_pct, sales: num(data.sales.total) })}</Small>}</DataTableCell>
                        <DataTableCell align="right">{p.adjustments ? num(p.adjustments) : '—'}</DataTableCell>
                        <DataTableCell align="right"><strong>{num(p.net)}</strong></DataTableCell>
                        <DataTableCell align="right">
                          {num(p.payments_total + p.advances_total)}
                          <Small style={{ color: p.balance_after < 0 ? '#B45309' : undefined }}>{p.balance_after < 0 ? t('payroll:table.owes', 'owes {{amount}}', { amount: num(-p.balance_after) }) : t('payroll:table.toPay', 'to pay {{amount}}', { amount: num(p.balance_after) })}</Small>
                        </DataTableCell>
                        <DataTableCell align="right" onClick={e => e.stopPropagation()}>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                            <Button size="small" variant="secondary" onClick={() => setOpenUser({ id: p.user_id, focus: 'payments' })}>{t('payroll:actions.pay', 'Pay')}</Button>
                            <Button size="small" variant="secondary" onClick={() => openPayslips(p.user_id)}>{finalized ? t('payroll:actions.slip', 'Payslip') : t('payroll:actions.preview', 'Preview')}</Button>
                          </div>
                        </DataTableCell>
                      </DataTableRow>
                    ))}
                  </tbody>
                </DataTable>
              </DataTableContainer>
            </Wide>
            <Narrow style={{ marginTop: 12 }}>
              <MobileCardList>
                {data.people.map(p => (
                  <MobileListCard
                    key={p.user_id}
                    expanded={expanded === p.user_id}
                    onToggle={() => setExpanded(x => (x === p.user_id ? null : p.user_id))}
                    accent={p.facts.open_count ? 'danger' : p.facts.absent_days || p.staff_confirm === 'issue' ? 'warn' : 'none'}
                    expandedContent={(
                      <>
                        <MobileCardMeta>{t('payroll:table.base', 'Base')} {num(p.base)} · {t('payroll:table.incentive', 'Incentive')} {num(p.incentive)} · {t('payroll:table.adjust', 'Adjust')} {num(p.adjustments)}</MobileCardMeta>
                        <MobileCardMeta>{leaveText(p)}</MobileCardMeta>
                      </>
                    )}
                    footer={(
                      <MobileButtonRow>
                        <Button size="small" variant="secondary" onClick={() => setOpenUser({ id: p.user_id })}>{t('payroll:actions.open', 'Open')}</Button>
                        <Button size="small" variant="secondary" onClick={() => setOpenUser({ id: p.user_id, focus: 'payments' })}>{t('payroll:actions.pay', 'Pay')}</Button>
                      </MobileButtonRow>
                    )}
                  >
                    <MobileCardRow>
                      <MobileCardTitle>{p.name}</MobileCardTitle>
                      <MobileCardValue>{money(p.net, cur)}</MobileCardValue>
                    </MobileCardRow>
                    <MobileCardMeta>
                      {p.pay_type === 'hourly' ? t('payroll:type.hourly', 'Hourly') : t('payroll:type.monthly', 'Monthly')} · {t('payroll:table.workText', '{{days}} d · {{hours}}', { days: p.facts.work_days, hours: hoursText(p.facts.worked_minutes) })} · {attnText(p)}
                    </MobileCardMeta>
                    {p.balance_after < 0 && <MobileCardMeta style={{ color: '#B45309' }}>{t('payroll:table.owes', 'owes {{amount}}', { amount: num(-p.balance_after) })}</MobileCardMeta>}
                  </MobileListCard>
                ))}
              </MobileCardList>
            </Narrow>
            {data.not_on_payroll.length > 0 && (
              <Muted style={{ marginTop: 12 }}>
                {t('payroll:table.notOnPayroll', 'Not on payroll ({{count}}): {{names}}', { count: data.not_on_payroll.length, names: data.not_on_payroll.map(n => n.name).join(', ') })}
                {' '}<Button size="small" variant="secondary" onClick={() => setViewParam('setup')}>{t('payroll:actions.setUpPay', 'Set up pay')}</Button>
              </Muted>
            )}
          </Card>
        </>
      )}

      {openUser && data && (
        <PayrollLineModal
          restaurantId={restaurantId} month={month} userId={openUser.id} focus={openUser.focus} timeZone={timeZone} currency={cur}
          onClose={() => setOpenUser(null)} onChanged={reload}
        />
      )}
      {finalizing && data && (
        <FinalizeModal
          data={data} restaurantId={restaurantId} month={month} yellow={yellow} issueText={issueText}
          onClose={() => setFinalizing(false)}
          onDone={(msg) => { setFinalizing(false); setNotice(msg); reload(); }}
        />
      )}
      {reopening && data && (
        <ReopenModal restaurantId={restaurantId} month={month} onClose={() => setReopening(false)} onDone={() => { setReopening(false); setNotice(t('payroll:done.reopened', 'Month reopened — numbers are live again. Payments stay recorded.')); reload(); }} />
      )}
    </>
  );
};

const FinalizeModal: React.FC<{ data: MonthView; restaurantId: string; month: string; yellow: PayrollIssue[]; issueText: (i: PayrollIssue) => string; onClose: () => void; onDone: (msg: string) => void }> = ({ data, restaurantId, month, yellow, issueText, onClose, onDone }) => {
  const { t, i18n } = useTranslation('payroll');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: data.time_zone });
  const [issueDate, setIssueDate] = useState(today);
  const [ack, setAck] = useState(yellow.length === 0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setError('');
    const r = await payrollApi(restaurantId, `/months/${month}/finalize`, { method: 'POST', body: { issue_date: issueDate, ack } });
    setBusy(false);
    if (!r.ok) { setError(r.code === 'BLOCKED' ? t('errors.blocked', 'Something changed — fix the red items first.') : (r.message || t('errors.save', 'Could not save'))); return; }
    onDone(t('done.finalized', 'Payroll for {{month}} is finalized. Payslips are ready.', { month: monthLabel(month, i18n.language) }));
  };
  return (
    <Modal isOpen onClose={onClose} title={t('finalize.title', 'Finalize {{month}}', { month: monthLabel(month, i18n.language) })} size="small"
      footer={<><Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button><Button variant="primary" disabled={!ack || busy} onClick={go} data-testid="payroll-finalize-confirm">{t('actions.finalize', 'Finalize month')}</Button></>}>
      {error && <ErrorBox>{error}</ErrorBox>}
      <Muted>{t('finalize.body', 'Numbers for {{count}} staff will be fixed and payslips issued. Later attendance changes will not change this payroll unless you reopen it.', { count: data.people.length })}</Muted>
      <Field style={{ marginTop: 14 }}>
        {t('finalize.issueDate', 'Issue date')}
        <TextInput type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} />
      </Field>
      {yellow.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <strong style={{ fontSize: 14 }}>{t('finalize.yellow', 'Good to know')}</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 13, color: '#92400E' }}>{yellow.map((y, k) => <li key={k}>{issueText(y)}</li>)}</ul>
          <Toggle><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} data-testid="payroll-ack" />{t('finalize.ack', 'I have seen these and want to finalize')}</Toggle>
        </div>
      )}
    </Modal>
  );
};

const ReopenModal: React.FC<{ restaurantId: string; month: string; onClose: () => void; onDone: () => void }> = ({ restaurantId, month, onClose, onDone }) => {
  const { t, i18n } = useTranslation('payroll');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const go = async () => {
    if (!reason.trim()) { setError(t('reopen.reasonRequired', 'Please write why.')); return; }
    const r = await payrollApi(restaurantId, `/months/${month}/reopen`, { method: 'POST', body: { reason } });
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onDone();
  };
  return (
    <Modal isOpen onClose={onClose} title={t('reopen.title', 'Reopen {{month}}', { month: monthLabel(month, i18n.language) })} size="small"
      footer={<><Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button><Button variant="danger" onClick={go}>{t('actions.reopen', 'Reopen')}</Button></>}>
      {error && <ErrorBox>{error}</ErrorBox>}
      <Muted>{t('reopen.body', 'Numbers become live again (from attendance and leave). Advances and payments stay. Staff payslips for this month are hidden until you finalize again.')}</Muted>
      <Field style={{ marginTop: 14 }}>{t('reopen.reason', 'Reason')}<TextArea value={reason} onChange={e => setReason(e.target.value)} /></Field>
    </Modal>
  );
};

export default PayrollTab;
