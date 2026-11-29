/**
 * 근무표 «Timeline» — 날마다 직원별 시간 막대 + 식사 칸 (fable-design-20261129-roster-board §4-3 · 참고 docs/reference-roster).
 * 위치는 전부 % (가로 스크롤 없음). 폰(<768px)은 막대 위에 글 줄(이름·근무·시간·식사) + 얇은 막대(글자 없음).
 * 시간·하루의 답은 서버 GET /schedule 그대로 — 여기서는 그리기만.
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { MealBreak, ScheduleDay, ScheduleStaff, Segment, StoreHours, SupportInRow, WEEKDAY_KEYS, weekdayOf, dayLabel } from './attendanceApi';
import { BAR_TEXT, STAFF_COLORS, mealColor, staffColorMap } from './rosterColors';

export interface TimelineData {
  dates: string[];
  today: string;
  staff: ScheduleStaff[];
  support_in?: SupportInRow[];
  holidays: { date: string; name: string; kind: string }[];
  breaks: MealBreak[];
  hours?: StoreHours | null;
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const span = (g: Segment) => { const s = toMin(g.start); let e = toMin(g.end); if (e <= s) e += 1440; return [s, e] as const; };
const hh = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** 축 — 이 매장에서 일하는 모든 구간의 가장 이른 시작(시 내림) ~ 가장 늦은 끝(시 올림) · 최소 8시간 */
export function timelineAxis(d: TimelineData): [number, number] | null {
  let lo = Infinity; let hi = -Infinity;
  const take = (segs: Segment[]) => segs.forEach(g => { const [s, e] = span(g); lo = Math.min(lo, s); hi = Math.max(hi, e); });
  d.staff.forEach(s => s.days.forEach(day => { if (day.kind === 'work' && !day.place) take(day.segments); }));
  (d.support_in || []).forEach(r => r.days.forEach(x => x && take(x.segments)));
  if (!Number.isFinite(lo)) return null;
  let a = Math.floor(lo / 60) * 60; let b = Math.ceil(hi / 60) * 60;
  if (b - a < 480) b = a + 480;
  return [a, b];
}

