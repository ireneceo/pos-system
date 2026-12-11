/**
 * 급여 설정 (설계 §4-1 ⑧·§3-3) — 사람별 급여(월급·시급 · 인센티브 % · 법정공제 기본값 · 은행·신분 정보) + 급여 규칙.
 * 급여 규칙(attendance.payroll)은 급여를 볼 수 있는 관리자만 여는 곳이라 Settings 탭이 아니라 여기 둔다.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { Button } from '../../../components/UI/Button';
import { Card, CardTitle, Muted, Row, Spacer, Badge, ErrorBox, InfoBox, Field, TextInput, Select, Toggle } from '../attendanceStyles';
import { payrollApi, PayStaff, PayrollSettings, num } from './payrollApi';
import PaySetupModal from './PaySetupModal';

interface Props { restaurantId: string; onBack: () => void; }

const PaySetupView: React.FC<Props> = ({ restaurantId, onBack }) => {
  const { t } = useTranslation('payroll');
  const [staff, setStaff] = useState<PayStaff[] | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rules, setRules] = useState<(PayrollSettings & { admins: { id: number; name: string }[] }) | null>(null);
  const [channels, setChannels] = useState('');

  const load = useCallback(async () => {
    const [s, r] = await Promise.all([
      payrollApi<{ staff: PayStaff[]; unfinalized_past_months: string[] }>(restaurantId, '/staff'),
      payrollApi<PayrollSettings & { admins: { id: number; name: string }[] }>(restaurantId, '/settings'),
    ]);
    if (!s.ok) { setError(s.message || t('errors.load', 'Could not load payroll')); return; }
    setStaff(s.data.staff); setPending(s.data.unfinalized_past_months || []);
    if (r.ok) { setRules(r.data); setChannels((r.data.sales_channels || []).join(', ')); }
  }, [restaurantId, t]);
  useEffect(() => { load(); }, [load]);

  const saveRules = async () => {
    if (!rules) return;
    setError('');
    const body = {
      sales_channels: channels.split(',').map(s => s.trim()).filter(Boolean),
      unpaid_meal_breaks: rules.unpaid_meal_breaks, unpaid_leave_auto: rules.unpaid_leave_auto, unpaid_day_divisor: rules.unpaid_day_divisor,
      ot_multiplier: rules.ot_multiplier, staff_can_view_payslip: rules.staff_can_view_payslip, admin_user_ids: rules.admin_user_ids,
    };
    const r = await payrollApi(restaurantId, '/settings', { method: 'PUT', body });
    if (!r.ok) { setError(r.code === 'SELF_LOCKOUT' ? t('errors.selfLockout', 'Keep yourself in the list, or you will lose access to payroll.') : (r.message || t('errors.save', 'Could not save'))); return; }
    setNotice(t('setup.rulesSaved', 'Payroll rules saved.') + (pending.length ? ' ' + t('setup.pendingHint', 'Months not finalized yet ({{months}}) now use these rules.', { months: pending.join(', ') }) : ''));
    load();
  };

  const toggleAdmin = (id: number) => setRules(r => (r ? { ...r, admin_user_ids: r.admin_user_ids.includes(id) ? r.admin_user_ids.filter(x => x !== id) : [...r.admin_user_ids, id] } : r));

  return (
    <>
      <Row style={{ marginBottom: 12 }}>
        <Button size="small" variant="secondary" onClick={onBack}>‹ {t('setup.back', 'Back to payroll')}</Button>
        <strong style={{ fontSize: 16 }}>{t('setup.title', 'Pay setup')}</strong>
      </Row>
      {error && <ErrorBox>{error}</ErrorBox>}
      {notice && <InfoBox>{notice}</InfoBox>}
      <Card>
        <CardTitle>{t('setup.staffTitle', 'Staff pay')}</CardTitle>
        <Muted style={{ marginBottom: 12 }}>{t('setup.staffHint', 'Monthly staff get their salary; hourly staff get worked hours × rate (from clock-in/out). Both appear in the same payroll.')}</Muted>
        {!staff ? null : staff.length === 0 ? <DataTableEmpty>{t('setup.noStaff', 'No staff in this store yet.')}</DataTableEmpty> : (
          <DataTableContainer>
            <DataTable>
              <DataTableHead>
                <tr>
                  <DataTableHeaderCell align="left">{t('table.staff', 'Staff')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="left">{t('setup.type', 'Pay type')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="right">{t('setup.amount', 'Salary / Rate')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="right">{t('setup.pct', 'Incentive %')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="left">{t('setup.bank', 'Bank')}</DataTableHeaderCell>
                  <DataTableHeaderCell align="right">{' '}</DataTableHeaderCell>
                </tr>
              </DataTableHead>
              <tbody>
                {staff.map(s => (
                  <DataTableRow key={s.user_id} style={{ opacity: s.is_active_user ? 1 : 0.6 }}>
                    <DataTableCell><strong>{s.name}</strong><div style={{ fontSize: 12, color: '#6B7280' }}>{s.position || s.role}</div></DataTableCell>
                    <DataTableCell>
                      {!s.on_payroll ? <Badge tone="gray">{t('setup.notSet', 'Not on payroll')}</Badge>
                        : <Badge tone={s.pay_type === 'hourly' ? 'blue' : 'purple'}>{s.pay_type === 'hourly' ? t('type.hourly', 'Hourly') : t('type.monthly', 'Monthly')}</Badge>}
                    </DataTableCell>
                    <DataTableCell align="right">{!s.on_payroll ? '—' : s.pay_type === 'hourly' ? t('setup.perHour', '{{v}} / h', { v: num(s.hourly_rate) }) : num(s.monthly_amount)}</DataTableCell>
                    <DataTableCell align="right">{s.on_payroll && s.incentive_pct ? `${s.incentive_pct}%` : '—'}</DataTableCell>
                    <DataTableCell>{s.bank_name ? `${s.bank_name} ${s.bank_account_number || ''}` : '—'}</DataTableCell>
                    <DataTableCell align="right"><Button size="small" variant={s.on_payroll ? 'secondary' : 'primary'} onClick={() => setEditing(s.user_id)} data-testid={`pay-setup-${s.user_id}`}>{s.on_payroll ? t('actions.edit', 'Edit') : t('actions.setUpPay', 'Set up pay')}</Button></DataTableCell>
                  </DataTableRow>
                ))}
              </tbody>
            </DataTable>
          </DataTableContainer>
        )}
      </Card>

      {rules && (
        <Card data-testid="payroll-rules">
          <CardTitle>{t('setup.rulesTitle', 'Payroll rules')}</CardTitle>
          <Field>
            {t('setup.channels', 'Other sales channels (typed in each month, comma separated)')}
            <TextInput value={channels} onChange={e => setChannels(e.target.value)} placeholder="Grab Food, Online Shop" />
          </Field>
          <Toggle><input type="checkbox" checked={rules.unpaid_meal_breaks} onChange={e => setRules({ ...rules, unpaid_meal_breaks: e.target.checked })} />
            <span>{t('setup.meal', 'Meal breaks on the roster are unpaid (taken off hourly staff hours)')}</span></Toggle>
          <Toggle><input type="checkbox" checked={rules.unpaid_leave_auto} onChange={e => setRules({ ...rules, unpaid_leave_auto: e.target.checked })} />
            <span>{t('setup.unpaidAuto', 'Deduct approved unpaid leave from monthly salary automatically')}</span></Toggle>
          <Row style={{ marginTop: 8 }}>
            <Field style={{ maxWidth: 260 }}>
              {t('setup.divisor', 'Daily rate for unpaid leave / absence')}
              <Select value={rules.unpaid_day_divisor} onChange={e => setRules({ ...rules, unpaid_day_divisor: e.target.value as '26' | 'month_days' })}>
                <option value="26">{t('setup.div26', 'Monthly salary ÷ 26')}</option>
                <option value="month_days">{t('setup.divDays', 'Monthly salary ÷ days in month')}</option>
              </Select>
            </Field>
            <Field style={{ maxWidth: 200 }}>
              {t('setup.ot', 'Overtime rate (× hourly)')}
              <TextInput inputMode="decimal" value={String(rules.ot_multiplier)} onChange={e => setRules({ ...rules, ot_multiplier: e.target.value as unknown as number })} />
            </Field>
          </Row>
          <Toggle><input type="checkbox" checked={rules.staff_can_view_payslip} onChange={e => setRules({ ...rules, staff_can_view_payslip: e.target.checked })} />
            <span>{t('setup.staffView', 'Staff can see their own payslip in My Attendance (after you finalize)')}</span></Toggle>
          <div style={{ marginTop: 10 }}>
            <strong style={{ fontSize: 14 }}>{t('setup.admins', 'Who can open payroll')}</strong>
            <Muted>{t('setup.adminsHint', 'Nobody ticked = every store admin. Tick to limit payroll to these people.')}</Muted>
            {rules.admins.map(a => (
              <Toggle key={a.id}><input type="checkbox" checked={rules.admin_user_ids.includes(a.id)} onChange={() => toggleAdmin(a.id)} /><span>{a.name}</span></Toggle>
            ))}
          </div>
          <Row style={{ marginTop: 12 }}><Spacer /><Button variant="primary" onClick={saveRules} data-testid="payroll-rules-save">{t('actions.save', 'Save')}</Button></Row>
        </Card>
      )}

      {editing != null && (
        <PaySetupModal restaurantId={restaurantId} userId={editing} onClose={() => setEditing(null)}
          onSaved={(months) => { setEditing(null); setNotice(t('setup.saved', 'Pay saved.') + (months.length ? ' ' + t('setup.pendingHint', 'Months not finalized yet ({{months}}) now use these rules.', { months: months.join(', ') }) : '')); load(); }} />
      )}
    </>
  );
};

export default PaySetupView;
