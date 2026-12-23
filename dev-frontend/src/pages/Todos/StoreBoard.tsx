/**
 * «Board» 탭(관리 자격만) — 안 된 것만 본다 (docs/STORE_TASKS_DESIGN.md §6-3).
 * 날짜·시각·늦음은 서버가 매장 시간으로 정한 값만 쓴다. 지난 날은 그날 확인 줄만(업무는 «지금» 것이라 그날 몫이 아니다).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { DataTableEmpty } from '../../components/UI/DataTable';
import { StatsGridComponent } from '../../components/UI/StatCard';
import DateField from '../../components/Common/DateField';
import { formatCalendarDate } from '../../components/Common/CalendarPicker';
import { BoardData, StoreTask, tasksApi } from './storeTasksApi';
import { Card, ErrorLine, Hint, Section, SectionHead, SectionTitle, TaskLine } from './storeTasksUi';
import MissionPeople from './MissionPeople';

const Bar = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
  font-size: 14px;
  color: #374151;
  > div { width: 230px; max-width: 100%; }
`;

const Mission = styled.div`
  padding-bottom: 10px;
  & + & { border-top: 1px solid #F3F4F6; }
`;

// 아래 여백 — 왼쪽 아래 «프린터 안내» 단추가 마지막 단추를 가리지 않게 더 내릴 수 있게
const Wrap = styled.div`
  padding-bottom: 72px;
`;

const StoreBoard: React.FC<{ storeId: string }> = ({ storeId }) => {
  const { t, i18n } = useTranslation('tasks');
  const [date, setDate] = useState('');   // '' = 매장의 오늘
  const [data, setData] = useState<BoardData | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [showing, setShowing] = useState<StoreTask | null>(null);
  const [showPrev, setShowPrev] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const r = await tasksApi<BoardData>(storeId, `/board${date ? `?date=${date}` : ''}`);
    if (mine !== seq.current) return;   // 날짜를 바꾸는 사이 늦게 온 앞 날짜 답
    if (!r.ok) { setError(r.message || t('loadError')); return; }
    setData(r.data); setError('');
  }, [storeId, date, t]);

  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    const iv = window.setInterval(again, 30000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', again); };
  }, [load]);

  const finish = async (task: StoreTask) => {
    setBusyId(task.id);
    const r = await tasksApi(storeId, `/${task.id}/done`, 'POST', { via: 'todos' });
    setBusyId(null);
    if (!r.ok) setError(r.message || t('saveError')); else await load();
  };

  if (!data) return error ? <ErrorLine>{error}</ErrorLine> : <DataTableEmpty>{t('loading')}</DataTableEmpty>;

  const line = (x: StoreTask) => (
    <TaskLine key={x.id} task={x} shifts={data.shifts} today={data.today} tz={data.tz} busy={busyId === x.id} onToggle={x.status === 'open' ? finish : undefined} />
  );
  const left = data.checks_total - data.checks_done;
  const stats = [
    { label: t('board.checks'), value: `${data.checks_done}/${data.checks_total}`, color: left > 0 ? '#635BFF' : '#10B981' },
    ...(data.is_today ? [
      { label: t('board.late'), value: data.late_tasks ?? 0, color: data.late_tasks ? '#EF4444' : '#10B981' },
      { label: t('board.managers'), value: data.manager_tasks ?? 0, color: '#635BFF' },
      { label: t('board.unread'), value: data.unread_people ?? 0, color: data.unread_people ? '#635BFF' : '#10B981' },
    ] : []),
  ];

  return (
    <Wrap data-testid="store-board">
      {error && <ErrorLine>{error}</ErrorLine>}
      <Bar>
        <DateField required value={data.date} max={data.today} onChange={v => setDate(v && v !== data.today ? v : '')} />
        {!data.is_today && <Button type="button" variant="secondary" onClick={() => setDate('')}>{t('board.backToday')}</Button>}
      </Bar>
      <StatsGridComponent stats={stats} />
      <Section data-testid="board-checks">
        <SectionHead><SectionTitle>{t('board.notDone')}</SectionTitle></SectionHead>
        {data.not_done.length > 0 ? <Card>{data.not_done.map(line)}</Card>
          : <DataTableEmpty>{data.checks_total === 0 ? t('board.noChecks') : data.is_today && left > 0 ? t('board.noneYet') : t('board.allDone')}</DataTableEmpty>}
      </Section>
      {data.tasks.length > 0 && (
        <Section data-testid="board-tasks">
          <SectionHead><SectionTitle>{t('board.tasks')}</SectionTitle></SectionHead>
          <Card>{data.tasks.map(line)}</Card>
        </Section>
      )}
      {data.missions.length > 0 && (
        <Section data-testid="board-missions">
          <SectionHead><SectionTitle>{t('board.missions')}</SectionTitle></SectionHead>
          <Card>
            {data.missions.map(x => {
              const names = (x.mission?.unread || []).map(p => p.name).join(', ');
              const noPin = (x.mission?.no_pin || []).map(p => p.name).join(', ');
              return (
                <Mission key={x.id}>
                  <TaskLine task={x} shifts={data.shifts} today={data.today} tz={data.tz} busy={busyId === x.id} onToggle={finish}
                    extra={<Button type="button" variant="secondary" size="small" onClick={() => setShowing(x)}>{t('mission.who')}</Button>} />
                  <Hint style={{ color: names ? '#B91C1C' : '#047857' }}>{names ? t('mission.notReadNames', { names }) : x.mission?.total ? t('mission.allRead') : t('mission.noReaders')}</Hint>
                  {noPin && <Hint>{t('mission.noPinNames', { names: noPin })}</Hint>}
                </Mission>
              );
            })}
          </Card>
        </Section>
      )}
      {data.prev_not_done.length > 0 && (
        <Section data-testid="board-prev">
          <Button type="button" variant="secondary" aria-expanded={showPrev} onClick={() => setShowPrev(v => !v)}>
            {data.is_today ? t('board.yesterday', { count: data.prev_not_done.length })
              : t('board.dayBefore', { date: formatCalendarDate(data.prev_date, i18n.language), count: data.prev_not_done.length })} {showPrev ? '▴' : '▾'}
          </Button>
          {showPrev && <Card style={{ marginTop: 8 }}>{data.prev_not_done.map(line)}</Card>}
        </Section>
      )}
      {showing && <MissionPeople storeId={storeId} task={showing} tz={data.tz} onClose={() => setShowing(null)} />}
    </Wrap>
  );
};

export default StoreBoard;
