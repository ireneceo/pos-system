/**
 * 지각 사유 고르기 — My Attendance · Time Clock · «늦어요» 창 공용(근무표 설계 §4-2·4-3).
 * 키보드 없이 한 번 탭으로 고른다. large = 공용 태블릿(높이 56px 이상).
 */
import React, { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { formatTime } from '../../utils/dateFormat';
import { attendanceApi, isPlanDiff, LATE_REASONS, LateReason, AttendanceRecord } from './attendanceApi';
import { Badge, InfoBox } from './attendanceStyles';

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

/** «근무표와 다름» 배지 — 지각이 아니라 다르게 일했다는 표시(2026-12-26 · fable-design-20261226-attendance-mismatch §4). 풀이는 title 로 */
export const DiffBadge: React.FC<{ r: AttendanceRecord; timeZone: string }> = ({ r, timeZone }) => {
  const { t } = useTranslation('attendance');
  const home = t('diff.homeStore', 'home store');
  const time = (v?: string | null) => (v ? formatTime(v, timeZone) : '');
  const tip = () => {
    switch (r.plan_diff) {
      case 'place': return t('diff.tipPlace', 'Roster: {{planned}} · worked at {{actual}}', {
        planned: r.planned_restaurant_id ? (r.planned_restaurant_name || `#${r.planned_restaurant_id}`) : home,
        actual: r.work_restaurant_id ? (r.work_restaurant_name || `#${r.work_restaurant_id}`) : home,
      });
      case 'time': return t('diff.tipTime', 'Roster {{start}}–{{end}} · clocked in {{time}}', { start: time(r.scheduled_start_at), end: time(r.scheduled_end_at), time: time(r.clock_in_at) });
      case 'rest': return t('diff.tipRest', 'Worked on a day off');
      case 'holiday': return t('diff.tipHoliday', 'Worked on a store holiday');
      default: return t('diff.tipLeave', 'Worked on an approved leave day');
    }
  };
  return (
    <>
      {isPlanDiff(r.plan_diff) && <Badge tone="blue" title={tip()} data-testid={`diff-badge-${r.id}`}>{t('diff.badge', 'Differs from roster')}</Badge>}
      {r.late_decided === 'not_late' && <Badge>{t('diff.markedNotLate', 'Marked not late')}</Badge>}
    </>
  );
};

/** 직원 화면 한 줄 — 지금 찍으면 근무표와 다름(지각 사유를 묻지 않는다). large = 공용 태블릿 */
export const DiffNowNote: React.FC<{ kind?: string | null; large?: boolean }> = ({ kind, large }) => {
  const { t } = useTranslation('attendance');
  if (!isPlanDiff(kind)) return null;
  return (
    <InfoBox style={{ margin: '14px auto 0', maxWidth: 560, textAlign: 'center', fontSize: large ? 16 : 14 }} data-testid="diff-now">
      {t('diff.nowNote', "Different from today's roster — your manager will see this.")}
    </InfoBox>
  );
};

type Decision = 'not_late' | 'late' | 'auto';
/** 이 기록에 보일 지각 판정 단추 하나 — 판정 있음 = 되돌리기 · 지각 = Not late · 시간이 크게 다름 = Count as late */
const decisionFor = (r: AttendanceRecord): Decision | null => {
  if (r.late_decided) return 'auto';
  if ((r.late_minutes || 0) > 0) return 'not_late';
  return r.plan_diff === 'time' ? 'late' : null;
};

/** 관리자 지각 판정 단추 — 누르면 바로 반영(되돌릴 수 있어 확인 창 없음). only 를 주면 그 판정일 때만 보인다 */
export const LateDecisionButton: React.FC<{
  restaurantId: string; r: AttendanceRecord; only?: Decision;
  onDone: (payrollFinalized: boolean) => void; onError: (message: string) => void;
}> = ({ restaurantId, r, only, onDone, onError }) => {
  const { t } = useTranslation('attendance');
  const [busy, setBusy] = useState(false);
  const decision = decisionFor(r);
  if (!decision || (only && only !== decision)) return null;
  const press = async () => {
    setBusy(true);
    const res = await attendanceApi<{ payroll_finalized?: boolean }>(restaurantId, `/records/${r.id}/late-decision`, { method: 'POST', body: { decision } });
    setBusy(false);
    if (res.ok) onDone(!!res.data?.payroll_finalized);
    else onError(res.code === 'ON_TIME' ? t('diff.errOnTime', 'This clock-in is not after the roster start.') : t('errors.save', 'Could not save'));
  };
  const label = decision === 'auto' ? t('diff.undo', 'Undo') : decision === 'late' ? t('diff.countLate', 'Count as late') : t('diff.notLate', 'Not late');
  return <Button size="small" variant="outline" type="button" disabled={busy} onClick={press} data-testid={`late-decision-${r.id}`}>{label}</Button>;
};

export default LateReasonPicker;
