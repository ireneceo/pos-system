/**
 * 근무표 인쇄 — /restaurant/:restaurantId/attendance/roster-print?week=YYYY-MM-DD (fable-design-20261129-roster-board §4-6)
 * 브라우저 인쇄(window.print) — 🔒 주방·빌 인쇄 경로(billPrint 등)와 무관, import 하지 않는다.
 * 앱 틀이 없는 전체 화면 경로(App.tsx «FULL-SCREEN ROUTES» — Time Clock 과 같은 자리)라 MainLayout 을 건드리지 않는다.
 * A4 가로: 1쪽 주 표(요일이 줄 · 직원이 칸 · 6명씩 나눔) + 주간 시간 + 규칙 / 2쪽~ 시간 막대.
 * 날짜는 서버가 준 'YYYY-MM-DD' 와 dayLabel 만 쓴다(브라우저 시계로 날짜를 만들지 않음).
 */
import React, { useEffect, useState } from 'react';
import styled, { createGlobalStyle } from 'styled-components';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { DataTableContainer, DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell } from '../../components/UI/DataTable';
import { attendanceApi, MealBreak, ScheduleStaff, ShiftPreset, StoreHours, StoreRef, SupportInRow, dayLabel } from './attendanceApi';
import { WorkChip, OffChip, WeekHours, RulesCards, Chip } from './RosterParts';
import RosterTimeline, { timelineAxis } from './RosterTimeline';
import { staffColorMap } from './rosterColors';

interface Data {
  week_start: string;
  dates: string[];
  today: string;
  holidays: { date: string; name: string; kind: string }[];
  staff: ScheduleStaff[];
  support_in?: SupportInRow[];
  store?: StoreRef;
  presets?: ShiftPreset[];
  breaks?: MealBreak[];
  notes?: string;
  hours?: StoreHours | null;
}

const PrintGlobal = createGlobalStyle`
  @page { size: A4 landscape; margin: 10mm; }
  @media print {
    body { background: #FFFFFF !important; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    /* 앱 바깥 틀의 높이·넘침 잠금을 이 인쇄 화면 위쪽 사슬만 풀어 여러 쪽으로 이어지게(공용 파일 무접촉) */
    html, body, #root, *:has([data-testid='roster-print']) {
      height: auto !important; min-height: 0 !important; max-height: none !important;
      overflow: visible !important; position: static !important;
    }
    /* 화면 위에 떠 있는 안내창(앱 설치 안내·알림)은 종이에 안 찍는다 */
    [style*='position: fixed'] { display: none !important; }
    /* 바깥 틀 바탕색이 빈 곳에 찍히지 않게 */
    html, body, #root, *:has([data-testid='roster-print']) { background: #FFFFFF !important; min-height: 0 !important; }
  }
`;
const Root = styled.div`
  background: #FFFFFF;
  color: #111827;
  min-height: 100vh;
  padding: 24px max(4vw, 16px);
  max-width: 1240px;
  margin: 0 auto;
  /* 인쇄: 화면 높이(100vh) 잠금을 풀어 마지막 쪽에 빈 회색 덩어리가 안 남게(보드 점검 M4) */
  @media print { padding: 0; max-width: none; min-height: 0; }
`;
const Toolbar = styled.div`
  display: flex;
  gap: 8px;
  margin-bottom: 20px;
  @media print { display: none; }
`;
const Title = styled.h1`
  font-size: 26px;
  @media print { font-size: 20px; }
  margin: 0 0 4px;
  color: #0A2540;
`;
const Sub = styled.div`
  color: #6B7280;
  font-size: 14px;
  margin-bottom: 18px;
  @media print { margin-bottom: 8px; font-size: 12px; }
`;
const H2 = styled.h2`
  font-size: 18px;
  margin: 0 0 4px;
  color: #0A2540;
`;
// 공용 DataTable 을 쓰고 인쇄용 간격만 덧댄다(새 표 스타일 금지)
const PrintTableWrap = styled.div`
  margin-bottom: 18px;
  @media print {
    margin-bottom: 10px;
    td, th { padding-top: 3px !important; padding-bottom: 3px !important; }
    td > div { padding-top: 2px; padding-bottom: 2px; font-size: 12px; }
  }
  th.day { width: 110px; font-weight: 700; color: #0A2540; }
  @media print { break-inside: avoid; > div { box-shadow: none; } }
`;
const Page2 = styled.section`
  margin-top: 28px;
  @media print { break-before: page; margin-top: 0; }
`;
const Dot = styled.i`
  display: inline-block;
  width: 12px;
  height: 12px;
  border-radius: 3px;
  margin-right: 6px;
  vertical-align: -1px;
`;

