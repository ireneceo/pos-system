/**
 * 급여 — 한 사람 한 달 (설계 §4-1 ⑦). 위→아래 한 장: 근무 사실(날짜 목록·바로 고치기) · 버는 돈 · 빼는 돈 · 제안 · 회사 몫 · 지급 · 1년 표.
 * 숫자는 서버가 계산한다. 무엇을 고치든 저장 뒤 다시 읽는다(창 안 숫자가 바로 바뀜).
 * 마감한 달: 계산 칸은 읽기만, 지급(가불·급여 지급)만 살아 있다.
 */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../../components/UI/Modal';
import { Button } from '../../../components/UI/Button';
import { formatTime } from '../../../utils/dateFormat';
import CorrectRecordModal from '../CorrectRecordModal';
import { AttendanceRecord, StaffProfile } from '../attendanceApi';
import { Muted, Row, Spacer, Badge, ErrorBox, InfoBox, TextInput, Select, Toggle } from '../attendanceStyles';
import { payrollApi, PersonLine, PayItem, PaymentRow, Suggestion, money, num, hoursText, monthLabel, dateLabel, STAT_EE, STAT_ER } from './payrollApi';
import YearTable from './YearTable';

interface Props { restaurantId: string; month: string; userId: number; focus?: 'days' | 'payments'; timeZone: string; currency: string; onClose: () => void; onChanged: () => void; }

const Section = styled.section` border-top: 1px solid #E5E7EB; padding: 14px 0 4px; &:first-of-type { border-top: 0; padding-top: 0; } `;
const H = styled.h4` margin: 0 0 8px; font-size: 14px; color: #0A2540; display: flex; align-items: center; gap: 8px; `;
const Line = styled.div<{ $strong?: boolean; $muted?: boolean }>`
  display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 14px;
  font-weight: ${p => (p.$strong ? 700 : 400)}; color: ${p => (p.$muted ? '#6B7280' : '#111827')};
  & > span:first-child { flex: 1; min-width: 0; }
`;
const Amount = styled.span` font-variant-numeric: tabular-nums; white-space: nowrap; `;
const DayList = styled.div` max-height: 320px; overflow-y: auto; border: 1px solid #E5E7EB; border-radius: 8px; `;
const DayRowEl = styled.div<{ $tone?: 'red' | 'amber' | 'none' }>`
  display: grid; grid-template-columns: 92px 1fr auto; gap: 8px; align-items: center; padding: 8px 10px; font-size: 13px;
  border-top: 1px solid #F3F4F6; &:first-child { border-top: 0; }
  background: ${p => (p.$tone === 'red' ? '#FEF2F2' : p.$tone === 'amber' ? '#FFFBEB' : '#FFFFFF')};
  @media (max-width: 560px) { grid-template-columns: 80px 1fr; & > :last-child { grid-column: 1 / -1; justify-self: end; } }
`;
const Inline = styled.div` display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 8px; & > input { flex: 1 1 120px; min-width: 100px; } `;
const AmountGrid = styled.div` display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; @media (max-width: 560px) { grid-template-columns: repeat(2, minmax(0, 1fr)); } label { font-size: 12px; color: #6B7280; display: flex; flex-direction: column; gap: 4px; } `;

