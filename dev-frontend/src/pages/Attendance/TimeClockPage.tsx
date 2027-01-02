/**
 * «Time Clock» — /restaurant/:restaurantId/time-clock (매장 공용 태블릿 전체화면)
 * 4자리 PIN → 직원 이름·지금 상태 확인 → «출근»/«퇴근» 한 번 → 결과 3초 → 처음으로.
 * 로그인 세션(관리자 또는 POS 권한 직원) 위에서 돈다 — PIN 은 토큰을 새로 만들지 않고 «누가 찍나» 만 정한다.
 * 설계 .claude/fable-design-20261016-staff-attendance.md §4-3 (Q1=A).
 * 근무표 연동(2026-11-28 · fable-design-20261128-attendance-roster §4-3): 오늘 근무 시간 · 늦었으면 큰 터치 버튼으로 사유(글 입력 없음).
 * 오늘 할 일(2026-12-23 · docs/STORE_TASKS_DESIGN.md §6-5): 찍기가 끝난 뒤 따로 읽는다 — 출근이면 그 근무의 일정·업무(볼 것이 있으면 «OK»), 퇴근이면 안 끝난 확인 수.
 * 안 찍은 출퇴근(2026-12-28 · fable-design-20261228-clock-missed §3-2): «Forgot to clock?» → ClockFixPanel(시각 + 사유 → 관리자 승인 요청).
 * 근무지원(2026-11-29 · fable-design-20261129-attendance-support §4): 같은 PIN 이 둘이면 이름 단추로 고름(키보드 없음) · «Support from 매장».
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styled, { css } from 'styled-components';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { formatTime } from '../../utils/dateFormat';
import { noticeStackHeight, watchBottom } from '../../utils/bottomNotice';
import { attendanceApi, AttendanceRecord, formatMinutes, ShiftInfo, LateNotice, StoreRef, formatSegments, dayText, lateNowMinutes, clockInBlockedByReason, ClockClaim, PinFix, dayLabel, todayIn } from './attendanceApi';
import ClockFixPanel, { FixRequestBody } from './ClockFixPanel';
import LateReasonPicker, { DiffNowNote } from './LateReasonPicker';
import NetworkStatus from './NetworkStatus';
import ClockTasks, { hasClockTasks } from './ClockTasks';
import { ClockView, tasksApi } from '../Todos/storeTasksApi';
import MissionReader from '../Todos/MissionReader';

const PANEL_MAX = 380;
const PANEL_HALF = PANEL_MAX / 2 + 29;   // 넓은 화면에선 안쪽 여백 28 + 테두리 1 이 폭에 더해진다
const NOTICE_CARD_MIN = 100;   // 이보다 높으면 설치·새 버전 카드나 펼친 «프린터 미지정» 상자(접힌 알약만이면 56)

const tight = () => css`
  ${Clock} { font-size: 28px; margin-bottom: 6px; }
  ${Today}, ${PinHelp} { display: none; }
  ${Panel} { padding: 14px 20px; }
  ${Dots} { margin: 4px 0 14px; }
  ${Pad} { gap: 8px; }
  ${Key} { height: 48px; }
`;
const Screen = styled.div<{ $long?: boolean; $notice: number }>`
  min-height: 100vh;
  background: var(--pos-bg, #F6F9FC);
  color: var(--pos-text, #0A2540);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: ${p => (p.$long ? '64px 16px 72px' : '24px 16px')};   /* 할 일이 떠서 길어지면 위 줄(제목·닫기)·아래 안내 단추와 겹치지 않게 */
  user-select: none;
  /* 아래 안내가 떠 있는 동안 — 그 높이만큼 비우고(넘치면 스크롤), 낮은 화면은 줄여서 숫자판 네 줄이 안내 위에 다 보이게 */
  ${p => p.$notice > 0 && css`box-sizing: border-box; padding-top: 64px; padding-bottom: ${Math.max(p.$notice + 8, p.$long ? 72 : 0)}px;`}
  /* 접힌 «프린터 미지정» 알약만 남아도 작은 폰은 넘친다 — 조금만 줄이고, 더 낮으면 카드 때와 같게 */
  ${p => p.$notice > 0 && p.$notice <= NOTICE_CARD_MIN && css`
    @media (max-height: 740px) {
      padding-top: 56px;
      ${Clock} { font-size: 40px; }
      ${Panel} { padding: 18px 20px; }
      ${Dots} { margin: 4px 0 14px; }
      ${Pad} { gap: 8px; }
      ${Key} { height: 60px; }
    }
    @media (max-height: 620px) { ${tight} }
  `}
  ${p => p.$notice > NOTICE_CARD_MIN && css`
    @media (max-height: 900px) {
      padding-top: 56px;
      ${Clock} { font-size: 40px; }
      ${Panel} { padding: 20px; }
      ${Key} { height: 56px; }
    }
    @media (max-height: 700px) { ${tight} }
  `}