const RosterPrintPage: React.FC = () => {
  const { t } = useTranslation('attendance');
  const navigate = useNavigate();
  const { restaurantId = '' } = useParams<{ restaurantId: string }>();
  const [params] = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const w = params.get('week');
    attendanceApi<Data>(restaurantId, `/schedule${w ? `?week=${encodeURIComponent(w)}` : ''}`).then(r => {
      if (r.ok) setData(r.data); else setError(r.message || t('errors.load', 'Could not load'));
    });
  }, [restaurantId, params, t]);

  if (error) return <Root>{error}</Root>;
  if (!data) return <Root>{t('common.loading', 'Loading…')}</Root>;

  const breaks = data.breaks || [];
  const colors = staffColorMap(data.staff.map(s => s.user_id));
  // 한 주 내내 시간 미정인 사람은 표 칸에서 빼고 표 아래 한 줄로(보드 점검 M5)
  const allUnset = data.staff.filter(s => s.week && s.week.work_days === 0 && s.week.unset_days > 0);
  const shown = data.staff.filter(s => !allUnset.includes(s));
  const groups: ScheduleStaff[][] = [];
  for (let i = 0; i < shown.length; i += 6) groups.push(shown.slice(i, i + 6));
  const weekRange = `${dayLabel(t, data.dates[0])} – ${dayLabel(t, data.dates[6])} ${data.dates[6].slice(0, 4)}`;
  const presetLine = (data.presets || []).map(p => `${p.label} ${p.start}–${p.end}`).join(' · ');
  const storeName = data.store?.name || '';

  const cellFor = (s: ScheduleStaff, i: number) => {
    const d = s.days[i];
    if (!d) return null;
    if (d.kind === 'rest') return <OffChip t={t} />;
    if (d.kind === 'leave') return <Chip $tone="off">{t('roster.leave', 'Leave')}</Chip>;
    if (d.kind === 'holiday') return <Chip $tone="off">{t('schedule.holiday', 'Holiday')}</Chip>;
    if (d.kind === 'work' && !d.segments.length && !d.place) return <Chip $tone="off" style={{ fontWeight: 400 }}>–</Chip>;
    return <WorkChip day={d} t={t} />;
  };

  return (
    <Root data-testid="roster-print">
      <PrintGlobal />
      <Toolbar>
        <Button variant="secondary" onClick={() => navigate(-1)}>{t('roster.back', 'Back')}</Button>
        <Button variant="primary" onClick={() => window.print()} data-testid="roster-print-go">{t('roster.print', 'Print')}</Button>
      </Toolbar>
      <Title>{t('roster.printTitle', '{{store}} weekly staff roster', { store: storeName })}</Title>
      <Sub>{weekRange}{presetLine ? ` · ${presetLine}` : ''}</Sub>

      <H2>{t('roster.atAGlance', 'Week at a glance')}</H2>
      {breaks.length > 0 && <Sub style={{ marginBottom: 8 }}>{t('roster.hoursNote', 'Work hours exclude planned meals.')}</Sub>}
      {groups.map((g, gi) => (
        <PrintTableWrap key={gi} data-testid={`print-week-${gi}`}>
          <DataTableContainer>
            <DataTable>
              <DataTableHead>
                <tr>
                  <DataTableHeaderCell align="left" className="day">{t('roster.day', 'Day')}</DataTableHeaderCell>
                  {g.map(s => <DataTableHeaderCell key={s.user_id} align="left"><Dot style={{ background: colors.get(s.user_id) }} />{s.name}</DataTableHeaderCell>)}
                </tr>
              </DataTableHead>
              <tbody>
                {data.dates.map((date, i) => (
                  <DataTableRow key={date}>
                    <DataTableCell style={{ fontWeight: 700, color: '#0A2540', whiteSpace: 'nowrap' }}>{dayLabel(t, date)}</DataTableCell>
                    {g.map(s => <DataTableCell key={s.user_id} style={{ padding: 5 }}>{cellFor(s, i)}</DataTableCell>)}
                  </DataTableRow>
                ))}
                <DataTableRow>
                  <DataTableCell style={{ fontWeight: 700, color: '#0A2540' }}>{t('roster.week', 'Week')}</DataTableCell>
                  {g.map(s => <DataTableCell key={s.user_id}><div style={{ display: 'inline-block' }}><WeekHours week={s.week} hasBreaks={breaks.length > 0} t={t} /></div></DataTableCell>)}
                </DataTableRow>
              </tbody>
            </DataTable>
          </DataTableContainer>
        </PrintTableWrap>
      ))}
      {allUnset.length > 0 && (
        <Sub style={{ color: '#B45309' }} data-testid="print-unset-week">
          {t('roster.unsetWeek', 'Hours not set this week: {{names}}', { names: allUnset.map(s => s.name).join(', ') })}
        </Sub>
      )}

      {(breaks.length > 0 || (data.notes || '').trim()) && (
        <>
          <H2 style={{ marginBottom: 10 }}>{t('roster.rulesTitle', 'Shift rules')}</H2>
          <RulesCards breaks={breaks} notes={data.notes || ''} t={t} />
        </>
      )}

      {timelineAxis({ ...data, breaks }) && (
        <Page2>
          <H2>{storeName}</H2>
          <Sub data-testid="print-p2-range">{weekRange}{presetLine ? ` · ${presetLine}` : ''}</Sub>
          <RosterTimeline data={{ ...data, breaks }} />
        </Page2>
      )}
    </Root>
  );
};

export default RosterPrintPage;
