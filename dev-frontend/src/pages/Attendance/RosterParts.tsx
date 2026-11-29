/**
 * 근무표 보드 작은 조각 — 화면(Schedule 탭)과 인쇄(RosterPrintPage)가 같이 쓴다 (fable-design-20261129-roster-board §4-2·§4-6).
 * 숫자(주간 계획 시간)는 서버 weekTotals 값 그대로 — 여기서 계산하지 않는다.
 */
import React from 'react';
import styled from 'styled-components';
import { MealBreak, ScheduleDay, WeekTotals, hoursText } from './attendanceApi';
import { CHIP } from './rosterColors';

type T = (k: string, d?: any, o?: any) => string;

export const Chip = styled.div<{ $tone: 'home' | 'away' | 'off' }>`
  border-radius: 8px;
  padding: 5px 6px;
  line-height: 1.3;
  font-size: 13px;
  background: ${p => CHIP[p.$tone].bg};
  border-left: 3px solid ${p => (p.$tone === 'off' ? 'transparent' : (CHIP[p.$tone] as { edge: string }).edge)};
  color: ${p => (p.$tone === 'off' ? CHIP.off.ink : '#111827')};
  text-align: ${p => (p.$tone === 'off' ? 'center' : 'left')};
  font-weight: ${p => (p.$tone === 'off' ? 700 : 400)};
  overflow-wrap: anywhere;
  > b { display: block; font-size: 12px; color: ${p => (p.$tone === 'off' ? 'inherit' : (CHIP[p.$tone] as { ink: string }).ink)}; }
  > span { display: block; white-space: nowrap; font-variant-numeric: tabular-nums; }
`;

/** 근무 날 칩(이 매장 · 다른 매장). 쉼·휴가·휴일·시간 미정은 호출하는 쪽이 그린다 */
export const WorkChip: React.FC<{ day: ScheduleDay; t: T; placeTestId?: string }> = ({ day, t, placeTestId }) => {
  const away = !!day.place;
  const names = Array.from(new Set(day.segments.map(s => s.label).filter(Boolean))).join(' · ');
  const head = away ? `→ ${day.place!.name || `#${day.place!.id}`}${names ? ` · ${names}` : ''}` : names;
  return (
    <Chip $tone={away ? 'away' : 'home'}>
      {head && <b data-testid={away ? placeTestId : undefined}>{head}</b>}
      {day.segments.length
        ? day.segments.map((g, i) => <span key={i}>{g.start}–{g.end}</span>)
        : <span style={{ color: '#6B7280' }}>{t('support.hoursNotSet', 'Hours not set')}</span>}
    </Chip>
  );
};

export const OffChip: React.FC<{ t: T }> = ({ t }) => <Chip $tone="off">{t('roster.off', 'Off')}</Chip>;

/**
 * 주간 계획 시간 칸 — 줄마다 짧게(칸이 좁아도 중간에서 안 끊기게):
 *   «60 h work» / «66 h incl. meals» / «6 days» · 식사 규칙이 없으면 «66 h» / «6 days» · 미정 날이 있으면 «Hours not set: 1 day»
 * 단·복수는 i18next _one/_other(프로젝트 방식).
 */
const Small = styled.div`
  font-size: 12px;
  color: #6B7280;
  white-space: nowrap;
`;
export const WeekHours: React.FC<{ week?: WeekTotals; hasBreaks: boolean; t: T }> = ({ week, hasBreaks, t }) => {
  if (!week) return null;
  const unset = week.unset_days > 0
    ? <Small style={{ color: '#B45309' }}>{t('roster.unsetDays', { count: week.unset_days, defaultValue: 'Hours not set: {{count}} days' })}</Small>
    : null;
  if (week.work_days === 0) {
    return (
      <div style={{ textAlign: 'right' }}>
        <div style={{ color: '#9CA3AF' }}>—</div>
        {unset}
      </div>
    );
  }
  return (
    <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
      <div style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
        {hasBreaks ? t('roster.work', '{{h}} work', { h: hoursText(week.net_minutes) }) : hoursText(week.gross_minutes)}
      </div>
      {hasBreaks && <Small>{t('roster.inclMeals', '{{h}} incl. meals', { h: hoursText(week.gross_minutes) })}</Small>}
      <Small>{t('roster.daysCount', { count: week.work_days, defaultValue: '{{count}} days' })}</Small>
      {unset}
    </div>
  );
};

/** 식사 규칙 문장 — «40-minute meal between 14:00 and 17:00» */
export const mealSentence = (b: MealBreak, t: T) => t('roster.mealLine', '{{min}}-minute meal between {{from}} and {{to}}', { min: b.minutes, from: b.from, to: b.to });

const Cards = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr));
  gap: 16px;
`;
const NoteCard = styled.div`
  background: #F9FAFB;
  border: 1px solid #F3F4F6;
  border-radius: 12px;
  padding: 16px 18px;
  > h4 { margin: 0 0 8px; font-size: 15px; color: #0A2540; }
  > ul { margin: 0; padding-left: 18px; color: #4B5563; font-size: 14px; line-height: 1.5; }
  > ul > li + li { margin-top: 4px; }
  @media print { break-inside: avoid; }
`;

/** 식사 + 매장 메모 카드(읽기) — 둘 다 비면 null */
export const RulesCards: React.FC<{ breaks: MealBreak[]; notes: string; t: T }> = ({ breaks, notes, t }) => {
  const lines = (notes || '').split('\n').map(s => s.trim()).filter(Boolean);
  if (!breaks.length && !lines.length) return null;
  return (
    <Cards data-testid="roster-rules">
      {breaks.length > 0 && (
        <NoteCard>
          <h4>{t('roster.meals', 'Meals')}</h4>
          <ul>
            {breaks.map((b, i) => <li key={i}>{mealSentence(b, t)}.</li>)}
          </ul>
        </NoteCard>
      )}
      {lines.length > 0 && (
        <NoteCard>
          <h4>{t('roster.storeNotes', 'Store notes')}</h4>
          <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </NoteCard>
      )}
    </Cards>
  );
};