const Head = styled.div`
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 14px;
  padding: 6px 0 8px;
  font-size: 12px;
  color: #6B7280;
  @media (max-width: 767px) { grid-template-columns: minmax(0, 1fr); > :first-child { display: none; } }
`;
const Ticks = styled.div`
  position: relative;
  height: 40px;
  > span.t { position: absolute; transform: translateX(-50%); font-variant-numeric: tabular-nums; }
  > span.pa { position: absolute; top: 20px; height: 18px; border-radius: 4px; font-size: 11px; line-height: 18px; text-align: center; overflow: hidden; white-space: nowrap; }
  @media (max-width: 599px) { > span.t.odd { display: none; } }
`;
const Day = styled.div<{ $today?: boolean }>`
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 14px;
  padding: 12px 0;
  border-bottom: 1px solid #E5E7EB;
  /* 오늘 표시는 그림자 띠로 — 테두리·안쪽 여백을 주면 막대가 시 눈금과 어긋난다 */
  box-shadow: ${p => (p.$today ? 'inset 3px 0 0 #635BFF' : 'none')};
  > :first-child { padding-left: ${p => (p.$today ? '10px' : '0')}; }
  > :first-child b { color: ${p => (p.$today ? '#635BFF' : '#0A2540')}; }
  /* 폰은 한 단이라 띠가 막대 글자를 가린다 — 띠 없이 요일 글자색으로만 */
  @media (max-width: 767px) { box-shadow: none; > :first-child { padding-left: 0; } }
  @media print { break-inside: avoid; padding-top: 5px; padding-bottom: 5px; }
  @media (max-width: 767px) { grid-template-columns: minmax(0, 1fr); gap: 8px; }
`;
const Label = styled.div`
  > b { display: block; font-size: 15px; color: #0A2540; }
  > small { display: block; color: #6B7280; font-size: 12px; line-height: 1.45; }
  > small.off { color: #8A6B66; }
  @media (max-width: 767px) { display: flex; flex-wrap: wrap; gap: 2px 12px; align-items: baseline; }
`;
const Track = styled.div<{ $grid: number }>`
  position: relative;
  display: grid;
  gap: 6px;
  padding: 2px 0;
  background: repeating-linear-gradient(90deg, #EEF0F3 0 1px, transparent 1px ${p => `calc(100% / ${p.$grid})`});
  @media (max-width: 767px) { gap: 12px; }
`;
const Row = styled.div`
  position: relative;
  z-index: 1;
`;
const Viz = styled.div<{ $meals: boolean }>`
  position: relative;
  height: ${p => (p.$meals ? '58px' : '34px')};
  @media (max-width: 767px) { height: ${p => (p.$meals ? '28px' : '16px')}; }
  @media print { height: ${p => (p.$meals ? '38px' : '22px')}; }
`;
const Bar = styled.div<{ $c: string; $dashed?: boolean; $click?: boolean }>`
  position: absolute;
  top: 0;
  height: 34px;
  border-radius: 7px;
  background: ${p => p.$c};
  border: ${p => (p.$dashed ? `2px dashed ${BAR_TEXT}66` : '0')};
  color: ${BAR_TEXT};
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  white-space: nowrap;
  overflow: hidden;
  cursor: ${p => (p.$click ? 'pointer' : 'default')};
  &:focus-visible { outline: 3px solid rgba(99, 91, 255, 0.45); }
  > .tag { margin-left: auto; font-size: 12px; background: rgba(255, 255, 255, 0.6); border-radius: 4px; padding: 1px 6px; }
  @media (max-width: 1100px) { > .tag { display: none; } }
  @media (max-width: 767px) { height: 16px; font-size: 0; padding: 0; }
  @media print { height: 22px; font-size: 11px; padding: 0 8px; }
`;
const Meals = styled.div`
  position: absolute;
  top: 39px;
  left: 0;
  right: 0;
  height: 18px;
  @media (max-width: 767px) { top: 19px; height: 9px; > div > span { display: none; } }
  @media print { top: 25px; height: 13px; }
`;
const MealBox = styled.div<{ $bg: string; $edge: string; $ink: string }>`
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 5px;
  border: 1.5px dashed ${p => p.$edge};
  background: ${p => p.$bg};
  color: ${p => p.$ink};
  font-size: 11px;
  line-height: 15px;
  padding: 0 5px;
  @media print { font-size: 9px; line-height: 10px; }
  white-space: nowrap;
  overflow: hidden;
`;
const Txt = styled.div`
  display: none;
  font-size: 14px;
  line-height: 1.5;
  margin-bottom: 4px;
  > .ln { display: block; color: #6B7280; font-size: 13px; }
  @media (max-width: 767px) { display: block; }
`;
const Closed = styled.div<{ $warn?: boolean }>`
  height: 34px;
  border-radius: 7px;
  background: ${p => (p.$warn ? 'transparent' : '#F1EFEC')};
  color: ${p => (p.$warn ? '#B45309' : '#8A6B66')};
  display: flex;
  align-items: center;
  justify-content: ${p => (p.$warn ? 'flex-start' : 'center')};
  font-weight: ${p => (p.$warn ? 500 : 700)};
  font-size: 13px;
  letter-spacing: ${p => (p.$warn ? 0 : '0.08em')};
`;
const Legend = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 13px;
  color: #6B7280;
  margin: 0 0 8px;
  > span > i { display: inline-block; width: 12px; height: 12px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
`;

interface Props {
  data: TimelineData;
  /** 집 직원 막대를 누르면 그 날 «이 날만» 창 — 인쇄에서는 없음 */
  onEdit?: (staff: ScheduleStaff, day: ScheduleDay) => void;
}

const RosterTimeline: React.FC<Props> = ({ data, onEdit }) => {
  const { t } = useTranslation('attendance');
  // 이 매장 구간이 없어도 다른 매장 근무 날이 있으면 «At 매장: …» 을 보여 주려고 기본 축(09–17)으로 그린다
  const axis = timelineAxis(data) || (data.staff.some(s => s.days.some(d => d.kind === 'work' && d.place)) ? [540, 1020] as [number, number] : null);
  if (!axis) return null;
  const [a0, a1] = axis;
  const width = a1 - a0;
  const pos = (m: number) => `${(((m - a0) / width) * 100).toFixed(2)}%`;
  const wid = (m: number) => `${((m / width) * 100).toFixed(2)}%`;
  const hoursN = width / 60;
  const colors = staffColorMap([...data.staff.map(s => s.user_id), ...(data.support_in || []).map(r => r.user_id)]);
  const breaks = data.breaks || [];
  // 한 주 내내 시간 미정인 사람 — 날마다 되풀이하지 않고 범례 아래 한 번만(보드 점검 M5)
  const allUnset = new Set(data.staff.filter(s => s.week && s.week.work_days === 0 && s.week.unset_days > 0).map(s => s.user_id));

  /** 이 막대 범위로 자른 식사 칸 */
  const mealBoxes = (s: number, e: number) => breaks.flatMap((b, i) => {
    const out: { a: number; z: number; b: MealBreak; i: number }[] = [];
    for (const shift of [0, 1440]) {
      const a = Math.max(s, toMin(b.from) + shift); const z = Math.min(e, toMin(b.to) + shift);
      if (z > a) out.push({ a, z, b, i });
    }
    return out;
  });
  const mealText = (s: number, e: number) => mealBoxes(s, e).map(m => t('roster.mealShort', 'Meal {{min}} min {{from}}–{{to}}', { min: m.b.minutes, from: hh(m.a), to: hh(m.z) })).join(' · ');

  const renderBar = (key: string, name: string, color: string, segs: Segment[], opts: { dashed?: boolean; from?: string | null; onClick?: () => void }) => {
    const label = Array.from(new Set(segs.map(g => g.label).filter(Boolean))).join(' · ');
    const duty = segs.map(g => g.duty).find(Boolean);
    return (
      <Row key={key} data-testid={`tl-row-${key}`}>
        <Txt>
          <b>{name}</b>{label ? ` · ${label}` : ''} {segs.map(g => `${g.start}–${g.end}`).join(' · ')}
          {opts.from && <span className="ln">{t('support.fromStore', 'from {{name}}', { name: opts.from })}</span>}
          {segs.map((g, i) => { const [s, e] = span(g); const mt = mealText(s, e); return mt ? <span className="ln" key={i}>{mt}</span> : null; })}
          {duty && <span className="ln" style={{ color: '#374151' }}>{t('roster.beforeLeaving', 'Before leaving: {{duty}}', { duty })}</span>}
        </Txt>
        <Viz $meals={breaks.length > 0}>
          {segs.map((g, i) => {
            const [s, e] = span(g);
            return (
              <React.Fragment key={i}>
                <Bar
                  $c={color} $dashed={opts.dashed} $click={!!opts.onClick}
                  style={{ left: pos(s), width: wid(e - s) }}
                  role={opts.onClick ? 'button' : undefined} tabIndex={opts.onClick ? 0 : undefined}
                  onClick={opts.onClick}
                  onKeyDown={opts.onClick ? (ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); opts.onClick!(); } }) : undefined}
                  title={`${name} · ${g.start}–${g.end}`}
                  data-testid={`tl-bar-${key}-${i}`}
                >
                  <b>{name}</b>{g.label && <span>{g.label}</span>}<span>{g.start}–{g.end}</span>
                  {opts.from && <span>· {t('support.fromStore', 'from {{name}}', { name: opts.from })}</span>}
                  {g.duty && <span className="tag">{g.duty}</span>}
                </Bar>
                {breaks.length > 0 && (
                  <Meals>
                    {mealBoxes(s, e).map((m, j) => {
                      const c = mealColor(m.i);
                      const len = m.z - m.a;
                      return (
                        <MealBox key={j} $bg={c.bg} $edge={c.edge} $ink={c.ink} style={{ left: pos(m.a), width: wid(len) }} title={t('roster.mealShort', 'Meal {{min}} min {{from}}–{{to}}', { min: m.b.minutes, from: hh(m.a), to: hh(m.z) })}>
                          <span>{len >= 90 ? t('roster.mealShort', 'Meal {{min}} min {{from}}–{{to}}', { min: m.b.minutes, from: hh(m.a), to: hh(m.z) }) : `${m.b.minutes}m`}</span>
                        </MealBox>
                      );
                    })}
                  </Meals>
                )}
              </React.Fragment>
            );
          })}
        </Viz>
      </Row>
    );
  };

  return (
    <div data-testid="roster-timeline">
      <Legend>
        {[...data.staff.filter(s => s.days.some(d => d.kind === 'work' && !d.place && d.segments.length)), ...(data.support_in || [])].map(s => (
          <span key={s.user_id}><i style={{ background: colors.get(s.user_id) || STAFF_COLORS[0] }} />{s.name}</span>
        ))}
        {breaks.map((b, i) => { const c = mealColor(i); return <span key={`m${i}`}><i style={{ background: c.bg, border: `1.5px dashed ${c.edge}` }} />{t('roster.mealLegend', '{{min}}-min meal', { min: b.minutes })}</span>; })}
      </Legend>
      {allUnset.size > 0 && (
        <div style={{ fontSize: 13, color: '#B45309', margin: '-2px 0 8px' }} data-testid="tl-unset-week">
          {t('roster.unsetWeek', 'Hours not set this week: {{names}}', { names: data.staff.filter(s => allUnset.has(s.user_id)).map(s => s.name).join(', ') })}
        </div>
      )}
      <Head>
        <span>{t('roster.day', 'Day')}</span>
        <Ticks>
          {Array.from({ length: hoursN + 1 }, (_, i) => (
            <span key={i} className={`t${i % 2 ? ' odd' : ''}`}
              style={{ left: `${((i / hoursN) * 100).toFixed(2)}%`, transform: i === 0 ? 'none' : i === hoursN ? 'translateX(-100%)' : undefined }}>{String(Math.floor((a0 / 60 + i) % 24)).padStart(2, '0')}</span>
          ))}
          {breaks.map((b, i) => {
            const a = Math.max(a0, toMin(b.from)); const z = Math.min(a1, toMin(b.to));
            if (z <= a) return null;
            const c = mealColor(i);
            return <span key={`p${i}`} className="pa" style={{ left: pos(a), width: wid(z - a), background: c.bg, color: c.ink }}>{z - a < 150 ? `${b.minutes}m` : t('roster.mealLegend', '{{min}}-min meal', { min: b.minutes })}</span>;
          })}
        </Ticks>
      </Head>
      {data.dates.map((date, di) => {
        const wd = WEEKDAY_KEYS[weekdayOf(date)];
        const here = data.staff.filter(s => { const d = s.days[di]; return d && d.kind === 'work' && !d.place && d.segments.length; });
        const sup = (data.support_in || []).filter(r => r.days[di] && r.days[di]!.segments.length);
        const off = data.staff.filter(s => s.days[di]?.kind === 'rest').map(s => s.name);
        const leave = data.staff.filter(s => s.days[di]?.kind === 'leave').map(s => s.name);
        const unset = data.staff.filter(s => !allUnset.has(s.user_id) && (() => { const d = s.days[di]; return d && d.kind === 'work' && !d.place && !d.segments.length; })()).map(s => s.name);
        const away = new Map<string, string[]>();
        data.staff.forEach(s => { const d = s.days[di]; if (d && d.kind === 'work' && d.place) { const k = d.place.name || `#${d.place.id}`; away.set(k, [...(away.get(k) || []), s.name]); } });
        const holiday = data.holidays.find(h => h.date === date);
        const closed = !!holiday || !!data.hours?.[wd as keyof StoreHours]?.closed;
        const count = here.length + sup.length;
        return (
          <Day key={date} $today={date === data.today} data-testid={`tl-day-${date}`}>
            <Label>
              <b>{dayLabel(t, date)}</b>
              <small>{count ? t('roster.staffCount', '{{count}} staff', { count }) : (closed ? t('roster.closed', 'Closed') : t('roster.noOne', 'No one scheduled'))}</small>
              {holiday && <small>{holiday.name}</small>}
              {off.length > 0 && <small className="off">{t('roster.offList', 'Off: {{names}}', { names: off.join(', ') })}</small>}
              {leave.length > 0 && <small className="off">{t('roster.leaveList', 'On leave: {{names}}', { names: leave.join(', ') })}</small>}
              {Array.from(away.entries()).map(([store, names]) => <small key={store}>{t('roster.atStore', 'At {{store}}: {{names}}', { store, names: names.join(', ') })}</small>)}
              {unset.length > 0 && <small style={{ color: '#B45309' }}>{t('roster.unsetList', 'Hours not set: {{names}}', { names: unset.join(', ') })}</small>}
            </Label>
            <Track $grid={hoursN}>
              {count === 0
                ? <Closed $warn={!closed}>{closed ? t('roster.closedBlock', 'CLOSED') : t('roster.noOne', 'No one scheduled')}</Closed>
                : (
                  <>
                    {here.map(s => renderBar(`${s.user_id}-${date}`, s.name, colors.get(s.user_id) || STAFF_COLORS[0], s.days[di].segments, { onClick: onEdit ? () => onEdit(s, s.days[di]) : undefined }))}
                    {sup.map(r => renderBar(`in${r.user_id}-${date}`, r.name, colors.get(r.user_id) || STAFF_COLORS[0], r.days[di]!.segments, { dashed: true, from: r.home_store?.name || '' }))}
                  </>
                )}
            </Track>
          </Day>
        );
      })}
    </div>
  );
};

export default RosterTimeline;
