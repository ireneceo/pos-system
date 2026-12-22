/** «할 일» 목록에 무엇을 보일지 — 매장 설정 (Irene 2026-12-22 «뭘 보이게 할지 설정에서 체크하게»). 권한이 없는 일은 켜도 보이지 않는다. */
import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal, ModalWarning } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { TodoSettings, tasksApi } from './storeTasksApi';
import { Hint } from './storeTasksUi';

const Grid = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px 84px;
  align-items: center;
  margin-top: 16px;
  font-size: 14px;
  color: #111827;
`;
const Cell = styled.label<{ $head?: boolean; $mid?: boolean }>`
  display: flex;
  align-items: center;
  justify-content: ${p => (p.$mid ? 'center' : 'flex-start')};
  min-height: 44px;
  text-align: ${p => (p.$mid ? 'center' : 'left')};
  border-bottom: 1px solid #F3F4F6;
  font-weight: ${p => (p.$head ? 600 : 400)};
  input { width: 18px; height: 18px; accent-color: #635BFF; }
`;

interface Props { storeId: string; onClose: () => void; onSaved: () => void }

const TodoSettingsModal: React.FC<Props> = ({ storeId, onClose, onSaved }) => {
  const { t } = useTranslation(['tasks', 'todos']);
  const [data, setData] = useState<TodoSettings | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    tasksApi<TodoSettings>(storeId, '/settings').then(r => (r.ok ? setData(r.data) : setError(r.message || t('tasks:loadError'))));
  }, [storeId, t]);

  const flip = (key: 'staff_hidden' | 'manager_hidden', kind: string) => setData(d => (!d ? d : {
    ...d, [key]: d[key].includes(kind) ? d[key].filter(k => k !== kind) : [...d[key], kind],
  }));

  const save = async () => {
    if (!data) return;
    setBusy(true); setError('');
    const r = await tasksApi(storeId, '/settings', 'PUT', { staff_hidden: data.staff_hidden, manager_hidden: data.manager_hidden });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('tasks:saveError')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('tasks:settings.title')}
      phoneFullScreen
      footer={<>
        <Button type="button" variant="secondary" onClick={onClose}>{t('tasks:cancel')}</Button>
        <Button type="button" variant="primary" disabled={busy || !data} onClick={save}>{t('tasks:save')}</Button>
      </>}
    >
      <Hint>{t('tasks:settings.lead')}</Hint>
      {data && (
        <Grid>
          <Cell as="div" $head>{t('tasks:settings.item')}</Cell>
          <Cell as="div" $head $mid>{t('tasks:settings.staff')}</Cell>
          <Cell as="div" $head $mid>{t('tasks:settings.managers')}</Cell>
          {data.kinds.map(k => (
            <React.Fragment key={k.kind}>
              <Cell as="div">{t(`todos:kinds.${k.kind}.title`)}</Cell>
              {([['staff_hidden', k.staff, 'staff'], ['manager_hidden', k.manager, 'managers']] as const).map(([key, can, who]) => (
                <Cell key={key} $mid>
                  {can ? (
                    <input
                      type="checkbox"
                      checked={!data[key].includes(k.kind)}
                      onChange={() => flip(key, k.kind)}
                      aria-label={`${t(`todos:kinds.${k.kind}.title`)} — ${t(`tasks:settings.${who}`)}`}
                    />
                  ) : '—'}
                </Cell>
              ))}
            </React.Fragment>
          ))}
        </Grid>
      )}
      {error && <ModalWarning>{error}</ModalWarning>}
    </Modal>
  );
};

export default TodoSettingsModal;
