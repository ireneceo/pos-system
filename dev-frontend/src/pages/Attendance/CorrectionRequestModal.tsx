/**
 * 직원 «고치기 요청» 창 — 내 기록 고쳐 달라고 / 아예 안 찍은 날 넣어 달라고(관리자가 승인해야 바뀜).
 * 설계 .claude/fable-design-20261214-attendance-correction-request.md §3-3. 시각은 매장 타임존 기준(브라우저 시계 아님).
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { formatTime } from '../../utils/dateFormat';
import { attendanceApi, AttendanceRecord, toLocalInput, fromLocalInput } from './attendanceApi';
import { Field, TextInput, TextArea, ErrorBox, Muted } from './attendanceStyles';

interface Props {
  restaurantId: string;
  timeZone: string;
  record?: AttendanceRecord | null;   // 없으면 «빠진 날» 추가 요청
  onClose: () => void;
  onSaved: () => void;
}

const CorrectionRequestModal: React.FC<Props> = ({ restaurantId, timeZone, record, onClose, onSaved }) => {
  const { t } = useTranslation('attendance');
  const adding = !record;
  // 퇴근 없음이면 근무표 끝 시각(있을 때) — 없으면 빈 칸. 지금 일하는 중인 기록은 출근 시각만 고치는 요청이라 비워 둔다.
  const workingNow = !!record && record.is_open && !record.needs_clock_out && !record.stale;
  const outDefault = record && !workingNow ? (record.clock_out_at || record.scheduled_end_at || null) : null;
  const [inAt, setInAt] = useState(record ? toLocalInput(record.clock_in_at, timeZone) : '');
  const [outAt, setOutAt] = useState(outDefault ? toLocalInput(outDefault, timeZone) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setError('');
    if (!reason.trim()) { setError(t('correct.reasonRequired', 'Please write a reason.')); return; }
    const inIso = fromLocalInput(inAt, timeZone);
    const outIso = outAt ? fromLocalInput(outAt, timeZone) : null;
    if (!inIso || (outAt && !outIso)) { setError(t('correct.invalidTime', 'Please enter valid times.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, '/correction-requests', {
      method: 'POST',
      body: { record_id: record ? record.id : undefined, clock_in_at: inIso, clock_out_at: outIso, reason },
    });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={adding ? t('fix.addTitle', 'Ask to add a missing day') : t('fix.title', 'Ask to fix this record')}
      size="small"
      footer={(
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={send} disabled={busy} data-testid="fix-send">{t('fix.send', 'Send request')}</Button>
        </>
      )}
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {record && (
          <Muted>
            {t('fix.recordedLine', '{{date}} · recorded {{in}} – {{out}}', {
              date: record.work_date,
              in: formatTime(record.clock_in_at, timeZone),
              out: record.clock_out_at ? formatTime(record.clock_out_at, timeZone) : t('fix.noOut', 'no clock-out'),
            })}
          </Muted>
        )}
        <Field>
          {t('fields.clockIn', 'Clock in')}
          <TextInput type="datetime-local" value={inAt} onChange={e => setInAt(e.target.value)} data-testid="fix-in" />
        </Field>
        <Field>
          {t('fields.clockOut', 'Clock out')}
          <TextInput type="datetime-local" value={outAt} onChange={e => setOutAt(e.target.value)} data-testid="fix-out" />
        </Field>
        <Field>
          {t('fields.reason', 'Reason')}
          <TextArea value={reason} onChange={e => setReason(e.target.value)} placeholder={t('fix.reasonPlaceholder', 'e.g. forgot to clock out, left at 6 pm')} maxLength={500} data-testid="fix-reason" />
        </Field>
        <Muted>{t('fix.reviewNote', 'Your manager will review this. Your record changes only after they approve.')}</Muted>
        <Muted>{t('correct.timeZoneNote', 'Times are in the store time zone ({{tz}}).', { tz: timeZone })}</Muted>
      </div>
    </Modal>
  );
};

export default CorrectionRequestModal;
