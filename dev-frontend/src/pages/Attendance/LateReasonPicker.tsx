/**
 * 지각 사유 고르기 — My Attendance · Time Clock · «늦어요» 창 공용(근무표 설계 §4-2·4-3).
 * 키보드 없이 한 번 탭으로 고른다. large = 공용 태블릿(높이 56px 이상).
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { LATE_REASONS, LateReason, AttendanceRecord } from './attendanceApi';
import { Badge } from './attendanceStyles';

const Wrap = styled.div<{ $large?: boolean }>`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(${p => (p.$large ? 140 : 110)}px, 1fr));
  gap: 8px;
`;


interface Props {
  value: string | null;
  onChange: (code: LateReason) => void;
  large?: boolean;
}

const LateReasonPicker: React.FC<Props> = ({ value, onChange, large }) => {
  const { t } = useTranslation('attendance');
  return (
    <Wrap $large={large} role="radiogroup" aria-label={t('late.reasonLabel', 'Reason')}>
      {LATE_REASONS.map(code => (
        // 공용 Button 그대로(고른 것 = primary, 나머지 = outline) — 크기만 style 로(로컬 styled 버튼 신설 금지)
        <Button
          key={code} type="button" role="radio" aria-checked={value === code}
          variant={value === code ? 'primary' : 'outline'} onClick={() => onChange(code)}
          style={{ width: '100%', minHeight: large ? 56 : 40, fontSize: large ? 17 : 14 }}
          data-testid={`late-reason-${code}`}
        >
          {t(`late.reasons.${code}`, code)}
        </Button>
      ))}
    </Wrap>
  );
};

/** 지각 배지 — 사유는 title 로(근무표 설계 §4-1 Records) */
export const LateBadge: React.FC<{ r: AttendanceRecord }> = ({ r }) => {
  const { t } = useTranslation('attendance');
  if (!(r.late_minutes && r.late_minutes > 0)) return null;
  const reason = r.late_reason_code ? t(`late.reasons.${r.late_reason_code}`, r.late_reason_code) : t('late.noReason', 'No reason given');
  return (
    <Badge tone="amber" title={r.late_reason_text ? `${reason} — ${r.late_reason_text}` : reason}>
      {t('late.badgeShort', 'Late {{min}}m', { min: r.late_minutes })}
    </Badge>
  );
};

export default LateReasonPicker;
