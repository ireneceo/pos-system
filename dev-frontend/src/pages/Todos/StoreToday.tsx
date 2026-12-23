/**
 * «Today» 탭 — 오늘 근무 · 지금 할 일 · 확인할 것 · 현장 일 · 팀 업무 · 하루 일정표 한 장 (docs/STORE_TASKS_DESIGN.md §6-1).
 * 시각·날짜는 서버가 준 매장 시간만 쓴다(브라우저 시간 금지).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { DataTableEmpty } from '../../components/UI/DataTable';
import { useAuth } from '../../contexts/AuthContext';
import { formatCalendarDate } from '../../components/Common/CalendarPicker';
import { LinkKind, PeopleData, StoreTask, TodayData, TodayRow, tasksApi } from './storeTasksApi';
import { Card, Chip, ErrorLine, Hint, Section, SectionHead, SectionTitle, TaskLine } from './storeTasksUi';
import TaskModal from './TaskModal';
import MissionReader from './MissionReader';

const DutyLine = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  margin-bottom: 16px;
  font-size: 14px;
  color: #374151;
  > span { display: inline-flex; align-items: center; gap: 6px; }
`;
const NowBox = styled.section`
  background: #EEF2FF;
  border-radius: 10px;
  padding: 16px;
  margin-bottom: 20px;
`;
const NowTitle = styled.h2`
  margin: 0 0 12px;
  font-size: 20px;
  font-weight: 600;
  color: #0A2540;
`;
const NowCols = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 16px;
`;
const NowText = styled.div`
  margin-top: 6px;
  font-size: 15px;
  line-height: 1.5;
  color: #111827;
  overflow-wrap: anywhere;
`;
const Grid = styled.div<{ $cols: number }>`
  display: grid;
  grid-template-columns: 104px repeat(${p => p.$cols}, minmax(0, 1fr));
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  overflow: hidden;
  font-size: 14px;
  @media (max-width: 640px) { grid-template-columns: 54px repeat(${p => p.$cols}, minmax(0, 1fr)); font-size: 13px; }
`;
const Cell = styled.div<{ $tone?: 'head' | 'past' | 'now' | 'meal' | 'note'; $span?: number }>`
  padding: 10px 12px;
  border-bottom: 1px solid #F3F4F6;
  line-height: 1.5;
  overflow-wrap: anywhere;
  grid-column: ${p => (p.$span ? `span ${p.$span}` : 'auto')};
  font-weight: ${p => (p.$tone === 'head' ? 600 : 400)};
  color: ${p => (p.$tone === 'past' || p.$tone === 'note' ? '#6B7280' : '#111827')};
  background: ${p => (p.$tone === 'head' ? '#F9FAFB' : p.$tone === 'now' ? '#EEF2FF' : p.$tone === 'meal' ? '#FFFBEB' : 'transparent')};
  @media (max-width: 640px) { padding: 8px 6px; }
`;
const CellActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
  button { min-height: 40px; white-space: normal; }
`;
const Head = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
`;
const DateText = styled.div`
  font-size: 15px;
  font-weight: 600;
  color: #0A2540;
`;
const Actions = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
`;
const FloorRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  font-size: 14px;
  color: #111827;
  & + & { border-top: 1px solid #F3F4F6; }
`;

interface Slot { key: string; section?: string; start: string; end: string | null; rows: TodayRow[] }

/** 같은 시간대의 줄을 한 줄로 — 근무마다 한 칸 */
function toSlots(rows: TodayRow[]): Slot[] {
  const out: Slot[] = [];
  for (const r of rows) {
    if (r.row_type === 'section') { out.push({ key: `s${r.id}`, section: r.title, start: '', end: null, rows: [] }); continue; }
    const last = out[out.length - 1];
    const wide = r.who !== 'shift';
    if (last && !last.section && !wide && last.start === r.start_time && last.end === r.end_time && last.rows.every(x => x.who === 'shift')) last.rows.push(r);
    else out.push({ key: `r${r.id}`, start: r.start_time || '', end: r.end_time, rows: [r] });
  }
  return out;
}

interface Props { storeId: string; ownStore: boolean; onEditSchedule: () => void }

