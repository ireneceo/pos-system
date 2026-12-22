/** 팀 업무 한 건 적기·고치기 — 누구 앞 · 마감 · 중요도 (docs/STORE_TASKS_DESIGN.md §6-1) */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, FormGroup, FormInput, FormLabel, FormRow, FormTextArea, ModalWarning } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { StandardSelect } from '../../components/UI/SelectComponents';
import DateField from '../../components/Common/DateField';
import OnScreenKeyboard from '../../components/POSTerminal/OnScreenKeyboard';
import { PeopleData, Priority, StoreTask, tasksApi } from './storeTasksApi';
import { Hint, PosAlertCheck, posDefault } from './storeTasksUi';

interface Props {
  storeId: string;
  people: PeopleData;
  task: StoreTask | null;
  onClose: () => void;
  onSaved: () => void;
  onScreenKeyboard?: boolean;   // 물리 키보드가 없는 POS 에서 제목을 화면 키보드로
}

const TaskModal: React.FC<Props> = ({ storeId, people, task, onClose, onSaved, onScreenKeyboard }) => {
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

  const save = async () => {
    if (!title.trim()) { setError(t('form.needTitle')); return; }
    setBusy(true); setError('');
    const [audience, ref] = who.split(':');
    const r = await tasksApi(storeId, task ? `/${task.id}` : '/', task ? 'PUT' : 'POST', {
      title, note: note || null, audience,
      shift_id: audience === 'shift' ? ref : null,
      assignee_user_id: audience === 'person' ? Number(ref) : null,
      priority, pos_alert: priority !== 'normal' && pos,
      due_date: date || null, due_time: date && time ? time : null,
    });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('saveError')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={task ? t('form.editTitle') : t('newTask')}
      phoneFullScreen
      footer={<>
        <Button type="button" variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button type="button" variant="primary" disabled={busy} onClick={save}>{t('save')}</Button>
      </>}
    >
      <FormGroup>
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
            {people.shifts.length > 0 && (
              <optgroup label={t('who.shift')}>
                {people.shifts.map(s => <option key={s.id} value={`shift:${s.id}`}>{s.label} ({s.start}–{s.end})</option>)}
              </optgroup>
            )}
            <optgroup label={t('who.person')}>
              {people.people.map(p => <option key={p.id} value={`person:${p.id}`}>{p.name}</option>)}
            </optgroup>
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
      <PosAlertCheck priority={priority} checked={pos} onChange={setPos} />
      <Hint>{t('form.posOnly')} {t('form.posFrom')}</Hint>
      {error && <ModalWarning>{error}</ModalWarning>}
    </Modal>
  );
};

export default TaskModal;
