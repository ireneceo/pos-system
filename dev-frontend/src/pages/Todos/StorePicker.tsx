/** 매장 여러 개 고르기 — 주인의 «여러 매장에 보내기»·«일정표 복사» 가 같이 쓴다 */
import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { FormGroup, FormLabel } from '../../components/UI/Modal';

export const Pick = styled.label`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  font-size: 14px;
  color: #111827;
  cursor: pointer;
  overflow-wrap: anywhere;
  input { width: 18px; height: 18px; accent-color: #635BFF; flex-shrink: 0; }
`;

export interface Store { id: number; name: string }
interface PickerProps { stores: Store[]; value: number[]; onChange: (v: number[]) => void; label: string }

const StorePicker: React.FC<PickerProps> = ({ stores, value, onChange, label }) => {
  const { t } = useTranslation('tasks');
  const all = stores.length > 0 && value.length === stores.length;
  return (
    <FormGroup role="group" aria-label={label}>
      <FormLabel as="div">{label}</FormLabel>
      {stores.length > 1 && <Pick><input type="checkbox" checked={all} onChange={() => onChange(all ? [] : stores.map(s => s.id))} /><b>{t('owner.all')}</b></Pick>}
      {stores.map(s => (
        <Pick key={s.id}>
          <input type="checkbox" checked={value.includes(s.id)} onChange={() => onChange(value.includes(s.id) ? value.filter(x => x !== s.id) : [...value, s.id])} />{s.name}
        </Pick>
      ))}
    </FormGroup>
  );
};

export default StorePicker;