const StoreToday: React.FC<Props> = ({ storeId, ownStore, onEditSchedule }) => {
  const { t, i18n } = useTranslation(['tasks', 'todos']);
  const navigate = useNavigate();
  const { user } = useAuth();
  const [data, setData] = useState<TodayData | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [reading, setReading] = useState<StoreTask | null>(null);
  const [people, setPeople] = useState<PeopleData | null>(null);

  const load = useCallback(async () => {
    const r = await tasksApi<TodayData>(storeId, '/today');
    if (!r.ok) { setError(r.message || t('tasks:loadError')); return; }
    setData(r.data); setError('');
  }, [storeId, t]);

  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    const iv = window.setInterval(again, 30000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', again); };
  }, [load]);

  const toggle = async (task: StoreTask) => {
    setBusyId(task.id);
    const r = await tasksApi(storeId, `/${task.id}/${task.status === 'done' ? 'reopen' : 'done'}`, 'POST', { via: 'todos' });
    setBusyId(null);
    if (!r.ok) setError(r.message || t('tasks:saveError'));
    else await load();
  };

  const openNew = async () => {
    const r = await tasksApi<PeopleData>(storeId, '/people');
    if (r.ok) setPeople(r.data); else setError(r.message || t('tasks:loadError'));
  };

  // 미션은 읽기만 — 닫기는 Tasks·Board(관리 자격)에서
  const line = (x: StoreTask) => data && (
    <TaskLine key={x.id} task={x} shifts={data.shifts} today={data.date} tz={data.tz} busy={busyId === x.id}
      onToggle={x.audience === 'each' ? undefined : toggle} onRead={ownStore ? setReading : undefined} />
  );

  const slots = useMemo(() => toSlots(data?.rows || []), [data]);
  const cols = useMemo(() => {
    const used = new Set((data?.rows || []).map(r => r.shift_id).filter(Boolean));
    return (data?.shifts || []).filter(s => used.has(s.id));
  }, [data]);

  if (!data) return error ? <ErrorLine>{error}</ErrorLine> : <DataTableEmpty>{t('tasks:loading')}</DataTableEmpty>;

  const { now } = data;
  const isNow = (s: Slot) => !s.section && !!s.end && s.start <= now && now < s.end;
  const isPast = (s: Slot) => !s.section && (s.end || s.start) <= now;
  const nowSlots = slots.filter(isNow);
  const next = slots.find(s => !s.section && s.start > now);
  const dueChecks = data.rows.filter(r => r.check?.status === 'open' && !!r.start_time && r.start_time <= now).map(r => r.check as StoreTask);
  const hot = data.tasks.filter(x => x.priority !== 'normal' || x.late);
  const calm = data.tasks.filter(x => x.priority === 'normal' && !x.late);
  const rank = (x: StoreTask) => (x.priority === 'urgent' ? 0 : x.late ? 1 : 2);
  const attention = [...hot, ...dueChecks].sort((a, b) => rank(a) - rank(b));

  const perms = user?.role === 'Staff' ? (user.permissions || []) : null;
  const LINKS: Record<LinkKind, { to: string; perm: string }> = {
    stock_take: { to: `/restaurant/${storeId}/stock-take`, perm: 'inventory' },
    reorder: { to: '/pos/purchase-orders', perm: 'purchasing' },
    po_drafts: { to: '/pos/purchase-orders/staging', perm: 'purchasing' },
  };
  const cellActions = (r: TodayRow) => {
    const l = r.link_kind ? LINKS[r.link_kind] : null;
    const canOpen = !!l && ownStore && (!perms || perms.includes(l.perm));
    if (!r.check && !canOpen) return null;
    return (
      <CellActions>
        {canOpen && l && <Button type="button" variant="secondary" size="small" onClick={() => navigate(l.to)}>{t(`tasks:link.${r.link_kind}`)}</Button>}
        {r.check && r.check.status !== 'cancelled' && (
          <Button type="button" variant={r.check.status === 'done' ? 'secondary' : 'primary'} size="small" disabled={busyId === r.check.id} onClick={() => toggle(r.check as StoreTask)}>
            {r.check.status === 'done' ? t('tasks:doneUndo', { name: r.check.done_by || '—' }) : t('tasks:markDone')}
          </Button>
        )}
      </CellActions>
    );
  };
  const text = (r: TodayRow) => (r.row_type === 'meal' ? t('tasks:meal') : r.title);
  const shiftLabel = (id: string | null) => data.shifts.find(s => s.id === id)?.label || t('tasks:who.shift');

  return (
    <div data-testid="store-today">
      {error && <ErrorLine>{error}</ErrorLine>}
      <Head>
        <DateText>{formatCalendarDate(data.date, i18n.language)} · {now}</DateText>
        <Actions>
          {data.can_manage && <Button type="button" variant="secondary" onClick={onEditSchedule}>{t('tasks:editSchedule')}</Button>}
          <Button type="button" variant="primary" onClick={openNew}>{t('tasks:newTask')}</Button>
        </Actions>
      </Head>
      {data.duty.length > 0 && (
        <DutyLine data-testid="today-duty">
          {data.duty.map((d, i) => <span key={`${d.user_id}-${i}`}><Chip>{d.label || t('tasks:alsoOnDuty')}</Chip>{d.name} · {d.start}–{d.end}</span>)}
        </DutyLine>
      )}

      {data.plan && (nowSlots.length > 0 || next) && (
        <NowBox data-testid="today-now">
          <NowTitle>{nowSlots.length ? t('tasks:nowRange', { range: `${nowSlots[0].start}–${nowSlots[0].end}` }) : t('tasks:nowNothing')}</NowTitle>
          <NowCols>
            {nowSlots.flatMap(s => s.rows).map(r => (
              <div key={r.id}>
                {r.row_type !== 'note' && <Chip>{r.who === 'shift' ? shiftLabel(r.shift_id) : t('tasks:who.team')}</Chip>}
                <NowText>{text(r)}</NowText>
                {cellActions(r)}
              </div>
            ))}
          </NowCols>
          {next && <Hint style={{ marginTop: nowSlots.length ? 12 : 0 }}>{t('tasks:next', { time: next.start, what: text(next.rows[0]) })}</Hint>}
        </NowBox>
      )}

      <Section>
        <SectionHead><SectionTitle>{t('tasks:attention')}</SectionTitle></SectionHead>
        {attention.length === 0 ? <Hint>{t('tasks:attentionNone')}</Hint> : (
          <Card>{attention.map(line)}</Card>
        )}
      </Section>

      {data.floor.length > 0 && (
        <Section data-testid="today-floor">
          <SectionHead><SectionTitle>{t('tasks:floor')}</SectionTitle></SectionHead>
          <Card>
            {data.floor.map(k => (
              <FloorRow key={k.kind}>
                <span><b>{t(`todos:kinds.${k.kind}.title`)}</b> · {t('todos:count', { count: k.count })}</span>
                {k.link && <Button type="button" variant="secondary" size="small" onClick={() => navigate(k.link as string)}>{t('todos:open')}</Button>}
              </FloorRow>
            ))}
          </Card>
        </Section>
      )}

      {calm.length > 0 && (
        <Section>
          <SectionHead><SectionTitle>{t('tasks:tasksTitle')}</SectionTitle></SectionHead>
          <Card>{calm.map(line)}</Card>
        </Section>
      )}

      <Section>
        <SectionHead><SectionTitle>{data.plan ? t('tasks:scheduleNamed', { name: data.plan.name }) : t('tasks:schedule')}</SectionTitle></SectionHead>
        {!data.plan ? (
          <DataTableEmpty>{data.can_manage ? t('tasks:noScheduleManager') : t('tasks:noSchedule')}</DataTableEmpty>
        ) : (
          <Grid $cols={Math.max(cols.length, 1)} data-testid="today-schedule">
            <Cell $tone="head">{t('tasks:time')}</Cell>
            {cols.length ? cols.map(s => <Cell key={s.id} $tone="head">{s.label}</Cell>) : <Cell $tone="head">{t('tasks:who.team')}</Cell>}
            {slots.map(s => {
              if (s.section) return <Cell key={s.key} $tone="head" $span={Math.max(cols.length, 1) + 1}>{s.section}</Cell>;
              const tone = isNow(s) ? 'now' : isPast(s) ? 'past' : undefined;
              const wide = s.rows[0].who !== 'shift' || !cols.length;
              return (
                <React.Fragment key={s.key}>
                  <Cell $tone={tone}>{s.start}{s.end ? `–${s.end}` : ''}</Cell>
                  {wide ? (
                    <Cell $tone={s.rows[0].row_type === 'note' ? 'note' : tone} $span={Math.max(cols.length, 1)}>
                      {s.rows[0].who === 'team' && <><Chip>{t('tasks:who.team')}</Chip>{' '}</>}{text(s.rows[0])}{cellActions(s.rows[0])}
                    </Cell>
                  ) : cols.map(c => {
                    const mine = s.rows.filter(r => r.shift_id === c.id);
                    return (
                      <Cell key={c.id} $tone={mine[0]?.row_type === 'meal' ? 'meal' : tone}>
                        {mine.length ? mine.map(r => <div key={r.id}>{text(r)}{cellActions(r)}</div>) : '—'}
                      </Cell>
                    );
                  })}
                </React.Fragment>
              );
            })}
          </Grid>
        )}
      </Section>
      {reading && <MissionReader storeId={storeId} task={reading} onClose={() => setReading(null)} onConfirmed={load} />}
      {people && <TaskModal storeId={storeId} people={people} task={null} onClose={() => setPeople(null)} onSaved={() => { setPeople(null); load(); }} />}
    </div>
  );
};

export default StoreToday;
