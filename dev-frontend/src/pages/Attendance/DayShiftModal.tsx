/**
 * 근무표 칸 클릭 — «이 날만» 바꾸기(근무표 설계 §4-1). 그 날 하루만 근무 시간 / 쉬는 날.
 * «Back to weekly hours» = 그 날의 바꾸기를 지워 주간 기본으로. «Change every …» = 주간 창으로.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { attendanceApi, ScheduleDay, ScheduleStaff, Segment, WEEKDAY_KEYS, weekdayOf, dayLabel } from './attendanceApi';
import { ErrorBox, Field, InfoBox, Muted, TextInput, Toggle } from './attendanceStyles';
import { SegmentsEditor, filledSegments, hasHalfFilled } from './WeeklyHoursModal';

interface Props {
  restaurantId: string;
  staff: ScheduleStaff;
  day: ScheduleDay;
  onClose: () => void;
  onSaved: () => void;
  onOpenWeekly: () => void;
}


const DayShiftModal: React.FC<Props> = ({ restaurantId, staff, day, onClose, onSaved, onOpenWeekly }) => {
  const { t } = useTranslation('attendance');
  const baseKind = day.kind === 'leave' ? day.base_kind : day.kind;
  const [off, setOff] = useState(baseKind === 'rest' || baseKind === 'holiday');
  const [segs, setSegs] = useState<Segment[]>((day.kind === 'leave' ? [] : day.segments).map(s => ({ start: s.start, end: s.end })));
  const [note, setNote] = useState(day.override?.note || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const wd = WEEKDAY_KEYS[weekdayOf(day.date)];

  const save = async () => {
    setError('');
    const f = filledSegments(segs);
    if (!off && (!f.length || hasHalfFilled(segs))) { setError(t('schedule.errDayHours', 'Enter the start and end time, or choose Rest day.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, '/schedule/overrides', {
      method: 'PUT', body: { user_id: staff.user_id, date: day.date, is_off: off, segments: off ? undefined : f, note: note || null },
    });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onSaved();
  };

  const reset = async () => {
    if (!day.override) return;
    setBusy(true);
    const r = await attendanceApi(restaurantId, `/schedule/overrides/${day.override.id}`, { method: 'DELETE' });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${staff.name} · ${dayLabel(t, day.date)}`}
      size="small"
      footer={
        <>
          {day.override && <Button variant="secondary" onClick={reset} disabled={busy} data-testid="day-reset">{t('schedule.backToWeekly', 'Back to weekly hours')}</Button>}
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={busy} data-testid="day-save">{t('actions.save', 'Save')}</Button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      {day.kind === 'leave' && <InfoBox>{t('schedule.onLeaveInfo', 'On approved leave this day — the leave is shown first.')}</InfoBox>}
      {day.holiday && <InfoBox>{t('schedule.holidayInfo', 'Store holiday: {{name}}. Add working hours only if this person works that day.', { name: day.holiday.name })}</InfoBox>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Toggle><input type="radio" checked={!off} onChange={() => setOff(false)} data-testid="day-working" />{t('schedule.working', 'Working')}</Toggle>
        {!off && <div style={{ paddingLeft: 26 }}><SegmentsEditor value={segs} onChange={setSegs} testId="day" /></div>}
        <Toggle><input type="radio" checked={off} onChange={() => setOff(true)} data-testid="day-off" />{t('schedule.restDay', 'Rest day')}</Toggle>
        <Field>
          {t('schedule.note', 'Note (optional)')}
          <TextInput value={note} onChange={e => setNote(e.target.value)} maxLength={200} />
        </Field>
        <Muted>{t('schedule.justThisDay', 'This changes only this date. Other weeks stay the same.')}</Muted>
        <div>
          <Button size="small" variant="outline" type="button" onClick={onOpenWeekly}>
            {t('schedule.changeEvery', 'Change every {{day}} instead', { day: t(`weekdayLong.${wd}`, wd) })}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default DayShiftModal;
