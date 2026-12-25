/** 팀 업무 한 건 적기·고치기 — 누구 앞 · 마감 · 중요도 (docs/STORE_TASKS_DESIGN.md §6-1). stores 를 주면 여러 매장에 한 번에 보낸다(주인 · §6-6) */
import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal, FormGroup, FormInput, FormLabel, FormRow, FormTextArea, ModalWarning } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { StandardSelect } from '../../components/UI/SelectComponents';
import DateField from '../../components/Common/DateField';
import OnScreenKeyboard from '../../components/POSTerminal/OnScreenKeyboard';
import { Manual, PeopleData, Priority, StoreTask, ownerTasksApi, tasksApi } from './storeTasksApi';
import { Hint, PosAlertCheck, posDefault } from './storeTasksUi';
import StorePicker from './StorePicker';

// 본문이 길어도 단추 줄 바로 위에 붙어 있게 — 흐름대로 두면 스크롤 밖에 떠서 «저장» 이 안 눌린 것처럼 보인다
const StickyWarning = styled(ModalWarning)`
  position: sticky;
  bottom: -12px;   /* 본문 안쪽 여백(24·폰 16) 안으로 — 아래 틈으로 뒤 글자가 비치지 않게 */
  z-index: 2;
  /* 휴대폰 POS 는 단추 줄 위에 «프린터 미지정» 표시가 떠 있다(PrinterSetupGapBanner bottom 100) — 그 위에 붙인다 */
  @media (max-width: 768px) { &[data-pos='1'] { bottom: 72px; } }
`;
// 끝까지 내렸을 때 마지막 줄도 그 표시 위로 올라오게
const PosPhoneRoom = styled.div`
  @media (max-width: 768px) { height: 72px; }
`;

interface Props {
  storeId?: string;       // 한 매장 — people 과 같이
  people?: PeopleData;
  stores?: { id: number; name: string }[];   // 여러 매장 — 사람·근무는 매장마다 달라 고를 수 없다
  task: StoreTask | null;
  onClose: () => void;
  onSaved: () => void;
  onScreenKeyboard?: boolean;   // 물리 키보드가 없는 POS 에서 제목을 화면 키보드로
}

