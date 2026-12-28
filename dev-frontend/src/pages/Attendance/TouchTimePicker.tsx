/**
 * 터치로 고르는 시각 — 공용 태블릿(키보드·네이티브 time 입력 없음). 시 ∓1 · 분 ∓5 (자정을 넘으면 돌아감).
 * 설계 .claude/fable-design-20261228-clock-missed.md §3-2. 값 = 'HH:MM'(24시간) · 보이는 글 = 12시간.
 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/UI/Button';
import { addMinutesHHMM, clock12 } from './attendanceApi';

const Shown = styled.div`
  font-size: 34px;
  font-weight: 700;
  text-align: center;
  margin: 4px 0 10px;
`;
const Pair = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
`;
const Unit = styled.div`
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  color: var(--pos-text-muted, #425466);
`;
const step: React.CSSProperties = { minHeight: 56, fontSize: 24, padding: 0, width: '100%' };

interface Props { value: string; onChange: (hhmm: string) => void; testId: string; }

const TouchTimePicker: React.FC<Props> = ({ value, onChange, testId }) => {
  const { t } = useTranslation('attendance');
  const move = (min: number) => () => onChange(addMinutesHHMM(value, min));
  const hour = t('clockFix.hour', 'Hour');
  const minute = t('clockFix.minute', 'Min');
  return (
    <div data-testid={testId}>
      <Shown data-testid={`${testId}-value`}>{clock12(value)}</Shown>
      <Pair>
        <Unit>
          <Button type="button" variant="outline" style={step} onClick={move(-60)} aria-label={`${hour} −`} data-testid={`${testId}-hour-minus`}>−</Button>
          {hour}
          <Button type="button" variant="outline" style={step} onClick={move(60)} aria-label={`${hour} +`} data-testid={`${testId}-hour-plus`}>+</Button>
        </Unit>
        <Unit>
          <Button type="button" variant="outline" style={step} onClick={move(-5)} aria-label={`${minute} −`} data-testid={`${testId}-min-minus`}>−</Button>
          {minute}
          <Button type="button" variant="outline" style={step} onClick={move(5)} aria-label={`${minute} +`} data-testid={`${testId}-min-plus`}>+</Button>
        </Unit>
      </Pair>
    </div>
  );
};

export default TouchTimePicker;
