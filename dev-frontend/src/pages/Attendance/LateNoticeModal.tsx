/**
 * «I'll be late» — 직원이 근무 전에 관리자에게 미리 알린다(근무표 설계 §1-3 · §4-2).
 * 도착 예정 + 사유(고르기 + 선택 글). 다시 보내면 같은 알림을 고친다(서버가 구간당 1줄).
 * «오늘 못 나와요» 는 지각이 아니라 휴가 신청으로 안내한다(같은 일을 두 경로로 만들지 않음).
 */
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { attendanceApi, LateNotice, LateReason, Segment, addMinutesHHMM, hhmmIn } from './attendanceApi';
import { Field, TextArea, TextInput, ErrorBox, Muted, Row } from './attendanceStyles';
import LateReasonPicker from './LateReasonPicker';

interface Props {
  restaurantId: string;
  next: Segment;                 // 아직 출근 안 한 다음 근무 구간
  timeZone: string;
  existing: LateNotice | null;
  onClose: () => void;
  onSaved: (n: LateNotice) => void;
  onRequestLeave: () => void;
}

const QUICK = [10, 15, 30, 60];

const LateNoticeModal: React.FC<Props> = ({ restaurantId, next, timeZone, existing, onClose, onSaved, onRequestLeave }) => {
  const { t } = useTranslation('attendance');
  const initial = existing?.expected_at ? hhmmIn(existing.expected_at, timeZone) : addMinutesHHMM(next.start, 15);
  const [expected, setExpected] = useState(initial);
  const [reason, setReason] = useState<string | null>(existing?.reason_code || null);
  const [text, setText] = useState(existing?.reason_text || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError('');
    if (!reason) { setError(t('late.reasonRequired', 'Choose a reason.')); return; }
    setBusy(true);
    const r = await attendanceApi<LateNotice>(restaurantId, '/late-notices', {
      method: 'POST', body: { expected_time: expected || undefined, reason_code: reason, reason_text: text || undefined },
    });
    setBusy(false);
    if (!r.ok) {
      const msg: Record<string, string> = {
        EXPECTED_OUT_OF_SHIFT: t('late.errOutOfShift', 'Arrival time must be after your shift starts and before it ends.'),
        NO_SHIFT: t('late.errNoShift', 'You have no shift left today.'),
        TOO_EARLY: t('late.errTooEarly', 'You can send a late notice from 2 hours before your shift.'),
        ALREADY_CLOCKED_IN: t('late.errClockedIn', 'You are already clocked in.'),
      };
      setError((r.code && msg[r.code]) || r.message || t('errors.save', 'Could not save'));
      return;
    }
    onSaved(r.data);
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('late.modalTitle', "I'll be late")}
      size="small"
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={submit} disabled={busy} data-testid="late-notice-send">{t('late.send', 'Send to manager')}</Button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Muted>{t('late.shiftLine', 'Your shift starts at {{start}} (until {{end}}).', { start: next.start, end: next.end })}</Muted>
        <Field>
          {t('late.expected', 'I will arrive at about')}
          <TextInput type="time" step={300} value={expected} onChange={e => setExpected(e.target.value)} style={{ maxWidth: 160 }} />
        </Field>
        <Row gap={6}>
          {QUICK.map(m => (
            <Button key={m} size="small" variant="outline" type="button" onClick={() => setExpected(addMinutesHHMM(next.start, m))}>
              {t('late.plusMin', '+{{min}} min', { min: m })}
            </Button>
          ))}
        </Row>
        <Field as="div">
          {t('late.reasonLabel', 'Reason')}
          <LateReasonPicker value={reason} onChange={(c: LateReason) => setReason(c)} />
        </Field>
        <Field>
          {t('late.detail', 'More detail (optional)')}
          <TextArea value={text} onChange={e => setText(e.target.value)} maxLength={300} />
        </Field>
        <Muted>
          {t('late.cantCome', "Can't come in today?")}{' '}
          <Button size="small" variant="outline" type="button" onClick={onRequestLeave}>{t('leave.requestTitle', 'Request leave')}</Button>
        </Muted>
      </div>
    </Modal>
  );
};

export default LateNoticeModal;
