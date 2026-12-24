/** «오늘의 할 일» 공용 모양 — 누구 앞 칩 · 업무 한 줄 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { formatDateTime } from '../../utils/dateFormat';
import { formatCalendarDate } from '../../components/Common/CalendarPicker';
import { Priority, Shift, StoreTask } from './storeTasksApi';

export const Section = styled.section`
  margin-bottom: 20px;
`;
export const SectionHead = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
`;
export const SectionTitle = styled.h3`
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
`;
export const Card = styled.div`
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  padding: 4px 16px;
`;
export const Hint = styled.p`
  margin: 0;
  color: #6B7280;
  font-size: 13px;
  line-height: 1.5;
`;
export const ErrorLine = styled.div`
  margin-bottom: 12px;
  padding: 10px 14px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
  color: #B91C1C;
  border-radius: 8px;
  font-size: 13px;
`;
export const Chip = styled.span<{ $tone?: 'urgent' | 'important' }>`
  display: inline-block;
  padding: 1px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid ${p => (p.$tone === 'urgent' ? '#EF4444' : '#635BFF')};
  color: ${p => (p.$tone === 'urgent' ? '#FFFFFF' : '#4F46E5')};
  background: ${p => (p.$tone === 'urgent' ? '#EF4444' : p.$tone === 'important' ? '#EEF2FF' : '#FFFFFF')};
`;
const Line = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 0;
  min-height: 52px;
  & + & { border-top: 1px solid #F3F4F6; }
`;
/** 글 칸은 180px 밑으로 줄지 않는다 — 단추와 한 줄에 못 들어가면 단추가 아랫줄로 간다(폰·좁은 서랍) */
const Main = styled.div`
  flex: 1 1 180px;
  min-width: 0;
`;
const Buttons = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-left: auto;
  max-width: 100%;
  > button { flex-shrink: 0; min-height: 40px; }
  @media (max-width: 768px) { > button { min-height: 44px; } }
`;
const Chips = styled.span`
  display: inline-flex;
  gap: 6px;
  margin-right: 8px;
  vertical-align: 1px;
`;
const Text = styled.span<{ $done: boolean }>`
  font-size: 14px;
  color: ${p => (p.$done ? '#6B7280' : '#111827')};
  text-decoration: ${p => (p.$done ? 'line-through' : 'none')};
  overflow-wrap: anywhere;
`;
const Sub = styled.div<{ $late?: boolean }>`
  margin-top: 2px;
  font-size: 12px;
  color: ${p => (p.$late ? '#B91C1C' : '#6B7280')};
  overflow-wrap: anywhere;
`;

const PosCheck = styled.label<{ $off: boolean }>`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  font-size: 13px;
  color: ${p => (p.$off ? '#9CA3AF' : '#111827')};
  cursor: ${p => (p.$off ? 'not-allowed' : 'pointer')};
  input { width: 18px; height: 18px; accent-color: #635BFF; }
`;

/** 중요도를 바꿀 때 «POS 에 표시» 기본값 — 긴급 켜짐 · 중요·보통 꺼짐 (설계 §5-2) */
export const posDefault = (p: Priority): boolean => p === 'urgent';

/** «POS 에 표시» — 중요·긴급만 켤 수 있다. 보통이면 꺼지고 잠김(서버도 같은 규칙) */
export const PosAlertCheck: React.FC<{ priority: Priority; checked: boolean; onChange: (v: boolean) => void }> = ({ priority, checked, onChange }) => {
  const { t } = useTranslation('tasks');
  const off = priority === 'normal';
  return (
    <PosCheck $off={off} title={off ? t('form.posOnly') : undefined}>
      <input type="checkbox" checked={!off && checked} disabled={off} onChange={e => onChange(e.target.checked)} data-testid="pos-alert" />
      {t('form.pos')}
    </PosCheck>
  );
};

export function useAudienceLabel(shifts: Shift[]) {
  const { t } = useTranslation('tasks');
  return (x: Pick<StoreTask, 'audience' | 'shift_id' | 'assignee'>): string => {
    if (x.audience === 'shift') return shifts.find(s => s.id === x.shift_id)?.label || t('who.shift');
    if (x.audience === 'person') return x.assignee?.name || t('who.person');
    return t(`who.${x.audience}`);
  };
}

interface TaskLineProps {
  task: StoreTask;
  shifts: Shift[];
  today: string;
  tz: string;
  busy?: boolean;
  onToggle?: (task: StoreTask) => void;   // 없으면 단추 없음(지난 날 못 한 줄)
  onRead?: (task: StoreTask) => void;     // 학습 미션 «읽고 확인» — 매장 기기·매장 사람에게만 넘긴다
  extra?: React.ReactNode;
  more?: React.ReactNode;                 // 폰 «⋯» — 단추 줄 맨 끝
}

export const TaskLine: React.FC<TaskLineProps> = ({ task, shifts, today, tz, busy, onToggle, onRead, extra, more }) => {
  const { t, i18n } = useTranslation('tasks');
  const label = useAudienceLabel(shifts);
  const done = task.status === 'done';
  const when = !task.due_date ? '' : [
    task.due_date === today ? t('due.today') : t('due.on', { date: formatCalendarDate(task.due_date, i18n.language) }),
    task.due_time,
  ].filter(Boolean).join(' ');
  const canRead = !!onRead && task.audience === 'each' && !done;
  const sub = done
    ? t(task.audience === 'each' ? 'mission.closedBy' : 'doneBy', { name: task.done_by || '—', at: formatDateTime(task.done_at || '', tz) })
    : [task.late && t('late'), when].filter(Boolean).join(' · ');
  return (
    <Line data-testid={`task-${task.id}`}>
      <Main>
        <Chips>
          <Chip>{label(task)}{task.mission ? ` ${task.mission.read}/${task.mission.total}` : ''}</Chip>
          {!done && task.priority !== 'normal' && <Chip $tone={task.priority}>{t(`priority.${task.priority}`)}</Chip>}
        </Chips>
        <Text $done={done}>{task.title}</Text>
        {task.note && <Sub>{task.note}</Sub>}
        {task.manual && <Sub>{t('mission.manualLine', { title: task.manual.title })}</Sub>}
        {sub && <Sub $late={!done && task.late}>{sub}</Sub>}
      </Main>
      {(extra || canRead || onToggle || more) && (
        <Buttons>
          {extra}
          {canRead && (
            <Button type="button" variant="primary" size="small" onClick={() => onRead?.(task)}>{t('mission.read')}</Button>
          )}
          {onToggle && (
            <Button type="button" variant="secondary" size="small" disabled={busy} onClick={() => onToggle(task)}>
              {done ? t('undo') : task.audience === 'each' ? t('mission.close') : t('markDone')}
            </Button>
          )}
          {more}
        </Buttons>
      )}
    </Line>
  );
};
