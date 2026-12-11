/**
 * 직원 «My Attendance» 의 급여 쪽 (설계 §4-2) — 개인 폰 화면 전용(공용 태블릿 Time Clock 에는 돈이 절대 안 나옴).
 *  ① 지난 달 시간 확인(마감 전): «맞아요 / 안 맞아요 + 한 줄» → 관리자 «확인할 것» 에 바로 뜸
 *  ② 내 급여명세서(마감한 달 · 설정이 켜졌을 때만)
 * 이번 달 시간 카드는 MyAttendancePage 의 «This month» 카드가 이미 보여 준다.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/UI/Button';
import { formatTime } from '../../../utils/dateFormat';
import { Card, CardTitle, Muted, Row, Spacer, Badge, ErrorBox, TextArea } from '../attendanceStyles';
import { payrollApi, money, hoursText, monthLabel } from './payrollApi';

interface MeFacts { worked_minutes: number; work_days: number; late_count: number; late_minutes: number; open_count: number; open_dates: string[]; paid_leave_days: number; unpaid_leave_days: number; absent_days: number; meal_minutes: number; }
interface MeDay { date: string; planned_minutes: number | null; worked_minutes: number; leave: { name: string | null; paid: boolean } | null; flags: string[]; records: { clock_in_at: string; clock_out_at: string | null }[]; }
interface MeData {
  month: string; on_payroll: boolean; pay_type: 'monthly' | 'hourly' | null; this_month: MeFacts | null;
  confirm: { month: string; status: 'ok' | 'issue' | null; note: string | null; facts: MeFacts | null; days: MeDay[] } | null;
  can_view_payslip: boolean; payslips: { month: string; issue_date: string | null; net: number }[]; time_zone: string;
}

const MyPaySection: React.FC<{ restaurantId: string; currency?: string }> = ({ restaurantId, currency = 'MYR' }) => {
  const { t, i18n } = useTranslation('payroll');
  const [d, setD] = useState<MeData | null>(null);
  const [showDays, setShowDays] = useState(false);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const r = await payrollApi<MeData>(restaurantId, '/me');
    if (r.ok) setD(r.data);
  }, [restaurantId]);
  useEffect(() => { load(); }, [load]);

  if (!d || !d.on_payroll) return null;
  const c = d.confirm;
  const send = async (result: 'ok' | 'issue') => {
    if (!c) return;
    if (result === 'issue' && !note.trim()) { setError(t('me.noteRequired', 'Write what looks wrong.')); return; }
    setError('');
    const r = await payrollApi(restaurantId, '/me/confirm', { method: 'POST', body: { month: c.month, result, note: result === 'issue' ? note : '' } });
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    setWriting(false); setNote(''); load();
  };
  const factsLine = (f: MeFacts) => [
    t('me.worked', '{{days}} days · {{hours}}', { days: f.work_days, hours: hoursText(f.worked_minutes) }),
    f.late_count ? t('me.late', 'late {{count}}×', { count: f.late_count }) : '',
    f.paid_leave_days ? t('me.paidLeave', 'paid leave {{d}}', { d: f.paid_leave_days }) : '',
    f.unpaid_leave_days ? t('me.unpaidLeave', 'unpaid leave {{d}}', { d: f.unpaid_leave_days }) : '',
    f.open_count ? t('me.noOut', 'no clock-out {{count}}', { count: f.open_count }) : '',
  ].filter(Boolean).join(' · ');

  return (
    <>
      {c && c.facts && (
        <Card data-testid="my-month-confirm" style={c.status ? undefined : { borderColor: '#C7D2FE', background: '#F5F7FF' }}>
          <Row>
            <CardTitle style={{ margin: 0 }}>{t('me.confirmTitle', 'Check your hours for {{month}}', { month: monthLabel(c.month, i18n.language) })}</CardTitle>
            <Spacer />
            {c.status === 'ok' && <Badge tone="green">{t('me.sentOk', 'You said: looks right')}</Badge>}
            {c.status === 'issue' && <Badge tone="amber">{t('me.sentIssue', 'Sent to your manager')}</Badge>}
          </Row>
          <div style={{ marginTop: 8, fontSize: 15, fontWeight: 600, color: '#0A2540' }}>{factsLine(c.facts)}</div>
          {c.status === 'issue' && c.note && <Muted style={{ marginTop: 4 }}>“{c.note}”</Muted>}
          <Muted style={{ marginTop: 4 }}>{t('me.confirmHint', 'Your pay for this month is made from these hours. If something is missing, tell your manager before payday.')}</Muted>
          {error && <ErrorBox style={{ marginTop: 8 }}>{error}</ErrorBox>}
          {showDays && (
            <div style={{ marginTop: 8, border: '1px solid #E5E7EB', borderRadius: 8, background: '#FFFFFF' }}>
              {c.days.map(x => (
                <div key={x.date} style={{ display: 'flex', gap: 10, padding: '8px 10px', borderTop: '1px solid #F3F4F6', fontSize: 13, background: x.flags.includes('open') ? '#FEF2F2' : x.flags.includes('absent') ? '#FFFBEB' : undefined }}>
                  <strong style={{ width: 48 }}>{x.date.slice(5)}</strong>
                  <span style={{ flex: 1 }}>
                    {x.records.length ? x.records.map(r => `${formatTime(r.clock_in_at, d.time_zone)}–${r.clock_out_at ? formatTime(r.clock_out_at, d.time_zone) : '?'}`).join(', ')
                      : x.leave ? (x.leave.name || t('line.leave', 'Leave')) : x.flags.includes('absent') ? t('line.absent', 'No clock-in') : '—'}
                  </span>
                  <span style={{ color: '#6B7280' }}>{x.worked_minutes ? hoursText(x.worked_minutes) : ''}</span>
                </div>
              ))}
            </div>
          )}
          {writing && <TextArea style={{ marginTop: 8, width: '100%', boxSizing: 'border-box' }} placeholder={t('me.notePlaceholder', 'e.g. 12 Nov I forgot to clock out at 22:00')} value={note} onChange={e => setNote(e.target.value)} data-testid="my-confirm-note" />}
          <Row gap={8} style={{ marginTop: 10 }}>
            <Button size="small" variant="secondary" onClick={() => setShowDays(v => !v)}>{showDays ? t('line.hideDays', 'Hide days') : t('line.showDays', 'Show days')}</Button>
            <Spacer />
            {writing
              ? <><Button size="small" variant="cancel" onClick={() => setWriting(false)}>{t('actions.cancel', 'Cancel')}</Button><Button size="small" variant="primary" onClick={() => send('issue')} data-testid="my-confirm-send">{t('me.send', 'Send to manager')}</Button></>
              : <><Button size="small" variant="secondary" onClick={() => { setWriting(true); setNote(c.note || ''); }} data-testid="my-confirm-issue">{t('me.wrong', 'Something is wrong')}</Button>
                {c.status !== 'ok' && <Button size="small" variant="primary" onClick={() => send('ok')} data-testid="my-confirm-ok">{t('me.right', 'Looks right')}</Button>}</>}
          </Row>
        </Card>
      )}

      {d.can_view_payslip && (
        <Card data-testid="my-payslips">
          <CardTitle>{t('me.payslipsTitle', 'My payslips')}</CardTitle>
          {d.payslips.length === 0 ? <Muted>{t('me.noPayslips', 'Your payslip appears here after your manager finalizes the month.')}</Muted> : d.payslips.map(p => (
            <Row key={p.month} style={{ padding: '8px 0', borderTop: '1px solid #F3F4F6' }}>
              <strong>{monthLabel(p.month, i18n.language)}</strong>
              <Muted>{p.issue_date ? t('me.issued', 'issued {{date}}', { date: p.issue_date }) : ''}</Muted>
              <Spacer />
              <span>{money(p.net, currency)}</span>
              <Button size="small" variant="secondary" onClick={() => window.open(`/restaurant/${restaurantId}/my-attendance/payslip?month=${p.month}`, '_blank')}>{t('actions.view', 'View')}</Button>
            </Row>
          ))}
        </Card>
      )}
    </>
  );
};

export default MyPaySection;
