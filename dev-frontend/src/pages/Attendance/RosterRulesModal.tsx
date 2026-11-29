/**
 * «Shift rules» — 매장 근무 이름 · 식사 · 메모 (fable-design-20261129-roster-board §4-4).
 * 저장 = 기존 PUT /settings 에 세 키만(shift_presets · meal_breaks · roster_notes). 검사·400 문구는 서버(utils/rosterRules) 그대로.
 */
import React, { useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { attendanceApi, MealBreak, ShiftPreset } from './attendanceApi';
import { ErrorBox, Muted, TextArea, TextInput } from './attendanceStyles';

const Section = styled.div`
  & + & { margin-top: 20px; padding-top: 16px; border-top: 1px solid #F3F4F6; }
`;
const SectionTitle = styled.div`
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 8px;
`;
// 한 줄 = 칸 여럿 · 폰에서는 두 단으로 접힘(가로 넘침 0)
const Line = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) 112px 112px minmax(0, 2fr) 40px;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
  @media (max-width: 640px) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 40px;
    > :nth-child(1) { grid-column: 1 / 3; }
    > :nth-child(4) { grid-column: 1 / 4; }
  }
`;
const MealLine = styled.div`
  display: grid;
  grid-template-columns: 112px 112px 96px 40px;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
  @media (max-width: 480px) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) 40px; }
`;

interface Props {
  restaurantId: string;
  presets: ShiftPreset[];
  breaks: MealBreak[];
  notes: string;
  onClose: () => void;
  onSaved: () => void;
}

const RosterRulesModal: React.FC<Props> = ({ restaurantId, presets, breaks, notes, onClose, onSaved }) => {
  const { t } = useTranslation('attendance');
  const [ps, setPs] = useState<ShiftPreset[]>(presets.map(p => ({ ...p, duty: p.duty || '' })));
  const [bs, setBs] = useState<MealBreak[]>(breaks.map(b => ({ ...b })));
  const [text, setText] = useState(notes || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setP = (i: number, v: Partial<ShiftPreset>) => setPs(x => x.map((p, j) => (j === i ? { ...p, ...v } : p)));
  const setB = (i: number, v: Partial<MealBreak>) => setBs(x => x.map((b, j) => (j === i ? { ...b, ...v } : b)));

  const save = async () => {
    setError('');
    const shift_presets = ps.filter(p => p.label.trim() || p.start || p.end);
    if (shift_presets.some(p => !p.label.trim() || !p.start || !p.end)) { setError(t('roster.errShift', 'Each named shift needs a name, a start and an end.')); return; }
    const meal_breaks = bs.filter(b => b.from || b.to);
    if (meal_breaks.some(b => !b.from || !b.to || !b.minutes)) { setError(t('roster.errMeal', 'Each meal break needs from, to and minutes.')); return; }
    setBusy(true);
    const r = await attendanceApi(restaurantId, '/settings', {
      method: 'PUT',
      body: { shift_presets: shift_presets.map(p => ({ ...p, label: p.label.trim() })), meal_breaks: meal_breaks.map(b => ({ ...b, minutes: Number(b.minutes) })), roster_notes: text },
    });
    setBusy(false);
    if (!r.ok) { setError(r.message || t('errors.save', 'Could not save')); return; }
    onSaved();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('roster.rulesTitle', 'Shift rules')}
      size="medium"
      footer={
        <>
          <Button variant="cancel" onClick={onClose}>{t('actions.cancel', 'Cancel')}</Button>
          <Button variant="primary" onClick={save} disabled={busy} data-testid="rules-save">{t('actions.save', 'Save')}</Button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <Section>
        <SectionTitle>{t('roster.namedShifts', 'Named shifts')}</SectionTitle>
        {ps.map((p, i) => (
          <Line key={p.id || `n${i}`} data-testid={`rules-shift-${i}`}>
            <TextInput value={p.label} maxLength={16} placeholder={t('roster.shiftName', 'Name (e.g. Open)')} onChange={e => setP(i, { label: e.target.value })} aria-label={t('roster.shiftName', 'Name (e.g. Open)')} />
            <TextInput type="time" step={300} value={p.start} onChange={e => setP(i, { start: e.target.value })} aria-label={t('schedule.start', 'Start')} />
            <TextInput type="time" step={300} value={p.end} onChange={e => setP(i, { end: e.target.value })} aria-label={t('schedule.end', 'End')} />
            <TextInput value={p.duty || ''} maxLength={60} placeholder={t('roster.duty', 'Before-leaving note (optional)')} onChange={e => setP(i, { duty: e.target.value })} aria-label={t('roster.duty', 'Before-leaving note (optional)')} />
            <Button size="small" variant="outline" type="button" onClick={() => setPs(x => x.filter((_, j) => j !== i))} title={t('roster.remove', 'Remove')}>✕</Button>
          </Line>
        ))}
        {ps.length < 8 && (
          <Button size="small" variant="outline" type="button" onClick={() => setPs(x => [...x, { label: '', start: '', end: '', duty: '' }])} data-testid="rules-add-shift">
            {t('roster.addShift', '+ Add shift')}
          </Button>
        )}
        <Muted style={{ marginTop: 8 }}>{t('roster.shiftHelp', 'Changing a time here does not change hours already on the schedule.')}</Muted>
      </Section>

      <Section>
        <SectionTitle>{t('roster.mealBreaks', 'Meal breaks')}</SectionTitle>
        {bs.map((b, i) => (
          <MealLine key={i} data-testid={`rules-meal-${i}`}>
            <TextInput type="time" step={300} value={b.from} onChange={e => setB(i, { from: e.target.value })} aria-label={t('roster.mealFrom', 'From')} />
            <TextInput type="time" step={300} value={b.to} onChange={e => setB(i, { to: e.target.value })} aria-label={t('roster.mealTo', 'To')} />
            <TextInput type="number" inputMode="numeric" min={5} max={120} value={b.minutes || ''} placeholder={t('roster.minutes', 'Min')} onChange={e => setB(i, { minutes: Number(e.target.value) })} aria-label={t('roster.minutes', 'Min')} />
            <Button size="small" variant="outline" type="button" onClick={() => setBs(x => x.filter((_, j) => j !== i))} title={t('roster.remove', 'Remove')}>✕</Button>
          </MealLine>
        ))}
        {bs.length < 3 && (
          <Button size="small" variant="outline" type="button" onClick={() => setBs(x => [...x, { from: '', to: '', minutes: 0 }])} data-testid="rules-add-meal">
            {t('roster.addMeal', '+ Add meal break')}
          </Button>
        )}
        <Muted style={{ marginTop: 8 }}>{t('roster.mealHelp', 'Planned hours subtract these. Clock records are not changed.')}</Muted>
      </Section>

      <Section>
        <SectionTitle>{t('roster.storeNotes', 'Store notes')}</SectionTitle>
        <TextArea rows={5} maxLength={1500} value={text} onChange={e => setText(e.target.value)} placeholder={t('roster.notesHint', 'One rule per line')} data-testid="rules-notes" />
      </Section>
    </Modal>
  );
};

export default RosterRulesModal;
