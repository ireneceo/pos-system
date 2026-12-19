/**
 * 스탭밀 — 1인분마다 먹은 사람 고르기 (한도 끈 매장 · 2026-12-19 Irene)
 * 원문: «필수로 해. 스탭 이름 등록된 거 선택하게 해줘. 그리고 다른 사람이면 other 선택해서 입력하게 해주고.»
 *
 * - 등록된 직원(GET /api/orders/staff-meal/staff 의 staff — 한도 켠 매장과 같은 목록) 중에서 고른다.
 * - 목록에 없는 사람은 «Other» → 이름 칸에 직접 쓴다.
 * - 목록을 못 읽었으면(오프라인 등) 이름 칸만 보인다(지난 이름 추천).
 * - 비어 있는 칸이 하나라도 있으면 결제 창이 Confirm 을 잠근다(staffMealNamesComplete).
 * 한도 켠 매장은 StaffMealLimitPanel(목록에서만 고름 · Other 없음 · 설계 D5)을 쓴다.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { StandardSelect } from '../UI/SelectComponents';
import { FormLabel as Label } from '../UI/Modal';

export const OTHER_VALUE = '__other__';

/** 고를 품목(분할 결제면 체크한 품목만)의 모든 1인분에 이름이 있는가 */
export function staffMealNamesComplete(orderItems: any[], unitNames: Record<number, string[]>, idxs?: number[]): boolean {
  const list = idxs ?? orderItems.map((_, i) => i);
  if (list.length === 0) return orderItems.length === 0; // 품목 정보가 아예 없는 창은 이름 받을 곳이 없어 막지 않는다
  return list.every(idx => {
    const qty = Math.max(1, orderItems[idx]?.quantity || 1);
    return Array.from({ length: qty }).every((_, u) => (unitNames[idx]?.[u] || '').trim().length > 0);
  });
}

interface Props {
  orderItems: any[];
  /** 이름을 받을 품목 번호(분할 결제면 체크한 품목만) */
  idxs: number[];
  unitNames: Record<number, string[]>;
  setUnitNames: React.Dispatch<React.SetStateAction<Record<number, string[]>>>;
  /** «Other» 를 고른 칸 — `${idx}:${u}` */
  otherUnits: Record<string, boolean>;
  setOtherUnits: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  /** 등록 직원 이름(없으면 직접 쓰기만) */
  staffLabels: string[];
  /** 지난 스탭밀 이름(직접 쓰기 추천) */
  pastNames: string[];
}

const StaffMealNamePicker: React.FC<Props> = ({ orderItems, idxs, unitNames, setUnitNames, otherUnits, setOtherUnits, staffLabels, pastNames }) => {
  const { t } = useTranslation('pos');
  const hasList = staffLabels.length > 0;
  const complete = staffMealNamesComplete(orderItems, unitNames, idxs);

  const setName = (idx: number, u: number, qty: number, v: string) => {
    setUnitNames(prev => {
      const arr = [...(prev[idx] || [])];
      while (arr.length < qty) arr.push('');
      arr[u] = v;
      return { ...prev, [idx]: arr };
    });
  };

  const inputStyle: React.CSSProperties = {
    flex: '0 0 160px', maxWidth: '100%', padding: '8px 10px', fontSize: '13px',
    border: '1px solid #C7CED6', borderRadius: '6px', background: '#FFFFFF', color: '#0A2540'
  };

  return (
    <div>
      <Label>{t('staffMealNames.label', 'Who is eating? (required)')}</Label>
      <datalist id="staff-meal-name-options">
        {pastNames.map((n, i) => <option key={i} value={n} />)}
      </datalist>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '6px' }}>
        {idxs.map(idx => {
          const it = orderItems[idx];
          if (!it) return null;
          const qty = Math.max(1, it.quantity || 1);
          return (
            <div key={idx} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, color: '#0A2540' }}>{it.quantity} × {it.name}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', paddingLeft: '8px' }}>
                {Array.from({ length: qty }).map((_, u) => {
                  const key = `${idx}:${u}`;
                  const val = unitNames[idx]?.[u] || '';
                  const isOther = !hasList || !!otherUnits[key] || (!!val && !staffLabels.includes(val));
                  const empty = !val.trim();
                  return (
                    <div key={u} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                      {hasList && (
                        <StandardSelect
                          aria-label={`${it.name} #${u + 1}`}
                          value={isOther ? OTHER_VALUE : val}
                          style={{ flex: '0 0 180px', maxWidth: '100%', ...(empty && !isOther ? { borderColor: '#EF4444' } : {}) }}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === OTHER_VALUE) {
                              setOtherUnits(prev => ({ ...prev, [key]: true }));
                              setName(idx, u, qty, '');
                            } else {
                              setOtherUnits(prev => { const n = { ...prev }; delete n[key]; return n; });
                              setName(idx, u, qty, v);
                            }
                          }}
                        >
                          <option value="">{qty > 1 ? t('staffMealLimit.pickNth', '#{{n}} staff', { n: u + 1 }) : t('staffMealLimit.pickOne', 'Choose staff')}</option>
                          {staffLabels.map(s => <option key={s} value={s}>{s}</option>)}
                          <option value={OTHER_VALUE}>{t('staffMealNames.other', 'Other')}</option>
                        </StandardSelect>
                      )}
                      {isOther && (
                        <input
                          type="text"
                          list="staff-meal-name-options"
                          autoFocus={hasList && !!otherUnits[key] && empty}
                          aria-label={`${it.name} #${u + 1} name`}
                          placeholder={t('staffMealNames.typeName', 'Type name')}
                          value={val}
                          onChange={(e) => setName(idx, u, qty, e.target.value)}
                          style={{ ...inputStyle, ...(empty ? { borderColor: '#EF4444' } : {}) }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      {!complete && (
        <div style={{ fontSize: '13px', color: '#B91C1C', marginTop: '8px' }}>
          {t('staffMealNames.required', 'Choose a name for every serving to continue.')}
        </div>
      )}
    </div>
  );
};

export default StaffMealNamePicker;
