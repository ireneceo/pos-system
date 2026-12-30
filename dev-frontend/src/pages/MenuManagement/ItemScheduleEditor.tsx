import React from 'react';
import { useTranslation } from 'react-i18next';
import ScheduleChannelSelect from './ScheduleChannelSelect';
import ScheduleWindowFields, { scheduleLabelStyle as labelStyle, scheduleInputStyle as inputStyle } from './ScheduleWindowFields';

/**
 * Per-menu-item availability schedule (events). Mirrors the category schedule
 * shape and is evaluated by the backend's utils/availabilitySchedule, combined
 * (AND) with the category schedule. null = always available.
 */
export interface ItemSchedule {
  start_time?: string;
  end_time?: string;
  days?: number[];               // JS getDay() 0=Sun; empty = every day
  start_date?: string | null;
  end_date?: string | null;
  display?: 'hide' | 'disable';  // how to show when off-schedule (mobile only)
  apply_to?: 'mobile' | 'pos' | 'both';  // where it applies; absent = 'mobile' (2026-12-14)
}

interface Props {
  value?: ItemSchedule | null;
  onChange: (v: ItemSchedule | null) => void;
  /**
   * List/embedded mode (e.g. Settings > Item Time Restrictions): always render the
   * schedule fields with no enable checkbox. The host provides its own add/remove,
   * so `value` is expected to be a schedule object (never null) here.
   */
  hideToggle?: boolean;
}

const ItemScheduleEditor: React.FC<Props> = ({ value, onChange, hideToggle }) => {
  const { t } = useTranslation();
  const enabled = hideToggle ? true : !!value;
  const v: ItemSchedule = value || {};
  const update = (patch: Partial<ItemSchedule>) => onChange({ ...v, ...patch });

  const panel = (
        <div style={{ marginTop: hideToggle ? 0 : '10px', padding: '12px', background: '#F9FAFB', borderRadius: '8px', border: '1px solid #C7CED6' }}>
          <ScheduleWindowFields value={v} onChange={update} stacked={hideToggle} />

          <div style={{ marginTop: '10px' }}>
            <ScheduleChannelSelect value={v.apply_to} onChange={(a) => update({ apply_to: a })} labelStyle={labelStyle} inputStyle={inputStyle} />
          </div>

          {v.apply_to !== 'pos' && (
          <div style={{ marginTop: '10px' }}>
            <div style={labelStyle}>{t('menu:menuManagementPage.whenOffSchedule', 'When off-schedule')}</div>
            <select value={v.display || 'hide'} onChange={(e) => update({ display: e.target.value as 'hide' | 'disable' })} style={inputStyle}>
              <option value="hide">{t('menu:menuManagementPage.offScheduleHide', 'Hide from menu')}</option>
              <option value="disable">{t('menu:menuManagementPage.offScheduleDisable', 'Show as unavailable')}</option>
            </select>
          </div>
          )}
          {(v.apply_to === 'pos' || v.apply_to === 'both') && (
            <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '6px' }}>
              {t('menu:menuManagementPage.schedulePosAlwaysGrey', 'On POS, off-schedule items are always shown greyed out and cannot be added.')}
            </div>
          )}
        </div>
  );

  if (hideToggle) return panel;

  return (
    <div>
      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
        <input type="checkbox" checked={enabled}
          onChange={(e) => onChange(e.target.checked ? { start_time: '09:00', end_time: '22:00', days: [], display: 'hide', apply_to: 'mobile' } : null)} />
        <span style={{ fontSize: '14px', color: '#0A2540', fontWeight: 500 }}>{t('menu:menuManagementPage.scheduleAvailability', 'Schedule availability (for events)')}</span>
      </label>
      {enabled && panel}
    </div>
  );
};

export default ItemScheduleEditor;
