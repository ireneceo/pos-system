/**
 * 한 사람 급여 설정 창 — 월급/시급 · 인센티브 % · 시작 잔액 · 법정공제 기본값 · 신분/EPF/세금 번호 · 은행(직원 프로필 같은 칸).
 * 서버가 마스킹 없이 주는 건 이 창(GET /staff/:id)뿐이다.
 */
import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../../components/UI/Modal';
import { Button } from '../../../components/UI/Button';
import { Muted, Row, ErrorBox, Field, TextInput, Toggle } from '../attendanceStyles';
import { payrollApi, PayStaff, STAT_EE, STAT_ER } from './payrollApi';

const Grid = styled.div` display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; @media (max-width: 560px) { grid-template-columns: 1fr; } `;
const Grid4 = styled.div` display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; @media (max-width: 560px) { grid-template-columns: repeat(2, minmax(0, 1fr)); } label { min-width: 0; } `;
const H = styled.h4` margin: 18px 0 8px; font-size: 14px; color: #0A2540; `;

interface Props { restaurantId: string; userId: number; onClose: () => void; onSaved: (pendingMonths: string[]) => void; }

const PaySetupModal: React.FC<Props> = ({ restaurantId, userId, onClose, onSaved }) => {
  const { t } = useTranslation('payroll');
  const [s, setS] = useState<PayStaff | null>(null);
  const [f, setF] = useState<Record<string, string>>({});
  const [stat, setStat] = useState<Record<string, string>>({});
  const [active, setActive] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    payrollApi<PayStaff>(restaurantId, `/staff/${userId}`).then(r => {
      if (!r.ok) { setError(r.message || t('errors.load', 'Could not load payroll')); return; }
      const d = r.data; setS(d);
      setActive(d.on_payroll || d.pay_type == null);
      setF({
        pay_type: d.pay_type || 'monthly', monthly_amount: d.monthly_amount ? String(d.monthly_amount) : '', hourly_rate: d.hourly_rate ? String(d.hourly_rate) : '',
        incentive_pct: d.incentive_pct ? String(d.incentive_pct) : '', opening_balance: d.opening_balance ? String(d.opening_balance) : '',
        position: d.position || '', id_number: d.id_number || '', epf_number: d.epf_number || '', tax_number: d.tax_number || '',
        bank_name: d.bank_name || '', bank_account_number: d.bank_account_number || '', bank_account_holder: d.bank_account_holder || '',
      });
      const st: Record<string, string> = {};
      for (const k of [...STAT_EE, ...STAT_ER]) st[k] = d.statutory_defaults?.[k] != null ? String(d.statutory_defaults[k]) : '';
      setStat(st);
    });
  }, [restaurantId, userId, t]);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF(x => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setError('');
    const r = await payrollApi<{ unfinalized_past_months: string[] }>(restaurantId, `/staff/${userId}`, { method: 'PUT', body: { ...f, is_active: active, statutory_defaults: stat } });
    if (!r.ok) {
      setError(r.code === 'AMOUNT_REQUIRED' ? (f.pay_type === 'hourly' ? t('setup.needRate', 'Enter the hourly rate.') : t('setup.needSalary', 'Enter the monthly salary.')) : (r.message || t('errors.save', 'Could not save')));
      return;
    }
    onSaved(r.data.unfinalized_past_months || []);
  };

  return (
    <Modal isOpen onClose={onClose} size="medium" title={s ? t('setup.modalTitle', 'Pay — {{name}}', { name: s.name }) : t('setup.title', 'Pay setup')}
      footer={<><Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button><Button variant="primary" onClick={save} disabled={!s} data-testid="pay-setup-save">{t('actions.save', 'Save')}</Button></>}>
      {error && <ErrorBox>{error}</ErrorBox>}
      {s && (
        <>
          <Toggle style={{ paddingTop: 0 }}><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /><span>{t('setup.onPayroll', 'On payroll')}</span></Toggle>
          <Row style={{ margin: '6px 0 12px' }}>
            <div role="group" aria-label={t('setup.type', 'Pay type')} style={{ display: 'flex', gap: 6 }}>
              <Button type="button" variant={f.pay_type === 'monthly' ? 'primary' : 'secondary'} aria-pressed={f.pay_type === 'monthly'} onClick={() => setF(x => ({ ...x, pay_type: 'monthly' }))} data-testid="pay-type-monthly">{t('type.monthly', 'Monthly')}</Button>
              <Button type="button" variant={f.pay_type === 'hourly' ? 'primary' : 'secondary'} aria-pressed={f.pay_type === 'hourly'} onClick={() => setF(x => ({ ...x, pay_type: 'hourly' }))} data-testid="pay-type-hourly">{t('type.hourly', 'Hourly')}</Button>
            </div>
          </Row>
          <Grid>
            {f.pay_type === 'monthly'
              ? <Field>{t('setup.monthly', 'Monthly salary')}<TextInput inputMode="decimal" value={f.monthly_amount} onChange={set('monthly_amount')} data-testid="pay-setup-monthly" /></Field>
              : <Field>{t('setup.hourly', 'Hourly rate')}<TextInput inputMode="decimal" value={f.hourly_rate} onChange={set('hourly_rate')} data-testid="pay-setup-hourly" /></Field>}
            <Field>{t('setup.pctField', 'Sales incentive %')}<TextInput inputMode="decimal" value={f.incentive_pct} onChange={set('incentive_pct')} placeholder="0" /></Field>
            <Field>{t('setup.position', 'Position')}<TextInput value={f.position} onChange={set('position')} /></Field>
            <Field>{t('setup.opening', 'Balance carried in (minus = staff owes)')}<TextInput inputMode="decimal" value={f.opening_balance} onChange={set('opening_balance')} placeholder="0" /></Field>
          </Grid>
          <Muted style={{ marginTop: 6 }}>{f.pay_type === 'hourly' ? t('setup.hourlyHint', 'Pay = hours from clock-in/out (meal breaks off if set) × rate.') : t('setup.monthlyHint', 'Pay = monthly salary. Unpaid leave is deducted if set in the rules.')}</Muted>

          <H>{t('setup.statTitle', 'Statutory — default each month')}</H>
          <Muted style={{ marginBottom: 6 }}>{t('setup.statHint', 'Copied into each month; you can change a month’s amounts in payroll. Check rates with your accountant.')}</Muted>
          <Muted style={{ marginBottom: 4, fontWeight: 600 }}>{t('setup.statEe', 'Employee pays (taken from salary) — same amount every month')}</Muted>
          <Grid4>{STAT_EE.map(k => <Field key={k}>{t(`stat.${k}`, k.toUpperCase())}<TextInput inputMode="decimal" placeholder="0.00" value={stat[k] || ''} onChange={e => setStat(x => ({ ...x, [k]: e.target.value }))} /></Field>)}</Grid4>
          <Muted style={{ margin: '10px 0 4px', fontWeight: 600 }}>{t('setup.statEr', 'Employer pays (shown on payslip only) — same amount every month')}</Muted>
          <Grid4>{STAT_ER.map(k => <Field key={k}>{t(`stat.${k}`, k.toUpperCase())}<TextInput inputMode="decimal" placeholder="0.00" value={stat[k] || ''} onChange={e => setStat(x => ({ ...x, [k]: e.target.value }))} /></Field>)}</Grid4>

          <H>{t('setup.idTitle', 'For the payslip')}</H>
          <Grid>
            <Field>{t('slip.idNo', 'ID / Passport')}<TextInput value={f.id_number} onChange={set('id_number')} /></Field>
            <Field>{t('slip.epfNo', 'EPF No.')}<TextInput value={f.epf_number} onChange={set('epf_number')} /></Field>
            <Field>{t('slip.taxNo', 'Tax No.')}<TextInput value={f.tax_number} onChange={set('tax_number')} /></Field>
            <Field>{t('setup.bankName', 'Bank name')}<TextInput value={f.bank_name} onChange={set('bank_name')} /></Field>
            <Field>{t('setup.bankAcc', 'Account number')}<TextInput value={f.bank_account_number} onChange={set('bank_account_number')} /></Field>
            <Field>{t('setup.bankHolder', 'Account holder')}<TextInput value={f.bank_account_holder} onChange={set('bank_account_holder')} /></Field>
          </Grid>
        </>
      )}
    </Modal>
  );
};

export default PaySetupModal;
