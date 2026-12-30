import React from 'react';
import { useTranslation } from 'react-i18next';
import ScheduleChannelSelect from './ScheduleChannelSelect';
import ScheduleWindowFields, { scheduleLabelStyle as labelStyle, scheduleInputStyle as inputStyle } from './ScheduleWindowFields';
import { effectivePrice, priceRuleError, PriceRule, PriceRuleMode } from '../../utils/menuPricing';

/**
 * Discount / event price for one menu item (or a category when percentOnly).
 * Saved as products.price_rule (category: mobile_settings.category_price_rules[]).
 * None · Discount % · Set price — Always or Scheduled — POS / mobile / both.
 * The preview uses the same calculation as the mobile menu and POS (utils/menuPricing).
 * 2026-12-15 Fable design .claude/fable-design-20261215-menu-discount.md §7-1.
 */
interface Props {
  value?: PriceRule | null;
  onChange: (v: PriceRule | null) => void;
  /** Base menu price for the live preview (omit for category rules). */
  basePrice?: number;
  formatMoney?: (n: number) => string;
  /** Brand has locked the price — read-only. */
  locked?: boolean;
  /** Category rules: discount % only. */
  percentOnly?: boolean;
  /** Narrow host (settings list card): stack fields. */
  stacked?: boolean;
  /** Hide the None choice (settings list rows are removed with their own button). */
  hideNone?: boolean;
}

const chip = (on: boolean, disabled?: boolean): React.CSSProperties => ({
  padding: '8px 14px', borderRadius: '8px', fontSize: '13px', fontWeight: 500,
  cursor: disabled ? 'not-allowed' : 'pointer',
  border: on ? '1px solid #635BFF' : '1px solid #C7CED6',
  background: on ? '#635BFF' : '#FFFFFF', color: on ? '#FFFFFF' : '#4B5563',
  opacity: disabled && !on ? 0.6 : 1,
});

