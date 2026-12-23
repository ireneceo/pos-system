/** POS 위 서랍 — 지금 시간대 · POS 에 뜬 업무 · 열린 업무. POS 화면과 담은 주문은 그대로 (docs/STORE_TASKS_DESIGN.md §6-4) */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../UI/Button';
import { IconButton } from '../UI/TableComponents';
import { PeopleData, StoreTask, TodayData, tasksApi } from '../../pages/Todos/storeTasksApi';
import { Card, Chip, ErrorLine, Hint, Section, SectionHead, SectionTitle, TaskLine, useAudienceLabel } from '../../pages/Todos/storeTasksUi';
import { PHONE_QUERY } from './useToolbarGap';
import MissionReader from '../../pages/Todos/MissionReader';
import TaskModal from '../../pages/Todos/TaskModal';

const Panel = styled.aside`
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 360px;
  max-width: 100vw;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: #F9FAFB;
  border-left: 1px solid #C7CED6;
  box-shadow: -8px 0 24px rgba(10, 37, 64, 0.18);
`;
const Head = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid #E5E7EB;
  background: #FFFFFF;
`;
const Body = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 16px;
  /* 휴대폰은 서랍이 화면을 거의 다 덮어 왼쪽 아래 «프린터 미지정» 표시와 겹친다 — 끝까지 내리면 마지막 줄이 그 위로 올라오게 */
  @media ${PHONE_QUERY} { padding-bottom: 88px; }
`;
const Foot = styled.div`
  padding: 12px 16px;
  border-top: 1px solid #E5E7EB;
  background: #FFFFFF;
  > button { width: 100%; min-height: 44px; }
`;
const NowLine = styled.div`
  padding: 10px 0;
  font-size: 14px;
  color: #111827;
  overflow-wrap: anywhere;
  & + & { border-top: 1px solid #F3F4F6; }
  > span { margin-right: 8px; }
`;

interface Props { storeId: string; zIndex: number; onChanged: () => void; onClose: () => void }

const StoreTaskDrawer: React.FC<Props> = ({ storeId, zIndex, onChanged, onClose }) => {
  const { t } = useTranslation('tasks');
  const [data, setData] = useState<TodayData | null>(null);
  const [done, setDone] = useState<StoreTask[]>([]);   // 이 서랍에서 방금 끝낸 것 — 잘못 눌렀을 때 되돌리게 닫을 때까지 남긴다
  const [people, setPeople] = useState<PeopleData | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState<StoreTask | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const label = useAudienceLabel(data?.shifts || []);

  const load = useCallback(async () => {
    const r = await tasksApi<TodayData>(storeId, '/today');
    if (!r.ok) { setError(r.message || t('loadError')); return; }
    setData(r.data); setError('');
  }, [storeId, t]);
  useEffect(() => { load(); }, [load]);

  const toggle = async (task: StoreTask) => {
    setBusyId(task.id);
    const undo = task.status === 'done';
    const r = await tasksApi<StoreTask>(storeId, `/${task.id}/${undo ? 'reopen' : 'done'}`, 'POST', { via: 'pos' });
    if (r.ok) setDone(list => (undo ? list.filter(x => x.id !== task.id) : [...list, r.data]));
    await load();
    setBusyId(null);
    if (!r.ok) setError(r.message || t('saveError'));
    onChanged();
  };

  const openNew = async () => {
    const r = await tasksApi<PeopleData>(storeId, '/people');
    if (r.ok) setPeople(r.data); else setError(r.message || t('loadError'));
  };

  const now = data?.now || '';
  const nowRows = (data?.rows || []).filter(r => r.row_type !== 'section' && !!r.start_time && !!r.end_time && r.start_time <= now && now < r.end_time);
  const checks = (data?.rows || []).filter(r => r.check?.status === 'open' && !!r.start_time && r.start_time <= now).map(r => r.check as StoreTask);
  const all = [...checks, ...(data?.tasks || [])];
  const onPos = (x: StoreTask) => x.pos_alert && (!x.due_date || x.due_date <= (data?.date || ''));   // 서버 posDue 와 같은 규칙
  const rank = (x: StoreTask) => (x.late ? 0 : x.priority === 'urgent' ? 1 : x.priority === 'important' ? 2 : 3);
  const sorted = [...all].sort((a, b) => rank(a) - rank(b));
  const group = (title: string, list: StoreTask[]) => list.length > 0 && data && (
    <Section>
      <SectionHead><SectionTitle>{title}</SectionTitle></SectionHead>
      <Card>{list.map(x => <TaskLine key={x.id} task={x} shifts={data.shifts} today={data.date} tz={data.tz} busy={busyId === x.id} onToggle={x.audience === 'each' ? undefined : toggle} onRead={setReading} />)}</Card>
    </Section>
  );

  return (
    <>
      <Panel style={{ zIndex }} data-pos-theme="light" data-testid="pos-task-drawer" aria-label={t('dock.button')}>
        <Head>
          <SectionTitle>{t('dock.button')}</SectionTitle>
          <IconButton type="button" title={t('dock.close')} aria-label={t('dock.close')} onClick={onClose}>✕</IconButton>
        </Head>
        <Body>
          {error && <ErrorLine>{error}</ErrorLine>}
          {!data && !error && <Hint>{t('loading')}</Hint>}
          {nowRows.length > 0 && (
            <Section>
              <SectionHead><SectionTitle>{t('nowRange', { range: `${nowRows[0].start_time}–${nowRows[0].end_time}` })}</SectionTitle></SectionHead>
              <Card>
                {nowRows.map(r => (
                  <NowLine key={r.id}>
                    {r.who !== 'note' && <Chip>{label({ audience: r.who === 'shift' ? 'shift' : 'team', shift_id: r.shift_id, assignee: null })}</Chip>}
                    {r.row_type === 'meal' ? t('meal') : r.title}
                  </NowLine>
                ))}
              </Card>
            </Section>
          )}
          {group(t('attention'), sorted.filter(onPos))}
          {group(t('tasksTitle'), sorted.filter(x => !onPos(x)))}
          {group(t('dock.justDone'), done)}
          {data && all.length === 0 && <Hint>{t('emptyTasks')}</Hint>}
        </Body>
        <Foot><Button type="button" variant="primary" onClick={openNew}>{t('newTask')}</Button></Foot>
      </Panel>
      {reading && <MissionReader storeId={storeId} task={reading} onClose={() => setReading(null)} onConfirmed={() => { load(); onChanged(); }} />}
      {people && <TaskModal storeId={storeId} people={people} task={null} onScreenKeyboard onClose={() => setPeople(null)} onSaved={() => { setPeople(null); load(); onChanged(); }} />}
    </>
  );
};

export default StoreTaskDrawer;
