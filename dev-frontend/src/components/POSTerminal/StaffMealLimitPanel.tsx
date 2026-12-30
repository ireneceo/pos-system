/**
 * 스탭밀 한도(1인 1끼 / 1인 1일) — POS 결제 창 안의 직원 고르기 · 미리보기 · 차액 받기 (2026-12-11)
 * 설계: docs/STAFF_MEAL_ALLOWANCE_DESIGN.md §1-3 · §5-1
 *
 * 한도 끈 매장에서는 이 부품이 쓰이지 않는다(결제 창이 지금 화면 그대로).
 * 화면 숫자는 미리보기다 — 장부 금액은 결제 완료 순간 서버가 다시 계산한다(utils/orderPaymentLedger).
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StandardSelect } from '../UI/SelectComponents';
import { RadioGroup, RadioButton } from '../Common/Modal';
import { FormLabel as Label } from '../UI/Modal';
import { formatCurrency } from '../../utils/currency';
import { getAuthToken } from '../../utils/auth';

export interface StaffMealLimit { mode: 'none' | 'per_meal' | 'per_day'; amount: number }
export interface StaffMealInfo { limit: StaffMealLimit; staff: { id: number; label: string }[] }
export interface StaffMealQuote {
  covered: number; excess: number; total: number; unassigned: number;
  people: { key: string; name: string; share: number; used_before: number; covered: number }[];
}
export interface StaffMealTender { method: '' | 'cash' | 'card' | 'ewallet'; cash: string; cardType: string; ewalletType: string }

const authHeaders = (): Record<string, string> => {
  const tk = getAuthToken();
  return tk ? { Authorization: `Bearer ${tk}` } : {};
};

/**
 * 결제 창이 열리고 Staff Meal 을 고르면 한도·직원 목록을 읽는다.
 * 못 읽으면 failed=true — 한도 켠 매장은 결제 창이 막는 문구를 보인다(옛 자유 입력 화면으로 떨어지지 않음 · Fable gate F2).
 */
