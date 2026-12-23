/**
 * 여러 매장 주인의 «할 일» 첫 화면 — 매장마다 한 줄(누르면 그 매장 Today) · 여러 매장에 한 번에 보내기 · 일정표 복사 (docs/STORE_TASKS_DESIGN.md §6-6).
 * 숫자는 그 매장 Board 와 같은 서버 계산.
 */
import React, { useCallback, useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { DataTable, DataTableActions, DataTableCell, DataTableContainer, DataTableHead, DataTableHeaderCell, DataTableRow } from '../../components/UI/DataTable';
import { Modal, FormGroup, FormLabel, ModalWarning } from '../../components/UI/Modal';
import { StandardSelect } from '../../components/UI/SelectComponents';
import { CopyResult, OwnerStoreRow, Plan, ownerTasksApi, tasksApi } from './storeTasksApi';
import { ErrorLine, Hint, Section, SectionHead, SectionTitle } from './storeTasksUi';
import TaskModal from './TaskModal';
import StorePicker, { Pick, Store } from './StorePicker';

const Buttons = styled.div`
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  button { min-height: 40px; }
`;
const Num = styled.span<{ $bad?: boolean }>`
  font-weight: ${p => (p.$bad ? 600 : 400)};
  color: ${p => (p.$bad ? '#B91C1C' : 'inherit')};
`;
const CopyModal: React.FC<{ stores: Store[]; onClose: () => void }> = ({ stores, onClose }) => {
  const { t } = useTranslation('tasks');
  const [from, setFrom] = useState(stores[0]?.id || 0);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [plan, setPlan] = useState(0);
  const [to, setTo] = useState<number[]>([]);
  const [result, setResult] = useState<CopyResult[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setPlans(null); setPlan(0); setError('');
    tasksApi<Plan[]>(from, '/plans').then(r => {
      if (!live) return;
      if (!r.ok) { setError(r.message || t('loadError')); return; }
      setPlans(r.data); setPlan(r.data[0]?.id || 0);
    });
    return () => { live = false; };
  }, [from, t]);

  const copy = async () => {
    setBusy(true); setError('');
    const r = await ownerTasksApi<CopyResult[]>('/plans/copy', 'POST', { plan_id: plan, restaurant_ids: to });
    setBusy(false);
    if (!r.ok) setError(r.message || t('saveError')); else setResult(r.data);
  };

  return (
    <Modal
      isOpen onClose={onClose} title={t('owner.copyTitle')} phoneFullScreen
      footer={result ? <Button type="button" variant="primary" onClick={onClose}>{t('dock.close')}</Button> : <>
        <Button type="button" variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button type="button" variant="primary" disabled={busy || !plan || !to.length} onClick={copy} data-testid="owner-copy-go">{t('owner.copy')}</Button>
      </>}
    >
      {result ? (
        <div data-testid="owner-copy-result">
          <Hint style={{ marginBottom: 12 }}>{t('owner.copied')}</Hint>
          {result.map(x => <Pick as="div" key={x.restaurant_id} style={{ cursor: 'default' }}><span><b>{x.name}</b>{x.to_team > 0 && <> · {t('owner.toTeam', { count: x.to_team })}</>}</span></Pick>)}
        </div>
      ) : (
        <>
          <FormGroup>
            <FormLabel htmlFor="copy-from">{t('owner.copyFrom')}</FormLabel>
            <StandardSelect id="copy-from" value={from} onChange={e => { const id = Number(e.target.value); setFrom(id); setTo(v => v.filter(x => x !== id)); }} style={{ width: '100%' }}>
              {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </StandardSelect>
          </FormGroup>
          <FormGroup>
            <FormLabel htmlFor="copy-plan">{t('schedule')}</FormLabel>
            {plans && plans.length === 0 ? <Hint>{t('plans.empty')}</Hint> : (
              <StandardSelect id="copy-plan" value={plan} disabled={!plans} onChange={e => setPlan(Number(e.target.value))} style={{ width: '100%' }}>
                {(plans || []).map(p => <option key={p.id} value={p.id}>{p.name} ({p.valid_from}){p.is_active ? '' : ` · ${t('plans.off')}`}</option>)}
              </StandardSelect>
            )}
          </FormGroup>
          <StorePicker label={t('owner.copyTo')} stores={stores.filter(s => s.id !== from)} value={to} onChange={setTo} />
          <Hint>{t('owner.copyHint')}</Hint>
          {error && <ModalWarning>{error}</ModalWarning>}
        </>
      )}
    </Modal>
  );
};

const OwnerStores: React.FC<{ stores: Store[]; onOpen: (id: string) => void }> = ({ stores, onOpen }) => {
  const { t } = useTranslation('tasks');
  const [rows, setRows] = useState<OwnerStoreRow[] | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);
  const [sent, setSent] = useState(false);

  const load = useCallback(async () => {
    const r = await ownerTasksApi<OwnerStoreRow[]>('/tasks/overview');
    if (!r.ok) { setError(r.message || t('loadError')); return; }
    setRows(r.data); setError('');
  }, [t]);
  useEffect(() => {
    load();
    const again = () => { if (document.visibilityState === 'visible') load(); };
    const iv = window.setInterval(again, 60000);
    document.addEventListener('visibilitychange', again);
    return () => { window.clearInterval(iv); document.removeEventListener('visibilitychange', again); };
  }, [load]);

  // 숫자를 못 읽어도 매장으로 들어가는 길은 남긴다
  const cells = (s: Store) => {
    const x = rows?.find(r => r.id === s.id);
    if (!x || x.failed) return ['checks', 'late', 'managers', 'missions'].map(k => <DataTableCell key={k} align="center" data-label={t(`owner.${k}`)}>{x?.failed ? t('owner.failed') : '—'}</DataTableCell>);
    return [
      <DataTableCell key="checks" align="center" data-label={t('owner.checks')}>{x.checks_total ? `${x.checks_done}/${x.checks_total}` : '—'}</DataTableCell>,
      <DataTableCell key="late" align="center" data-label={t('owner.late')}><Num $bad={x.late_tasks > 0}>{x.late_tasks}</Num></DataTableCell>,
      <DataTableCell key="managers" align="center" data-label={t('owner.managers')}>{x.manager_tasks}</DataTableCell>,
      <DataTableCell key="missions" align="center" data-label={t('owner.missions')}>{x.missions ? <Num $bad={x.unread_people > 0}>{x.unread_people > 0 ? t('owner.unread', { count: x.unread_people }) : t('owner.allRead')}</Num> : '—'}</DataTableCell>,
    ];
  };

  return (
    <Section data-testid="owner-stores">
      <SectionHead>
        <SectionTitle>{t('owner.title')}</SectionTitle>
        <Buttons>
          {stores.length > 1 && <Button type="button" variant="secondary" onClick={() => setCopying(true)}>{t('owner.copyTitle')}</Button>}
          <Button type="button" variant="primary" onClick={() => { setSent(false); setSending(true); }}>{t('owner.send')}</Button>
        </Buttons>
      </SectionHead>
      {error && <ErrorLine>{error}</ErrorLine>}
      {sent && <Hint role="status" style={{ marginBottom: 8, color: '#047857' }}>{t('owner.sent')}</Hint>}
      <DataTableContainer>
        <DataTable>
          <DataTableHead>
            <tr>
              <DataTableHeaderCell align="left">{t('owner.store')}</DataTableHeaderCell>
              {['checks', 'late', 'managers', 'missions'].map(k => <DataTableHeaderCell key={k}>{t(`owner.${k}`)}</DataTableHeaderCell>)}
              <DataTableHeaderCell />
            </tr>
          </DataTableHead>
          <tbody>
            {stores.map(s => (
              <DataTableRow key={s.id} data-testid={`owner-store-${s.id}`}>
                <DataTableCell style={{ fontWeight: 600, flexBasis: '100%' }}>{s.name}</DataTableCell>
                {cells(s)}
                <DataTableCell align="right" mobileFullWidth>
                  <DataTableActions><Button type="button" variant="secondary" size="small" onClick={() => onOpen(String(s.id))}>{t('owner.open')}</Button></DataTableActions>
                </DataTableCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      </DataTableContainer>
      {sending && <TaskModal stores={stores} task={null} onClose={() => setSending(false)} onSaved={() => { setSending(false); setSent(true); load(); }} />}
      {copying && <CopyModal stores={stores} onClose={() => setCopying(false)} />}
    </Section>
  );
};

export default OwnerStores;
