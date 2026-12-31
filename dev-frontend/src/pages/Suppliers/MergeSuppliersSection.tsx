/**
 * 오너 화면 «매장마다 따로 있는 같은 공급업체» — 하나로 합치기 (2026-12-26 Irene · docs/SUPPLIER_CONTRACT_SYSTEM.md §H-5)
 *   남길 쪽을 고르면 서버가 똑같이 해 보고 되돌린 결과(미리보기)를 보여 준다 → 오너가 확인하고 누른 것만 합친다. 자동 병합 없음.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ModalButton } from '../../components/UI/Modal';
import { Button } from '../../components/UI/Button';
import { getAuthToken } from '../../utils/auth';
import { formatCurrency } from '../../utils/currency';
import { useManagerAccess } from '../../hooks/useManagerAccess';

interface Cand { id: number; name: string; scope: 'owner' | 'restaurant'; restaurant_name: string | null; product_count: number; link_count: number; order_count: number }
interface Group { name: string; suppliers: Cand[] }
interface Result {
  id: number; merged?: boolean; blocked?: { code: string; products?: string[] }; products_matched?: number; products_moved?: number;
  orders?: number; invoices?: number; links?: number; schedules?: number;
  unit_differs?: Array<{ name: string; from_unit: string; to_unit: string }>;
  price_differences?: Array<{ name: string; merged: number; kept: number; use: number; from_receipt: boolean }>;
}
interface Conflict { group: 'contact' | 'delivery' | 'payment'; options: Array<{ supplier_id: number; values: Record<string, string> }> }
interface Preview { can_merge: boolean; detail_conflicts: Conflict[]; results: Result[] }

const BOX: React.CSSProperties = { border: '1px solid #C7CED6', borderRadius: 12, background: 'white', padding: 16, marginTop: 16 };
const LINE: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 0', borderTop: '1px solid #E5E7EB' };
const HEAD: React.CSSProperties = { fontSize: 14, fontWeight: 600, color: '#0A2540', margin: '16px 0 6px' };
const TEXT: React.CSSProperties = { fontSize: 13, color: '#374151', lineHeight: 1.6 };
const PICK: React.CSSProperties = { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 12px', border: '1px solid #C7CED6', borderRadius: 8, marginBottom: 8, cursor: 'pointer', fontSize: 14, color: '#0A2540' };

export default function MergeSuppliersSection({ onMerged }: { onMerged: () => void }) {
  const canWrite = useManagerAccess().canEdit('products'); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t } = useTranslation(['supplier', 'common']);
  const [groups, setGroups] = useState<Group[]>([]);
  const [open, setOpen] = useState<Group | null>(null);
  const [keeper, setKeeper] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [details, setDetails] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const seq = useRef(0);   // 남길 쪽을 빨리 바꾸면 늦게 온 옛 미리보기를 버린다

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/external-suppliers/merge-candidates', { headers: { Authorization: `Bearer ${getAuthToken()}` } });
      const j = await res.json().catch(() => null);
      setGroups(res.ok && Array.isArray(j?.data) ? j.data : []);
    } catch { setGroups([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const where = useCallback((s?: Cand) => (!s ? '' : s.scope === 'owner' ? t('supplier:merge.sharedOne', 'Shared by all your restaurants') as string : s.restaurant_name || s.name), [t]);
  const errText = useCallback((j: any): string => {
    const known: Record<string, string> = {
      CHOOSE_DETAILS: t('supplier:merge.err.details', 'Choose which contact, delivery or payment details to keep.') as string,
      MERGE_BLOCKED: t('supplier:merge.err.blocked', 'Nothing was changed. Fix the items below first, then try again.') as string,
      BACKUP_FAILED: t('supplier:merge.err.backup', 'A backup could not be made first, so nothing was merged. Please try again later.') as string,
      SAME_RESTAURANT: t('supplier:merge.err.sameStore', 'Two of these suppliers belong to the same restaurant, so they cannot be merged here.') as string,
      MONTHLY_BILLING_STORE_ONLY: t('supplier:merge.err.monthly', 'One of these suppliers bills a restaurant by monthly statement, so it cannot be merged.') as string,
    };
    return known[j?.code] || (t('supplier:merge.err.other', 'Could not merge these suppliers. Nothing was changed.') as string);
  }, [t]);

  const send = useCallback(async (g: Group, keep: number, dryRun: boolean, chosen: Record<string, number>) => {
    const res = await fetch('/api/external-suppliers/merge-to-owner', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
      body: JSON.stringify({ keeper_id: keep, dup_ids: g.suppliers.filter(s => s.id !== keep).map(s => s.id), dry_run: dryRun, details: chosen }),
    });
    return { ok: res.ok, j: await res.json().catch(() => null) };
  }, []);

  const choose = useCallback(async (g: Group, keep: number) => {
    const mine = ++seq.current;
    setKeeper(keep); setPreview(null); setDetails({}); setError(null); setBusy(true);
    try {
      const { ok, j } = await send(g, keep, true, {});
      if (mine !== seq.current) return;
      if (ok && j?.success) setPreview(j.data); else setError(errText(j));
    } catch { if (mine === seq.current) setError(errText(null)); } finally { if (mine === seq.current) setBusy(false); }
  }, [send, errText]);

  const start = (g: Group) => {
    setOpen(g); setDone(null);
    // 기본 = 이미 공유된 쪽, 없으면 발주가 많은 쪽
    const best = g.suppliers.find(s => s.scope === 'owner') || [...g.suppliers].sort((a, b) => b.order_count - a.order_count || a.id - b.id)[0];
    choose(g, best.id);
  };
  const close = () => { if (!busy || !preview) { seq.current += 1; setOpen(null); setBusy(false); } };

  const merge = async () => {
    if (!open || !keeper || !preview || busy) return;
    setBusy(true); setError(null);
    try {
      const { ok, j } = await send(open, keeper, false, details);
      if (ok && j?.success) {
        setDone(t('supplier:merge.done', '"{{name}}" is now one supplier shared by all your restaurants.', { name: open.name }) as string);
        setOpen(null); load(); onMerged();
      } else setError(errText(j));
    } catch { setError(errText(null)); } finally { setBusy(false); }
  };

  if (groups.length === 0 && !done) return null;
  const sum = (k: 'products_matched' | 'products_moved' | 'orders' | 'invoices' | 'links') => (preview?.results || []).reduce((n, r) => n + (r[k] || 0), 0);
  const units = (preview?.results || []).flatMap(r => r.unit_differs || []);
  const prices = (preview?.results || []).flatMap(r => r.price_differences || []);
  const blocked = (preview?.results || []).filter(r => r.blocked);
  const conflicts = preview?.detail_conflicts || [];
  const ready = !!preview?.can_merge && conflicts.every(c => details[c.group]);
  const money = (n: number) => formatCurrency(n, 'MYR');
  const groupName: Record<string, string> = {
    contact: t('supplier:merge.group.contact', 'Contact details') as string,
    delivery: t('supplier:merge.group.delivery', 'Delivery terms') as string,
    payment: t('supplier:merge.group.payment', 'Payment details') as string,
  };
  const valueText = (v: Record<string, string>) => Object.entries(v).filter(([, x]) => x !== '').map(([k, x]) => {
    if (k === 'min_order_amount') return t('supplier:merge.minOrder', 'Free delivery from {{v}}', { v: money(Number(x)) }) as string;
    if (k === 'delivery_fee') return t('supplier:merge.fee', 'Delivery fee {{v}}', { v: money(Number(x)) }) as string;
    if (k === 'order_schedule') return t('supplier:merge.schedule', 'Order schedule set') as string;
    return x;
  }).join(' · ');

  return (
    <div style={BOX}>
      <div style={{ fontSize: 15, fontWeight: 600, color: '#0A2540' }}>{t('supplier:merge.title', 'Same supplier, kept separately by restaurant')}</div>
      <div style={{ ...TEXT, marginTop: 4, marginBottom: 10 }}>{t('supplier:merge.intro', 'Merge them into one supplier that all your restaurants share. Past orders, invoices and stock stay as they are.')}</div>
      {done && <div role="status" style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', borderRadius: 8, padding: '10px 14px', marginBottom: 10, fontSize: 13 }}>{done}</div>}
      {groups.map(g => (
        <div key={g.suppliers.map(s => s.id).join('-')} style={LINE}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 14, fontWeight: 600, color: '#0A2540' }}>{g.name}</div>
            <div style={{ fontSize: 13, color: '#4B5563' }}>{g.suppliers.map(where).join(' · ')}</div>
          </div>
          {canWrite && (<Button size="small" variant="outline" onClick={() => start(g)}>{t('supplier:merge.button', 'Merge')}</Button>)}
        </div>
      ))}

      {open && (
        <Modal
          isOpen
          onClose={close}
          title={t('supplier:merge.modalTitle', 'Merge "{{name}}"', { name: open.name }) as string}
          size="medium"
          footer={<>
            <ModalButton variant="secondary" onClick={close} disabled={busy && !!preview}>{t('common:button.cancel', { defaultValue: 'Cancel' })}</ModalButton>
            <ModalButton variant="primary" onClick={merge} disabled={busy || !ready}>{busy && preview ? '…' : t('supplier:merge.confirm', 'Merge into one')}</ModalButton>
          </>}
        >
          {error && <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', borderRadius: 8, padding: '10px 14px', marginBottom: 12, fontSize: 13 }}>{error}</div>}
          <div style={{ ...HEAD, marginTop: 0 }}>{t('supplier:merge.pickKeeper', 'Which one do you want to keep?')}</div>
          {open.suppliers.map(s => (
            <label key={s.id} style={{ ...PICK, borderColor: keeper === s.id ? '#635BFF' : '#C7CED6' }}>
              <input type="radio" name="merge-keeper" checked={keeper === s.id} disabled={busy && !!preview} onChange={() => choose(open, s.id)} style={{ marginTop: 3 }} />
              <span>
                <div style={{ fontWeight: 600 }}>{where(s)}</div>
                <div style={{ fontSize: 13, color: '#4B5563' }}>{t('supplier:merge.counts', '{{products}} products · {{orders}} orders', { products: s.product_count, orders: s.order_count })}</div>
              </span>
            </label>
          ))}
          {!preview && busy && <div style={TEXT}>{t('supplier:merge.checking', 'Checking what will change…')}</div>}
          {preview && (
            <>
              {blocked.length > 0 && (
                <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', borderRadius: 8, padding: '10px 14px', marginTop: 12, fontSize: 13 }}>
                  {blocked.map(r => (
                    <div key={r.id}>
                      <strong>{where(open.suppliers.find(s => s.id === r.id))}</strong>{' — '}
                      {r.blocked!.code === 'DOUBLE_LINK'
                        ? t('supplier:merge.block.double', 'A stock item is linked to both suppliers for: {{names}}. Remove one of the two links in that stock item first.', { names: (r.blocked!.products || []).join(', ') })
                        : t('supplier:merge.block.other', 'This supplier has records that cannot be moved. Contact support.')}
                    </div>
                  ))}
                </div>
              )}
              {preview.can_merge && (
                <>
                  <div style={HEAD}>{t('supplier:merge.whatHappens', 'What will happen')}</div>
                  <div style={TEXT}>
                    <div>{t('supplier:merge.sumProducts', '{{same}} products become one · {{moved}} products are added', { same: sum('products_matched'), moved: sum('products_moved') })}</div>
                    <div>{t('supplier:merge.sumRecords', '{{orders}} orders · {{invoices}} invoices · {{links}} stock item links move to this supplier', { orders: sum('orders'), invoices: sum('invoices'), links: sum('links') })}</div>
                    <div>{t('supplier:merge.unchanged', 'Restaurants, dates, amounts, stock quantities and costs do not change.')}</div>
                  </div>
                </>
              )}
              {preview.can_merge && conflicts.map(c => (
                <div key={c.group}>
                  <div style={HEAD}>{t('supplier:merge.chooseGroup', '{{group}} are different. Which one do you want to keep?', { group: groupName[c.group] })}</div>
                  {c.options.map(o => (
                    <label key={o.supplier_id} style={{ ...PICK, borderColor: details[c.group] === o.supplier_id ? '#635BFF' : '#C7CED6' }}>
                      <input type="radio" name={`merge-${c.group}`} checked={details[c.group] === o.supplier_id} onChange={() => setDetails(d => ({ ...d, [c.group]: o.supplier_id }))} style={{ marginTop: 3 }} />
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        <div style={{ fontWeight: 600 }}>{where(open.suppliers.find(s => s.id === o.supplier_id))}</div>
                        <div style={{ fontSize: 13, color: '#4B5563' }}>{valueText(o.values)}</div>
                      </span>
                    </label>
                  ))}
                </div>
              ))}
              {preview.can_merge && prices.length > 0 && (
                <>
                  <div style={HEAD}>{t('supplier:merge.prices', 'Different prices — the last received price is used for the next orders')}</div>
                  <div style={TEXT}>{prices.map((p, i) => (
                    <div key={i}>{p.name}: {money(p.kept)} / {money(p.merged)} → <strong>{money(p.use)}</strong>{!p.from_receipt && ` (${t('supplier:merge.noReceipt', 'nothing received yet, so the price of the supplier you keep')})`}</div>
                  ))}</div>
                </>
              )}
              {preview.can_merge && units.length > 0 && (
                <>
                  <div style={HEAD}>{t('supplier:merge.units', 'Same name but a different unit — kept as separate products')}</div>
                  <div style={TEXT}>{units.map((u, i) => <div key={i}>{u.name}: {u.to_unit} / {u.from_unit}</div>)}</div>
                </>
              )}
              {preview.can_merge && <div style={{ ...TEXT, marginTop: 14, color: '#92400E' }}>{t('supplier:merge.noUndo', 'There is no undo button for this. A backup is made right before merging.')}</div>}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
