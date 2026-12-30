import React from 'react';
import { useTranslation } from 'react-i18next';
import DateField from '../../components/Common/DateField';

/**
 * «When» fields shared by the availability schedule editor and the discount / event
 * price editor: daily time window, weekdays, optional event start/end date.
 * Pulled out of ItemScheduleEditor unchanged (2026-12-15) so both editors look and behave the same.
 */
export interface ScheduleWindow {
  start_time?: string;
  end_time?: string;
  days?: number[];
  start_date?: string | null;
  end_date?: string | null;
}

export const scheduleLabelStyle: React.CSSProperties = { fontSize: '12px', fontWeight: 600, color: '#4B5563', marginBottom: '4px' };
// maxWidth/minWidth/boxSizing guarantee the field never exceeds its container —
// native <input type="time"> (12-hour "09:00 AM" + clock icon) has a wide intrinsic
// size that could otherwise spill past a narrow card on the store screen.
export const scheduleInputStyle: React.CSSProperties = { width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', display: 'block', padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: '#FFFFFF' };

interface Props {
  value: ScheduleWindow;
  onChange: (patch: Partial<ScheduleWindow>) => void;
  /** Narrow host (settings list card): stack fields vertically. */
  stacked?: boolean;
}

const ScheduleWindowFields: React.FC<Props> = ({ value: v, onChange: update, stacked }) => {
  const { t } = useTranslation();
  const dayNames = t('menu:menuManagementPage.weekdayShortList', 'Su,Mo,Tu,We,Th,Fr,Sa').split(',');
  return (
    <>
      <div style={{ display: 'flex', gap: stacked ? '10px' : '12px', flexDirection: stacked ? 'column' : 'row' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={scheduleLabelStyle}>{t('menu:menuManagementPage.availableFrom', 'Available from')}</div>
          <input type="time" value={v.start_time || ''} onChange={(e) => update({ start_time: e.target.value })} style={scheduleInputStyle} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={scheduleLabelStyle}>{t('menu:menuManagementPage.availableUntil', 'Available until')}</div>
          <input type="time" value={v.end_time || ''} onChange={(e) => update({ end_time: e.target.value })} style={scheduleInputStyle} />
        </div>
      </div>

      <div style={{ marginTop: '10px' }}>
        <div style={scheduleLabelStyle}>{t('menu:menuManagementPage.days', 'Days')}</div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[0, 1, 2, 3, 4, 5, 6].map(d => {
            const days = Array.isArray(v.days) ? v.days : [];
            const on = days.includes(d);
            return (
              <button key={d} type="button"
                onClick={() => {
                  const cur = Array.isArray(v.days) ? v.days : [];
                  const next = cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d].sort((a, b) => a - b);
                  update({ days: next });
                }}
                style={{ width: '42px', height: '36px', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 500,
                  border: on ? '1px solid #635BFF' : '1px solid #C7CED6', background: on ? '#635BFF' : '#FFFFFF', color: on ? '#FFFFFF' : '#4B5563' }}>
                {dayNames[d]}
              </button>
            );
          })}
        </div>
        {(!v.days || v.days.length === 0) && (
          <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>{t('menu:menuManagementPage.everyDay', 'Every day')}</div>
        )}
      </div>

      <div style={{ marginTop: '10px', display: 'flex', gap: stacked ? '10px' : '12px', flexDirection: stacked ? 'column' : 'row' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={scheduleLabelStyle}>{t('menu:menuManagementPage.eventStart', 'Event start (optional)')}</div>
          <DateField value={v.start_date || ''} placeholder={t('menu:menuManagementPage.noDateLimit', 'No limit')} onChange={(d) => update({ start_date: d || null })} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={scheduleLabelStyle}>{t('menu:menuManagementPage.eventEnd', 'Event end (optional)')}</div>
          <DateField value={v.end_date || ''} placeholder={t('menu:menuManagementPage.noDateLimit', 'No limit')} onChange={(d) => update({ end_date: d || null })} />
        </div>
      </div>
    </>
  );
};

export default ScheduleWindowFields;
