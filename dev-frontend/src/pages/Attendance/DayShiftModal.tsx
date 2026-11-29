/**
 * 근무표 칸 클릭 — «이 날만» 바꾸기(근무표 설계 §4-1). 그 날 하루만 근무 시간 / 쉬는 날.
 * «Back to weekly hours» = 그 날의 바꾸기를 지워 주간 기본으로. «Change every …» = 주간 창으로.
 * 근무지원(2026-11-29 · .claude/fable-design-20261129-attendance-support.md §4): Work location(지원 매장이 있을 때만) ·
 * Repeat until(근무지를 골랐을 때만 · 최대 31일 · 쉬는 요일 건너뜀) · 지원 날은 시간 비워도 저장.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import DateField from '../../components/Common/DateField';
import { attendanceApi, ScheduleDay, ScheduleStaff, Segment, ShiftPreset, StoreRef, WEEKDAY_KEYS, weekdayOf, dayLabel, addDays } from './attendanceApi';
import { ErrorBox, Field, InfoBox, Muted, Select, TextInput, Toggle } from './attendanceStyles';
import { SegmentsEditor, filledSegments, hasHalfFilled } from './WeeklyHoursModal';

interface Props {
  restaurantId: string;
  staff: ScheduleStaff;
  day: ScheduleDay;
  onClose: () => void;
  onSaved: () => void;
  onOpenWeekly: () => void;
  /** 직원을 보낼 수 있는 매장(같은 브랜드·같은 오너) — 비어 있으면 근무지 칸을 그리지 않는다 */
  supportStores?: StoreRef[];
  /** 매장 근무 이름(보드) — 있으면 시간 칸 위에 이름 단추 */
  presets?: ShiftPreset[];
}


const DayShiftModal: React.FC<Props> = ({ restaurantId, staff, day, onClose, onSaved, onOpenWeekly, supportStores = [], presets = [] }) => {
  const { t } = useTranslation('attendance');
  const baseKind = day.kind === 'leave' ? day.base_kind : day.kind;
  const [off, setOff] = useState(baseKind === 'rest' || baseKind === 'holiday');
  const [segs, setSegs] = useState<Segment[]>((day.kind === 'leave' ? [] : day.segments).map(s => (s.shift ? { start: s.start, end: s.end, shift: s.shift } : { start: s.start, end: s.end })));
  const [note, setNote] = useState(day.override?.note || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState<string>(day.place?.id ? String(day.place.id) : '');
  const [until, setUntil] = useState('');
  const wd = WEEKDAY_KEYS[weekdayOf(day.date)];
  const canSupport = supportStores.length > 0 || !!day.place;

  const save = async () => {
    setError('');
    const f = filledSegments(segs);
    const support = !off && !!place;
    // 지원 날은 시간을 비워도 된다(근무·시간 미정) — 반만 채운 칸은 여전히 막는다
    if (!off && (hasHalfFilled(segs) || (!f.length && !support))) { setError(t('schedule.errDayHours', 'Enter the start and end time, or choose Rest day.')); return; }
    if (support && until && (until < day.date || until > addDays(day.date, 30))) { setError(t('support.errUntil', 'Repeat until must be within 31 days of this date.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, '/schedule/overrides', {
      method: 'PUT', body: {
        user_id: staff.user_id, date: day.date, is_off: off, segments: off ? undefined : f, note: note || null,
        work_restaurant_id: support ? Number(place) : null,
        ...(support && until && until > day.date ? { to: until } : {}),
      },
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.code === 'NOT_SUPPORT_STORE'
        ? t('support.errNotLinked', 'That store is not linked to this store (same brand or same owner).')
        : (r.message || t('errors.save', 'Could not save')));
      return;
    }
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
        {!off && <div style={{ paddingLeft: 26 }}><SegmentsEditor value={segs} onChange={setSegs} testId="day" presets={presets} /></div>}
        <Toggle><input type="radio" checked={off} onChange={() => setOff(true)} data-testid="day-off" />{t('schedule.restDay', 'Rest day')}</Toggle>
        {canSupport && !off && (
          <Field>
            {t('support.workLocation', 'Work location')}
            <Select value={place} onChange={e => setPlace(e.target.value)} data-testid="day-place">
              <option value="">{t('support.thisStore', 'This store')}</option>
              {day.place && !supportStores.some(s => s.id === day.place!.id) && (
                <option value={String(day.place.id)}>{day.place.name || `#${day.place.id}`}</option>
              )}
              {supportStores.map(s => <option key={s.id} value={String(s.id)}>{s.name || `#${s.id}`}</option>)}
            </Select>
          </Field>
        )}
        {canSupport && !off && !!place && (
          <>
            <Muted>{t('support.hoursOptional', 'Hours are optional on a support day — leave them empty if not decided yet.')}</Muted>
            <Field>
              {t('support.repeatUntil', 'Repeat until (optional)')}
              <DateField value={until} min={day.date} max={addDays(day.date, 30)} onChange={v => setUntil(v)} />
            </Field>
            {until && until > day.date && <Muted>{t('support.repeatInfo', 'Saves the same day for each date up to {{date}}. Weekly rest days are skipped.', { date: until })}</Muted>}
          </>
        )}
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
