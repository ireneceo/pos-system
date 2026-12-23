/** 미션을 누가 읽었고 누가 안 읽었나 — 관리 자격만 (docs/STORE_TASKS_DESIGN.md §17) */
import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { formatDateTime } from '../../utils/dateFormat';
import { MissionChecks, StoreTask, tasksApi } from './storeTasksApi';
import { ErrorLine, Hint, Section, SectionTitle } from './storeTasksUi';

const Row = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  font-size: 14px;
  color: #111827;
  overflow-wrap: anywhere;
  & + & { border-top: 1px solid #F3F4F6; }
  > span:last-child:not(:first-child) { color: #6B7280; font-size: 13px; flex-shrink: 0; }
`;

const MissionPeople: React.FC<{ storeId: string; task: StoreTask; tz: string; onClose: () => void }> = ({ storeId, task, tz, onClose }) => {
  const { t } = useTranslation('tasks');
  const [data, setData] = useState<MissionChecks | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    tasksApi<MissionChecks>(storeId, `/${task.id}/checks`).then(r => (r.ok ? setData(r.data) : setError(r.message || t('loadError'))));
  }, [storeId, task.id, t]);
  const group = (title: string, list: { id: number; name: string; at?: string }[], hint?: string) => list.length > 0 && (
    <Section>
      <SectionTitle>{title}</SectionTitle>
      {hint && <Hint>{hint}</Hint>}
      {list.map(p => <Row key={p.id}><span>{p.name}</span>{p.at && <span>{formatDateTime(p.at, tz)}</span>}</Row>)}
    </Section>
  );
  return (
    <Modal isOpen onClose={onClose} title={task.title} phoneFullScreen footer={<Button type="button" variant="secondary" onClick={onClose}>{t('dock.close')}</Button>}>
      <div data-testid="mission-people">
        {error ? <ErrorLine>{error}</ErrorLine> : !data ? <Hint>{t('loading')}</Hint> : (
          <>
            {group(t('mission.notRead', { count: data.unread.length }), data.unread)}
            {group(t('mission.readBy', { count: data.read.length }), data.read)}
            {group(t('mission.noPin', { count: data.no_pin.length }), data.no_pin, t('mission.noPinHint'))}
            {data.unread.length + data.read.length + data.no_pin.length === 0 && <Hint>{t('mission.noStaff')}</Hint>}
          </>
        )}
      </div>
    </Modal>
  );
};

export default MissionPeople;