const ItemPriceRuleEditor: React.FC<Props> = ({ value, onChange, basePrice, formatMoney, locked, percentOnly, stacked, hideNone }) => {
  const { t } = useTranslation();
  const money = formatMoney || ((n: number) => `RM ${n.toFixed(2)}`);
  const mode: PriceRuleMode | 'none' = value ? value.mode : 'none';
  const err = value ? priceRuleError(value) : null;
  // R1 (Fable §13): schedule problems are shown under the time fields, value problems under the value.
  const scheduleErr = !!err && /time|schedule|day|date/i.test(err);
  const valueErr = !!err && !scheduleErr;
  // R3: the store's currency mark, taken from its own money format (RM / ₩ / …).
  const moneySymbol = (money(0).replace(/[\d.,\s]/g, '') || 'RM');

  const setMode = (m: PriceRuleMode | 'none') => {
    if (locked) return;
    if (m === 'none') { onChange(null); return; }
    if (value && value.mode === m) return;
    onChange({
      mode: m,
      value: m === 'percent' ? 10 : (basePrice && basePrice > 0 ? Math.round(basePrice * 90) / 100 : 0),
      when: value?.when ?? null,
      apply_to: value?.apply_to ?? 'both',
    });
  };
  const patch = (p: Partial<PriceRule>) => { if (!locked && value) onChange({ ...value, ...p }); };

  // Preview ignores time/channel — it shows what the price becomes while the rule is on.
  const preview = value && !err && basePrice != null && basePrice > 0
    ? effectivePrice({ price: basePrice, itemRule: { ...value, when: null, apply_to: 'both' } }, 'pos')
    : null;

  return (
    <div>
      <div style={{ fontSize: '14px', color: '#0A2540', fontWeight: 600, marginBottom: '8px' }}>
        {percentOnly
          ? t('menu:menuManagementPage.categoryDiscount', 'Category discount')
          : t('menu:menuManagementPage.discountEventPrice', 'Discount / event price')}
      </div>
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
        {!hideNone && (
          <button type="button" style={chip(mode === 'none', locked)} onClick={() => setMode('none')} disabled={locked}>
            {t('menu:menuManagementPage.discountNone', 'None')}
          </button>
        )}
        <button type="button" style={chip(mode === 'percent', locked)} onClick={() => setMode('percent')} disabled={locked}>
          {t('menu:menuManagementPage.discountPercent', 'Discount %')}
        </button>
        {!percentOnly && (
          <button type="button" style={chip(mode === 'fixed', locked)} onClick={() => setMode('fixed')} disabled={locked}>
            {t('menu:menuManagementPage.discountSetPrice', 'Set price')}
          </button>
        )}
      </div>
      {locked && (
        <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '6px' }}>
          {t('menu:menuManagementPage.discountLockedByBrand', 'The brand has locked this price, so discounts are set by the brand.')}
        </div>
      )}

      {value && (
        <div style={{ marginTop: '10px', padding: '12px', background: '#F9FAFB', borderRadius: '8px', border: '1px solid #C7CED6' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {value.mode === 'fixed' && <span style={{ fontSize: '14px', color: '#4B5563' }}>{moneySymbol}</span>}
            <input
              type="number" inputMode="decimal" disabled={locked}
              value={Number.isFinite(value.value as number) ? value.value : ''}
              onChange={(e) => patch({ value: e.target.value === '' ? (NaN as any) : parseFloat(e.target.value) })}
              onFocus={(e) => e.target.select()}
              step={value.mode === 'percent' ? '1' : '0.01'} min="0" max={value.mode === 'percent' ? '100' : undefined}
              style={{ ...inputStyle, width: '120px', display: 'inline-block' }}
            />
            {value.mode === 'percent' && <span style={{ fontSize: '14px', color: '#4B5563' }}>%</span>}
          </div>
          {valueErr && (
            <div style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>
              {value.mode === 'percent'
                ? t('menu:menuManagementPage.discountPercentInvalid', 'Enter a discount between 1 and 100%.')
                : t('menu:menuManagementPage.discountPriceInvalid', 'Enter a price of 0 or more.')}
            </div>
          )}
          {preview && preview.original_price !== undefined && (
            <div style={{ fontSize: '13px', color: '#0A2540', marginTop: '8px' }}>
              <span style={{ textDecoration: 'line-through', color: '#6B7280' }}>{money(preview.original_price)}</span>
              {' → '}
              <strong>{money(preview.price)}</strong>
              {preview.discounted && (preview.percent_off || 0) >= 1 && (
                <span style={{ marginLeft: '8px', color: '#EF4444', fontWeight: 600 }}>−{preview.percent_off}%</span>
              )}
            </div>
          )}

          <div style={{ marginTop: '12px' }}>
            <div style={labelStyle}>{t('menu:menuManagementPage.discountWhen', 'When')}</div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button type="button" style={chip(!value.when, locked)} disabled={locked} onClick={() => patch({ when: null })}>
                {t('menu:menuManagementPage.discountAlways', 'Always')}
              </button>
              <button type="button" style={chip(!!value.when, locked)} disabled={locked}
                onClick={() => { if (!value.when) patch({ when: { start_time: '', end_time: '', days: [], start_date: null, end_date: null } }); }}>
                {t('menu:menuManagementPage.discountScheduled', 'Scheduled')}
              </button>
            </div>
            {value.when && (
              <div style={{ marginTop: '10px' }}>
                <ScheduleWindowFields value={value.when} stacked={stacked}
                  onChange={(p) => patch({ when: { ...(value.when || {}), ...p } })} />
                {scheduleErr && (
                  <div style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>
                    {/both a start and an end/i.test(err || '')
                      ? t('menu:menuManagementPage.discountScheduleHalfTime', 'Set both a start and an end time, or clear both.')
                      : t('menu:menuManagementPage.discountScheduleEmpty', 'Pick a time, day or date — or choose Always.')}
                  </div>
                )}
              </div>
            )}
          </div>

          <div style={{ marginTop: '10px' }}>
            <ScheduleChannelSelect value={value.apply_to || 'both'} onChange={(a) => patch({ apply_to: a })} labelStyle={labelStyle} inputStyle={inputStyle} />
            <div style={{ fontSize: '12px', color: '#6B7280', marginTop: '4px' }}>
              {t('menu:menuManagementPage.discountChannelHint', 'POS also covers items added to an order from Floor Plan and Live Orders.')}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ItemPriceRuleEditor;
