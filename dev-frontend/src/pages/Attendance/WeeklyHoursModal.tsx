/**
 * «Weekly hours» — 직원 한 명의 요일별 기본 근무(근무표 설계 §4-1).
 * 요일마다 Work / Rest, 시간 1–2구간(«+ Split shift»). 시간 칸이 비면 «근무 · 시간 미정»(지각 판정 안 함).
 * 쉬는 날은 서버의 rest_days 한 곳에만 저장된다(설정 탭의 쉬는 요일과 같은 값).
 * 주간 근무지(2026-12-19 · .claude/fable-design-20261219-ioi-roster-load.md §3 수정 B): 요일마다 Work location
 * (지원 매장이 있거나 이미 값이 있을 때만 보임 · «이 날만» 창의 칸·번역 키 재사용). 매주 그 요일은 그 매장에서 일함.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { attendanceApi, ScheduleStaff, Segment, ShiftPreset, StoreRef, WEEKDAY_KEYS } from './attendanceApi';
import { ErrorBox, Muted, Row, Select, TextInput, Toggle } from './attendanceStyles';

/**
 * 시간 구간 1–2개 입력 줄 — 주간 창·«이 날만» 창 공용.
 * presets(매장 근무 이름)가 있으면 구간마다 위에 이름 단추 줄 — 누르면 시간 채움 + 이름 붙임 · 고른 것을 다시 누르면 이름만 뗌
 * (근무표 보드 2026-11-29 · fable-design-20261129-roster-board §4-5). 시간을 손으로 바꿔도 이름은 남는다.
 */
export const SegmentsEditor: React.FC<{ value: Segment[]; onChange: (v: Segment[]) => void; testId?: string; presets?: ShiftPreset[] }> = ({ value, onChange, testId, presets = [] }) => {
  const { t } = useTranslation('attendance');
  const segs = value.length ? value : [{ start: '', end: '' }];
  const set = (i: number, k: 'start' | 'end', v: string) => onChange(segs.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const pick = (i: number, p: ShiftPreset) => onChange(segs.map((s, j) => {
    if (j !== i) return s;
    if (s.shift === p.id) { const { shift: _drop, ...rest } = s; return rest; }
    return { start: p.start, end: p.end, shift: p.id };
  }));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {segs.map((s, i) => (
        <React.Fragment key={i}>
        {presets.length > 0 && (
          <Row gap={6} data-testid={testId ? `${testId}-presets-${i}` : undefined}>
            {presets.map(p => (
              <Button key={p.id} size="small" type="button" variant={s.shift === p.id ? 'primary' : 'outline'} onClick={() => pick(i, p)}
                title={`${p.start}–${p.end}`} data-testid={testId ? `${testId}-preset-${i}-${p.label}` : undefined}>
                {p.label}
              </Button>
            ))}
          </Row>
        )}
        <Row gap={6} style={{ flexWrap: "nowrap" }}>
          <TextInput type="time" step={300} value={s.start} onChange={e => set(i, 'start', e.target.value)} style={{ width: 118 }} aria-label={t('schedule.start', 'Start')} data-testid={testId ? `${testId}-start-${i}` : undefined} />
          <span>–</span>
          <TextInput type="time" step={300} value={s.end} onChange={e => set(i, 'end', e.target.value)} style={{ width: 118 }} aria-label={t('schedule.end', 'End')} data-testid={testId ? `${testId}-end-${i}` : undefined} />
          {i === 1 && (
            <Button size="small" variant="outline" type="button" onClick={() => onChange([segs[0]])} title={t('schedule.removeSplit', 'Remove second block')}>✕</Button>
          )}
        </Row>
        </React.Fragment>
      ))}
      {segs.length === 1 && (
        <div>
          <Button size="small" variant="outline" type="button" onClick={() => onChange([segs[0], { start: '', end: '' }])}>{t('schedule.addSplit', '+ Split shift')}</Button>
        </div>
      )}
    </div>
  );
};

/** 빈 칸 없는 구간만 — 하나도 없으면 «시간 미정» */
export const filledSegments = (segs: Segment[]) => segs.filter(s => s.start && s.end).map(s => (s.shift ? { start: s.start, end: s.end, shift: s.shift } : { start: s.start, end: s.end }));
export const hasHalfFilled = (segs: Segment[]) => segs.some(s => (!!s.start) !== (!!s.end));

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // 월 → 일

interface DayDraft { rest: boolean; segs: Segment[]; place: string; }

interface Props {
  restaurantId: string;
  staff: ScheduleStaff;
  onClose: () => void;
  onSaved: () => void;
  presets?: ShiftPreset[];
  /** 직원을 보낼 수 있는 매장(같은 브랜드·같은 오너) — 비어 있고 저장된 근무지도 없으면 근무지 칸을 그리지 않는다 */
  supportStores?: StoreRef[];
}

