import React from 'react';
import { useTranslation } from 'react-i18next';
import type { ScheduleApplyTo } from '../../utils/availabilitySchedule';

/**
 * «Applies to» picker for a menu time schedule — mobile menu & kiosk / POS / both.
 * Used by the item schedule editor and the category schedule cards (Settings).
 * Absent value = 'mobile' (schedules saved before 2026-12-14 stay mobile-only).
 */
interface Props {
  value?: ScheduleApplyTo | null;
  onChange: (v: ScheduleApplyTo) => void;
  labelStyle: React.CSSProperties;
  inputStyle: React.CSSProperties;
}

const ScheduleChannelSelect: React.FC<Props> = ({ value, onChange, labelStyle, inputStyle }) => {
  const { t } = useTranslation();
  const v: ScheduleApplyTo = value === 'pos' || value === 'both' ? value : 'mobile';
  return (
    <div>
      <div style={labelStyle}>{t('menu:menuManagementPage.scheduleApplyTo', 'Applies to')}</div>
      <select value={v} onChange={(e) => onChange(e.target.value as ScheduleApplyTo)} style={inputStyle}>
        <option value="mobile">{t('menu:menuManagementPage.scheduleApplyMobile', 'Mobile menu & kiosk')}</option>
        <option value="pos">{t('menu:menuManagementPage.scheduleApplyPos', 'POS')}</option>
        <option value="both">{t('menu:menuManagementPage.scheduleApplyBoth', 'Mobile menu, kiosk & POS')}</option>
      </select>
    </div>
  );
};

export default ScheduleChannelSelect;
