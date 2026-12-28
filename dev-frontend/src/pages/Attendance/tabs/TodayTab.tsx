import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/UI/Button';
import { formatTime, formatDateTime } from '../../../utils/dateFormat';
import { attendanceApi, AttendanceRecord, formatMinutes, formatSegments, Segment, StoreRef, SupportLiveRow } from '../attendanceApi';
import { DiffBadge, LateBadge, LateDecisionButton } from '../LateReasonPicker';
import { Card, CardTitle, Muted, PersonGrid, PersonCard, PersonName, Row, Spacer, Badge, Dot, ErrorBox, InfoBox } from '../attendanceStyles';
import CorrectRecordModal from '../CorrectRecordModal';
import HowBadges from '../HowBadges';

interface Props { restaurantId: string; timeZone: string; onOpenLeave: () => void; onOpenSchedule?: () => void; onOpenRecords?: () => void; }

interface Expected {
  user_id: number;
  name: string;
  segments: Segment[];
  state: 'upcoming' | 'due' | 'not_in' | 'missed' | 'working' | 'done';
  late_by: number | null;
  segment: { start: string; end: string; start_at: string } | null;
  notice: { expected_at: string | null; reason_code: string | null; reason_text: string | null } | null;
  /** 오늘 다른 매장에서 일함(근무지원) */
  place?: StoreRef | null;
  /** 유연 근무 · 오늘 근무표와 다른 매장에서 찍음(2026-12-26) */
  flex?: boolean;
  has_place_diff?: boolean;
}

interface LiveData {
  today: string;
  working: AttendanceRecord[];
  overdue: AttendanceRecord[];
  /** 오늘 이미 퇴근한 사람(한 사람 한 줄) · left_early_minutes = 예정보다 일찍 나간 분 */
  finished?: AttendanceRecord[];
  on_leave: { id: number; user_id: number; user_name: string; type: string; color: string | null; half_day: string | null }[];
  pending_leave: number;
  pending_corrections?: number;
  expected?: Expected[];
  schedule_in_use?: boolean;
  grace?: number;
  support_in?: SupportLiveRow[];
}

