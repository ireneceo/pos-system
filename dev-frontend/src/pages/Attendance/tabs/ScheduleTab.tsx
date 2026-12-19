/**
 * RA «Schedule» 탭 — 주 단위 근무표(근무표 설계 .claude/fable-design-20261128-attendance-roster.md §4-1).
 * 직원 × 요일. 연필 = 주간 기본 창, 칸 클릭 = «이 날만» 창. 칸 내용은 서버가 정한 하루(GET /schedule) 그대로.
 * 폰(<768px)은 표 대신 직원 카드(가로 스크롤 없음).
 * 근무지원(2026-11-29 · .claude/fable-design-20261129-attendance-support.md §4): 칸에 «→ 매장» · 표 아래 «Support from other stores»(읽기만).
 * 근무표 보드(2026-11-29 · .claude/fable-design-20261129-roster-board.md §4): 칸 = 칩 · Week 칸(서버 계획 시간) · [Week][Timeline] · Shift rules · Print.
 */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { IconButton } from '../../../components/UI/TableComponents';
import { Button } from '../../../components/UI/Button';
import { attendanceApi, ScheduleDay, ScheduleStaff, SupportInRow, StoreRef, ShiftPreset, MealBreak, StoreHours, addDays, todayIn, WEEKDAY_KEYS, weekdayOf, dayLabel, formatSegments } from '../attendanceApi';
import { Card, Muted, Row, Spacer, ErrorBox, InfoBox, Dot, PersonCard, PersonName } from '../attendanceStyles';
import WeeklyHoursModal from '../WeeklyHoursModal';
import DayShiftModal from '../DayShiftModal';
import RosterRulesModal from '../RosterRulesModal';
import RosterTimeline from '../RosterTimeline';
import { WorkChip, OffChip, WeekHours, RulesCards } from '../RosterParts';
import { staffColorMap } from '../rosterColors';

interface ScheduleData {
  week_start: string;
  dates: string[];
  today: string;
  grace: number;
  holidays: { date: string; name: string; kind: string }[];
  staff: ScheduleStaff[];
  support_in?: SupportInRow[];
  store?: StoreRef;
  presets?: ShiftPreset[];
  breaks?: MealBreak[];
  notes?: string;
  hours?: StoreHours | null;
}

// 칸 하나 — 표 칸 안을 채우는 단추 모양(클릭 = «이 날만» 창). 공용 Button 은 칸 전체 채우기·색 구분이 안 돼 div+role 로 둔다.
const DayBox = styled.div<{ $kind: string; $today?: boolean; $unset?: boolean }>`
  position: relative;
  min-height: 44px;
  padding: 3px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
  line-height: 1.35;
  border: 1px ${p => (p.$unset ? 'dashed #F59E0B' : 'solid ' + (p.$today ? '#635BFF' : '#E5E7EB'))};
  background: ${p => (p.$kind === 'holiday' ? '#FEF2F2' : p.$kind === 'rest' ? '#F9FAFB' : p.$kind === 'leave' ? '#F5F3FF' : '#FFFFFF')};
  color: ${p => (p.$kind === 'rest' ? '#6B7280' : '#111827')};
  &:hover { border-color: #635BFF; }
  &:focus-visible { outline: 3px solid rgba(99, 91, 255, 0.35); }
`;
const Mark = styled.span`
  position: absolute;
  top: 2px;
  left: 4px;
  font-size: 9px;
  color: #635BFF;
`;
// 주 이동 줄 — 폰에서도 «‹ 날짜 › This week» 한 줄(날짜는 짧은 꼴)
const WeekNav = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
  min-width: 0;
  > strong { white-space: nowrap; }
  > strong > .short { display: none; }
  @media (max-width: 767px) {
    width: 100%;
    > strong { flex: 1 1 auto; text-align: center; font-size: 15px; }
    > strong > .long { display: none; }
    > strong > .short { display: inline; }
    > button { min-height: 44px; flex: 0 0 auto; }
  }
`;
// 보기·규칙·인쇄 단추 — 폰에서는 2×2 · 높이 44px(터치)
const ToolRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  @media (max-width: 767px) {
    width: 100%;
    display: grid;
    grid-template-columns: 1fr 1fr;
    > button { min-height: 44px; width: 100%; }
  }
`;
// 직원 색 네모(보드 §4-7 — 색은 rosterColors 한 곳)
const ColorDot = styled.i`
  display: inline-block;
  flex: 0 0 12px;
  width: 12px;
  height: 12px;
  border-radius: 3px;
`;
// 표는 1025px 이상에서만 — 공용 DataTable 이 1024px 이하에서 줄을 상자로 바꿔 요일 이름이 사라지므로 그 폭부터는 요일 붙은 카드로
const Desktop = styled.div`
  @media (max-width: 1024px) { display: none; }
`;
const Phone = styled.div`
  display: none;
  @media (max-width: 1024px) { display: block; }
`;
const PhoneDay = styled.div`
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 6px 0;
  border-top: 1px solid #F3F4F6;
  > :first-child { width: 72px; flex: 0 0 72px; font-size: 13px; color: #374151; }
  > :last-child { flex: 1; }
`;

const editIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="16" height="16">
    <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
    <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
  </svg>
);

const ScheduleTab: React.FC<{ restaurantId: string; timeZone: string }> = ({ restaurantId, timeZone }) => {
  const { t } = useTranslation('attendance');
  const navigate = useNavigate();
  const [week, setWeek] = useState<string>(() => todayIn(timeZone));
  const [data, setData] = useState<ScheduleData | null>(null);
  const [error, setError] = useState('');
  const [weekly, setWeekly] = useState<ScheduleStaff | null>(null);
  const [dayEdit, setDayEdit] = useState<{ staff: ScheduleStaff; day: ScheduleDay } | null>(null);
  const [supportStores, setSupportStores] = useState<StoreRef[]>([]);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [params, setParams] = useSearchParams();
  const view: 'week' | 'timeline' = params.get('view') === 'timeline' ? 'timeline' : 'week';
  const setView = (v: 'week' | 'timeline') => {
    const p = new URLSearchParams(params);
    if (v === 'timeline') p.set('view', 'timeline'); else p.delete('view');
    setParams(p, { replace: true });
  };
  useEffect(() => {
    attendanceApi<{ stores: StoreRef[] }>(restaurantId, '/support/stores').then(r => setSupportStores(r.ok ? (r.data?.stores || []) : []));
  }, [restaurantId]);

  const load = useCallback(async () => {
    const r = await attendanceApi<ScheduleData>(restaurantId, `/schedule?week=${week}`);
    if (r.ok) { setData(r.data); setError(''); } else setError(r.message || t('errors.load', 'Could not load'));
  }, [restaurantId, week, t]);
  useEffect(() => { load(); }, [load]);

  const colors = staffColorMap((data?.staff || []).map(s => s.user_id));
  // 폰용 짧은 꼴 «23 – 29 Nov 2026»(달이 다르면 «30 Nov – 6 Dec 2026») — 날짜는 서버 글자로만
  const shortRange = data ? (() => {
    const [a, b] = [data.dates[0], data.dates[6]];
    const mon = (d: string) => t(`month.${Number(d.slice(5, 7))}`, d.slice(5, 7));
    const left = a.slice(5, 7) === b.slice(5, 7) ? `${Number(a.slice(8, 10))}` : `${Number(a.slice(8, 10))} ${mon(a)}`;
    return `${left} – ${Number(b.slice(8, 10))} ${mon(b)} ${b.slice(0, 4)}`;
  })() : '';
  const range = data ? `${dayLabel(t, data.dates[0])} – ${dayLabel(t, data.dates[6])} ${data.dates[6].slice(0, 4)}` : '';
  const anyHours = !!data?.staff.some(s => Object.keys(s.shift_times || {}).length || s.days.some(d => d.source === 'override' && d.kind === 'work'));

  const cell = (s: ScheduleStaff, d: ScheduleDay) => {
    const unset = d.kind === 'work' && !d.segments.length && !d.place;
    let content: React.ReactNode;
    if (d.kind === 'leave') content = <><Dot color={d.leave?.color} />{t('schedule.leaveCell', 'Leave · {{type}}', { type: d.leave?.type || '' })}{d.leave?.half_day ? ` (${d.leave.half_day.toUpperCase()})` : ''}</>;
    else if (d.kind === 'holiday') content = t('schedule.holiday', 'Holiday');
    else if (d.kind === 'rest') content = <OffChip t={t} />;
    else if (unset) content = <span style={{ color: '#B45309' }}>{t('schedule.setHours', 'Set hours')}</span>;
    else content = <WorkChip day={d} t={t} placeTestId={`sched-place-${s.user_id}-${d.date}`} />;
    // 지원 매장이 있으면 시간 없는 칸도 «이 날만» 창으로(근무지를 고를 수 있게 · 창 안에 주간 창 단추가 있다)
    const open = () => (unset && d.source === 'weekly' && !supportStores.length ? setWeekly(s) : setDayEdit({ staff: s, day: d }));
    return (
      <DayBox
        role="button" tabIndex={0} $kind={d.kind} $today={d.date === data?.today} $unset={unset}
        onClick={open} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
        title={d.override?.note || (d.holiday ? d.holiday.name : '')}
        data-testid={`sched-cell-${s.user_id}-${d.date}`}
      >
        {d.override && <Mark aria-label={t('schedule.changedDay', 'Changed for this day')}>●</Mark>}
        {content}
      </DayBox>
    );
  };

  return (
    <>
      <Card>
        <Row>
          <WeekNav data-testid="roster-week-nav">
            <Button size="small" variant="outline" onClick={() => setWeek(addDays(data?.week_start || week, -7))} aria-label={t('schedule.prevWeek', 'Previous week')} data-testid="roster-prev">‹</Button>
            <strong style={{ color: '#0A2540' }}><span className="long">{range}</span><span className="short">{shortRange}</span></strong>
            <Button size="small" variant="outline" onClick={() => setWeek(addDays(data?.week_start || week, 7))} aria-label={t('schedule.nextWeek', 'Next week')} data-testid="roster-next">›</Button>
            <Button size="small" variant="secondary" onClick={() => setWeek(todayIn(timeZone))}>{t('schedule.thisWeek', 'This week')}</Button>
          </WeekNav>
          <Spacer />
          <ToolRow>
            <Button size="small" variant={view === 'week' ? 'primary' : 'outline'} onClick={() => setView('week')} data-testid="roster-view-week">{t('roster.viewWeek', 'Week')}</Button>
            <Button size="small" variant={view === 'timeline' ? 'primary' : 'outline'} onClick={() => setView('timeline')} data-testid="roster-view-timeline">{t('roster.viewTimeline', 'Timeline')}</Button>
            <Button size="small" variant="outline" onClick={() => setRulesOpen(true)} data-testid="roster-rules-open">{t('roster.rulesTitle', 'Shift rules')}</Button>
            <Button size="small" variant="outline" onClick={() => window.open(`/restaurant/${restaurantId}/attendance/roster-print?week=${data?.week_start || week}`, '_blank', 'noopener')} data-testid="roster-print">{t('roster.print', 'Print')}</Button>
          </ToolRow>
        </Row>
        <Muted style={{ marginTop: 8 }}>{t('schedule.help', "Set each person's usual hours once with the pencil. Click a day to change just that day.")}</Muted>
      </Card>

      {error && <ErrorBox>{error}</ErrorBox>}
      {data && data.staff.length > 0 && !anyHours && (
        <InfoBox>{t('schedule.noHoursYet', 'No work hours set yet — lateness is not tracked until you set them.')}</InfoBox>
      )}

      {data && data.staff.length === 0 && (
        <DataTableContainer>
          <DataTableEmpty>
            {t('settings.noStaff', 'No staff in this store yet.')}
            <div style={{ marginTop: 10 }}>
              <Button size="small" variant="primary" onClick={() => navigate(`/restaurant/${restaurantId}/staff?add=1&from=attendance`)}>{t('guide.addStaff', 'Add staff')}</Button>
            </div>
          </DataTableEmpty>
        </DataTableContainer>
      )}

      {data && data.staff.length > 0 && view === 'timeline' && (
        <Card data-testid="roster-timeline-card">
          {(data.staff.some(s => s.days.some(d => d.kind === 'work' && (d.place || d.segments.length))) || data.support_in?.some(r => r.days.some(x => x && x.segments.length)))
            ? <RosterTimeline data={{ ...data, breaks: data.breaks || [] }} onEdit={(s, d) => setDayEdit({ staff: s, day: d })} />
            : (
              <Row>
                <Muted>{t('roster.timelineEmpty', 'Set work hours to see the timeline.')}</Muted>
                <Spacer />
                <Button size="small" variant="secondary" onClick={() => setView('week')}>{t('roster.viewWeek', 'Week')}</Button>
              </Row>
            )}
        </Card>
      )}

      {data && data.staff.length > 0 && view === 'week' && (
        <>
          <Desktop>
            <DataTableContainer>
              <DataTable style={{ tableLayout: 'fixed' }}>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left" style={{ width: 150 }}>{t('fields.staff', 'Staff')}</DataTableHeaderCell>
                    {data.dates.map(date => {
                      const hol = data.holidays.find(h => h.date === date);
                      const wd = WEEKDAY_KEYS[weekdayOf(date)];
                      return (
                        <DataTableHeaderCell key={date} align="left" style={date === data.today ? { color: '#635BFF' } : undefined}>
                          {t(`weekday.${wd}`, wd)} {Number(date.slice(8, 10))}
                          {hol && <div style={{ fontSize: 11, fontWeight: 500, color: '#B91C1C' }}>{hol.name}</div>}
                        </DataTableHeaderCell>
                      );
                    })}
                    <DataTableHeaderCell align="right" style={{ width: 120 }}>{t('roster.week', 'Week')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {data.staff.map(s => (
                    <DataTableRow key={s.user_id}>
                      <DataTableCell>
                        <Row gap={8} style={{ flexWrap: 'nowrap' }}>
                          <ColorDot style={{ background: colors.get(s.user_id) }} />
                          <span style={{ fontWeight: 600 }}>{s.name}</span>
                          <Spacer />
                          <IconButton onClick={() => setWeekly(s)} title={t('schedule.weeklyHours', 'Weekly hours')} data-testid={`sched-weekly-${s.user_id}`}>{editIcon}</IconButton>
                        </Row>
                      </DataTableCell>
                      {s.days.map(d => <DataTableCell key={d.date} style={{ minWidth: 92, padding: 4 }}>{cell(s, d)}</DataTableCell>)}
                      <DataTableCell style={{ width: 120, minWidth: 110 }} data-testid={`sched-week-${s.user_id}`}><WeekHours week={s.week} hasBreaks={!!data.breaks?.length} t={t} /></DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </DataTableContainer>
          </Desktop>
          <Phone>
            {data.staff.map(s => (
              <PersonCard key={s.user_id} style={{ marginBottom: 12 }}>
                <Row>
                  <ColorDot style={{ background: colors.get(s.user_id) }} />
                  <PersonName style={{ margin: 0 }}>{s.name}</PersonName>
                  <Spacer />
                  <IconButton onClick={() => setWeekly(s)} title={t('schedule.weeklyHours', 'Weekly hours')}>{editIcon}</IconButton>
                </Row>
                <div style={{ marginTop: 8 }}>
                  {s.days.map(d => (
                    <PhoneDay key={d.date}>
                      <span style={d.date === data.today ? { color: '#635BFF', fontWeight: 600 } : undefined}>{dayLabel(t, d.date)}</span>
                      {cell(s, d)}
                    </PhoneDay>
                  ))}
                  <PhoneDay>
                    <span>{t('roster.week', 'Week')}</span>
                    <WeekHours week={s.week} hasBreaks={!!data.breaks?.length} t={t} />
                  </PhoneDay>
                </div>
              </PersonCard>
            ))}
          </Phone>
          {!!data.support_in?.length && (
            <Card style={{ marginTop: 12 }} data-testid="support-in">
              <strong style={{ color: '#0A2540' }}>{t('support.fromOtherStores', 'Support from other stores')}</strong>
              <Muted style={{ margin: '4px 0 8px' }}>{t('support.fromOtherStoresHelp', 'Staff sent here by a linked store. Their home store manages their hours and records.')}</Muted>
              {data.support_in.map(r => (
                <PhoneDay key={r.user_id} style={{ display: 'block' }}>
                  <div style={{ fontWeight: 600 }}>{r.name} <span style={{ color: '#6B7280', fontWeight: 400 }}>· {t('support.fromStore', 'from {{name}}', { name: r.home_store?.name || '' })}</span></div>
                  <div style={{ fontSize: 13, color: '#374151', marginTop: 2 }}>
                    {r.days.filter(Boolean).map(x => `${dayLabel(t, x!.date)} ${x!.segments.length ? formatSegments(x!.segments) : t('support.hoursNotSet', 'Hours not set')}`).join(' · ')}
                  </div>
                </PhoneDay>
              ))}
            </Card>
          )}
          <Muted style={{ marginTop: 4, marginBottom: 12 }}>
            {t('schedule.legend', '● = changed for that day only · Holiday = store holiday (not a working day unless you add hours) · Lateness counts after {{grace}} min.', { grace: data.grace })}
          </Muted>
        </>
      )}

      {data && data.staff.length > 0 && (
        (data.breaks?.length || (data.notes || '').trim())
          ? <RulesCards breaks={data.breaks || []} notes={data.notes || ''} t={t} />
          : (
            <Row style={{ marginTop: 8 }}>
              <Muted>{t('roster.noRules', 'No shift rules yet.')}</Muted>
              <Button size="small" variant="outline" onClick={() => setRulesOpen(true)}>{t('roster.addRules', 'Add shift rules')}</Button>
            </Row>
          )
      )}

      {rulesOpen && data && (
        <RosterRulesModal
          restaurantId={restaurantId} presets={data.presets || []} breaks={data.breaks || []} notes={data.notes || ''}
          onClose={() => setRulesOpen(false)} onSaved={() => { setRulesOpen(false); load(); }}
        />
      )}
      {weekly && (
        <WeeklyHoursModal restaurantId={restaurantId} staff={weekly} presets={data?.presets || []} supportStores={supportStores} onClose={() => setWeekly(null)} onSaved={() => { setWeekly(null); load(); }} />
      )}
      {dayEdit && (
        <DayShiftModal
          restaurantId={restaurantId} staff={dayEdit.staff} day={dayEdit.day}
          onClose={() => setDayEdit(null)} onSaved={() => { setDayEdit(null); load(); }}
          onOpenWeekly={() => { const s = dayEdit.staff; setDayEdit(null); setWeekly(s); }}
          supportStores={supportStores}
          presets={data?.presets || []}
        />
      )}
    </>
  );
};

export default ScheduleTab;
