/** «Tasks» 탭 — 매장 팀 업무 목록. 모두가 본다(누구 앞인지는 칩으로). docs/STORE_TASKS_DESIGN.md §6-1 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { StandardSelect } from '../../components/UI/SelectComponents';
import { DataTableEmpty } from '../../components/UI/DataTable';
import OverflowMenu from '../../components/UI/OverflowMenu';
import useIsPhone from '../../hooks/useIsPhone';
import ConfirmDialog from '../../components/Common/ConfirmDialog';
import { PeopleData, StoreTask, tasksApi } from './storeTasksApi';
import { Card, ErrorLine, TaskLine } from './storeTasksUi';
import TaskModal from './TaskModal';
import MissionReader from './MissionReader';
import MissionPeople from './MissionPeople';

const Bar = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
`;
const Actions = styled.div`
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  button { min-height: 40px; }
`;

const StoreTaskList: React.FC<{ storeId: string; ownStore: boolean }> = ({ storeId, ownStore }) => {
  const { t } = useTranslation('tasks');
  const isPhone = useIsPhone();
  const [list, setList] = useState<StoreTask[] | null>(null);
  const [people, setPeople] = useState<PeopleData | null>(null);
  const [filter, setFilter] = useState('open');
  const [editing, setEditing] = useState<StoreTask | 'new' | null>(null);
  const [removing, setRemoving] = useState<StoreTask | null>(null);
  const [reading, setReading] = useState<StoreTask | null>(null);
  const [showing, setShowing] = useState<StoreTask | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([tasksApi<StoreTask[]>(storeId, '/'), tasksApi<PeopleData>(storeId, '/people')]);
    if (!a.ok || !b.ok) { setError(a.message || b.message || t('loadError')); return; }
    setList(a.data); setPeople(b.data); setError('');
  }, [storeId, t]);
  useEffect(() => { load(); }, [load]);

  const act = async (task: StoreTask, path: string) => {
    setBusyId(task.id);
    const r = await tasksApi(storeId, `/${task.id}/${path}`, 'POST', {});
    setBusyId(null);
    if (!r.ok) setError(r.message || t('saveError'));
    await load();
  };

  const rows = useMemo(() => (list || []).filter(x => {
    if (filter === 'done') return x.status === 'done';
    if (x.status !== 'open') return false;
    const [a, ref] = filter.split(':');
    if (a === 'shift') return x.audience === 'shift' && x.shift_id === ref;
    if (a === 'person') return x.audience === 'person' && String(x.assignee?.id) === ref;
    return a === 'open' || x.audience === a;
  }).sort((a, b) => (filter === 'done' ? (b.done_at || '').localeCompare(a.done_at || '')
    : ['urgent', 'important', 'normal'].indexOf(a.priority) - ['urgent', 'important', 'normal'].indexOf(b.priority)
      || (a.due_date || '9999').localeCompare(b.due_date || '9999'))), [list, filter]);

  if (!list || !people) return error ? <ErrorLine>{error}</ErrorLine> : <DataTableEmpty>{t('loading')}</DataTableEmpty>;

  return (
    <div data-testid="store-task-list">
      {error && <ErrorLine>{error}</ErrorLine>}
      <Bar>
        <StandardSelect value={filter} onChange={e => setFilter(e.target.value)} aria-label={t('filter.label')}>
          <option value="open">{t('filter.open')}</option>
          <option value="team">{t('who.team')}</option>
          <option value="managers">{t('who.managers')}</option>
          <option value="each">{t('who.each')}</option>
          {people.shifts.map(s => <option key={s.id} value={`shift:${s.id}`}>{s.label}</option>)}
          {people.people.map(p => <option key={p.id} value={`person:${p.id}`}>{p.name}</option>)}
          <option value="done">{t('filter.done')}</option>
        </StandardSelect>
        <Button type="button" variant="primary" onClick={() => setEditing('new')}>{t('newTask')}</Button>
      </Bar>
      {rows.length === 0 ? <DataTableEmpty>{filter === 'done' ? t('emptyDone') : t('emptyTasks')}</DataTableEmpty> : (
        <Card>
          {rows.map(x => {
            const manage = x.status === 'open' && (x.audience !== 'each' || people.can_manage);
            return (
            <TaskLine
              key={x.id} task={x} shifts={people.shifts} today={people.today} tz={people.tz} busy={busyId === x.id}
              onRead={ownStore ? setReading : undefined}
              onToggle={x.audience === 'each' && !people.can_manage ? undefined : k => act(k, k.status === 'done' ? 'reopen' : 'done')}
              more={manage && isPhone && (
                <OverflowMenu
                  presentation="sheet" triggerSize={44} ariaLabel={t('moreActions')} triggerTitle={t('moreActions')} sheetTitle={x.title} closeLabel={t('mission.close')}
                  items={[
                    ...(x.audience === 'each' ? [{ id: 'who', label: t('mission.who'), onClick: () => setShowing(x) }] : []),
                    { id: 'edit', label: t('edit'), onClick: () => setEditing(x) },
                    { id: 'remove', label: t('remove'), variant: 'destructive' as const, onClick: () => setRemoving(x) },
                  ]}
                />
              )}
              extra={manage && !isPhone && (
                <Actions>
                  {x.audience === 'each' && <Button type="button" variant="secondary" size="small" onClick={() => setShowing(x)}>{t('mission.who')}</Button>}
                  <Button type="button" variant="secondary" size="small" onClick={() => setEditing(x)}>{t('edit')}</Button>
                  <Button type="button" variant="danger-outline" size="small" onClick={() => setRemoving(x)}>{t('remove')}</Button>
                </Actions>
              )}
            />
            );
          })}
        </Card>
      )}
      {editing && (
        <TaskModal storeId={storeId} people={people} task={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
      {reading && <MissionReader storeId={storeId} task={reading} onClose={() => setReading(null)} onConfirmed={load} />}
      {showing && <MissionPeople storeId={storeId} task={showing} tz={people.tz} onClose={() => setShowing(null)} />}
      <ConfirmDialog
        isOpen={!!removing} variant="danger" title={t('removeTitle')} message={removing?.title || ''}
        confirmText={t('remove')} cancelText={t('cancel')} onClose={() => setRemoving(null)}
        onConfirm={() => { const x = removing; setRemoving(null); if (x) act(x, 'cancel'); }}
      />
    </div>
  );
};

export default StoreTaskList;