const TaskModal: React.FC<Props> = ({ storeId = '', people, stores, task, onClose, onSaved, onScreenKeyboard }) => {
  const { t } = useTranslation('tasks');
  const [title, setTitle] = useState(task?.title || '');
  const [note, setNote] = useState(task?.note || '');
  // 누구 앞 = 한 칸에서 고른다: team · managers · shift:<근무> · person:<사람>
  const [who, setWho] = useState(task?.audience === 'shift' ? `shift:${task.shift_id}` : task?.audience === 'person' ? `person:${task.assignee?.id}` : task?.audience || 'team');
  const [priority, setPriority] = useState<Priority>(task?.priority || 'normal');
  const [pos, setPos] = useState(!!task?.pos_alert);
  const [date, setDate] = useState(task?.due_date || '');
  const [time, setTime] = useState(task?.due_time || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<number[]>([]);
  const [manualId, setManualId] = useState(task?.manual?.id || 0);
  const [manuals, setManuals] = useState<Pick<Manual, 'id' | 'title'>[]>([]);
  const canMission = !!stores || !!people?.can_manage;
  const each = who === 'each';
  const titleRef = useRef<HTMLDivElement>(null);
  const storesRef = useRef<HTMLDivElement>(null);
  /** 빈칸 — 안내를 띄우고 채울 칸으로 올려 준다 */
  const missing = (text: string, field: React.RefObject<HTMLDivElement | null>) => { setError(text); field.current?.scrollIntoView({ block: 'nearest' }); };

  useEffect(() => {
    if (!each || !storeId) return;
    tasksApi<Pick<Manual, 'id' | 'title'>[]>(storeId, '/manuals').then(r => { if (r.ok) setManuals(r.data); });
  }, [each, storeId]);

  const save = async () => {
    if (!title.trim()) { missing(t('form.needTitle'), titleRef); return; }
    if (stores && !to.length) { missing(t('owner.needStore'), storesRef); return; }
    setBusy(true); setError('');
    const [audience, ref] = who.split(':');
    const body = {
      title, note: note || null, audience,
      shift_id: audience === 'shift' ? ref : null,
      assignee_user_id: audience === 'person' ? Number(ref) : null,
      priority, pos_alert: priority !== 'normal' && pos,
      due_date: date || null, due_time: date && time ? time : null, manual_id: each && manualId ? manualId : null,
    };
    const r = stores ? await ownerTasksApi('/tasks', 'POST', { ...body, restaurant_ids: to })
      : await tasksApi(storeId, task ? `/${task.id}` : '/', task ? 'PUT' : 'POST', body);
    setBusy(false);
    if (!r.ok) { setError(r.message || t('saveError')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={task ? t('form.editTitle') : stores ? t('owner.send') : t('newTask')}
      phoneFullScreen
      footer={<>
        <Button type="button" variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={save}>{stores ? t('owner.sendGo') : t('save')}</Button>
      </>}
    >
      {stores && <div ref={storesRef}><StorePicker label={t('owner.sendTo')} stores={stores} value={to} onChange={setTo} /></div>}
      <FormGroup ref={titleRef}>
        <FormLabel required htmlFor="task-title">{t('form.title')}</FormLabel>
        <FormInput id="task-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} />
        {onScreenKeyboard && (
          <div style={{ marginTop: 8 }}>
            <OnScreenKeyboard onKey={ch => setTitle(v => (v + ch).slice(0, 200))} onSpace={() => setTitle(v => `${v} `.slice(0, 200))} onBackspace={() => setTitle(v => v.slice(0, -1))} />
          </div>
        )}
      </FormGroup>
      <FormGroup>
        <FormLabel htmlFor="task-note">{t('form.note')}</FormLabel>
        <FormTextArea id="task-note" value={note} maxLength={2000} onChange={e => setNote(e.target.value)} />
      </FormGroup>
      <FormRow>
        <FormGroup>
          <FormLabel htmlFor="task-who">{t('form.who')}</FormLabel>
          <StandardSelect id="task-who" value={who} onChange={e => setWho(e.target.value)} style={{ width: '100%' }}>
            <option value="team">{t('who.teamLong')}</option>
            <option value="managers">{t('who.managers')}</option>
            {canMission && <option value="each">{t('who.eachLong')}</option>}
            {people && people.shifts.length > 0 && (
              <optgroup label={t('who.shift')}>
                {people.shifts.map(s => <option key={s.id} value={`shift:${s.id}`}>{s.label} ({s.start}–{s.end})</option>)}
              </optgroup>
            )}
            {people && <optgroup label={t('who.person')}>
              {people.people.map(p => <option key={p.id} value={`person:${p.id}`}>{p.name}</option>)}
            </optgroup>}
          </StandardSelect>
        </FormGroup>
        <FormGroup>
          <FormLabel htmlFor="task-priority">{t('form.priority')}</FormLabel>
          <StandardSelect id="task-priority" value={priority} onChange={e => { const p = e.target.value as Priority; setPriority(p); setPos(posDefault(p)); }} style={{ width: '100%' }}>
            {(['normal', 'important', 'urgent'] as Priority[]).map(p => <option key={p} value={p}>{t(`priority.${p}`)}</option>)}
          </StandardSelect>
        </FormGroup>
      </FormRow>
      <FormRow>
        <FormGroup>
          <FormLabel>{t('form.dueDate')}</FormLabel>
          <DateField value={date} onChange={setDate} />
        </FormGroup>
        <FormGroup>
          <FormLabel htmlFor="task-time">{t('form.dueTime')}</FormLabel>
          <FormInput id="task-time" type="time" value={time} disabled={!date} onChange={e => setTime(e.target.value)} />
        </FormGroup>
      </FormRow>
      {each && (
        <FormGroup>
          {!stores && <>
            <FormLabel htmlFor="task-manual">{t('mission.manual')}</FormLabel>
            <StandardSelect id="task-manual" value={manualId} onChange={e => setManualId(Number(e.target.value))} style={{ width: '100%' }}>
              <option value={0}>{t('mission.manualNone')}</option>
              {task?.manual && !manuals.some(m => m.id === task.manual?.id) && <option value={task.manual.id}>{task.manual.title}</option>}
              {manuals.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
            </StandardSelect>
          </>}
          <Hint style={{ marginTop: 6 }}>{stores ? t('mission.hintStores') : t('mission.hint')}</Hint>
        </FormGroup>
      )}
      <PosAlertCheck priority={priority} checked={pos} onChange={setPos} />
      <Hint>{t('form.posOnly')} {t('form.posFrom')}</Hint>
      {error && <StickyWarning role="alert" data-pos={onScreenKeyboard ? '1' : undefined}>{error}</StickyWarning>}
      {onScreenKeyboard && <PosPhoneRoom />}
    </Modal>
  );
};

export default TaskModal;
