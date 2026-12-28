/**
 * Time Clock «Forgot to clock?» — 직원이 태블릿에서 직접 시각 + 사유를 골라 관리자에게 승인 요청(글 입력 없음).
 * 설계 .claude/fable-design-20261228-clock-missed.md §3-2. 말한 시각은 관리자가 승인해야 기록이 된다.
 * 지금 찍기가 같이 필요한 두 가지(in·out)는 부모의 /clock 으로, 나머지는 요청만(/correction-requests/pin).
 */
import React, { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import {
  AttendanceRecord, ClockClaim, FIX_REASONS, FixReason, PinFix, ShiftInfo,
  addDays, clock12, dayLabel, floor5, fromLocalInput, hhmmIn, timeAfter, timeBefore, toLocalInput, todayIn,
} from './attendanceApi';
import TouchTimePicker from './TouchTimePicker';

type Kind = 'in' | 'out' | 'inTime' | 'prevOut' | 'missed';
export interface FixRequestBody { record_id?: number; clock_in_at?: string; clock_out_at?: string; reason_code: FixReason; }

interface Props {
  timeZone: string;
  now: Date;
  shift: ShiftInfo | null;
  /** 지금 정상으로 일하는 중인 기록(오래 열린 것은 넣지 않는다) */
  working: AttendanceRecord | null;
  fix: PinFix;
  /** 지금 찍기 + 요청 */
  onClock: (action: 'in' | 'out', claim: ClockClaim) => Promise<void>;
  /** 요청만 — returnToClock = 보낸 뒤 오늘 출근을 이어서 찍게 확인 화면으로 */
  onRequest: (body: FixRequestBody, returnToClock: boolean) => Promise<void>;
  onBack: () => void;
  /** 누를 때마다 «처음으로» 시계를 다시 센다 */
  onActivity: () => void;
}

const Q = styled.div`
  font-size: 17px;
  font-weight: 700;
  margin: 18px 0 8px;
`;
const Line = styled.div`
  font-size: 15px;
  font-weight: 600;
  color: #635BFF;
  margin-top: 10px;
`;
const Warn = styled(Line)`
  color: #B45309;
`;
const Note = styled.div`
  font-size: 13px;
  line-height: 1.5;
  color: var(--pos-text-muted, #425466);
  margin-top: 14px;
`;
const Grid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 8px;
`;
const big: React.CSSProperties = { width: '100%', minHeight: 56, fontSize: 16, whiteSpace: 'normal', marginTop: 10 };
const cell: React.CSSProperties = { width: '100%', minHeight: 56, fontSize: 15, whiteSpace: 'normal' };

const ClockFixPanel: React.FC<Props> = ({ timeZone, now, shift, working, fix, onClock, onRequest, onBack, onActivity }) => {
  const { t } = useTranslation('attendance');
  const [kind, setKind] = useState<Kind | null>(null);
  const [record, setRecord] = useState<PinFix['unclosed'][number] | null>(null);
  const [day, setDay] = useState(todayIn(timeZone));
  const [time, setTime] = useState('09:00');
  const [end, setEnd] = useState('18:00');
  const [reason, setReason] = useState<FixReason | null>(null);
  const [busy, setBusy] = useState(false);

  const today = todayIn(timeZone);
  const nowIso = now.toISOString();
  const nowHM = floor5(hhmmIn(nowIso, timeZone));
  const seg = shift?.next || shift?.segments?.[0] || null;
  const canAsk = !!working && !working.pending_request;

  const open = (k: Kind, r: PinFix['unclosed'][number] | null = null) => {
    onActivity();
    setKind(k); setRecord(r); setReason(null); setDay(today);
    const started = seg && (fromLocalInput(`${today}T${seg.start}`, timeZone) || '') < nowIso;
    if (k === 'in') setTime(started ? floor5(seg!.start) : nowHM);
    if (k === 'inTime') setTime(floor5(hhmmIn(working!.scheduled_start_at || working!.clock_in_at, timeZone)));
    if (k === 'out' || k === 'prevOut') {
      const planned = k === 'out' ? working!.scheduled_end_at : r!.scheduled_end_at;
      setTime(planned && planned < nowIso ? floor5(hhmmIn(planned, timeZone)) : nowHM);
    }
    if (k === 'missed') { setTime(floor5(seg?.start || '09:00')); setEnd(floor5(seg?.end || '18:00')); }
  };
  const pick = <T,>(set: (v: T) => void) => (v: T) => { onActivity(); set(v); };

  // 고른 시각 → 실제 시각(매장 시간대). 서버가 다시 검사한다.
  const base = kind === 'out' ? working?.clock_in_at : record?.clock_in_at;
  const at = kind === 'in' || kind === 'inTime' ? timeBefore(nowIso, time, timeZone)
    : kind === 'missed' ? fromLocalInput(`${day}T${time}`, timeZone)
      : kind && base ? timeAfter(base, time, timeZone) : null;
  const until = kind === 'missed' && at ? timeAfter(at, end, timeZone) : null;
  const future = (!!at && at > nowIso) || (!!until && until > nowIso);

  const dayName = (d: string) => (d === today ? t('clockFix.today', 'Today') : d === addDays(today, -1) ? t('clockFix.yesterday', 'Yesterday') : dayLabel(t, d));
  const spoken = (iso: string) => {
    const local = toLocalInput(iso, timeZone);
    return `${dayName(local.slice(0, 10))} · ${clock12(local.slice(11))}`;
  };

  const send = async () => {
    if (!kind || !reason || !at || busy) return;
    onActivity();
    setBusy(true);
    try {
      if (kind === 'in' || kind === 'out') await onClock(kind, { at, reason_code: reason });
      else if (kind === 'inTime') await onRequest({ record_id: working!.id, clock_in_at: at, reason_code: reason }, false);
      else if (kind === 'prevOut') await onRequest({ record_id: record!.id, clock_out_at: at, reason_code: reason }, true);
      else await onRequest({ clock_in_at: at, clock_out_at: until!, reason_code: reason }, false);
    } finally { setBusy(false); }
  };

  if (!kind) {
    return (
      <div data-testid="clock-fix">
        <Q>{t('clockFix.title', 'What happened?')}</Q>
        {!working && <Button variant="outline" style={big} onClick={() => open('in')} data-testid="clock-fix-in">{t('clockFix.optIn', 'I started earlier today')}</Button>}
        {canAsk && <Button variant="outline" style={big} onClick={() => open('out')} data-testid="clock-fix-out">{t('clockFix.optOut', 'I left earlier and forgot to clock out')}</Button>}
        {canAsk && <Button variant="outline" style={big} onClick={() => open('inTime')} data-testid="clock-fix-in-time">{t('clockFix.optInTime', 'My clock-in time is wrong')}</Button>}
        {fix.unclosed.map(r => (
          <Button key={r.id} variant="outline" style={big} onClick={() => open('prevOut', r)} data-testid="clock-fix-prev-out">
            {t('clockFix.optPrevOut', 'No clock-out on {{date}} — I left at…', { date: dayLabel(t, r.work_date) })}
          </Button>
        ))}
        <Button variant="outline" style={big} onClick={() => open('missed')} data-testid="clock-fix-missed">{t('clockFix.optMissed', 'I missed a whole shift')}</Button>
        <Button variant="cancel" fullWidth style={{ marginTop: 16, minHeight: 48 }} onClick={onBack}>{t('clockFix.back', 'Back')}</Button>
      </div>
    );
  }

  return (
    <div data-testid="clock-fix">
      {kind === 'missed' ? (
        <>
          <Q>{t('clockFix.whichDay', 'Which day?')}</Q>
          <Grid role="radiogroup" aria-label={t('clockFix.whichDay', 'Which day?')} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))' }}>
            {[0, 1, 2, 3, 4, 5, 6].map(n => addDays(today, -n)).map((d, i) => (
              <Button key={d} type="button" role="radio" aria-checked={day === d} variant={day === d ? 'primary' : 'outline'} style={cell} onClick={() => pick(setDay)(d)} data-testid={`clock-fix-day-${i}`}>{dayName(d)}</Button>
            ))}
          </Grid>
          <Q>{t('clockFix.start', 'Start')}</Q>
          <TouchTimePicker value={time} onChange={pick(setTime)} testId="clock-fix-time" />
          <Q>{t('clockFix.end', 'End')}</Q>
          <TouchTimePicker value={end} onChange={pick(setEnd)} testId="clock-fix-end" />
          {at && until && <Line data-testid="clock-fix-resolved">{spoken(at)} – {spoken(until)}</Line>}
        </>
      ) : (
        <>
          <Q>{kind === 'in' || kind === 'inTime' ? t('clockFix.askStart', 'What time did you start?') : t('clockFix.askEnd', 'What time did you leave?')}</Q>
          <TouchTimePicker value={time} onChange={pick(setTime)} testId="clock-fix-time" />
          {at && <Line data-testid="clock-fix-resolved">{spoken(at)}</Line>}
        </>
      )}
      {future && <Warn data-testid="clock-fix-future">{t('clockFix.future', 'That time has not come yet.')}</Warn>}

      <Q>{t('clockFix.why', 'Why?')}</Q>
      <Grid role="radiogroup" aria-label={t('clockFix.why', 'Why?')}>
        {FIX_REASONS.map(code => (
          <Button key={code} type="button" role="radio" aria-checked={reason === code} variant={reason === code ? 'primary' : 'outline'} style={cell} onClick={() => pick(setReason)(code)} data-testid={`clock-fix-reason-${code}`}>
            {t(`clockFix.reasons.${code}`, code)}
          </Button>
        ))}
      </Grid>

      <Note>{t('clockFix.reviewNote', 'Your manager approves it before the record changes.')}</Note>
      <Button variant="primary" style={{ ...big, minHeight: 64, fontSize: 18 }} disabled={busy || !reason || !at || future} onClick={send} data-testid="clock-fix-send">
        {kind === 'in' ? t('clockFix.sendIn', 'Clock in & send to manager') : kind === 'out' ? t('clockFix.sendOut', 'Clock out & send to manager') : t('clockFix.send', 'Send to manager')}
      </Button>
      <Button variant="cancel" fullWidth style={{ marginTop: 10, minHeight: 48 }} disabled={busy} onClick={() => { onActivity(); setKind(null); }}>{t('clockFix.back', 'Back')}</Button>
    </div>
  );
};

export default ClockFixPanel;
