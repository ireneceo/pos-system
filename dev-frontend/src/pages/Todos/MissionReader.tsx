/**
 * 학습 미션 «읽고 확인» — 글(설명 + 그 매장 매뉴얼)을 읽고 PIN 으로 «나» 를 확인한다 (docs/STORE_TASKS_DESIGN.md §6-5 · §17).
 * 공용 기기에서 여럿이 이어서 확인할 수 있게, 한 사람이 끝나도 PIN 칸에 머문다.
 * known = 출근 화면에서 방금 PIN 을 찍은 사람 — PIN 을 다시 묻지 않는다.
 */
import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal, ModalWarning } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import AttachmentList from '../../components/Common/AttachmentList';
import { Manual, StoreTask, tasksApi } from './storeTasksApi';
import { Hint, SectionTitle } from './storeTasksUi';

const Text = styled.div`
  margin: 8px 0 20px;
  font-size: 15px;
  line-height: 1.6;
  color: #111827;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;
const PadBox = styled.div`
  max-width: 300px;
  margin: 0 auto;
  text-align: center;
`;
const Dots = styled.div`
  display: flex;
  justify-content: center;
  gap: 14px;
  margin: 16px 0;
`;
const Dot = styled.span<{ $on: boolean }>`
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 2px solid #635BFF;
  background: ${p => (p.$on ? '#635BFF' : 'transparent')};
`;
const Pad = styled.div`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  button { height: 56px; font-size: 22px; }
`;
const Done = styled.div`
  margin-bottom: 12px;
  padding: 10px 14px;
  border: 1px solid #6EE7B7;
  border-radius: 8px;
  background: #ECFDF5;
  color: #047857;
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
`;
const Names = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  button { min-height: 48px; }
`;

interface Props {
  storeId: string;
  task: Pick<StoreTask, 'id' | 'title' | 'note' | 'manual'>;
  known?: { pin: string; userId: number };
  onClose: () => void;
  onConfirmed: () => void;
}
interface Candidate { user_id: number; name: string }

const MissionReader: React.FC<Props> = ({ storeId, task, known, onClose, onConfirmed }) => {
  const { t } = useTranslation('tasks');
  const [manual, setManual] = useState<Manual | null>(null);
  const [manualError, setManualError] = useState(false);
  const [step, setStep] = useState<'read' | 'pin'>('read');
  const [pin, setPin] = useState('');
  const [names, setNames] = useState<Candidate[]>([]);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const manualId = task.manual?.id;

  useEffect(() => {
    if (!manualId) return;
    tasksApi<Manual>(storeId, `/${task.id}/manual`).then(r => { if (r.ok) setManual(r.data); else setManualError(true); });
  }, [storeId, task.id, manualId]);

  const confirm = async (code: string, userId?: number) => {
    setBusy(true); setError(''); setDone('');
    const r = await tasksApi<{ name?: string; candidates?: Candidate[] }>(storeId, `/${task.id}/check`, 'POST', { pin_code: code, ...(userId ? { user_id: userId } : {}) });
    setBusy(false);
    if (r.code === 'PIN_AMBIGUOUS' && r.data?.candidates) { setNames(r.data.candidates); return; }
    setNames([]); setPin('');
    if (!r.ok) {
      setError(r.code === 'INVALID_PIN' ? t('mission.wrongPin') : r.code === 'NOT_A_READER' ? t('mission.notReader') : r.code === 'TOO_MANY_PIN_ATTEMPTS' ? t('mission.tooMany') : r.message || t('saveError'));
      return;
    }
    setDone(t('mission.thanks', { name: r.data.name }));
    onConfirmed();
  };
  const press = (d: string) => {
    if (busy || pin.length >= 4) return;
    const next = pin + d;
    setPin(next); setError(''); setDone('');
    if (next.length === 4) confirm(next);
  };
  const waiting = !!manualId && !manual && !manualError;   // 글이 다 뜨기 전에는 «읽었습니다» 를 누를 수 없다

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={task.title}
      phoneFullScreen
      footer={<>
        <Button type="button" variant="secondary" onClick={step === 'pin' ? () => { setStep('read'); setPin(''); setNames([]); setError(''); setDone(''); } : onClose}>{step === 'pin' ? t('mission.backToText') : t('dock.close')}</Button>
        {step === 'read'
          ? <Button type="button" variant="primary" disabled={busy || waiting || manualError} onClick={() => (known ? confirm(known.pin, known.userId) : setStep('pin'))} data-testid="mission-read">{t('mission.iRead')}</Button>
          : done && <Button type="button" variant="primary" onClick={onClose}>{t('mission.finish')}</Button> /* 확인되기 전엔 안 보인다 — 누르고 «확인했다» 고 여기지 않게 */}
      </>}
    >
      <div data-testid="mission-reader">
        {step === 'read' ? (
          <>
            {task.note && <Text>{task.note}</Text>}
            {waiting && <Hint>{t('loading')}</Hint>}
            {manualError && <ModalWarning>{t('mission.noManual')}</ModalWarning>}
            {manual && (
              <>
                <SectionTitle>{manual.title}</SectionTitle>
                <Text>{manual.content}</Text>
                {manual.attachments.length > 0 && <AttachmentList attachments={manual.attachments} />}
              </>
            )}
            {!task.note && !manualId && <Hint>{t('mission.titleOnly')}</Hint>}
          </>
        ) : (
          <PadBox>
            {done && <Done data-testid="mission-done">{done}</Done>}
            <Hint>{names.length ? t('mission.pickName') : done ? t('mission.nextPerson') : t('mission.enterPin')}</Hint>
            {names.length > 0 ? (
              <Names style={{ marginTop: 16 }}>{names.map(c => <Button key={c.user_id} type="button" variant="secondary" disabled={busy} onClick={() => confirm(pin, c.user_id)}>{c.name}</Button>)}</Names>
            ) : (
              <>
                <Dots>{[0, 1, 2, 3].map(i => <Dot key={i} $on={i < pin.length} />)}</Dots>
                <Pad>
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => <Button key={d} type="button" variant="secondary" onClick={() => press(d)}>{d}</Button>)}
                  <span />
                  <Button type="button" variant="secondary" onClick={() => press('0')}>0</Button>
                  <Button type="button" variant="cancel" aria-label={t('mission.erase')} onClick={() => setPin(v => v.slice(0, -1))}>⌫</Button>
                </Pad>
              </>
            )}
          </PadBox>
        )}
        {error && <ModalWarning style={{ marginTop: 12 }}>{error}</ModalWarning>}
      </div>
    </Modal>
  );
};

export default MissionReader;