const TodayTab: React.FC<Props> = ({ restaurantId, timeZone, onOpenLeave, onOpenSchedule, onOpenRecords }) => {
  const { t } = useTranslation('attendance');
  const [data, setData] = useState<LiveData | null>(null);
  const [error, setError] = useState('');
  const [closing, setClosing] = useState<AttendanceRecord | null>(null);
  const [finalizedNote, setFinalizedNote] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(async () => {
    const r = await attendanceApi<LiveData>(restaurantId, '/live');
    if (r.ok) { setData(r.data); setError(''); } else setError(r.message || t('errors.load', 'Could not load'));
  }, [restaurantId, t]);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 60000);
    return () => window.clearInterval(id);
  }, [load]);

  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (!data) return <Muted>{t('common.loading', 'Loading…')}</Muted>;

  // 배지 줄 끝 «Not late» — 다른 판정·되돌리기는 Records 에서(2026-12-26)
  const notLate = (r: AttendanceRecord) => (
    <LateDecisionButton restaurantId={restaurantId} r={r} only="not_late" onError={setActionError}
      onDone={(fin) => { setActionError(''); setFinalizedNote(fin); load(); }} />
  );

  const person = (r: AttendanceRecord, warn = false) => (
    <PersonCard key={r.id} warn={warn}>
      <PersonName>{r.user_name || `#${r.user_id}`}</PersonName>
      <Muted>
        {t('today.since', 'In since {{time}}', { time: warn ? formatDateTime(r.clock_in_at, timeZone) : formatTime(r.clock_in_at, timeZone) })}
        {' · '}{formatMinutes(r.minutes)}
      </Muted>
      {r.work_restaurant_id && (
        <Muted style={{ color: '#635BFF', fontWeight: 600 }}>{t('support.atStore', 'At {{name}}', { name: r.work_restaurant_name || `#${r.work_restaurant_id}` })}</Muted>
      )}
      {r.scheduled_start_at && (
        <Muted>{t('today.shiftLine', 'Shift {{hours}}', { hours: `${formatTime(r.scheduled_start_at, timeZone)}–${r.scheduled_end_at ? formatTime(r.scheduled_end_at, timeZone) : ''}` })}</Muted>
      )}
      <Row gap={6} style={{ marginTop: 8 }}>
        <LateBadge r={r} />
        <DiffBadge r={r} timeZone={timeZone} />
        {r.needs_clock_out && <Badge tone="red">{t('records.noClockOut', 'No clock-out')}</Badge>}
        <HowBadges r={r} />
        {!warn && notLate(r)}
        {warn && <Spacer />}
        {warn && <Button size="small" variant="secondary" onClick={() => setClosing(r)}>{t('today.closeRecord', 'Close')}</Button>}
      </Row>
    </PersonCard>
  );

  const finished = data.finished || [];
  const expected = data.expected || [];
  const notIn = expected.filter(e => e.state === 'not_in' || e.state === 'missed');
  // 다른 매장 근무로 잡힌 사람·유연 근무자·이미 다른 매장에서 찍은 사람은 «늦음» 이 아니다(2026-12-26)
  const lateList = notIn.filter(e => !e.place && !e.flex && !e.has_place_diff);
  const notCounted = notIn.filter(e => (e.place || e.flex) && !e.has_place_diff);
  const later = expected.filter(e => e.state === 'upcoming' || e.state === 'due');
  const placeLine = (e: Expected) => e.place && (
    <Muted style={{ color: '#635BFF', fontWeight: 600 }}>{t('support.atStore', 'At {{name}}', { name: e.place.name || `#${e.place.id}` })}</Muted>
  );
  const supportIn = data.support_in || [];
  const supportState = (r: SupportLiveRow) => {
    if (r.state === 'working') return <Badge tone="green">{t('support.stateWorking', 'Working now')}</Badge>;
    if (r.state === 'done') return <Badge>{t('support.stateDone', 'Done')}</Badge>;
    if (r.state === 'not_in') return <Badge tone="amber">{t('today.lateBy', 'Shift {{start}} · {{min}} min late', { start: r.segments[0]?.start || '', min: r.late_by || 0 })}</Badge>;
    if (r.state === 'missed') return <Badge tone="red">{t('support.stateMissed', 'Did not clock in')}</Badge>;
    if (r.state === 'no_time') return <Badge>{t('support.hoursNotSet', 'Hours not set')}</Badge>;
    return <Badge tone="blue">{t('support.stateLater', 'Coming later')}</Badge>;
  };
  const noticeLine = (e: Expected) => e.notice && (
    <Muted style={{ color: '#4338CA' }}>
      {e.notice.expected_at
        ? t('today.arriving', 'Arriving ~{{time}}', { time: formatTime(e.notice.expected_at, timeZone) })
        : t('today.toldLate', 'Said they will be late')}
      {e.notice.reason_code ? ` · ${t(`late.reasons.${e.notice.reason_code}`, e.notice.reason_code)}` : ''}
      {e.notice.reason_text ? ` — ${e.notice.reason_text}` : ''}
    </Muted>
  );

  return (
    <>
      {actionError && <ErrorBox>{actionError}</ErrorBox>}
      {finalizedNote && <InfoBox>{t('correct.payrollFinalized', 'Saved. Payroll for this month is already finalized, so pay did not change. To change pay, reopen the month in Payroll.')}</InfoBox>}
      {(data.pending_corrections || 0) > 0 && (
        <Card style={{ background: '#F5F3FF', borderColor: '#DDD6FE' }} data-testid="today-pending-fixes">
          <Row>
            <div>{t('today.pendingFixes', '{{count}} clock fix request(s) waiting', { count: data.pending_corrections })}</div>
            <Spacer />
            {onOpenRecords && <Button size="small" variant="primary" onClick={onOpenRecords}>{t('today.review', 'Review')}</Button>}
          </Row>
        </Card>
      )}
      {data.pending_leave > 0 && (
        <Card style={{ background: '#F5F3FF', borderColor: '#DDD6FE' }}>
          <Row>
            <div>{t('today.pendingLeave', '{{count}} leave request(s) waiting for approval', { count: data.pending_leave })}</div>
            <Spacer />
            <Button size="small" variant="primary" onClick={onOpenLeave}>{t('today.review', 'Review')}</Button>
          </Row>
        </Card>
      )}

      {data.schedule_in_use === false ? (
        <Card>
          <Row>
            <Muted>{t('today.noSchedule', 'Set work hours in Schedule to see who is late or not in yet.')}</Muted>
            <Spacer />
            {onOpenSchedule && <Button size="small" variant="secondary" onClick={onOpenSchedule}>{t('today.setSchedule', 'Set work schedule')}</Button>}
          </Row>
        </Card>
      ) : lateList.length > 0 && (
        <Card style={{ borderColor: '#FCD34D' }}>
          <CardTitle>{t('today.lateTitle', 'Late or not in yet')} ({lateList.length})</CardTitle>
          <PersonGrid>
            {lateList.map(e => (
              <PersonCard key={e.user_id} warn data-testid={`today-late-${e.user_id}`}>
                <PersonName>{e.name}</PersonName>
                <Muted>
                  {e.state === 'missed'
                    ? t('today.missed', 'Did not clock in · shift {{hours}}', { hours: formatSegments(e.segments) })
                    : t('today.lateBy', 'Shift {{start}} · {{min}} min late', { start: e.segment?.start || '', min: e.late_by || 0 })}
                </Muted>
                {placeLine(e)}
                {noticeLine(e)}
              </PersonCard>
            ))}
          </PersonGrid>
        </Card>
      )}

      {notCounted.length > 0 && (
        <Card data-testid="today-not-counted">
          <CardTitle>{t('today.notCountedTitle', 'Not counted as late')} ({notCounted.length})</CardTitle>
          <PersonGrid>
            {notCounted.map(e => (
              <PersonCard key={e.user_id} data-testid={`today-not-counted-${e.user_id}`}>
                <PersonName>{e.name}</PersonName>
                <Muted>
                  {e.place ? t('support.atStore', 'At {{name}}', { name: e.place.name || `#${e.place.id}` }) : t('today.flexible', 'Flexible hours')}
                  {' · '}{t('today.shiftLine', 'Shift {{hours}}', { hours: formatSegments(e.segments) })}
                </Muted>
                {noticeLine(e)}
              </PersonCard>
            ))}
          </PersonGrid>
        </Card>
      )}

      {data.overdue.length > 0 && (
        <Card>
          <CardTitle>{t('today.overdueTitle', 'Not clocked out')}</CardTitle>
          <Muted style={{ marginBottom: 12 }}>{t('today.overdueHelp', 'These records are still open after many hours. Set the real clock-out time — the system never closes them by itself.')}</Muted>
          <PersonGrid>{data.overdue.map(r => person(r, true))}</PersonGrid>
        </Card>
      )}

      <Card>
        <CardTitle>{t('today.workingTitle', 'Working now')} ({data.working.length})</CardTitle>
        {data.working.length === 0
          ? <Muted>{t('today.nobody', 'Nobody is clocked in.')}</Muted>
          : <PersonGrid>{data.working.map(r => person(r))}</PersonGrid>}
      </Card>

      {finished.length > 0 && (
        <Card data-testid="today-finished">
          <CardTitle>{t('today.finishedTitle', 'Clocked out today')} ({finished.length})</CardTitle>
          <PersonGrid>
            {finished.map(r => (
              <PersonCard key={r.id} data-testid={`today-finished-${r.user_id}`}>
                <PersonName>{r.user_name || `#${r.user_id}`}</PersonName>
                <Muted>{formatTime(r.clock_in_at, timeZone)}–{r.clock_out_at ? formatTime(r.clock_out_at, timeZone) : ''}{' · '}{formatMinutes(r.minutes)}</Muted>
                {r.work_restaurant_id && (
                  <Muted style={{ color: '#635BFF', fontWeight: 600 }}>{t('support.atStore', 'At {{name}}', { name: r.work_restaurant_name || `#${r.work_restaurant_id}` })}</Muted>
                )}
                {r.scheduled_start_at && (
                  <Muted>{t('today.shiftLine', 'Shift {{hours}}', { hours: `${formatTime(r.scheduled_start_at, timeZone)}–${r.scheduled_end_at ? formatTime(r.scheduled_end_at, timeZone) : ''}` })}</Muted>
                )}
                <Row gap={6} style={{ marginTop: 8 }}>
                  {(r.left_early_minutes || 0) > 0 && <Badge tone="amber">{t('today.leftEarly', 'Left {{time}} early', { time: formatMinutes(r.left_early_minutes || 0) })}</Badge>}
                  {(r.stayed_late_minutes || 0) > 0 && <Badge>{t('today.stayedLate', 'Stayed {{time}} past roster end', { time: formatMinutes(r.stayed_late_minutes || 0) })}</Badge>}
                  <LateBadge r={r} />
                  <DiffBadge r={r} timeZone={timeZone} />
                  <HowBadges r={r} />
                  {notLate(r)}
                </Row>
              </PersonCard>
            ))}
          </PersonGrid>
        </Card>
      )}

      {later.length > 0 && (
        <Card>
          <CardTitle>{t('today.laterTitle', 'Coming later today')} ({later.length})</CardTitle>
          <PersonGrid>
            {later.map(e => (
              <PersonCard key={e.user_id} data-testid={`today-later-${e.user_id}`}>
                <PersonName>{e.name}</PersonName>
                <Muted>{t('today.shiftLine', 'Shift {{hours}}', { hours: formatSegments(e.segments) })}</Muted>
                {placeLine(e)}
                {noticeLine(e)}
              </PersonCard>
            ))}
          </PersonGrid>
        </Card>
      )}

      {supportIn.length > 0 && (
        <Card data-testid="today-support-in">
          <CardTitle>{t('support.todayTitle', 'Support staff today')} ({supportIn.length})</CardTitle>
          <Muted style={{ marginBottom: 12 }}>{t('support.todayHelp', 'Sent here by a linked store. Their home store manages their records.')}</Muted>
          <PersonGrid>
            {supportIn.map(r => (
              <PersonCard key={r.user_id} data-testid={`today-support-${r.user_id}`}>
                <PersonName>{r.name}</PersonName>
                <Muted>{t('support.fromStore', 'from {{name}}', { name: r.home_store?.name || '' })}</Muted>
                <Muted>
                  {r.segments.length ? t('today.shiftLine', 'Shift {{hours}}', { hours: formatSegments(r.segments) }) : t('support.hoursNotSet', 'Hours not set')}
                  {r.open ? ` · ${t('today.since', 'In since {{time}}', { time: formatTime(r.open.clock_in_at, timeZone) })}` : ''}
                </Muted>
                <Row gap={6} style={{ marginTop: 8 }}>{supportState(r)}</Row>
              </PersonCard>
            ))}
          </PersonGrid>
        </Card>
      )}

      <Card>
        <CardTitle>{t('today.onLeaveTitle', 'On leave today')} ({data.on_leave.length})</CardTitle>
        {data.on_leave.length === 0
          ? <Muted>{t('today.noLeave', 'No one is on leave today.')}</Muted>
          : (
            <PersonGrid>
              {data.on_leave.map(l => (
                <PersonCard key={l.id}>
                  <PersonName>{l.user_name}</PersonName>
                  <Muted><Dot color={l.color} />{l.type}{l.half_day ? ` (${l.half_day.toUpperCase()})` : ''}</Muted>
                </PersonCard>
              ))}
            </PersonGrid>
          )}
      </Card>

      {closing && (
        <CorrectRecordModal
          restaurantId={restaurantId}
          timeZone={timeZone}
          record={closing}
          onClose={() => setClosing(null)}
          onSaved={() => { setClosing(null); load(); }}
        />
      )}
    </>
  );
};

export default TodayTab;