`;
const TopBar = styled.div`
  position: fixed;
  top: 12px;
  left: 16px;
  right: 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 14px;
  color: var(--pos-text-muted, #425466);
`;
const Clock = styled.div`
  font-size: 56px;
  font-weight: 700;
  letter-spacing: 2px;
`;
const Sub = styled.div`
  font-size: 16px;
  color: var(--pos-text-muted, #425466);
  margin-bottom: 24px;
  text-align: center;
  line-height: 1.5;
`;
const Today = styled(Sub)`
  margin-bottom: 12px;
`;
const Panel = styled.div`
  background: var(--pos-surface, #FFFFFF);
  border: 1px solid #E5E7EB;
  border-radius: 20px;
  padding: 28px;
  width: 100%;
  max-width: ${PANEL_MAX}px;
  text-align: center;
  box-shadow: 0 10px 30px rgba(10, 37, 64, 0.08);
`;
const Dots = styled.div`
  display: flex;
  justify-content: center;
  gap: 14px;
  margin: 8px 0 24px;
`;
const PinDot = styled.span<{ filled?: boolean }>`
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid #635BFF;
  background: ${p => (p.filled ? '#635BFF' : 'transparent')};
`;
const Pad = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
`;
const Key = styled(Button)`
  height: 68px;
  font-size: 26px;
  font-weight: 600;
  border-radius: 14px;
`;
const BigAction = styled(Button)`
  width: 100%;
  height: 72px;
  font-size: 22px;
  border-radius: 16px;
  margin-top: 16px;
`;
const Name = styled.div`
  font-size: 26px;
  font-weight: 700;
  margin-bottom: 6px;
`;
const Msg = styled.div<{ tone?: 'ok' | 'err' }>`
  margin-top: 14px;
  font-size: 15px;
  line-height: 1.5;
  color: ${p => (p.tone === 'err' ? '#B91C1C' : p.tone === 'ok' ? '#047857' : 'inherit')};
`;

const Help = styled.div`
  font-size: 13px;
  color: var(--pos-text-muted, #425466);
  line-height: 1.5;
  margin: -2px 0 6px;
`;

const PinHelp = styled(Help)``;

type Step = 'pin' | 'pick' | 'confirm' | 'fix' | 'admin' | 'done';

const NO_FIX: PinFix = { unclosed: [], pending: 0, rejected: null };

interface Candidate { user_id: number; name: string; home_store: StoreRef | null; }

const TimeClockPage: React.FC = () => {
  const { t } = useTranslation(['attendance', 'tasks']);
  const { restaurantId = '' } = useParams<{ restaurantId: string }>();
  const navigate = useNavigate();
  const [tz, setTz] = useState('Asia/Kuala_Lumpur');
  const [now, setNow] = useState(new Date());
  const [step, setStep] = useState<Step>('pin');
  // 가운데 칸과 가로로 겹치는 아래 안내(설치 카드 · «프린터 미지정»)의 높이 — 넓은 화면 구석의 안내는 세지 않는다
  const [noticeHeight, setNoticeHeight] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const mid = window.innerWidth / 2;
      setNoticeHeight(noticeStackHeight({ left: mid - PANEL_HALF, right: mid + PANEL_HALF }));
    };
    measure();
    return watchBottom(measure);
  }, []);
  const [pin, setPin] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [person, setPerson] = useState<{ id: number; name: string; open: AttendanceRecord | null; shift: ShiftInfo | null; notice: LateNotice | null; support: StoreRef | null; fix: PinFix } | null>(null);
  const [fixTick, setFixTick] = useState(0);   // «Forgot to clock?» 에서 누른 횟수 — 처음으로 시계를 다시 센다
  const [claimDone, setClaimDone] = useState(false);   // 찍기 + 요청이 끝난 글은 길어서 조금 더 보여 준다
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [lateReason, setLateReason] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone?: 'ok' | 'err'; text: string } | null>(null);
  const [disabled, setDisabled] = useState(false);
  const [onStoreNetwork, setOnStoreNetwork] = useState<boolean | null>(null);
  const [tasks, setTasks] = useState<{ action: 'in' | 'out'; view: ClockView } | null>(null);
  const [reading, setReading] = useState<ClockView['missions'][number] | null>(null);   // 읽는 중인 미션
  const visit = useRef(0);   // 처음으로 돌아간 뒤 늦게 온 앞 사람의 답은 버린다
  const resetTimer = useRef<number | null>(null);
  const forceRef = useRef<'in' | 'long' | undefined>(undefined);
  const claimRef = useRef<ClockClaim | undefined>(undefined);

  useEffect(() => {
    attendanceApi(restaurantId, '/me/status').then(r => {
      if (r.ok) { setTz(r.data.time_zone); setDisabled(!r.data.settings.allow_pos_pin_clock); setOnStoreNetwork(r.data.on_store_network ?? null); }
    });
    const id = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(id);
  }, [restaurantId]);

  const reset = useCallback(() => {
    if (resetTimer.current) window.clearTimeout(resetTimer.current);
    visit.current += 1; setTasks(null); setReading(null);
    setStep('pin'); setPin(''); setAdminPin(''); setPerson(null); setMessage(null); setLateReason(null); setCandidates([]); setClaimDone(false); claimRef.current = undefined;
  }, []);

  const readTasks = tasks?.action === 'in' && hasClockTasks(tasks.view);
  // 아무 것도 안 하면 20초 뒤 처음으로(다음 직원이 남의 이름을 보지 않게). 오늘 할 일이 떠 있으면 «OK» 까지 — 그냥 가 버려도 1분 뒤엔 닫힌다(미션 글을 읽는 중이면 5분)
  useEffect(() => {
    if (step === 'pin' && !pin) return;
    if (resetTimer.current) window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(reset, step === 'done' ? (reading ? 300000 : readTasks ? 60000 : tasks?.view.checks_open || claimDone ? 6000 : 3000) : step === 'fix' ? 60000 : 20000);
    return () => { if (resetTimer.current) window.clearTimeout(resetTimer.current); };
  }, [step, pin, adminPin, lateReason, tasks, readTasks, reading, fixTick, claimDone, reset]);

  const lookup = async (code: string, userId?: number) => {
    const r = await attendanceApi<{ user: { id: number; name: string; home_store?: StoreRef | null }; work_place?: StoreRef | null; open: AttendanceRecord | null; shift?: ShiftInfo | null; late_notice?: LateNotice | null; fix?: PinFix; candidates?: Candidate[] }>(restaurantId, '/pin-lookup', { method: 'POST', body: { pin_code: code, ...(userId ? { user_id: userId } : {}) } });
    if (r.code === 'PIN_AMBIGUOUS' && r.data?.candidates?.length) {
      // 이 매장 직원과 지원 온 직원이 같은 PIN — 이름을 골라 다시
      setCandidates(r.data.candidates); setMessage(null); setStep('pick');
      return;
    }
    if (!r.ok) {
      setPin('');
      setMessage({ tone: 'err', text: r.code === 'TOO_MANY_PIN_ATTEMPTS' ? t('clock.tooMany', 'Too many tries. Wait a minute.') : `${t('clock.wrongPin', 'PIN not recognised. Try again.')} ${t('clock.wrongPinHint', 'New staff? Ask a manager to add you in Staff with a 4-digit PIN.')}` });
      return;
    }
    setPerson({ id: r.data.user.id, name: r.data.user.name, open: r.data.open, shift: r.data.shift || null, notice: r.data.late_notice || null, support: r.data.work_place ? (r.data.user.home_store || null) : null, fix: r.data.fix || NO_FIX });
    setLateReason(r.data.late_notice?.reason_code || null);
    setMessage(null);
    setStep('confirm');
  };

  const press = (d: string) => {
    if (step === 'pin') {
      if (pin.length >= 4) return;
      const next = pin + d;
      setPin(next); setMessage(null);
      if (next.length === 4) lookup(next);
    } else if (step === 'admin') {
      if (adminPin.length >= 4) return;
      setAdminPin(adminPin + d);
    }
  };
  const back = () => {
    if (step === 'pin') setPin(p => p.slice(0, -1));
    else if (step === 'admin') setAdminPin(p => p.slice(0, -1));
  };

  // 퇴근 안 찍은 기록(2026-12-14 · fable-design-20261214-attendance-correction-request §3-2):
  // 'in' = 오늘 출근(옛 기록은 관리자가 닫음) · 'long' = 정말 그 근무 중 → 지금 퇴근. 관리자 PIN 단계로 가도 같은 선택을 이어 쓴다.
  // claim = «실제는 이 시각» 요청(찍기와 한 번에). 관리자 PIN 단계로 가도 이어서 보낸다.
  const fixErrorText = (code?: string, fallback?: string) => {
    if (code === 'CLAIM_INVALID' || code === 'VALIDATION_ERROR') return t('clockFix.errTime', 'Check the time and try again.');
    if (code === 'CLAIM_TOO_OLD' || code === 'TOO_OLD') return t('clockFix.errOld', 'Too long ago — talk to your manager.');
    if (code === 'OVERLAP') return t('clockFix.errOverlap', 'You already have a record at that time.');
    if (code === 'ALREADY_REQUESTED') return t('clockFix.errAsked', 'You already sent a request for this — your manager will review it.');
    if (code === 'TOO_MANY_PIN_ATTEMPTS') return t('clock.tooMany', 'Too many tries. Wait a minute.');
    return fallback || t('errors.save', 'Could not save');
  };
  const doClock = async (withAdmin?: string, force?: 'in' | 'long', claimNow?: ClockClaim) => {
    if (!person) return;
    if (!withAdmin) { forceRef.current = force; claimRef.current = claimNow; }
    const claim = withAdmin ? claimRef.current : claimNow;
    const f = withAdmin ? forceRef.current : force;
    const action = f === 'in' ? 'in' : f === 'long' ? 'out' : (person.open ? 'out' : 'in');
    const body: Record<string, unknown> = { action, method: 'pos_pin', pin_code: pin, user_id: person.id };
    if (f === 'long') body.confirm_long = true;
    if (withAdmin) body.admin_pin = withAdmin;
    if (claim) body.claim = claim;
    // 실제 시작 시각을 같이 보내면 지각 사유는 안 보낸다 — 승인될 때 그 시각으로 다시 판정된다
    else if (action === 'in' && lateReason) body.late_reason_code = lateReason;
    const r = await attendanceApi<{ record: AttendanceRecord }>(restaurantId, '/clock', { method: 'POST', body });
    if (!r.ok) {
      if (r.code === 'NETWORK_MISMATCH') { setStep('admin'); setAdminPin(''); setMessage({ tone: 'err', text: t('clock.networkMismatch', 'This tablet is not on the store network. A manager can confirm with their PIN.') }); return; }
      if (r.code === 'INVALID_ADMIN_PIN') { setAdminPin(''); setMessage({ tone: 'err', text: t('my.invalidAdminPin', 'Manager PIN is not correct.') }); return; }
      if (r.code === 'STALE_OPEN' && person.open) { setPerson({ ...person, open: { ...person.open, stale: true } }); setStep('confirm'); setMessage(null); return; }
      setMessage({ tone: 'err', text: claim ? fixErrorText(r.code, r.message) : (r.message || t('errors.save', 'Could not save')) });
      return;
    }
    const rec = r.data.record;
    // 관리자 PIN 으로 통과하면 그 네트워크가 등록될 수 있다 → 위 «매장 와이파이» 표시를 다시 읽는다
    if (withAdmin) attendanceApi(restaurantId, '/me/status').then(s => { if (s.ok) setOnStoreNetwork(s.data.on_store_network ?? null); });
    // 급여 연동(2026-12-05 §4-3): 이번 달 누적 시간 한 줄 — 공용 태블릿이라 돈은 절대 안 보인다
    const hrs = (r.data as { hours?: { month_minutes: number; open_issue_date: string | null } | null }).hours;
    const monthLine = hrs ? ` · ${t('clock.monthHours', 'this month {{hours}}', { hours: formatMinutes(hrs.month_minutes) })}` : '';
    const left = (r.data as { left_open?: { work_date: string } | null }).left_open;
    const openDate = left?.work_date || hrs?.open_issue_date;
    const openLine = openDate ? ` · ${t('clock.openIssueTap', 'no clock-out on {{date}} — tap “Forgot to clock?” next time to send the time', { date: openDate })}` : '';
    const claimed = claim && (r.data as { claim?: { requested_at: string } | null }).claim;
    if (claimed) {
      const p = { name: person.name, now: formatTime(action === 'in' ? rec.clock_in_at : rec.clock_out_at, tz), time: formatTime(claimed.requested_at, tz) };
      const again = action === 'out' && rec.work_date < todayIn(tz) ? ` ${t('clockFix.pinAgain', 'Enter your PIN again to clock in for today.')}` : '';
      setClaimDone(true);
      setMessage({ tone: 'ok', text: action === 'in'
        ? t('clockFix.doneIn', '{{name}} clocked in at {{now}}. Asked your manager to change the start to {{time}}.', p) + openLine
        : t('clockFix.doneOut', '{{name}} clocked out at {{now}}. Asked your manager to change it to {{time}}.', p) + again });
    } else setMessage({
      tone: 'ok',
      text: (action === 'in'
        ? t('clock.inDone', '{{name}} clocked in at {{time}}', { name: person.name, time: formatTime(rec.clock_in_at, tz) })
        : t('clock.outDone', '{{name}} clocked out at {{time}} · {{hours}}', { name: person.name, time: formatTime(rec.clock_out_at, tz), hours: formatMinutes(rec.minutes) })) + monthLine + openLine,
    });
    setStep('done');
    const mine = visit.current;
    tasksApi<ClockView>(restaurantId, '/clock-view', 'POST', { pin_code: pin, user_id: person.id })
      .then(v => { if (v.ok && v.data && mine === visit.current) setTasks({ action, view: v.data }); });
  };

  // 찍지 않고 요청만 — 지난 퇴근을 보낸 뒤엔 확인 화면으로 돌아가 오늘 출근을 이어서 찍는다
  const sendFix = async (body: FixRequestBody, returnToClock: boolean) => {
    if (!person) return;
    const mine = visit.current;
    const r = await attendanceApi(restaurantId, '/correction-requests/pin', { method: 'POST', body: { ...body, pin_code: pin, user_id: person.id } });
    if (mine !== visit.current) return;
    if (!r.ok) { setMessage({ tone: 'err', text: fixErrorText(r.code, r.message) }); return; }
    if (returnToClock) {
      setPerson({ ...person, fix: { ...person.fix, pending: person.fix.pending + 1, unclosed: person.fix.unclosed.filter(x => x.id !== body.record_id) } });
      setMessage({ tone: 'ok', text: t('clockFix.sent', 'Sent to your manager.') });
      setStep('confirm');
      return;
    }
    setClaimDone(true);
    setMessage({ tone: 'ok', text: t('clockFix.sentDone', 'Sent to your manager. Your record changes after they approve.') });
    setStep('done');
  };
  const openFix = () => { setMessage(null); setStep('fix'); };

  const showPad = step === 'pin' || step === 'admin';
  const shift = person?.shift || null;
  const staleOpen = !!person?.open?.stale;
  // 퇴근 안 찍은 기록은 «안 찍은 상태» 로 본다 — 오늘 출근이 늦었으면 사유를 받는다
  const hasOpen = !!person?.open && !staleOpen;
  const lateNow = person ? lateNowMinutes(shift, hasOpen) : 0;
  const showShift = !!shift && (shift.kind !== 'work' || shift.segments.length > 0);
  const value = step === 'admin' ? adminPin : pin;

  return (
    <Screen $long={readTasks || step === 'fix'} $notice={noticeHeight}>
      <TopBar>
        <span>{t('clock.title', 'Time Clock')}</span>
        <Button size="small" variant="secondary" onClick={() => navigate(-1)}>{t('actions.close', 'Close')}</Button>
      </TopBar>
      <Clock>{now.toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit', timeZone: tz })}</Clock>
      <Today>{now.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz })}</Today>
      <NetworkStatus onStoreNetwork={onStoreNetwork} style={{ marginBottom: 16 }} />

      <Panel>
        {disabled ? (
          <Sub style={{ margin: 0 }}>{t('clock.disabled', 'The Time Clock is turned off for this store.')}</Sub>
        ) : (
          <>
            {step === 'pin' && <Sub style={{ marginBottom: 8 }}>{t('clock.enterPin', 'Enter your 4-digit PIN')}</Sub>}
            {step === 'pin' && !pin && !message && <PinHelp>{t('clock.howTo', 'Staff: type your own PIN, then tap Clock in or Clock out. No login needed on this screen.')}</PinHelp>}
            {step === 'admin' && <Sub style={{ marginBottom: 8 }}>{t('clock.enterAdminPin', 'Manager PIN')}</Sub>}
            {step === 'admin' && <Help>{t('clock.adminHow', 'A manager types their own 4-digit PIN and taps Confirm to allow this clock-in/out.')}</Help>}
            {(step === 'confirm' || step === 'fix' || step === 'done') && person && (
              <>
                <Name>{person.name}</Name>
                {person.support && (
                  <Sub style={{ marginBottom: 4, color: '#635BFF', fontWeight: 600 }} data-testid="clock-support">
                    {t('support.supportFrom', 'Support from {{name}}', { name: person.support.name || '' })}
                  </Sub>
                )}
                {step === 'confirm' && (
                  <Sub style={{ marginBottom: 0 }}>
                    {staleOpen
                      ? <span style={{ color: '#B45309', fontWeight: 700 }} data-testid="clock-stale">{t('clock.staleLine', 'No clock-out on {{date}} (in at {{time}})', { date: person.open!.work_date, time: formatTime(person.open!.clock_in_at, tz) })}</span>
                      : person.open
                      ? t('clock.workingSince', 'Working since {{time}} ({{hours}})', { time: formatTime(person.open.clock_in_at, tz), hours: formatMinutes(person.open.minutes) })
                      : t('clock.notIn', 'Not clocked in')}
                  </Sub>
                )}
                {step === 'confirm' && showShift && shift && (
                  <Sub style={{ marginBottom: 0, marginTop: 4 }} data-testid="clock-shift">
                    {shift.kind === 'work' ? t('clock.shift', 'Shift {{hours}}', { hours: formatSegments(shift.segments) }) : dayText(t, shift)}
                  </Sub>
                )}
                {step === 'confirm' && person.fix.pending > 0 && (
                  <Sub style={{ marginBottom: 0, marginTop: 4, fontSize: 14 }} data-testid="clock-fix-pending">{t('clockFix.pendingLine', 'Fix requests waiting for your manager: {{n}}', { n: person.fix.pending })}</Sub>
                )}
                {step === 'confirm' && person.fix.rejected && (
                  <Sub style={{ marginBottom: 0, marginTop: 4, fontSize: 14, color: '#B45309' }} data-testid="clock-fix-rejected">
                    {t('clockFix.rejectedLine', 'Your fix for {{date}} was not approved: {{note}}', { date: dayLabel(t, person.fix.rejected.work_date), note: person.fix.rejected.note || '—' })}
                  </Sub>
                )}
                {step === 'confirm' && !hasOpen && <DiffNowNote kind={shift?.diff_now} large />}
                {step === 'confirm' && lateNow > 0 && (
                  <div style={{ marginTop: 14, textAlign: 'left' }} data-testid="clock-late">
                    <div style={{ fontWeight: 700, color: '#B45309', marginBottom: 8, textAlign: 'center', fontSize: 17 }}>
                      {t('clock.late', '{{minutes}} min late — tap a reason', { minutes: lateNow })}
                    </div>
                    <LateReasonPicker value={lateReason} onChange={setLateReason} large />
                  </div>
                )}
              </>
            )}

            {step === 'pick' && (
              <div data-testid="clock-pick">
                <Sub style={{ marginBottom: 12 }}>{t('support.pickName', 'This PIN is used by more than one person here — tap your name')}</Sub>
                {candidates.map(c => (
                  <BigAction key={c.user_id} variant="secondary" style={{ marginTop: 10 }} onClick={() => lookup(pin, c.user_id)} data-testid={`clock-pick-${c.user_id}`}>
                    {c.name}{c.home_store?.name ? ` · ${c.home_store.name}` : ''}
                  </BigAction>
                ))}
                <Button variant="cancel" fullWidth style={{ marginTop: 10 }} onClick={reset}>{t('actions.cancel', 'Cancel')}</Button>
              </div>
            )}

            {showPad && (
              <>
                <Dots>{[0, 1, 2, 3].map(i => <PinDot key={i} filled={i < value.length} />)}</Dots>
                <Pad>
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <Key key={d} variant="secondary" onClick={() => press(d)}>{d}</Key>)}
                  <Key variant="cancel" onClick={reset}>✕</Key>
                  <Key variant="secondary" onClick={() => press('0')}>0</Key>
                  <Key variant="cancel" onClick={back}>⌫</Key>
                </Pad>
                {step === 'admin' && (
                  <BigAction variant="primary" disabled={adminPin.length !== 4} onClick={() => doClock(adminPin)}>
                    {t('clock.confirm', 'Confirm')}
                  </BigAction>
                )}
              </>
            )}

            {step === 'fix' && person && (
              <ClockFixPanel
                timeZone={tz} now={now} shift={shift} working={hasOpen ? person.open : null} fix={person.fix}
                onClock={(action, claim) => doClock(undefined, action === 'in' && staleOpen ? 'in' : undefined, claim)}
                onRequest={sendFix}
                onBack={() => { setMessage(null); setStep('confirm'); }}
                onActivity={() => { setMessage(null); setFixTick(n => n + 1); }}
              />
            )}

            {step === 'confirm' && person && staleOpen && (
              <>
                <Help style={{ marginTop: 12 }}>{t('clock.staleHelp', 'Tap “Forgot to clock?” to send your leaving time, or clock in for today now.')}</Help>
                <BigAction variant="primary" onClick={() => doClock(undefined, 'in')} disabled={clockInBlockedByReason(shift, false, lateReason)} data-testid="clock-in-today">
                  {t('clock.clockInToday', 'Clock in for today')}
                </BigAction>
                <Button variant="secondary" fullWidth style={{ marginTop: 10 }} onClick={() => doClock(undefined, 'long')} data-testid="clock-still-on">
                  {t('clock.stillOn', 'Still on that shift — clock out now')}
                </Button>
                <Button variant="secondary" fullWidth style={{ marginTop: 10, minHeight: 56 }} onClick={openFix} data-testid="clock-fix-open">{t('clockFix.open', 'Forgot to clock?')}</Button>
                <Button variant="cancel" fullWidth style={{ marginTop: 10 }} onClick={reset}>{t('clock.notMe', 'Not me')}</Button>
              </>
            )}
            {step === 'confirm' && person && !staleOpen && (
              <>
                <BigAction variant={person.open ? 'warning' : 'primary'} onClick={() => doClock()} disabled={!!person && clockInBlockedByReason(shift, !!person.open, lateReason)} data-testid="clock-action">
                  {person.open ? t('my.clockOut', 'Clock out') : t('my.clockIn', 'Clock in')}
                </BigAction>
                <Button variant="secondary" fullWidth style={{ marginTop: 10, minHeight: 56 }} onClick={openFix} data-testid="clock-fix-open">{t('clockFix.open', 'Forgot to clock?')}</Button>
                <Button variant="cancel" fullWidth style={{ marginTop: 10 }} onClick={reset}>{t('clock.notMe', 'Not me')}</Button>
              </>
            )}

            {message && <Msg tone={message.tone}>{message.text}</Msg>}
            {step === 'done' && tasks?.action === 'out' && tasks.view.checks_open > 0 && (
              <Msg style={{ color: '#B45309', fontWeight: 600 }} data-testid="clock-checks-open">{t('tasks:clock.checksOpen', { count: tasks.view.checks_open })}</Msg>
            )}
            {step === 'done' && readTasks && tasks && person && (
              <>
                <ClockTasks view={tasks.view} name={person.name} onRead={setReading} />
                <BigAction variant="primary" onClick={reset} data-testid="clock-ok">{t('tasks:clock.ok')}</BigAction>
              </>
            )}
          </>
        )}
      </Panel>
      {reading && person && (
        <MissionReader
          storeId={restaurantId} task={reading} known={{ pin, userId: person.id }} onClose={() => setReading(null)}
          onConfirmed={() => {
            setTasks(v => v && ({ ...v, view: { ...v.view, missions: v.view.missions.filter(m => m.id !== reading.id) } }));
            setMessage({ tone: 'ok', text: t('tasks:mission.thanks', { name: person.name }) });
            setReading(null);
          }}
        />
      )}
    </Screen>
  );
};

export default TimeClockPage;
