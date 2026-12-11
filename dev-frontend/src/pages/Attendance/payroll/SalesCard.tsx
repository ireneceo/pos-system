/**
 * 매출 카드 (설계 §4-1 ⑤) — Shop = 시스템 매출(매출 보고와 같은 숫자) 자동 · 고치면 «직접 입력» · 다른 채널(Grab·Online)은 손 입력.
 * 인센티브 = 매출 합 × 직원별 % — 계산은 서버.
 */
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/UI/Button';
import { Card, CardTitle, Muted, Row, Spacer, Badge, ErrorBox, Field, TextInput } from '../attendanceStyles';
import { payrollApi, MonthView, money } from './payrollApi';

interface Props { restaurantId: string; month: string; sales: MonthView['sales']; locked: boolean; currency: string; onSaved: () => void; }

const SalesCard: React.FC<Props> = ({ restaurantId, month, sales, locked, currency, onSaved }) => {
  const { t } = useTranslation('payroll');
  const shop = sales.rows.find(r => r.key === 'shop');
  const [shopManual, setShopManual] = useState(shop?.source === 'manual');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const v: Record<string, string> = {};
    for (const r of sales.rows) v[r.key] = r.amount == null ? '' : String(r.amount);
    setVals(v); setShopManual(shop?.source === 'manual'); setSaved(false);
  }, [sales, shop?.source]);

  const save = async (useSystem?: boolean) => {
    setError('');
    const body = sales.rows.map(r => (r.key === 'shop'
      ? (useSystem || !shopManual ? { key: 'shop', source: 'system' } : { key: 'shop', source: 'manual', amount: vals.shop })
      : { key: r.key, amount: vals[r.key] === '' ? null : vals[r.key] }));
    const r = await payrollApi(restaurantId, `/months/${month}/sales`, { method: 'PUT', body: { sales: body } });
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    if (useSystem) setShopManual(false);
    setSaved(true); onSaved();
  };

  return (
    <Card id="payroll-sales" data-testid="payroll-sales">
      <Row>
        <CardTitle style={{ margin: 0 }}>{t('sales.title', 'Sales for incentive')}</CardTitle>
        <Spacer />
        <strong data-testid="payroll-sales-total">{sales.total == null ? t('sales.incomplete', 'Not complete') : money(sales.total, currency)}</strong>
      </Row>
      <Muted style={{ marginTop: 4 }}>{t('sales.hint', 'Total sales × each person’s incentive %. Shop Sales comes from your POS (same as the sales report). Enter the other channels from their own reports — enter 0 if none.')}</Muted>
      {error && <ErrorBox style={{ marginTop: 10 }}>{error}</ErrorBox>}
      <Row style={{ marginTop: 12, alignItems: 'flex-end' }}>
        {sales.rows.map(r => (
          <Field key={r.key} style={{ minWidth: 150, flex: '1 1 150px' }}>
            <span>
              {r.key === 'shop' ? t('sales.shop', 'Shop Sales') : r.label}{' '}
              {r.key === 'shop' && <Badge tone={shopManual ? 'amber' : 'green'}>{shopManual ? t('sales.manual', 'Typed in') : t('sales.system', 'From POS')}</Badge>}
            </span>
            <TextInput
              inputMode="decimal" value={vals[r.key] ?? ''} disabled={locked || (r.key === 'shop' && !shopManual)}
              placeholder={r.key === 'shop' ? '' : t('sales.enter', 'Enter amount')}
              onChange={e => { setVals(v => ({ ...v, [r.key]: e.target.value })); setSaved(false); }}
              data-testid={`payroll-sales-${r.key}`}
            />
          </Field>
        ))}
      </Row>
      {!locked && (
        <Row style={{ marginTop: 12 }}>
          {!shopManual
            ? <Button size="small" variant="secondary" onClick={() => setShopManual(true)}>{t('sales.editShop', 'Change Shop Sales')}</Button>
            : <Button size="small" variant="secondary" onClick={() => save(true)}>{t('sales.useSystem', 'Use POS number ({{amount}})', { amount: money(sales.system_shop, currency) })}</Button>}
          <Spacer />
          {saved && <Muted>{t('sales.saved', 'Saved')}</Muted>}
          <Button size="small" variant="primary" onClick={() => save()} data-testid="payroll-sales-save">{t('actions.save', 'Save')}</Button>
        </Row>
      )}
    </Card>
  );
};

export default SalesCard;
