/**
 * RA «Schedule» 탭 — 주 단위 근무표(근무표 설계 .claude/fable-design-20261128-attendance-roster.md §4-1).
 * 직원 × 요일. 연필 = 주간 기본 창, 칸 클릭 = «이 날만» 창. 칸 내용은 서버가 정한 하루(GET /schedule) 그대로.
 * 폰(<768px)은 표 대신 직원 카드(가로 스크롤 없음).
 * 근무지원(2026-11-29 · .claude/fable-design-20261129-attendance-support.md §4): 칸에 «→ 매장» · 표 아래 «Support from other stores»(읽기만).
 */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../../components/UI/DataTable';
import { IconButton } from '../../../components/UI/TableComponents';
import { Button } from '../../../components/UI/Button';
import { attendanceApi, ScheduleDay, ScheduleStaff, SupportInRow, StoreRef, addDays, todayIn, WEEKDAY_KEYS, weekdayOf, dayLabel, formatSegments } from '../attendanceApi';
import { Card, Muted, Row, Spacer, ErrorBox, InfoBox, Dot, PersonCard, PersonName } from '../attendanceStyles';
import WeeklyHoursModal from '../WeeklyHoursModal';
import DayShiftModal from '../DayShiftModal';

interface ScheduleData {
  week_start: string;
  dates: string[];
  today: string;
  grace: number;
  holidays: { date: string; name: string; kind: string }[];
  staff: ScheduleStaff[];
  support_in?: SupportInRow[];
}

// 칸 하나 — 표 칸 안을 채우는 단추 모양(클릭 = «이 날만» 창). 공용 Button 은 칸 전체 채우기·색 구분이 안 돼 div+role 로 둔다.
const DayBox = styled.div<{ $kind: string; $today?: boolean; $unset?: boolean }>`
  position: relative;
  min-height: 44px;
  padding: 6px 8px;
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
// 다른 매장에서 일하는 날 표시 — 글자 칩(색은 «이 날만» 표시 계열)
const PlaceChip = styled.div`
  margin-top: 2px;
  font-size: 12px;
  font-weight: 600;
  color: #635BFF;
  overflow-wrap: anywhere;
`;
const Desktop = styled.div`
  @media (max-width: 767px) { display: none; }
`;
const Phone = styled.div`
  display: none;
  @media (max-width: 767px) { display: block; }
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
  useEffect(() => {
    attendanceApi<{ stores: StoreRef[] }>(restaurantId, '/support/stores').then(r => setSupportStores(r.ok ? (r.data?.stores || []) : []));
  }, [restaurantId]);

  const load = useCallback(async () => {
    const r = await attendanceApi<ScheduleData>(restaurantId, `/schedule?week=${week}`);
    if (r.ok) { setData(r.data); setError(''); } else setError(r.message || t('errors.load', 'Could not load'));
  }, [restaurantId, week, t]);
  useEffect(() => { load(); }, [load]);

  const range = data ? `${dayLabel(t, data.dates[0])} – ${dayLabel(t, data.dates[6])} ${data.dates[6].slice(0, 4)}` : '';
  const anyHours = !!data?.staff.some(s => Object.keys(s.shift_times || {}).length || s.days.some(d => d.source === 'override' && d.kind === 'work'));

  const cell = (s: ScheduleStaff, d: ScheduleDay) => {
    const unset = d.kind === 'work' && !d.segments.length && !d.place;
    let content: React.ReactNode;
    if (d.kind === 'leave') content = <><Dot color={d.leave?.color} />{t('schedule.leaveCell', 'Leave · {{type}}', { type: d.leave?.type || '' })}{d.leave?.half_day ? ` (${d.leave.half_day.toUpperCase()})` : ''}</>;
    else if (d.kind === 'holiday') content = t('schedule.holiday', 'Holiday');
    else if (d.kind === 'rest') content = t('schedule.rest', 'Rest');
    else if (unset) content = <span style={{ color: '#B45309' }}>{t('schedule.setHours', 'Set hours')}</span>;
    else if (d.kind === 'work' && !d.segments.length) content = <span style={{ color: '#6B7280' }}>{t('support.hoursNotSet', 'Hours not set')}</span>;
    else content = d.segments.map((g, i) => <div key={i}>{g.start}–{g.end}</div>);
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
        {d.place && <PlaceChip data-testid={`sched-place-${s.user_id}-${d.date}`}>→ {d.place.name || `#${d.place.id}`}</PlaceChip>}
      </DayBox>
    );
  };

  return (
    <>
      <Card>
        <Row>
          <Button size="small" variant="outline" onClick={() => setWeek(addDays(data?.week_start || week, -7))} aria-label={t('schedule.prevWeek', 'Previous week')}>‹</Button>
          <strong style={{ color: '#0A2540' }}>{range}</strong>
          <Button size="small" variant="outline" onClick={() => setWeek(addDays(data?.week_start || week, 7))} aria-label={t('schedule.nextWeek', 'Next week')}>›</Button>
          <Button size="small" variant="secondary" onClick={() => setWeek(todayIn(timeZone))}>{t('schedule.thisWeek', 'This week')}</Button>
          <Spacer />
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

      {data && data.staff.length > 0 && (
        <>
          <Desktop>
            <DataTableContainer>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('fields.staff', 'Staff')}</DataTableHeaderCell>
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
                  </tr>
                </DataTableHead>
                <tbody>
                  {data.staff.map(s => (
                    <DataTableRow key={s.user_id}>
                      <DataTableCell>
                        <Row gap={8} style={{ flexWrap: 'nowrap' }}>
                          <span style={{ fontWeight: 600 }}>{s.name}</span>
                          <Spacer />
                          <IconButton onClick={() => setWeekly(s)} title={t('schedule.weeklyHours', 'Weekly hours')} data-testid={`sched-weekly-${s.user_id}`}>{editIcon}</IconButton>
                        </Row>
                      </DataTableCell>
                      {s.days.map(d => <DataTableCell key={d.date} style={{ minWidth: 104, padding: 6 }}>{cell(s, d)}</DataTableCell>)}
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
          <Muted style={{ marginTop: 4 }}>
            {t('schedule.legend', '● = changed for that day only · Holiday = store holiday (not a working day unless you add hours) · Lateness counts after {{grace}} min.', { grace: data.grace })}
          </Muted>
        </>
      )}

      {weekly && (
        <WeeklyHoursModal restaurantId={restaurantId} staff={weekly} onClose={() => setWeekly(null)} onSaved={() => { setWeekly(null); load(); }} />
      )}
      {dayEdit && (
        <DayShiftModal
          restaurantId={restaurantId} staff={dayEdit.staff} day={dayEdit.day}
          onClose={() => setDayEdit(null)} onSaved={() => { setDayEdit(null); load(); }}
          onOpenWeekly={() => { const s = dayEdit.staff; setDayEdit(null); setWeekly(s); }}
          supportStores={supportStores}
        />
      )}
    </>
  );
};

export default ScheduleTab;
