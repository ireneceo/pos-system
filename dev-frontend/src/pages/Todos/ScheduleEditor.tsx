/** 하루 일정표 관리 — 장 목록 → 한 장 편집 (docs/STORE_TASKS_DESIGN.md §6-2). 관리 자격만(서버가 막는다). */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { IconButton } from '../../components/UI/TableComponents';
import { FormGroup, FormInput, FormLabel, FormRow, FormTextArea } from '../../components/UI/Modal';
import { StandardSelect } from '../../components/UI/SelectComponents';
import { DataTableEmpty } from '../../components/UI/DataTable';
import DateField from '../../components/Common/DateField';
import ConfirmDialog from '../../components/Common/ConfirmDialog';
import BottomNoticeSpacer from '../../components/Common/BottomNoticeSpacer';
import { formatCalendarDate } from '../../components/Common/CalendarPicker';
import { LinkKind, PeopleData, Plan, PlanRow, Priority, RowType, tasksApi } from './storeTasksApi';
import { Card, Chip, ErrorLine, Hint, PosAlertCheck, SectionHead, SectionTitle, posDefault } from './storeTasksUi';

const PlanLine = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 0;
  & + & { border-top: 1px solid #F3F4F6; }
`;
const Main = styled.div`
  flex: 1;
  min-width: 200px;
  font-size: 14px;
  color: #111827;
`;
const Days = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
`;
const Check = styled.label`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  font-size: 13px;
  color: #111827;
  cursor: pointer;
  input { width: 18px; height: 18px; accent-color: #635BFF; }
`;
const RowBox = styled.div<{ $head: boolean }>`
  display: grid;
  grid-template-columns: 116px 132px 128px 128px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: start;
  padding: 12px;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  margin-bottom: 8px;
  background: ${p => (p.$head ? '#F9FAFB' : '#FFFFFF')};
  /* 공용 고르기 칸의 최소 폭(180px)이 좁은 칸을 넘어 옆 칸을 덮지 않게 */
  select, input:not([type=checkbox]) { width: 100%; min-width: 0; box-sizing: border-box; min-height: 40px; padding: 8px 10px; }
  textarea { min-height: 40px; }
  @media (max-width: 1200px) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    > .what, > .opts, > .acts { grid-column: 1 / -1; }
  }
`;
const Opts = styled.div`
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  > select { width: auto; max-width: 100%; }
`;
const Acts = styled.div`
  display: flex;
  gap: 4px;
  button { min-width: 38px; min-height: 38px; }
`;
const Foot = styled.div`
  position: sticky;
  bottom: 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 0;
  background: #F9FAFB;
`;

const blankRow = (start: string | null = null): PlanRow => ({
  start_time: start, end_time: null, who: 'team', shift_id: null, row_type: 'task', title: '', needs_check: false, priority: 'normal', pos_alert: false, link_kind: null,
});
type Draft = Omit<Plan, 'id' | 'rows'> & { id?: number; rows: (PlanRow & { k: number })[] };
let seq = 0;
const keyed = (r: PlanRow) => ({ ...r, k: ++seq });

interface Props { storeId: string; onBack: () => void }

const ScheduleEditor: React.FC<Props> = ({ storeId, onBack }) => {
  const { t, i18n } = useTranslation('tasks');
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [people, setPeople] = useState<PeopleData | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<Plan | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([tasksApi<Plan[]>(storeId, '/plans'), tasksApi<PeopleData>(storeId, '/people')]);
    if (!a.ok || !b.ok) { setError(a.message || b.message || t('loadError')); return; }
    setPlans(a.data); setPeople(b.data);
  }, [storeId, t]);
  useEffect(() => { load(); }, [load]);

  const openPlan = async (id: number) => {
    const r = await tasksApi<Plan>(storeId, `/plans/${id}`);
    if (!r.ok) { setError(r.message || t('loadError')); return; }
    setError(''); setDraft({ ...r.data, rows: (r.data.rows || []).map(keyed) });
  };
  const run = async (path: string, method: string) => {
    setBusy(true);
    const r = await tasksApi<Plan>(storeId, path, method, {});
    setBusy(false);
    setError(r.ok ? '' : r.message || t('saveError'));
    await load();
    return r;
  };
  const save = async () => {
    if (!draft) return;
    setBusy(true); setError('');
    const body = { ...draft, rows: draft.rows.map(({ k, ...r }) => ({ ...r, start_time: r.start_time || null, end_time: r.end_time || null })) };
    const r = await tasksApi(storeId, draft.id ? `/plans/${draft.id}` : '/plans', draft.id ? 'PUT' : 'POST', body);
    setBusy(false);
    if (!r.ok) { setError(r.message || t('saveError')); window.scrollTo({ top: 0 }); return; }
    setDraft(null); load();
  };

  const setRow = (i: number, v: Partial<PlanRow>) => setDraft(d => d && { ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...v } : r)) });
  const move = (i: number, by: number) => setDraft(d => {
    if (!d || i + by < 0 || i + by >= d.rows.length) return d;
    const rows = [...d.rows]; [rows[i], rows[i + by]] = [rows[i + by], rows[i]];
    return { ...d, rows };
  });
  const insert = (i: number) => setDraft(d => d && { ...d, rows: [...d.rows.slice(0, i), keyed(blankRow(d.rows[i - 1]?.end_time || d.rows[i - 1]?.start_time || null)), ...d.rows.slice(i)] });

  // 2024-01-07 = 일요일 — 요일 이름만 뽑는다(UTC 고정)
  const dayName = (d: number) => new Date(Date.UTC(2024, 0, 7 + d)).toLocaleDateString(i18n.language, { weekday: 'short', timeZone: 'UTC' });

  if (!plans || !people) return error ? <ErrorLine>{error}</ErrorLine> : <DataTableEmpty>{t('loading')}</DataTableEmpty>;

  if (!draft) {
    return (
      <div data-testid="schedule-list">
        {error && <ErrorLine>{error}</ErrorLine>}
        <SectionHead>
          <SectionTitle>{t('plans.title')}</SectionTitle>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button type="button" variant="secondary" onClick={onBack}>{t('back')}</Button>
            <Button type="button" variant="primary" onClick={() => setDraft({ name: '', weekdays: [0, 1, 2, 3, 4, 5, 6], valid_from: people.today, valid_to: null, is_active: true, rows: [keyed(blankRow())] })}>{t('plans.new')}</Button>
          </div>
        </SectionHead>
        <Hint style={{ marginBottom: 12 }}>{t('plans.lead')}</Hint>
        {plans.length === 0 ? <DataTableEmpty>{t('plans.empty')}</DataTableEmpty> : (
          <Card>
            {plans.map(p => (
              <PlanLine key={p.id}>
                <Main>
                  <b>{p.name}</b> {!p.is_active && <Chip>{t('plans.off')}</Chip>}
                  <Hint>
                    {p.weekdays.length === 7 ? t('plans.everyDay') : p.weekdays.map(dayName).join(', ')}
                    {' · '}{formatCalendarDate(p.valid_from, i18n.language)} – {p.valid_to ? formatCalendarDate(p.valid_to, i18n.language) : t('plans.noEnd')}
                  </Hint>
                </Main>
                <Button type="button" variant="secondary" size="small" onClick={() => openPlan(p.id)}>{t('edit')}</Button>
                <Button type="button" variant="secondary" size="small" disabled={busy} onClick={() => run(`/plans/${p.id}/duplicate`, 'POST')}>{t('plans.duplicate')}</Button>
                <Button type="button" variant="danger-outline" size="small" onClick={() => setRemoving(p)}>{t('remove')}</Button>
              </PlanLine>
            ))}
          </Card>
        )}
        <ConfirmDialog
          isOpen={!!removing} variant="danger" title={t('plans.removeTitle')} message={removing?.name || ''}
          confirmText={t('remove')} cancelText={t('cancel')} onClose={() => setRemoving(null)}
          onConfirm={() => { const p = removing; setRemoving(null); if (p) run(`/plans/${p.id}`, 'DELETE'); }}
        />
      </div>
    );
  }

  return (
    <div data-testid="schedule-edit">
      {error && <ErrorLine>{error}</ErrorLine>}
      <SectionHead><SectionTitle>{draft.id ? t('plans.edit') : t('plans.new')}</SectionTitle></SectionHead>
      <FormRow>
        <FormGroup>
          <FormLabel required htmlFor="plan-name">{t('plans.name')}</FormLabel>
          <FormInput id="plan-name" value={draft.name} maxLength={80} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        </FormGroup>
        <FormRow>
          <FormGroup><FormLabel required>{t('plans.from')}</FormLabel><DateField value={draft.valid_from} required onChange={v => setDraft({ ...draft, valid_from: v })} /></FormGroup>
          <FormGroup><FormLabel>{t('plans.to')}</FormLabel><DateField value={draft.valid_to} onChange={v => setDraft({ ...draft, valid_to: v || null })} /></FormGroup>
        </FormRow>
      </FormRow>
      <Days>
        {[1, 2, 3, 4, 5, 6, 0].map(d => (
          <Check key={d}>
            <input type="checkbox" checked={draft.weekdays.includes(d)} onChange={() => setDraft({ ...draft, weekdays: draft.weekdays.includes(d) ? draft.weekdays.filter(x => x !== d) : [...draft.weekdays, d] })} />
            {dayName(d)}
          </Check>
        ))}
        <Check><input type="checkbox" checked={draft.is_active} onChange={() => setDraft({ ...draft, is_active: !draft.is_active })} />{t('plans.use')}</Check>
      </Days>
      <Hint style={{ margin: '12px 0' }}>{people.shifts.length ? t('plans.rowsHint') : t('plans.noShifts')} {t('plans.posFrom')}</Hint>

      {draft.rows.map((r, i) => {
        const heading = r.row_type === 'section';
        return (
          <RowBox key={r.k} $head={heading} data-testid="plan-row">
            <StandardSelect value={r.row_type} aria-label={t('row.type')} onChange={e => {
              const row_type = e.target.value as RowType;
              setRow(i, { row_type, who: row_type === 'note' || row_type === 'section' ? 'note' : r.who === 'note' ? 'team' : r.who });
            }}>
              {(['task', 'meal', 'note', 'section'] as RowType[]).map(x => <option key={x} value={x}>{t(`row.types.${x}`)}</option>)}
            </StandardSelect>
            {r.who === 'note' ? <span /> : (
              <StandardSelect value={r.who === 'shift' ? `shift:${r.shift_id}` : 'team'} aria-label={t('form.who')} onChange={e => {
                const [who, id] = e.target.value.split(':');
                setRow(i, { who: who as PlanRow['who'], shift_id: id || null });
              }}>
                <option value="team">{t('who.team')}</option>
                {people.shifts.map(s => <option key={s.id} value={`shift:${s.id}`}>{s.label}</option>)}
                {r.who === 'shift' && !people.shifts.some(s => s.id === r.shift_id) && <option value={`shift:${r.shift_id}`}>{t('row.goneShift')}</option>}
              </StandardSelect>
            )}
            {heading ? <><span /><span /></> : <>
              <FormInput type="time" value={r.start_time || ''} aria-label={t('row.start')} onChange={e => setRow(i, { start_time: e.target.value })} />
              <FormInput type="time" value={r.end_time || ''} aria-label={t('row.end')} onChange={e => setRow(i, { end_time: e.target.value })} />
            </>}
            <FormTextArea className="what" rows={2} value={r.title} maxLength={500} placeholder={r.row_type === 'meal' ? t('meal') : t('row.what')} aria-label={t('row.what')} onChange={e => setRow(i, { title: e.target.value })} />
            <Acts className="acts">
              <IconButton type="button" title={t('row.up')} aria-label={t('row.up')} disabled={i === 0} onClick={() => move(i, -1)}>↑</IconButton>
              <IconButton type="button" title={t('row.down')} aria-label={t('row.down')} disabled={i === draft.rows.length - 1} onClick={() => move(i, 1)}>↓</IconButton>
              <IconButton type="button" title={t('row.addBelow')} aria-label={t('row.addBelow')} onClick={() => insert(i + 1)}>+</IconButton>
              <IconButton type="button" variant="delete" title={t('remove')} aria-label={t('remove')} onClick={() => setDraft({ ...draft, rows: draft.rows.filter((_, j) => j !== i) })}>✕</IconButton>
            </Acts>
            {r.row_type === 'task' && (
              <Opts className="opts">
                <Check><input type="checkbox" checked={r.needs_check} onChange={() => setRow(i, { needs_check: !r.needs_check })} />{t('row.needsCheck')}</Check>
                <StandardSelect value={r.priority} aria-label={t('form.priority')} onChange={e => { const p = e.target.value as Priority; setRow(i, { priority: p, pos_alert: posDefault(p) }); }}>
                  {(['normal', 'important', 'urgent'] as Priority[]).map(p => <option key={p} value={p}>{t(`priority.${p}`)}</option>)}
                </StandardSelect>
                <PosAlertCheck priority={r.priority} checked={r.pos_alert} onChange={v => setRow(i, { pos_alert: v })} />
                <StandardSelect value={r.link_kind || ''} aria-label={t('row.link')} onChange={e => setRow(i, { link_kind: (e.target.value || null) as LinkKind | null })}>
                  <option value="">{t('row.noLink')}</option>
                  {(['stock_take', 'reorder', 'po_drafts'] as LinkKind[]).map(l => <option key={l} value={l}>{t(`link.${l}`)}</option>)}
                </StandardSelect>
              </Opts>
            )}
          </RowBox>
        );
      })}
      <Button type="button" variant="secondary" onClick={() => insert(draft.rows.length)}>{t('row.add')}</Button>
      <BottomNoticeSpacer aboveBar />
      <Foot data-bottom-bar>
        <Button type="button" variant="secondary" onClick={() => { setDraft(null); setError(''); }}>{t('cancel')}</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={save}>{t('save')}</Button>
      </Foot>
    </div>
  );
};

export default ScheduleEditor;
