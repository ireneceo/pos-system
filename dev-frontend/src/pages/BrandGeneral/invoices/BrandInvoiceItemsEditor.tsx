/**
 * 청구서 «항목» 편집기 — 작성·수정 공용 (2026-11-28 Fable 설계 §7-3 ①)
 * 항목마다 [설명 · 금액 · 세부 내용(선택)] · «+ Add item» · 합계 자동.
 * 프로그램은 적은 글을 나누지 않는다 — 항목·세부는 칸마다 사람이 넣는다.
 * 규칙(합계·검사·줄 변환)은 utils/invoiceLines 한 곳.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { IconButton } from '../../../components/UI/TableComponents';
import { formatCurrency } from '../../../utils/currency';
import {
  InvoiceGroup, emptyGroup, sumGroups, validateGroups, GroupError,
  MAX_GROUPS, DESC_MAX_LEN, DETAIL_MAX_LEN, DETAIL_MAX_LINES,
} from '../../../utils/invoiceLines';
import { Button, FormGroup, FormLabel, FormInput, FormTextarea } from './styles';

interface Props {
  groups: InvoiceGroup[];
  onChange: (groups: InvoiceGroup[]) => void;
  currency: string;
  disabled?: boolean;
}

const BrandInvoiceItemsEditor: React.FC<Props> = ({ groups, onChange, currency, disabled }) => {
  const { t } = useTranslation('brand');
  const { perGroup, error } = validateGroups(groups);
  const set = (idx: number, patch: Partial<InvoiceGroup>) =>
    onChange(groups.map((g, i) => (i === idx ? { ...g, ...patch } : g)));
  const remove = (idx: number) => onChange(groups.filter((_, i) => i !== idx));
  const add = () => onChange([...groups, emptyGroup()]);

  const errorText = (e: GroupError | null): string | null => {
    switch (e) {
      case 'amount_invalid': return t('brand:brandInvoicesPage.itemAmountInvalid', 'Enter an amount (0 or more).');
      case 'description_required': return t('brand:brandInvoicesPage.itemDescriptionRequired', 'Enter a description for each item.');
      case 'description_too_long': return t('brand:brandInvoicesPage.itemDescriptionTooLong', { max: DESC_MAX_LEN, defaultValue: 'Description must be {{max}} characters or fewer.' });
      case 'details_too_long': return t('brand:brandInvoicesPage.detailLinesTooLong', { max: DETAIL_MAX_LEN, defaultValue: 'Each line must be {{max}} characters or fewer.' });
      case 'details_too_many': return t('brand:brandInvoicesPage.detailLinesTooMany', { max: DETAIL_MAX_LINES, defaultValue: 'Up to {{max}} lines.' });
      default: return null;
    }
  };

  return (
    <FormGroup>
      <FormLabel>{t('brand:brandInvoicesPage.items', 'Items')}</FormLabel>
      {groups.map((g, idx) => (
        <div key={idx} style={{ border: '1px solid #E5E7EB', borderRadius: '8px', padding: '12px', marginBottom: '12px', background: '#FFFFFF' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#4B5563' }}>
              {t('brand:brandInvoicesPage.itemN', { n: idx + 1, defaultValue: 'Item {{n}}' })}
            </span>
            {groups.length > 1 && !disabled && (
              <IconButton type="button" onClick={() => remove(idx)}
                title={t('brand:brandInvoicesPage.removeItem', 'Remove item') as string}
                aria-label={t('brand:brandInvoicesPage.removeItem', 'Remove item') as string}><X size={16} /></IconButton>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <FormTextarea
                value={g.description}
                onChange={(e) => set(idx, { description: e.target.value })}
                placeholder={t('brand:brandInvoicesPage.itemDescriptionPh', 'Description') as string}
                rows={2}
                disabled={disabled}
                aria-label={t('brand:brandInvoicesPage.itemdescription') as string}
              />
            </div>
            <div style={{ flex: '0 1 160px', minWidth: '120px' }}>
              <FormInput
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                value={g.amount}
                onChange={(e) => set(idx, { amount: e.target.value })}
                placeholder={t('brand:brandInvoicesPage.itemAmountPh', 'Amount') as string}
                disabled={disabled}
                aria-label={t('brand:brandInvoicesPage.itemAmountPh', 'Amount') as string}
              />
            </div>
          </div>
          <div style={{ marginTop: '8px' }}>
            <FormTextarea
              value={g.details}
              onChange={(e) => set(idx, { details: e.target.value })}
              placeholder={t('brand:brandInvoicesPage.detailLines', 'Details (optional)') as string}
              rows={3}
              disabled={disabled}
              aria-label={t('brand:brandInvoicesPage.detailLines', 'Details (optional)') as string}
            />
            <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>
              {t('brand:brandInvoicesPage.detailLinesHelp', 'One per line. Shown under the item, without an amount.')}
            </div>
          </div>
          {perGroup[idx] && (
            <div style={{ fontSize: '12px', color: '#DC2626', marginTop: '4px' }}>{errorText(perGroup[idx])}</div>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
        {!disabled && groups.length < MAX_GROUPS ? (
          <Button type="button" variant="secondary" onClick={add}>{t('brand:brandInvoicesPage.addItem', '+ Add item')}</Button>
        ) : <span />}
        <span style={{ fontSize: '14px', color: '#1F2937' }}>
          {t('brand:brandInvoicesPage.subtotalAuto', 'Subtotal')}: <strong>{formatCurrency(sumGroups(groups), currency || 'MYR')}</strong>
        </span>
      </div>
      {error === 'too_many_groups' && (
        <div style={{ fontSize: '12px', color: '#DC2626', marginTop: '4px' }}>
          {t('brand:brandInvoicesPage.tooManyItems', { max: MAX_GROUPS, defaultValue: 'Up to {{max}} items.' })}
        </div>
      )}
    </FormGroup>
  );
};

export default BrandInvoiceItemsEditor;