const WeeklyHoursModal: React.FC<Props> = ({ restaurantId, staff, onClose, onSaved, presets = [], supportStores = [] }) => {
  const { t } = useTranslation('attendance');
  const [days, setDays] = useState<Record<number, DayDraft>>(() => Object.fromEntries(
    [0, 1, 2, 3, 4, 5, 6].map(d => [d, {
      rest: staff.rest_days.includes(d),
      segs: (staff.shift_times[String(d)] || []).map(s => (s.shift ? { start: s.start, end: s.end, shift: s.shift } : { start: s.start, end: s.end })),
      place: staff.shift_places?.[String(d)] ? String(staff.shift_places[String(d)]) : '',
    }])
  ));
  // 저장된 근무지인데 지금 지원 매장 목록에 없는 것(연결이 끊겼거나 목록을 못 읽음) — 이름은 그 주 칸에서
  const savedPlaces = Object.values(staff.shift_places || {}).map(Number).filter((id, i, a) => a.indexOf(id) === i && !supportStores.some(s => s.id === id));
  const placeName = (id: number) => staff.days.find(x => x.place?.id === id)?.place?.name || `#${id}`;
  const canPlace = supportStores.length > 0 || savedPlaces.length > 0;
  const [flex, setFlex] = useState(!!staff.flex_hours); // 유연 근무(2026-12-26) — 지각 판정만 끔
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setDay = (d: number, v: Partial<DayDraft>) => setDays(x => ({ ...x, [d]: { ...x[d], ...v } }));
  const copyMonday = () => setDays(x => {
    const out = { ...x };
    for (const d of ORDER) if (d !== 1 && !out[d].rest) out[d] = { ...out[d], segs: x[1].segs.map(s => ({ ...s })) };
    return out;
  });

  const save = async () => {
    setError('');
    if (ORDER.every(d => days[d].rest)) { setError(t('schedule.errAllRest', 'At least one working day is needed.')); return; }
    if (ORDER.some(d => !days[d].rest && hasHalfFilled(days[d].segs))) { setError(t('schedule.errHalf', 'Fill in both start and end, or leave both empty.')); return; }
    const body: Record<string, unknown> = {};
    for (const d of ORDER) {
      const f = filledSegments(days[d].segs);
      const place = days[d].place ? { place: Number(days[d].place) } : {};
      body[String(d)] = days[d].rest ? { off: true } : f.length ? { segments: f, ...place } : days[d].place ? place : null;
    }
    setBusy(true);
    const r = await attendanceApi(restaurantId, `/schedule/weekly/${staff.user_id}`, { method: 'PUT', body: { days: body, flex_hours: flex } });
    setBusy(false);
    if (!r.ok) {
      setError(r.code === 'NOT_SUPPORT_STORE' ? t('support.errNotLinked', 'That store is not linked to this store (same brand or same owner).') : (r.message || t('errors.save', 'Could not save')));
      return;
    }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('schedule.weeklyTitle', '{{name}} · Weekly hours', { name: staff.name })}
      size="medium"
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={busy} data-testid="weekly-save">{t('actions.save', 'Save')}</Button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <Row style={{ marginBottom: 12 }}>
        <Button size="small" variant="secondary" type="button" onClick={copyMonday}>{t('schedule.copyMonday', 'Copy Monday to all working days')}</Button>
      </Row>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {ORDER.map(d => (
          <div key={d} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid #F3F4F6' }}>
            <div style={{ width: 48, fontWeight: 600, color: '#0A2540', paddingTop: 8 }}>{t(`weekday.${WEEKDAY_KEYS[d]}`, WEEKDAY_KEYS[d])}</div>
            <Row gap={4} style={{ flexWrap: "nowrap" }}>
              <Button size="small" type="button" variant={days[d].rest ? 'outline' : 'primary'} onClick={() => setDay(d, { rest: false })} data-testid={`weekly-work-${d}`}>{t('schedule.work', 'Work')}</Button>
              <Button size="small" type="button" variant={days[d].rest ? 'primary' : 'outline'} onClick={() => setDay(d, { rest: true })} data-testid={`weekly-rest-${d}`}>{t('schedule.rest', 'Rest')}</Button>
            </Row>
            <div style={{ flex: 1, minWidth: 220 }}>
              {days[d].rest
                ? <Muted style={{ paddingTop: 8 }}>{t('schedule.restDay', 'Rest day')}</Muted>
                : <SegmentsEditor value={days[d].segs} onChange={v => setDay(d, { segs: v })} testId={`weekly-${d}`} presets={presets} />}
              {!days[d].rest && canPlace && (
                <Row gap={6} style={{ marginTop: 6, flexWrap: 'nowrap' }}>
                  <Muted>{t('support.workLocation', 'Work location')}</Muted>
                  <Select value={days[d].place} onChange={e => setDay(d, { place: e.target.value })} data-testid={`weekly-place-${d}`} aria-label={t('support.workLocation', 'Work location')}>
                    <option value="">{t('support.thisStore', 'This store')}</option>
                    {savedPlaces.map(id => <option key={id} value={String(id)}>{placeName(id)}</option>)}
                    {supportStores.map(s => <option key={s.id} value={String(s.id)}>{s.name || `#${s.id}`}</option>)}
                  </Select>
                </Row>
              )}
            </div>
          </div>
        ))}
      </div>
      <Muted style={{ marginTop: 12 }}>{t('schedule.weeklyHelp', 'Rest days are not counted as leave. Leave the times empty if the hours are not fixed — lateness is then not tracked that day.')}</Muted>
      <Toggle style={{ marginTop: 12 }}>
        <input type="checkbox" checked={flex} onChange={e => setFlex(e.target.checked)} data-testid="weekly-flex" />
        <span>
          {t('schedule.flex', "Flexible hours — don't mark this person late")}
          <Muted as="span" style={{ display: 'block', fontWeight: 400 }}>{t('schedule.flexHelp', 'Clock-in times are still recorded. Pay is unchanged.')}</Muted>
        </span>
      </Toggle>
    </Modal>
  );
};

export default WeeklyHoursModal;
