import React, { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import ItemPriceRuleEditor from '../MenuManagement/ItemPriceRuleEditor';
import { priceRuleError } from '../../utils/menuPricing';
import type { PriceRule, CategoryPriceRule } from '../../utils/menuPricing';

/**
 * Settings › Mobile Order — the two discount lists (2026-12-15 Fable design §7-2).
 *  - CategoryDiscountList: mobile_settings.category_price_rules[] (discount % only, one per category)
 *  - ItemDiscountList: products.price_rule — the SAME field the menu form edits, saved via PUT /api/menu/product/:id
 * Layout mirrors the category / item time-restriction lists right above them.
 */

const cardStyle: React.CSSProperties = { background: '#F9FAFB', padding: '16px', borderRadius: '8px', marginBottom: '12px', border: '1px solid #C7CED6' };
const removeStyle: React.CSSProperties = { background: 'none', border: 'none', color: '#DC2626', cursor: 'pointer', fontSize: '14px', padding: '4px 8px' };
const titleStyle: React.CSSProperties = { fontSize: '14px', fontWeight: 600, color: '#0A2540' };

interface CategoryListProps {
  rules: CategoryPriceRule[];
  categories: Array<{ id: number | string; name: string; emoji?: string }>;
  onChange: (next: CategoryPriceRule[]) => void;
  Grid: React.ComponentType<{ children?: React.ReactNode }>;
}

export const CategoryDiscountList: React.FC<CategoryListProps> = ({ rules, categories, onChange, Grid }) => {
  const { t } = useTranslation();
  const [pick, setPick] = useState<string>('');
  const used = new Set(rules.map(r => String(r.category_id)));
  const available = categories.filter(c => !used.has(String(c.id)));
  const selected = pick && available.some(c => String(c.id) === pick) ? pick : (available[0] ? String(available[0].id) : '');
  return (
    <>
      {available.length === 0 ? (
        <p style={{ color: '#6B7280', fontSize: '13px', textAlign: 'center', padding: '12px' }}>
          {t('settings:settingsPage.allCategoriesHaveDiscounts', 'Every category already has a discount.')}
        </p>
      ) : (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '16px', maxWidth: '560px' }}>
          <select value={selected} onChange={(e) => setPick(e.target.value)}
            style={{ flex: 1, minWidth: 0, boxSizing: 'border-box', padding: '12px 16px', border: '1px solid #C7CED6', borderRadius: '8px', fontSize: '14px', background: 'white' }}>
            {available.map(c => <option key={c.id} value={String(c.id)}>{c.emoji || '🍽️'} {c.name}</option>)}
          </select>
          <button type="button" disabled={!selected}
            onClick={() => {
              if (!selected) return;
              onChange([...rules, { category_id: Number(selected), mode: 'percent', value: 10, when: null, apply_to: 'both' }]);
            }}
            style={{ padding: '10px 16px', background: '#F0F4FF', border: '1px dashed #635BFF', borderRadius: '8px', color: '#635BFF', fontSize: '14px', fontWeight: 500, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {t('settings:settingsPage.addCategoryDiscount', 'Add discount')}
          </button>
        </div>
      )}
      <Grid>
        {rules.map((r, index) => {
          const cat = categories.find(c => String(c.id) === String(r.category_id));
          return (
            <div key={`${r.category_id}-${index}`} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <span style={titleStyle}>{cat ? `${cat.emoji || '🍽️'} ${cat.name}` : t('settings:settingsPage.mobileCards.categoryN', 'Category #{{id}}', { id: r.category_id })}</span>
                <button type="button" style={removeStyle} onClick={() => onChange(rules.filter((_, i) => i !== index))}>
                  {t('settings:settingsPage.remove')}
                </button>
              </div>
              <ItemPriceRuleEditor percentOnly hideNone stacked value={r}
                onChange={(v) => {
                  if (!v) { onChange(rules.filter((_, i) => i !== index)); return; }
                  const next = [...rules];
                  next[index] = { ...v, category_id: r.category_id };
                  onChange(next);
                }} />
            </div>
          );
        })}
      </Grid>
    </>
  );
};

interface ItemListProps {
  products: any[];
  setProducts: (updater: (prev: any[]) => any[]) => void;
  /** PUT /api/menu/product/:id { price_rule } — resolves to an error message or null. */
  saveRule: (id: number, rule: PriceRule | null) => Promise<string | null>;
  categories: Array<{ id: number | string; name: string; emoji?: string }>;
  formatMoney: (n: number) => string;
  Grid: React.ComponentType<{ children?: React.ReactNode }>;
  AutoSave: React.ComponentType<any>;
}

export const ItemDiscountList: React.FC<ItemListProps> = ({ products, setProducts, saveRule, categories, formatMoney, Grid, AutoSave }) => {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const withRule = products.filter(p => p.price_rule && typeof p.price_rule === 'object');
  const eligible = products.filter(p => !p.price_rule && !(p.brand_menu_locks_snapshot && p.brand_menu_locks_snapshot.price));
  const q = search.trim().toLowerCase();
  const filtered = q ? eligible.filter(p => (p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q)) : eligible;
  const catFor = (p: any) => categories.find(c => String(c.id) === String(p.categoryId ?? p.category_id ?? p.category));

  const save = async (id: number, rule: PriceRule | null) => {
    if (priceRuleError(rule)) return; // the editor already shows what to fix — don't send a bad value
    const msg = await saveRule(id, rule);
    setErrors(prev => { const n = { ...prev }; if (msg) n[id] = msg; else delete n[id]; return n; });
  };
  const add = async (p: any) => {
    const rule: PriceRule = { mode: 'percent', value: 10, when: null, apply_to: 'both' };
    setProducts(prev => prev.map(x => x.id === p.id ? { ...x, price_rule: rule } : x));
    setSearch(''); setOpen(false); inputRef.current?.blur();
    await save(p.id, rule);
  };

  return (
    <>
      <div style={{ position: 'relative', marginBottom: '12px', maxWidth: '560px' }}>
        <input ref={inputRef} type="text" value={search}
          placeholder={t('settings:settingsPage.searchItemToDiscount', 'Search menu item to discount...') as string}
          onChange={(e) => setSearch(e.target.value)}
          onFocus={() => setOpen(true)}
          onBlur={() => { setTimeout(() => setOpen(false), 200); }}
          onKeyDown={(e) => { if (e.key === 'Escape') { setSearch(''); (e.target as HTMLInputElement).blur(); } }}
          disabled={eligible.length === 0 && !search}
          style={{ width: '100%', padding: '10px 12px', border: `1px solid ${open ? '#635BFF' : '#C7CED6'}`, borderRadius: '8px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', background: 'white' }} />
        {open && (
          <div onMouseDown={(e) => e.preventDefault()} style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: '280px', overflowY: 'auto', background: 'white', border: '1px solid #C7CED6', borderRadius: '8px', boxShadow: '0 8px 16px rgba(0,0,0,0.12)', zIndex: 100 }}>
            {filtered.length === 0 ? (
              <div style={{ padding: '14px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }}>
                {eligible.length === 0
                  ? t('settings:settingsPage.allItemsDiscounted', 'Every menu item already has a discount.')
                  : t('settings:settingsPage.noMatchingMenuItems', 'No matching menu items.')}
              </div>
            ) : filtered.slice(0, 20).map(p => {
              const cat = catFor(p);
              return (
                <div key={p.id} onClick={() => add(p)}
                  style={{ padding: '12px 16px', cursor: 'pointer', fontSize: '13px', color: '#0A2540', borderBottom: '1px solid #F1F4F8', display: 'flex', justifyContent: 'space-between', gap: '12px', background: 'white' }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = '#F5F3FF'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'white'; }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {cat && <span style={{ color: '#4B5563', marginRight: '6px' }}>{cat.emoji}</span>}
                    <span style={{ fontWeight: 500 }}>{p.name}</span>
                  </span>
                  <span style={{ color: '#6B7280', whiteSpace: 'nowrap' }}>{formatMoney(Number(p.price) || 0)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {withRule.length === 0 ? (
        <div style={{ padding: '24px', background: '#F9FAFB', border: '1px dashed #C7CED6', borderRadius: '8px', textAlign: 'center', color: '#4B5563', fontSize: '13px', lineHeight: 1.5 }}>
          {t('settings:settingsPage.noItemDiscountsHint', 'No menu item has a discount or event price. Search above to add one.')}
        </div>
      ) : (
        <Grid>
          {withRule.map(p => {
            const cat = catFor(p);
            const locked = !!(p.brand_menu_locks_snapshot && p.brand_menu_locks_snapshot.price);
            return (
              <div key={p.id} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <span style={titleStyle}>{cat ? `${cat.emoji || '🍽️'} ` : ''}{p.name} <span style={{ color: '#6B7280', fontWeight: 400 }}>· {formatMoney(Number(p.price) || 0)}</span></span>
                  {!locked && (
                    <button type="button" style={removeStyle}
                      onClick={async () => {
                        setProducts(prev => prev.map(x => x.id === p.id ? { ...x, price_rule: null } : x));
                        await save(p.id, null);
                      }}>
                      {t('settings:settingsPage.remove')}
                    </button>
                  )}
                </div>
                <AutoSave type="list" debounceMs={1200} onSave={async () => {
                  const cur = products.find(x => x.id === p.id);
                  await save(p.id, cur?.price_rule ?? null);
                }}>
                  <ItemPriceRuleEditor hideNone stacked locked={locked} value={p.price_rule}
                    basePrice={Number(p.price) || 0} formatMoney={formatMoney}
                    onChange={(v) => setProducts(prev => prev.map(x => x.id === p.id ? { ...x, price_rule: v } : x))} />
                </AutoSave>
                {errors[p.id] && <div style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>{errors[p.id]}</div>}
              </div>
            );
          })}
        </Grid>
      )}
    </>
  );
};