export function useStaffMealInfo(active: boolean, restaurantId?: number | string | null): { info: StaffMealInfo | null; loading: boolean; failed: boolean; retry: () => void } {
  const [info, setInfo] = useState<StaffMealInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active || !restaurantId) return;
    let alive = true;
    setLoading(true);
    setFailed(false);
    fetch(`/api/orders/staff-meal/staff?restaurant_id=${encodeURIComponent(String(restaurantId))}`, { headers: authHeaders() })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (!alive) return;
        if (j?.success && j.data) setInfo(j.data);
        else setFailed(true);
      })
      .catch(() => { if (alive) setFailed(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [active, restaurantId, tick]);
  return { info, loading, failed, retry: () => setTick(n => n + 1) };
}

/** 매장 결제 설정만으로 «한도 켬» 인지 — 서버 parseLimit 과 같은 규칙(방식 2개 중 하나 · 금액 > 0). */
export function limitOnFromSettings(paymentMethods: any): boolean {
  const lim = paymentMethods?.staffMeal?.limit;
  return !!lim && (lim.mode === 'per_meal' || lim.mode === 'per_day') && Number(lim.amount) > 0;
}

interface Props {
  info: StaffMealInfo;
  restaurantId: number | string;
  orderId?: number | null;
  total: number;
  orderItems: any[];
  unitNames: Record<number, string[]>;
  setUnitNames: React.Dispatch<React.SetStateAction<Record<number, string[]>>>;
  currency?: string;
  /** 차액을 받을 수 있는 수단(POS 에 켜진 것 중 cash/card/ewallet) */
  tenderMethods: { key: 'cash' | 'card' | 'ewallet'; label: string }[];
  tender: StaffMealTender;
  setTender: React.Dispatch<React.SetStateAction<StaffMealTender>>;
  cardOptions: { k: string; label: string }[];
  ewalletOptions: { k: string; label: string }[];
  cardTerminal: boolean;
  quote: StaffMealQuote | null;
  onQuote: (q: StaffMealQuote | null, loading: boolean) => void;
  /** 막는 이유(오프라인·분할·일부 결제) — 있으면 안내만 보인다 */
  blockedReason?: string | null;
}

const StaffMealLimitPanel: React.FC<Props> = ({
  info, restaurantId, orderId, total, orderItems, unitNames, setUnitNames, currency,
  tenderMethods, tender, setTender, cardOptions, ewalletOptions, cardTerminal, quote, onQuote, blockedReason,
}) => {
  const { t } = useTranslation('pos');
  const money = (n: number) => formatCurrency(n, currency);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  // 등록 직원 이름만 고른 것으로 본다 — 주문에 저장돼 있던 이름이 목록에 없으면(그만둔 직원·직접 쓴 이름)
  //   칸은 비어 보이는데 계산은 되는 일이 없게(2026-12-30 저장된 이름 미리 채우기).
  const pickedName = (idx: number, u: number): string => {
    const n = (unitNames[idx]?.[u] || '').trim();
    return n ? (info.staff.find(s => s.label.trim() === n)?.label || '') : '';
  };
  // 1인분마다 이름 — 다 골랐을 때만 미리보기
  const names = orderItems.map((it, idx) =>
    Array.from({ length: Math.max(1, it.quantity || 1) }, (_, u) => pickedName(idx, u).trim()));
  const allPicked = orderItems.length > 0 && names.every(arr => arr.every(n => n.length > 0));
  const namesKey = JSON.stringify(names);

  useEffect(() => {
    if (blockedReason || !allPicked) { onQuote(null, false); return; }
    const my = ++seq.current;
    onQuote(null, true);
    setErr(null);
    const items = orderItems.map((it, idx) => ({ price: Number(it.price) || 0, quantity: Math.max(1, it.quantity || 1), staff_names: names[idx] }));
    fetch('/api/orders/staff-meal/quote', {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ restaurant_id: restaurantId, order_id: orderId || undefined, total, items }),
    })
      .then(r => r.json().catch(() => null))
      .then(j => {
        if (my !== seq.current) return;
        if (j?.success && j.data) onQuote(j.data, false);
        else { onQuote(null, false); setErr(t('staffMealLimit.quoteFailed', 'Could not check the staff meal limit. Try again.')); }
      })
      .catch(() => { if (my === seq.current) { onQuote(null, false); setErr(t('staffMealLimit.quoteFailed', 'Could not check the staff meal limit. Try again.')); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namesKey, total, allPicked, blockedReason, restaurantId, orderId]);

  const limitText = info.limit.mode === 'per_day'
    ? t('staffMealLimit.perDay', 'Limit {{amount}} per person per day', { amount: money(info.limit.amount) })
    : t('staffMealLimit.perMeal', 'Limit {{amount}} per person per meal', { amount: money(info.limit.amount) });

  const excess = quote ? quote.excess : 0;
  const cashGiven = parseFloat(tender.cash) || 0;

  return (
    <div>
      <div style={{ background: '#F0F4FF', border: '1px solid #DDD9FF', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#3B30D9', marginBottom: 12 }}>
        {limitText}
      </div>

      {blockedReason ? (
        <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '12px 14px', fontSize: 13, color: '#B91C1C' }}>
          {blockedReason}
        </div>
      ) : (
        <>
          <Label>{t('staffMealLimit.pickStaff', 'Choose the staff member for each serving')}</Label>
          {info.staff.length === 0 && (
            <div style={{ fontSize: 13, color: '#B91C1C', margin: '6px 0 10px' }}>
              {t('staffMealLimit.noStaff', 'No active staff accounts. Add staff in Staff Management first.')}
            </div>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 6 }}>
            {orderItems.map((it, idx) => {
              const qty = Math.max(1, it.quantity || 1);
              return (
                <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: '#0A2540' }}>{it.quantity} × {it.name}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingLeft: 8 }}>
                    {Array.from({ length: qty }).map((_, u) => (
                      <StandardSelect
                        key={u}
                        aria-label={`${it.name} #${u + 1}`}
                        value={pickedName(idx, u)}
                        style={{ flex: '0 0 180px', maxWidth: '100%' }}
                        onChange={(e) => {
                          const v = e.target.value;
                          setUnitNames(prev => {
                            const arr = [...(prev[idx] || [])];
                            while (arr.length < qty) arr.push('');
                            arr[u] = v;
                            return { ...prev, [idx]: arr };
                          });
                        }}
                      >
                        <option value="">{qty > 1 ? t('staffMealLimit.pickNth', '#{{n}} staff', { n: u + 1 }) : t('staffMealLimit.pickOne', 'Choose staff')}</option>
                        {info.staff.map(s => <option key={s.id} value={s.label}>{s.label}</option>)}
                      </StandardSelect>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {err && <div style={{ fontSize: 13, color: '#B91C1C', marginTop: 10 }}>{err}</div>}

          {quote && (
            <div style={{ marginTop: 14, border: '1px solid #C7CED6', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#0A2540' }}>
              {quote.people.map(p => (
                <div key={p.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0' }}>
                  <span>
                    {p.name}
                    {info.limit.mode === 'per_day' && p.used_before > 0 && (
                      <span style={{ color: '#4B5563' }}> · {t('staffMealLimit.usedToday', 'used today {{amount}}', { amount: money(p.used_before) })}</span>
                    )}
                  </span>
                  <span>{money(p.share)} → {t('staffMealLimit.companyShort', 'company')} {money(p.covered)}</span>
                </div>
              ))}
              <div style={{ borderTop: '1px solid #E2E8F0', marginTop: 8, paddingTop: 8, display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                <span>{t('staffMealLimit.companyCovers', 'Company covers')}</span><span>{money(quote.covered)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: excess > 0 ? '#B91C1C' : '#0A2540', marginTop: 4 }}>
                <span>{t('staffMealLimit.staffPays', 'Staff pays')}</span><span>{money(excess)}</span>
              </div>
            </div>
          )}

          {quote && excess > 0.004 && (
            <div style={{ marginTop: 14 }}>
              <Label>{t('staffMealLimit.collectWith', 'Collect {{amount}} with', { amount: money(excess) })}</Label>
              {tenderMethods.length === 0 ? (
                <div style={{ fontSize: 13, color: '#B91C1C' }}>{t('staffMealLimit.noTender', 'Turn on Cash, Card or E-Wallet for POS to collect the difference.')}</div>
              ) : (
                <RadioGroup>
                  {tenderMethods.map(m => (
                    <RadioButton key={m.key} selected={tender.method === m.key}
                      onClick={() => setTender(prev => ({ ...prev, method: m.key, cardType: m.key === 'card' && cardOptions.length === 1 ? cardOptions[0].k : '', ewalletType: m.key === 'ewallet' && ewalletOptions.length === 1 ? ewalletOptions[0].k : '' }))}>
                      <div>{m.label}</div>
                    </RadioButton>
                  ))}
                </RadioGroup>
              )}
              {tender.method === 'cash' && (
                <div style={{ marginTop: 10 }}>
                  <Label>{t('staffMealLimit.cashReceived', 'Cash received')}</Label>
                  <input
                    type="text" inputMode="decimal"
                    value={tender.cash}
                    onChange={(e) => setTender(prev => ({ ...prev, cash: e.target.value.replace(/[^0-9.]/g, '') }))}
                    style={{ width: '100%', padding: '10px 12px', fontSize: 16, border: '1px solid #C7CED6', borderRadius: 8, boxSizing: 'border-box' }}
                  />
                  {cashGiven >= excess && (
                    <div style={{ fontSize: 13, marginTop: 6, color: '#0A2540' }}>
                      {t('staffMealLimit.change', 'Change')}: <strong>{money(Math.max(0, cashGiven - excess))}</strong>
                    </div>
                  )}
                </div>
              )}
              {tender.method === 'card' && (cardTerminal ? (
                <div style={{ fontSize: 13, marginTop: 8, color: '#4B5563' }}>{t('staffMealLimit.terminalAmount', 'The card terminal will charge {{amount}}.', { amount: money(excess) })}</div>
              ) : cardOptions.length > 1 && (
                <div style={{ marginTop: 10 }}>
                  <StandardSelect value={tender.cardType} onChange={(e) => setTender(prev => ({ ...prev, cardType: e.target.value }))}>
                    <option value="">{t('staffMealLimit.cardType', 'Card type')}</option>
                    {cardOptions.map(o => <option key={o.k} value={o.k}>{o.label}</option>)}
                  </StandardSelect>
                </div>
              ))}
              {tender.method === 'ewallet' && ewalletOptions.length > 1 && (
                <div style={{ marginTop: 10 }}>
                  <StandardSelect value={tender.ewalletType} onChange={(e) => setTender(prev => ({ ...prev, ewalletType: e.target.value }))}>
                    <option value="">{t('staffMealLimit.ewalletType', 'E-wallet')}</option>
                    {ewalletOptions.map(o => <option key={o.k} value={o.k}>{o.label}</option>)}
                  </StandardSelect>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default StaffMealLimitPanel;