const PayrollLineModal: React.FC<Props> = ({ restaurantId, month, userId, focus, timeZone, currency, onClose, onChanged }) => {
  const { t, i18n } = useTranslation(['payroll', 'attendance']);
  const [p, setP] = useState<PersonLine | null>(null);
  const [status, setStatus] = useState<'open' | 'finalized'>('open');
  const [salesTotal, setSalesTotal] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [showDays, setShowDays] = useState(focus === 'days');
  const [fixing, setFixing] = useState<{ record?: AttendanceRecord | null; date?: string } | null>(null);
  const [adding, setAdding] = useState<'earning' | 'deduction' | null>(null);
  const [itemLabel, setItemLabel] = useState(''); const [itemAmount, setItemAmount] = useState('');
  const [stat, setStat] = useState<Record<string, string>>({});
  const [payKind, setPayKind] = useState<'advance' | 'payment' | null>(focus === 'payments' ? 'payment' : null);
  const [payAmount, setPayAmount] = useState(''); const [payMethod, setPayMethod] = useState('bank'); const [payDate, setPayDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone })); const [payNote, setPayNote] = useState('');
  const [voiding, setVoiding] = useState<PaymentRow | null>(null); const [voidReason, setVoidReason] = useState('');
  const [showYear, setShowYear] = useState(false);

  const load = useCallback(async () => {
    const r = await payrollApi<{ status: 'open' | 'finalized'; person: PersonLine; sales: { total: number | null } }>(restaurantId, `/months/${month}/lines/${userId}`);
    if (!r.ok) { setError(r.message || t('payroll:errors.load', 'Could not load payroll')); return; }
    setError(''); setP(r.data.person); setStatus(r.data.status); setSalesTotal(r.data.sales?.total ?? null);
    const s: Record<string, string> = {};
    for (const k of [...STAT_EE, ...STAT_ER]) s[k] = String(r.data.person.statutory?.[k] ?? 0);
    setStat(s);
  }, [restaurantId, month, userId, t]);
  useEffect(() => { load(); }, [load]);
  const changed = async () => { await load(); onChanged(); };
  const locked = status === 'finalized';

  const call = async (path: string, method: string, body?: unknown) => {
    setError('');
    const r = await payrollApi(restaurantId, path, { method, body });
    if (!r.ok) { setError(r.message || t('payroll:errors.save', 'Could not save')); return false; }
    await changed(); return true;
  };
  const addItem = async () => {
    if (!adding) return;
    const ok = await call(`/months/${month}/lines/${userId}/items`, 'POST', { kind: adding, code: 'other', label: itemLabel, amount: itemAmount });
    if (ok) { setAdding(null); setItemLabel(''); setItemAmount(''); }
  };
  const addSuggestion = (s: Suggestion) => call(`/months/${month}/lines/${userId}/items`, 'POST', {
    kind: s.kind, code: s.code, source: 'suggestion', amount: s.amount,
    label: s.code === 'overtime' ? t('payroll:sugg.overtimeLabel', 'Overtime {{h}}', { h: hoursText(s.minutes || 0) })
      : s.code === 'absence' ? t('payroll:sugg.absenceLabel', 'Absent {{d}} day(s)', { d: s.days })
        : t('payroll:sugg.paidLeaveLabel', 'Paid leave {{d}} day(s)', { d: s.days }),
  });
  const saveStat = async () => {
    for (const k of [...STAT_EE, ...STAT_ER]) {
      const before = String(p?.statutory?.[k] ?? 0); if (before === stat[k]) continue;
      const ok = await call(`/months/${month}/lines/${userId}/items`, 'POST', { kind: (STAT_EE as readonly string[]).includes(k) ? 'statutory_ee' : 'statutory_er', code: k, amount: stat[k] || '0' });
      if (!ok) return;
    }
  };
  const addPayment = async () => {
    if (!payKind) return;
    const ok = await call(`/months/${month}/lines/${userId}/items`, 'POST', { kind: payKind, amount: payAmount, method: payMethod, item_date: payDate, note: payNote });
    if (ok) { setPayKind(null); setPayAmount(''); setPayNote(''); }
  };
  const doVoid = async () => {
    if (!voiding) return;
    const ok = await call(`/items/${voiding.id}/void`, 'POST', { reason: voidReason });
    if (ok) { setVoiding(null); setVoidReason(''); }
  };

  const itemName = (i: PayItem) => i.label || t(`payroll:codes.${i.code || 'other'}`, i.code || 'Other');
  const statName = (k: string) => t(`payroll:stat.${k}`, k.toUpperCase());

  return (
    <Modal isOpen onClose={onClose} size="large" title={p ? `${p.name} · ${monthLabel(month, i18n.language)}` : monthLabel(month, i18n.language)}
      footer={<Button variant="cancel" onClick={onClose}>{t('payroll:actions.close', 'Close')}</Button>}>
      {error && <ErrorBox>{error}</ErrorBox>}
      {!p ? <Muted>{t('payroll:loading', 'Loading…')}</Muted> : (
        <div data-testid="payroll-line">
          <Row style={{ marginBottom: 12 }}>
            <Badge tone={p.pay_type === 'hourly' ? 'blue' : 'purple'}>{p.pay_type === 'hourly' ? t('payroll:type.hourlyRate', 'Hourly {{rate}}', { rate: num(p.hourly_rate) }) : t('payroll:type.monthlyAmount', 'Monthly {{amount}}', { amount: num(p.monthly_amount) })}</Badge>
            {locked && <Badge tone="gray">{t('payroll:status.finalized', 'Finalized')}</Badge>}
            {p.staff_confirm === 'issue' && <Badge tone="amber">{t('payroll:confirm.issue', 'Staff: something is wrong')}</Badge>}
            {p.staff_confirm === 'ok' && <Badge tone="green">{t('payroll:confirm.ok', 'Staff: looks right')}</Badge>}
            <Spacer />
            <span style={{ fontSize: 13, color: '#6B7280' }}>{t('payroll:line.net', 'Total salary')}</span>
            <strong style={{ fontSize: 22 }} data-testid="payroll-line-net">{money(p.net, currency)}</strong>
          </Row>
          {p.staff_confirm === 'issue' && p.staff_confirm_note && <InfoBox>{t('payroll:line.staffNote', 'Staff note: “{{note}}”', { note: p.staff_confirm_note })}</InfoBox>}
          {locked && <InfoBox>{t('payroll:line.lockedHint', 'This month is finalized — reopen it to change pay. You can still record advances and payments.')}</InfoBox>}

          <Section>
            <H>{t('payroll:line.attendance', 'Attendance this month')}<Spacer /><Button size="small" variant="secondary" onClick={() => setShowDays(v => !v)}>{showDays ? t('payroll:line.hideDays', 'Hide days') : t('payroll:line.showDays', 'Show days')}</Button></H>
            <Muted>
              {t('payroll:line.factsLine', '{{days}} days · {{hours}} worked', { days: p.facts.work_days, hours: hoursText(p.facts.worked_minutes) })}
              {p.facts.meal_minutes ? ` · ${t('payroll:line.meal', 'meals −{{h}}', { h: hoursText(p.facts.meal_minutes) })}` : ''}
              {p.facts.late_count ? ` · ${t('payroll:line.late', 'late {{count}}× ({{min}} min)', { count: p.facts.late_count, min: p.facts.late_minutes })}` : ''}
              {p.facts.paid_leave_days ? ` · ${t('payroll:line.paidLeave', 'paid leave {{d}}', { d: p.facts.paid_leave_days })}` : ''}
              {p.facts.unpaid_leave_half_days ? ` · ${t('payroll:line.unpaidLeave', 'unpaid leave {{d}}', { d: p.facts.unpaid_leave_half_days / 2 })}` : ''}
              {p.facts.rest_work_days ? ` · ${t('payroll:line.restWork', 'worked on {{d}} day(s) off ({{h}})', { d: p.facts.rest_work_days, h: hoursText(p.facts.rest_work_minutes) })}` : ''}
            </Muted>
            {p.facts.open_count > 0 && <ErrorBox style={{ marginTop: 8 }}>{t('payroll:line.openWarn', 'No clock-out on {{dates}} — these hours are not counted until fixed.', { dates: p.facts.open_dates.join(', ') })}</ErrorBox>}
            {showDays && p.facts.days && (
              <DayList style={{ marginTop: 8 }}>
                {[...p.facts.days].sort((a, b) => {
                  const w = (d: typeof a) => (d.flags.includes('open') ? 0 : d.flags.includes('absent') ? 1 : 2);
                  return w(a) - w(b) || a.date.localeCompare(b.date);
                }).filter(d => d.records.length || d.flags.length || d.planned_minutes).map(d => {
                  const tone = d.flags.includes('open') ? 'red' : d.flags.includes('absent') ? 'amber' : 'none';
                  return (
                    <DayRowEl key={d.date} $tone={tone}>
                      <strong>{d.date.slice(5)}</strong>
                      <div>
                        {d.records.length ? d.records.map(r => `${formatTime(r.clock_in_at, timeZone)}–${r.clock_out_at ? formatTime(r.clock_out_at, timeZone) : '?'}`).join(', ') : (d.leave ? (d.leave.name || t('payroll:line.leave', 'Leave')) : d.flags.includes('absent') ? t('payroll:line.absent', 'No clock-in') : '—')}
                        <span style={{ color: '#6B7280' }}>
                          {d.planned_minutes ? ` · ${t('payroll:line.planned', 'plan {{h}}', { h: hoursText(d.planned_minutes) })}` : ''}
                          {d.worked_minutes ? ` · ${hoursText(d.worked_minutes)}` : ''}
                          {d.leave ? ` · ${d.leave.paid ? t('payroll:line.paid', 'paid') : t('payroll:line.unpaid', 'unpaid')}` : ''}
                          {d.flags.includes('late') ? ` · ${t('payroll:line.lateShort', 'late')}` : ''}
                          {d.flags.includes('overtime') ? ` · ${t('payroll:line.otShort', 'over plan')}` : ''}
                          {d.flags.includes('rest_day_work') ? ` · ${t('payroll:line.restShort', 'day off')}` : ''}
                        </span>
                      </div>
                      <div>
                        {d.records.filter(r => !r.clock_out_at || tone !== 'none').slice(0, 1).map(r => (
                          <Button key={r.id} size="small" variant="secondary" onClick={() => setFixing({ record: { id: r.id, user_id: userId, clock_in_at: r.clock_in_at, clock_out_at: r.clock_out_at } as AttendanceRecord })}>{t('payroll:actions.fix', 'Fix')}</Button>
                        ))}
                        {d.flags.includes('absent') && <Button size="small" variant="secondary" onClick={() => setFixing({ record: null, date: d.date })}>{t('payroll:actions.addRecord', 'Add record')}</Button>}
                      </div>
                    </DayRowEl>
                  );
                })}
              </DayList>
            )}
          </Section>

          <Section>
            <H>{t('payroll:line.earnings', 'Earnings')}</H>
            <Line><span>{t('payroll:line.basic', 'Salary (Basic)')}{p.pay_type === 'hourly' ? ` · ${hoursText(p.facts.worked_minutes)} × ${num(p.hourly_rate)}` : ''}</span><Amount>{num(p.base)}</Amount></Line>
            {(p.incentive_pct > 0 || p.incentive > 0) && <Line><span>{t('payroll:line.incentive', 'Sales incentive')} · {salesTotal == null ? t('payroll:line.salesMissing', 'sales not entered') : `${p.incentive_pct}% × ${num(salesTotal)}`}</span><Amount>{num(p.incentive)}</Amount></Line>}
            {p.items.filter(i => i.kind === 'earning').map(i => (
              <Line key={i.id}><span>{itemName(i)}{i.source === 'suggestion' ? ` · ${t('payroll:line.fromSuggestion', 'suggested')}` : ''}</span><Amount>+{num(i.amount)}</Amount>
                {!locked && <Button size="small" variant="danger-outline" onClick={() => call(`/items/${i.id}/void`, 'POST', {})}>{t('payroll:actions.remove', 'Remove')}</Button>}</Line>
            ))}
            {!locked && (adding === 'earning' ? (
              <Inline><TextInput placeholder={t('payroll:line.itemName', 'Name (e.g. Bonus)')} value={itemLabel} onChange={e => setItemLabel(e.target.value)} /><TextInput inputMode="decimal" placeholder="0.00" value={itemAmount} onChange={e => setItemAmount(e.target.value)} /><Button size="small" variant="primary" onClick={addItem}>{t('payroll:actions.add', 'Add')}</Button><Button size="small" variant="cancel" onClick={() => setAdding(null)}>{t('payroll:actions.cancel', 'Cancel')}</Button></Inline>
            ) : <Button size="small" variant="secondary" onClick={() => { setAdding('earning'); setItemLabel(''); setItemAmount(''); }}>{t('payroll:actions.addEarning', '+ Add to pay')}</Button>)}
            <Line $strong><span>{t('payroll:line.totalEarnings', 'Total earnings')}</span><Amount>{num(p.earnings_total)}</Amount></Line>
          </Section>

          <Section>
            <H>{t('payroll:line.deductions', 'Deductions')}</H>
            {p.unpaid_leave > 0 && <Line><span>{t('payroll:line.unpaidLeaveLine', 'Unpaid leave · {{d}} day(s)', { d: p.facts.unpaid_leave_half_days / 2 })}</span><Amount>−{num(p.unpaid_leave)}</Amount></Line>}
            {p.items.filter(i => i.kind === 'deduction').map(i => (
              <Line key={i.id}><span>{itemName(i)}</span><Amount>−{num(i.amount)}</Amount>
                {!locked && <Button size="small" variant="danger-outline" onClick={() => call(`/items/${i.id}/void`, 'POST', {})}>{t('payroll:actions.remove', 'Remove')}</Button>}</Line>
            ))}
            {!locked && (adding === 'deduction' ? (
              <Inline><TextInput placeholder={t('payroll:line.dedName', 'Name (e.g. Meal advance)')} value={itemLabel} onChange={e => setItemLabel(e.target.value)} /><TextInput inputMode="decimal" placeholder="0.00" value={itemAmount} onChange={e => setItemAmount(e.target.value)} /><Button size="small" variant="primary" onClick={addItem}>{t('payroll:actions.add', 'Add')}</Button><Button size="small" variant="cancel" onClick={() => setAdding(null)}>{t('payroll:actions.cancel', 'Cancel')}</Button></Inline>
            ) : <Button size="small" variant="secondary" onClick={() => { setAdding('deduction'); setItemLabel(''); setItemAmount(''); }}>{t('payroll:actions.addDeduction', '+ Deduct')}</Button>)}
            <Muted style={{ marginTop: 10 }}>{t('payroll:line.statHint', 'Statutory (employee) — enter this month’s amounts. Defaults come from Pay setup.')}</Muted>
            <AmountGrid style={{ marginTop: 6 }}>
              {STAT_EE.map(k => <label key={k}>{statName(k)}<TextInput inputMode="decimal" placeholder="0.00" disabled={locked} value={stat[k] ?? ''} onChange={e => setStat(s => ({ ...s, [k]: e.target.value }))} /></label>)}
            </AmountGrid>
            <Line $strong><span>{t('payroll:line.totalDeductions', 'Total deductions')}</span><Amount>{num(p.deductions_total)}</Amount></Line>
          </Section>

          {!locked && p.suggestions.length > 0 && (
            <Section>
              <H>{t('payroll:line.suggestions', 'Suggestions from attendance')}</H>
              <Muted>{t('payroll:line.suggHint', 'Not added automatically — add the ones you agree with. You can change the amount after.')}</Muted>
              {p.suggestions.map(s => (
                <Line key={s.code}>
                  <span>
                    {s.code === 'overtime' && t('payroll:sugg.overtime', 'Overtime {{h}} over plan ({{d}} day(s))', { h: hoursText(s.minutes || 0), d: s.days })}
                    {s.code === 'absence' && t('payroll:sugg.absence', 'Absent {{d}} work day(s): {{dates}}', { d: s.days, dates: (s.dates || []).join(', ') })}
                    {s.code === 'paid_leave' && t('payroll:sugg.paidLeave', 'Paid leave {{d}} day(s) · planned {{h}}', { d: s.days, h: hoursText(s.minutes || 0) })}
                  </span>
                  <Amount>{s.kind === 'deduction' ? '−' : '+'}{num(s.amount)}</Amount>
                  <Button size="small" variant="primary" onClick={() => addSuggestion(s)}>{t('payroll:actions.add', 'Add')}</Button>
                  <Button size="small" variant="secondary" onClick={() => call(`/months/${month}/lines/${userId}/suggestions/dismiss`, 'POST', { code: s.code })}>{t('payroll:actions.dismiss', 'Dismiss')}</Button>
                </Line>
              ))}
            </Section>
          )}

          <Section>
            <H>{t('payroll:line.employer', 'Employer contributions')}<Spacer />{!locked && <Button size="small" variant="secondary" onClick={saveStat}>{t('payroll:actions.saveStatutory', 'Save statutory')}</Button>}</H>
            <AmountGrid>
              {STAT_ER.map(k => <label key={k}>{statName(k)}<TextInput inputMode="decimal" placeholder="0.00" disabled={locked} value={stat[k] ?? ''} onChange={e => setStat(s => ({ ...s, [k]: e.target.value }))} /></label>)}
            </AmountGrid>
            <Muted style={{ marginTop: 6 }}>{t('payroll:line.employerHint', 'Shown on the payslip — does not change the total salary.')}</Muted>
          </Section>

          <Section data-testid="payroll-payments">
            <H>{t('payroll:line.payments', 'Payments')}</H>
            <Line $muted><span>{t('payroll:line.balanceBefore', 'Balance from before')}</span><Amount>{p.balance_before < 0 ? t('payroll:table.owes', 'owes {{amount}}', { amount: num(-p.balance_before) }) : num(p.balance_before)}</Amount></Line>
            {p.payments.map(x => (
              <Line key={x.id}>
                <span>{x.kind === 'advance' ? t('payroll:line.advance', 'Advance') : t('payroll:line.payment', 'Salary paid')} · {dateLabel(x.item_date, i18n.language)}{x.method ? ` · ${t(`payroll:method.${x.method}`, x.method)}` : ''}{x.note ? ` · ${x.note}` : ''}</span>
                <Amount>{num(x.amount)}</Amount>
                <Button size="small" variant="danger-outline" onClick={() => { setVoiding(x); setVoidReason(''); }}>{t('payroll:actions.cancelPayment', 'Cancel')}</Button>
              </Line>
            ))}
            {voiding && (
              <Inline><TextInput placeholder={t('payroll:line.voidReason', 'Why is this cancelled?')} value={voidReason} onChange={e => setVoidReason(e.target.value)} /><Button size="small" variant="danger" onClick={doVoid}>{t('payroll:actions.confirmCancel', 'Cancel payment')}</Button><Button size="small" variant="cancel" onClick={() => setVoiding(null)}>{t('payroll:actions.keep', 'Keep')}</Button></Inline>
            )}
            <Line $strong><span>{t('payroll:line.balanceAfter', 'Balance')}</span><Amount data-testid="payroll-line-balance">{p.balance_after < 0 ? t('payroll:table.owes', 'owes {{amount}}', { amount: num(-p.balance_after) }) : t('payroll:table.toPay', 'to pay {{amount}}', { amount: num(p.balance_after) })}</Amount></Line>
            {payKind ? (
              <div style={{ marginTop: 8 }}>
                {payKind === 'payment' && (
                  <Row gap={6} style={{ marginBottom: 6 }}>
                    <Button size="small" variant="secondary" onClick={() => setPayAmount(String(p.pay_options.full))}>{t('payroll:line.payFull', 'Full salary {{amount}}', { amount: num(p.pay_options.full) })}</Button>
                    {p.pay_options.settle !== p.pay_options.full && <Button size="small" variant="secondary" onClick={() => setPayAmount(String(p.pay_options.settle))}>{t('payroll:line.paySettle', 'Settle balance {{amount}}', { amount: num(p.pay_options.settle) })}</Button>}
                  </Row>
                )}
                <Inline>
                  <TextInput inputMode="decimal" placeholder="0.00" value={payAmount} onChange={e => setPayAmount(e.target.value)} data-testid="payroll-pay-amount" />
                  <TextInput type="date" value={payDate} onChange={e => setPayDate(e.target.value)} />
                  <Select value={payMethod} onChange={e => setPayMethod(e.target.value)}><option value="bank">{t('payroll:method.bank', 'Bank transfer')}</option><option value="cash">{t('payroll:method.cash', 'Cash')}</option></Select>
                  <TextInput placeholder={t('payroll:line.note', 'Note')} value={payNote} onChange={e => setPayNote(e.target.value)} />
                  <Button size="small" variant="primary" onClick={addPayment} data-testid="payroll-pay-save">{payKind === 'advance' ? t('payroll:actions.saveAdvance', 'Save advance') : t('payroll:actions.savePayment', 'Save payment')}</Button>
                  <Button size="small" variant="cancel" onClick={() => setPayKind(null)}>{t('payroll:actions.cancel', 'Cancel')}</Button>
                </Inline>
              </div>
            ) : (
              <Row gap={8} style={{ marginTop: 8 }}>
                <Button size="small" variant="secondary" onClick={() => { setPayKind('advance'); setPayAmount(''); }}>{t('payroll:actions.addAdvance', '+ Advance')}</Button>
                <Button size="small" variant="primary" onClick={() => { setPayKind('payment'); setPayAmount(String(p.pay_options.full)); }}>{t('payroll:actions.addPayment', '+ Salary payment')}</Button>
              </Row>
            )}
          </Section>

          <Section>
            <H>{t('payroll:line.year', 'Last 12 months')}<Spacer /><Toggle style={{ padding: 0 }}><input type="checkbox" checked={showYear} onChange={e => setShowYear(e.target.checked)} />{t('payroll:line.showYear', 'Show')}</Toggle></H>
            {showYear && <YearTable restaurantId={restaurantId} userId={userId} to={month} />}
          </Section>
        </div>
      )}
      {fixing && (
        <CorrectRecordModal
          restaurantId={restaurantId} timeZone={timeZone} record={fixing.record || null}
          staff={fixing.record ? [] : [{ user_id: userId, name: p?.name || '' } as unknown as StaffProfile]}
          defaultUserId={userId} defaultDate={fixing.date}
          onClose={() => setFixing(null)}
          onSaved={() => { setFixing(null); changed(); }}
        />
      )}
    </Modal>
  );
};

export default PayrollLineModal;
