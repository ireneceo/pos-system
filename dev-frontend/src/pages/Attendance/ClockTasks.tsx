/**
 * 출근·퇴근을 찍은 바로 뒤 «오늘» 요약 — 그 사람 근무의 지금·다음 일정, 앞으로 온 업무(최대 5줄) (docs/STORE_TASKS_DESIGN.md §6-5).
 * 읽을 미션이 있으면 맨 위에 «읽고 확인»(3단계) — 나머지는 보기만 한다. 못 읽으면 아무것도 안 그린다 — 출퇴근 화면은 그대로.
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { ClockRow, ClockView } from '../Todos/storeTasksApi';
import { Chip } from '../Todos/storeTasksUi';
import { Button } from '../../components/UI/Button';

const Box = styled.div`
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid #E5E7EB;
  text-align: left;
  font-size: 15px;
  line-height: 1.5;
  overflow-wrap: anywhere;
`;
const Title = styled.div`
  margin-bottom: 8px;
  font-size: 17px;
  font-weight: 700;
`;
const Row = styled.div`
  padding: 6px 0;
`;
const MissionRow = styled(Row)`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  > button { flex-shrink: 0; min-height: 48px; }
`;
const When = styled.span`
  margin-right: 8px;
  font-weight: 600;
`;
const Muted = styled.div`
  font-size: 13px;
  color: var(--pos-text-muted, #425466);
`;

/** 출근 뒤 보여 줄 것이 있나 — 없으면 화면은 예전처럼 3초 뒤 처음으로 */
export const hasClockTasks = (v: ClockView | null): boolean => !!v && v.now_rows.length + v.next_rows.length + v.tasks.length + v.missions.length > 0;

const ClockTasks: React.FC<{ view: ClockView; name: string; onRead: (m: ClockView['missions'][number]) => void }> = ({ view, name, onRead }) => {
  const { t } = useTranslation('tasks');
  const shift = (id: string | null) => view.shifts.find(s => s.id === id)?.label || t('who.shift');
  const line = (r: ClockRow, next: boolean) => (
    <Row key={r.id}>
      <When>{next ? t('clock.next', { time: r.start_time }) : t('clock.now')}</When>
      {r.who === 'team' && <><Chip>{t('who.team')}</Chip>{' '}</>}
      {r.row_type === 'meal' ? t('meal') : r.title}
    </Row>
  );
  return (
    <Box data-testid="clock-tasks">
      <Title>{[t('tabs.today'), ...view.shifts.map(s => s.label)].join(' · ')}</Title>
      {view.missions.map(m => (
        <MissionRow key={m.id}>
          <span><Chip $tone="important">{t('mission.toRead')}</Chip>{' '}{m.title}{m.late && <span style={{ color: '#B91C1C' }}> · {t('late')}</span>}</span>
          <Button type="button" variant="primary" onClick={() => onRead(m)} data-testid={`clock-mission-${m.id}`}>{t('mission.read')}</Button>
        </MissionRow>
      ))}
      {view.now_rows.map(r => line(r, false))}
      {view.next_rows.map(r => line(r, true))}
      {view.tasks.map(x => (
        <Row key={x.id}>
          <Chip>{x.audience === 'person' ? name : x.audience === 'shift' ? shift(x.shift_id) : t(`who.${x.audience}`)}</Chip>{' '}
          {x.priority !== 'normal' && <><Chip $tone={x.priority}>{t(`priority.${x.priority}`)}</Chip>{' '}</>}
          {x.title}{x.late && <span style={{ color: '#B91C1C' }}> · {t('late')}</span>}
        </Row>
      ))}
      {view.more > 0 && <Muted>{t('clock.more', { count: view.more })}</Muted>}
    </Box>
  );
};

export default ClockTasks;
