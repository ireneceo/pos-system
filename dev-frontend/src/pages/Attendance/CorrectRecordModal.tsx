/**
 * 출퇴근 기록 고치기 / 수동 추가 / 직원 «고치기 요청» 검토 창 — 사유 필수, 원래 값은 서버가 보존한다(삭제 없음).
 * 입력 시각은 매장 타임존 기준이다(브라우저 시계 아님).
 * 요청 검토 모드(2026-12-14 · .claude/fable-design-20261214-attendance-correction-request.md §3-4): 요청 값을 미리 채우고
 * Approve & save(관리자가 시각을 바꿀 수 있음) / Reject(메모 필수). 서버는 관리자 «Correct» 와 같은 함수로 고친다.
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { attendanceApi, AttendanceRecord, CorrectionRequestRow, StaffProfile, toLocalInput, fromLocalInput, fixReasonText } from './attendanceApi';
import { Field, TextInput, TextArea, Select, ErrorBox, InfoBox, Muted } from './attendanceStyles';
import { formatDateTime, formatTime } from '../../utils/dateFormat';

interface Props {
  restaurantId: string;
  timeZone: string;
  record?: AttendanceRecord | null;   // 없으면 수동 추가
  staff?: StaffProfile[];
  onClose: () => void;
  onSaved: () => void;
  /** 수동 추가 시 미리 채울 직원·날짜(급여 창 «Add record») */
  defaultUserId?: number;
  defaultDate?: string;
  /** 직원 고치기 요청 검토 모드 */
  request?: CorrectionRequestRow | null;
}

const CorrectRecordModal: React.FC<Props> = ({ restaurantId, timeZone, record, staff = [], onClose, onSaved, defaultUserId, defaultDate, request }) => {
  const { t } = useTranslation('attendance');
  const reviewing = !!request;
  const adding = !record && !reviewing;
  // 퇴근 없는 기록을 닫을 때 근무표 끝 시각을 미리 채움(관리자가 바꿀 수 있음)
  const prefillEnd = !!record && !record.clock_out_at && !!record.scheduled_end_at && !reviewing;
  const [userId, setUserId] = useState<string>(record ? String(record.user_id) : (defaultUserId ? String(defaultUserId) : ''));
  const [inAt, setInAt] = useState(request ? toLocalInput(request.requested_clock_in_at, timeZone)
    : record ? toLocalInput(record.clock_in_at, timeZone) : (defaultDate ? `${defaultDate}T09:00` : ''));
  // 요청에 퇴근이 없고 그 사이 퇴근이 찍혔으면 그 퇴근으로 미리 채움(승인이 기록을 다시 열지 않게)
  const [outAt, setOutAt] = useState(request ? toLocalInput(request.requested_clock_out_at || request.current_clock_out_at || null, timeZone)
    : record ? toLocalInput(record.clock_out_at || (prefillEnd ? record.scheduled_end_at : null), timeZone) : (defaultDate ? `${defaultDate}T18:00` : ''));
  const [busy, setBusy] = useState(false);
  // 급여를 이미 마감한 달의 기록을 고치면 — 저장은 되지만 급여는 그대로(다시 열어야 반영) · 설계 fable-design-20261205-payroll §5
  const [finalizedNote, setFinalizedNote] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const reject = async () => {
    setError('');
    if (!reason.trim()) { setError(t('fix.noteRequired', 'Write a short note so they know why.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, `/correction-requests/${request!.id}/reject`, { method: 'POST', body: { note: reason } });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onSaved();
  };

  const approve = async () => {
    setError('');
    const inIso = fromLocalInput(inAt, timeZone);
    const outIso = outAt ? fromLocalInput(outAt, timeZone) : null;
    if (!inIso || (outAt && !outIso)) { setError(t('correct.invalidTime', 'Please enter valid times.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, `/correction-requests/${request!.id}/approve`, { method: 'POST', body: { clock_in_at: inIso, clock_out_at: outIso, note: reason.trim() || undefined } });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    if ((r.data as { payroll_finalized?: boolean } | null)?.payroll_finalized) { setFinalizedNote(true); return; }
    onSaved();
  };

  const save = async () => {
    setError('');
    if (!reason.trim()) { setError(t('correct.reasonRequired', 'Please write a reason.')); return; }
    const inIso = fromLocalInput(inAt, timeZone);
    const outIso = outAt ? fromLocalInput(outAt, timeZone) : null;
    if (!inIso || (outAt && !outIso)) { setError(t('correct.invalidTime', 'Please enter valid times.')); return; }
    if (adding && !userId) { setError(t('correct.staffRequired', 'Choose a staff member.')); return; }
    setBusy(true);
    const r = adding
      ? await attendanceApi(restaurantId, '/records', { method: 'POST', body: { user_id: Number(userId), clock_in_at: inIso, clock_out_at: outIso, reason } })
      : await attendanceApi(restaurantId, `/records/${record!.id}`, { method: 'PATCH', body: { clock_in_at: inIso, clock_out_at: outIso, reason } });
    setBusy(false);
    if (!r.ok) {
      const who = staff.find(s => String(s.user_id) === userId)?.name || record?.user_name || '';
      setError(r.code === 'OPEN_TOO_OLD' ? t('correct.openTooOld', 'That clock-in is too long ago to leave open. Enter the clock-out time too.')
        : r.code === 'ALREADY_CLOCKED_IN' ? t('correct.alreadyIn', '{{name}} is already clocked in.', { name: who })
          : r.code === 'OVERLAP' ? t('correct.overlap', 'There is already a record at that time. Correct that record instead.')
            : (r.message || t('errors.save', 'Could not save')));
      return;
    }
    if ((r.data as { payroll_finalized?: boolean } | null)?.payroll_finalized) { setFinalizedNote(true); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={reviewing ? t('fix.reviewTitle', 'Review fix request') : adding ? t('correct.addTitle', 'Add a record') : t('correct.title', 'Correct record')}
      size="small"
      footer={finalizedNote ? (
        <Button variant="primary" onClick={onSaved}>{t('actions.close', 'Close')}</Button>
      ) : reviewing ? (
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="danger-outline" onClick={reject} disabled={busy} data-testid="fix-reject">{t('fix.reject', 'Reject')}</Button>
          <Button variant="primary" onClick={approve} disabled={busy} data-testid="fix-approve">{t('fix.approve', 'Approve & save')}</Button>
        </>
      ) : (
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={busy} data-testid="record-save">{t('actions.save', 'Save')}</Button>
        </>
      )}
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      {finalizedNote && (
        <InfoBox data-testid="correct-payroll-finalized">
          {t('correct.payrollFinalized', 'Saved. Payroll for this month is already finalized, so pay did not change. To change pay, reopen the month in Payroll.')}
        </InfoBox>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {reviewing && (
          <InfoBox data-testid="fix-request-box">
            <div><strong>{t('fix.asked', '{{name}} asked: {{in}} – {{out}}', {
              name: request!.user_name || `#${request!.user_id}`,
              in: formatDateTime(request!.requested_clock_in_at, timeZone),
              out: request!.requested_clock_out_at ? formatTime(request!.requested_clock_out_at, timeZone) : '—',
            })}</strong></div>
            <div>“{fixReasonText(t, request!)}”</div>
            {request!.source === 'tablet' && <div>{t('fix.fromClock', 'Sent from the Time Clock')}{request!.work_restaurant_name ? ` · ${t('fix.workedAt', 'Worked at {{name}}', { name: request!.work_restaurant_name })}` : ''}</div>}
            <div>{request!.record_id
              ? (() => {
                const curIn = request!.current_clock_in_at ?? request!.record_clock_in_at;
                const curOut = request!.current_clock_in_at !== undefined ? request!.current_clock_out_at : request!.record_clock_out_at;
                return t('fix.recordedNow', 'Recorded now: {{in}} – {{out}}', {
                  in: curIn ? formatDateTime(curIn, timeZone) : '—',
                  out: curOut ? formatTime(curOut, timeZone) : t('records.noClockOut', 'No clock-out'),
                });
              })()
              : t('fix.missingDay', 'No record for this day — approving adds one.')}</div>
          </InfoBox>
        )}
        {reviewing ? null : adding ? (
          <Field>
            {t('fields.staff', 'Staff')}
            <Select value={userId} onChange={e => setUserId(e.target.value)} data-testid="record-staff">
              <option value="">{t('fields.choose', 'Choose…')}</option>
              {staff.map(s => <option key={s.user_id} value={s.user_id}>{s.name}</option>)}
            </Select>
          </Field>
        ) : (
          <Muted><strong>{record!.user_name}</strong> · {record!.work_date}</Muted>
        )}
        <Field>
          {t('fields.clockIn', 'Clock in')}
          <TextInput type="datetime-local" value={inAt} onChange={e => setInAt(e.target.value)} data-testid="record-in" />
        </Field>
        <Field>
          {t('fields.clockOut', 'Clock out')}
          <TextInput type="datetime-local" value={outAt} onChange={e => setOutAt(e.target.value)} data-testid="record-out" />
        </Field>
        {adding && <Muted>{t('correct.outOptionalHint', 'Still working? Leave clock-out empty — they clock out on the Time Clock as usual.')}</Muted>}
        {prefillEnd && <Muted>{t('correct.prefilledEnd', 'Filled with the scheduled end — change it if they left at a different time.')}</Muted>}
        {!adding && !reviewing && record!.original_clock_in_at && (
          <Muted>
            {t('correct.original', 'Originally: {{in}} – {{out}}', {
              in: formatDateTime(record!.original_clock_in_at, timeZone),
              out: record!.original_clock_out_at ? formatDateTime(record!.original_clock_out_at, timeZone) : '—',
            })}
          </Muted>
        )}
        <Field>
          {reviewing ? t('fix.noteLabel', 'Note to staff (optional)') : t('fields.reason', 'Reason')}
          <TextArea value={reason} onChange={e => setReason(e.target.value)} placeholder={reviewing ? '' : t('correct.reasonPlaceholder', 'e.g. forgot to clock out')} maxLength={500} data-testid="record-reason" />
        </Field>
        <Muted>{t('correct.timeZoneNote', 'Times are in the store time zone ({{tz}}).', { tz: timeZone })}</Muted>
      </div>
    </Modal>
  );
};

export default CorrectRecordModal;
