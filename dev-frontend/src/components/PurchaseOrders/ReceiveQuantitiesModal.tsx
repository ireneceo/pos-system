import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { Modal, ThemedModalButton as ModalButton, ThemedButton as Button, IconButton, FormInput } from '../UI';
import { MobilePill } from '../UI/MobileControls';
import DateField from '../Common/DateField';
import { getAuthToken } from '../../utils/auth';
import { formatQuantity } from '../../utils/unitConversion';
import { poItemName } from '../../utils/poShare';
import { formatCurrency } from '../../utils/currency';

/**
 * «받은 수량 확인» 창 — 상세·목록이 같이 쓰는 단 하나 (2026-12-25 Fable 설계 po-receive-different-qty · D61).
 *  - 사람은 «받은 양» 하나만 고친다. 남은 양이 미리 채워져 있고, 모자란 양·이유는 화면이 보여 준다.
 *    (옛 창은 «부족» 을 고르고 친 숫자를 못 받은 양으로 읽어 받은 양이 0 이 됐다 — 그 입력을 되살리지 말 것)
 *  - 끝낼 수 있는지(can_close_short)와 줄어든 금액(preview)은 서버가 정한다. 화면은 식을 갖지 않는다.
 */
type Reason = 'short' | 'damaged' | 'wrong_item';
type Remainder = 'open' | 'close';
/** 외부 업체: 바로 줄어든 총액(total_after) · 계정 있는 판매자: 판매자가 반영하면 될 총액 + 지금 돈 상태의 처리 방식 */
interface Preview { total_before: number; total_after?: number; total_if_accepted?: number; settlement_now?: 'rewrite' | 'refund' | 'internal' | null }

interface Line {
  id: number;
  name: { main: string; sub: string };
  unit: string;
  ordered: number;
  already: number;
  remaining: number;
  hasBatch: boolean;
  text: string;
  reason: Reason;
  note: string;
  batchNo: string;
  expiry: string;
  detailOpen: boolean;
  noteOpen: boolean;
  capped: boolean;
}

interface Props {
  poId: number | null;
  open: boolean;
  onClose: () => void;
  onDone: (updatedPo: any) => void;
  zIndex?: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const qtyOf = (l: Line) => Math.min(l.remaining, Math.max(0, r2(parseFloat(l.text) || 0)));

const Row = styled.div<{ $short: boolean; $done: boolean }>`
  border-bottom: 1px solid #E5E7EB;
  padding: 8px 12px;
  background: ${p => (p.$short ? '#FFF7ED' : 'transparent')};
  opacity: ${p => (p.$done ? 0.6 : 1)};
`;

const Main = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) 140px 164px minmax(108px, auto) 92px;
  align-items: center;
  gap: 4px 12px;
  min-height: 48px;

  /* 폰: 이름·주문량 | 자세히  /  못 받음 | 스테퍼 */
  @media (max-width: 768px) {
    grid-template-columns: auto minmax(0, 1fr) auto;
    grid-template-areas: 'info info details' 'none qty qty';
  }
`;

const Info = styled.div`
  display: contents;
  @media (max-width: 768px) { display: block; grid-area: info; min-width: 0; }
`;

const Cell = styled.div<{ $area: 'qty' | 'none' | 'details' }>`
  display: flex;
  align-items: center;
  white-space: nowrap;
  @media (max-width: 768px) { grid-area: ${p => p.$area}; justify-self: ${p => (p.$area === 'none' ? 'start' : 'end')}; }
`;

const Name = styled.div`
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  color: #0A2540;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;

  small { font-size: 12px; font-weight: 400; color: #6B7280; margin-left: 6px; }

  @media (max-width: 768px) { display: block; white-space: nowrap; text-overflow: ellipsis; }
`;

const Ordered = styled.div`
  font-size: 13px;
  color: #4B5563;
  line-height: 1.35;
`;

const Stepper = styled.div`
  display: inline-flex;
  align-items: center;
  gap: 4px;

  input {
    width: 72px;
    height: 44px;
    box-sizing: border-box;
    text-align: center;
    border: 1px solid #C7CED6;
    border-radius: 8px;
    font-size: 16px;
    font-weight: 600;
    color: #0A2540;
  }
  input:focus { outline: none; border-color: #635BFF; box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1); }
`;

const Under = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 4px 0 6px;
  font-size: 13px;
  color: #92400E;

  strong { white-space: nowrap; }
`;

const Choice = styled.label<{ $on: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 8px 12px;
  margin-top: 8px;
  border: 1px solid ${p => (p.$on ? '#635BFF' : '#C7CED6')};
  background: ${p => (p.$on ? '#F0EFFF' : '#FFFFFF')};
  border-radius: 8px;
  font-size: 14px;
  color: #0A2540;
  cursor: pointer;

  input { width: 18px; height: 18px; flex-shrink: 0; accent-color: #635BFF; }
  .money { display: block; font-size: 13px; color: #4B5563; margin-top: 2px; }
`;

const Notice = styled.div<{ $tone: 'error' | 'info' }>`
  padding: 10px 14px;
  margin: 0 0 12px;
  border-radius: 8px;
  font-size: 13px;
  line-height: 1.5;
  background: ${p => (p.$tone === 'error' ? '#FEF2F2' : '#F1F4F8')};
  border: 1px solid ${p => (p.$tone === 'error' ? '#FCA5A5' : '#C7CED6')};
  color: ${p => (p.$tone === 'error' ? '#B91C1C' : '#374151')};
`;

const stepBtn: React.CSSProperties = { width: 44, height: 44, background: '#FFFFFF', border: '1px solid #C7CED6', color: '#0A2540', fontSize: 18 };
const linkBtn: React.CSSProperties = { minHeight: 44, padding: '0 10px' };

const ReceiveQuantitiesModal: React.FC<Props> = ({ poId, open, onClose, onDone, zIndex }) => {
  const { t } = useTranslation('purchaseOrders');
  const [po, setPo] = useState<any>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [remainder, setRemainder] = useState<Remainder>('open');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const previewSeq = useRef(0);
  // 번역은 늦게 도착하면 t 가 바뀐다 — t 를 읽기 조건에 넣으면 주문을 다시 읽어 사람이 고친 수량이 지워진다
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!open || !poId) return;
    let alive = true;
    setPo(null); setLines([]); setError(null); setPreview(null);
    fetch(`/api/purchase-orders/${poId}`, { headers: { Authorization: `Bearer ${getAuthToken()}` } })
      .then(res => res.json().then(data => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!alive) return;
        if (!ok || !data.success) { setError(data?.message || (tRef.current('receive.loadFailed') as string)); return; }
        setPo(data.data);
        setRemainder(data.data.can_close_short ? 'close' : 'open');
        setLines((data.data.items || []).map((it: any): Line => {
          const ordered = Number(it.quantity_ordered) || 0;
          const already = Number(it.quantity_received) || 0;
          const remaining = Math.max(0, r2(ordered - already));
          return {
            id: it.id, name: poItemName(it), unit: it.unit || it.ingredient_unit || '',
            ordered, already, remaining, hasBatch: !!it.ingredient_id,
            text: String(remaining), reason: 'short', note: '', batchNo: '', expiry: '',
            detailOpen: false, noteOpen: false, capped: false,
          };
        }));
      })
      .catch(() => { if (alive) setError(tRef.current('receive.loadFailed') as string); });
    return () => { alive = false; };
  }, [open, poId]);

  const patch = (id: number, p: Partial<Line>) => setLines(prev => prev.map(l => (l.id === id ? { ...l, ...p } : l)));

  const typeQty = (l: Line, raw: string) => {
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > l.remaining) { patch(l.id, { text: String(l.remaining), capped: true }); return; }
    patch(l.id, { text: raw.replace('-', ''), capped: false });
  };
  const bump = (l: Line, by: number) => {
    const next = r2(qtyOf(l) + by);
    if (next > l.remaining) patch(l.id, { text: String(l.remaining), capped: true });
    else patch(l.id, { text: String(Math.max(0, next)), capped: false });
  };

  const shortLines = lines.filter(l => qtyOf(l) < l.remaining);
  const anyShort = shortLines.length > 0;
  const nothingAtAll = lines.length > 0 && lines.every(l => l.already + qtyOf(l) <= 0);
  const canClose = !!po?.can_close_short;
  const sellerConfirms = po?.close_short_mode === 'seller_confirm';   // 금액은 판매자가 확인할 때 (D63)
  // 모자란 줄이 없으면 어느 쪽이든 «전부 받음» — 열어 두기 길로 보낸다(주문을 낮출 것이 없다)
  const mode: Remainder = anyShort && canClose ? remainder : 'open';

  const body = useCallback((extra: object = {}) => ({
    items: lines.map(l => {
      const q = qtyOf(l);
      return {
        item_id: l.id, quantity_received: q,
        ...(q > 0 && l.hasBatch ? { batch_no: l.batchNo.trim() || null, expiry_date: l.expiry || null } : {}),
        ...(q < l.remaining ? { shortfall_reason: l.reason, shortfall_note: l.note.trim() || null } : {}),
      };
    }),
    remainder: mode, ...extra,
  }), [lines, mode]);

  const post = useCallback(async (payload: object) => {
    const res = await fetch(`/api/purchase-orders/${poId}/receive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) throw new Error(data?.message || (tRef.current('receive.submitFailed') as string));
    return data;
  }, [poId]);

  // 줄어든 금액 — 수량이 멈춘 뒤 300ms 에 한 번, 서버가 계산한다
  const qtyKey = useMemo(() => lines.map(l => qtyOf(l)).join(','), [lines]);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  useEffect(() => {
    const seq = ++previewSeq.current;
    setPreview(null);
    if (!open || mode !== 'close' || nothingAtAll) return;
    const timer = setTimeout(() => {
      post(bodyRef.current({ preview: true }))
        .then(d => { if (seq === previewSeq.current) setPreview(d.data); })
        .catch(() => { /* 미리보기만 비운다 — 확인을 누르면 서버 이유가 위에 나온다 */ });
    }, 300);
    return () => clearTimeout(timer);
  }, [open, mode, qtyKey, nothingAtAll, post]);

  const submit = async () => {
    setError(null);
    setBusy(true);
    try {
      const d = await post(body());
      onDone(d.data);
      onClose();
    } catch (e: any) {
      setError(e?.message || (t('receive.submitFailed') as string));
    } finally {
      setBusy(false);
    }
  };

  const money = (n: number) => formatCurrency(n, po?.currency || 'MYR');
  const blockedCode: string | null = po?.close_short_blocked?.code || null;
  const unitText = (n: number, unit: string) => `${formatQuantity(n)}${unit ? ` ${unit}` : ''}`;
  const nothingToSend = lines.length === 0 || lines.every(l => l.remaining <= 0);
  const blockClose = mode === 'close' && nothingAtAll;
  // 이번에 받은 것이 하나도 없으면 열어 두기도 확인할 것이 없다 — 서버도 400(NOTHING_RECEIVED)
  const blockOpen = mode === 'open' && !nothingToSend && lines.every(l => qtyOf(l) <= 0);

  return (
    <Modal
      isOpen={open}
      onClose={() => { if (!busy) onClose(); }}
      title={t('receive.modalTitle') as string}
      maxWidth="920px"
      zIndex={zIndex}
      phoneFullScreen
      footer={
        <>
          <ModalButton type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel') as string}</ModalButton>
          <ModalButton type="button" variant="primary" onClick={submit} disabled={busy || nothingToSend || blockClose || blockOpen} data-testid="receive-confirm">
            {busy ? t('receive.submitting') : anyShort ? t('receive.confirmPartial') : t('receive.confirmAll')}
          </ModalButton>
        </>
      }
    >
      <div data-testid="receive-quantities">
        {error && <Notice $tone="error" role="alert">{error}</Notice>}
        {!po && !error && <Notice $tone="info">{t('receive.loading')}</Notice>}
        {po && <p style={{ margin: '0 0 8px', fontSize: 13, color: '#4B5563' }}>{t('receive.subtitle')}</p>}

        {lines.map(l => {
          const q = qtyOf(l);
          const missing = r2(l.remaining - q);
          const done = l.remaining <= 0;
          return (
            <Row key={l.id} $short={missing > 0} $done={done} data-testid="receive-line">
              <Main>
                <Info>
                <Name title={l.name.sub ? `${l.name.main} (${l.name.sub})` : l.name.main}>
                  {l.name.main}{l.name.sub && <small>{l.name.sub}</small>}
                </Name>
                <Ordered>
                  {t('receive.ordered')} {unitText(l.ordered, l.unit)}
                  {l.already > 0 && !done && (
                    <div style={{ fontSize: 12 }}>{t('receive.alreadyAndLeft', { got: formatQuantity(l.already), left: formatQuantity(l.remaining) })}</div>
                  )}
                </Ordered>
                </Info>
                <Cell $area="qty">
                {done ? <strong style={{ fontSize: 13, color: '#15803D' }}>{t('receive.lineDone')}</strong> : (
                  <Stepper>
                    <IconButton type="button" style={{ ...stepBtn, opacity: q <= 0 ? 0.45 : 1 }} disabled={busy || q <= 0} onClick={() => bump(l, -1)}
                      aria-label={t('receive.decrease') as string} title={t('receive.decrease') as string}>−</IconButton>
                    <input type="number" inputMode="decimal" min={0} max={l.remaining} step="any" value={l.text} disabled={busy}
                      aria-label={`${t('receive.receivedNow')} — ${l.name.main}`}
                      onFocus={e => e.target.select()}
                      onChange={e => typeQty(l, e.target.value)}
                      onBlur={() => patch(l.id, { text: String(q) })} />
                    <IconButton type="button" style={{ ...stepBtn, opacity: q >= l.remaining ? 0.45 : 1 }} disabled={busy} onClick={() => bump(l, 1)}
                      aria-label={t('receive.increase') as string} title={t('receive.increase') as string}>+</IconButton>
                  </Stepper>
                )}
                </Cell>
                {!done && (
                  <Cell $area="none">
                    <Button type="button" size="small" variant="outline" style={linkBtn} disabled={busy || q === 0} onClick={() => patch(l.id, { text: '0', capped: false })}>
                      {t('receive.notReceived') as string}
                    </Button>
                  </Cell>
                )}
                {!done && l.hasBatch && (
                  <Cell $area="details">
                      <Button type="button" size="small" variant="outline" style={linkBtn} aria-expanded={l.detailOpen} onClick={() => patch(l.id, { detailOpen: !l.detailOpen })}>
                        {t('receive.details') as string} {l.detailOpen ? '▴' : '▾'}
                      </Button>
                  </Cell>
                )}
              </Main>
              {l.capped && <Under role="status">{t('receive.overOrder')}</Under>}
              {missing > 0 && (
                <Under data-testid="receive-short">
                  <strong>{t('receive.missing', { qty: unitText(missing, l.unit) })}</strong>
                  {(['short', 'damaged', 'wrong_item'] as Reason[]).map(r => (
                    <MobilePill key={r} type="button" $on={l.reason === r} aria-pressed={l.reason === r} disabled={busy} onClick={() => patch(l.id, { reason: r })}>
                      {t(`receive.reason.${r}`)}
                    </MobilePill>
                  ))}
                  {!l.noteOpen && (
                    <Button type="button" size="small" variant="outline" style={linkBtn} onClick={() => patch(l.id, { noteOpen: true })}>{t('receive.addNote') as string}</Button>
                  )}
                  {l.noteOpen && (
                    <FormInput type="text" maxLength={500} value={l.note} placeholder={t('receive.notePlaceholder') as string} disabled={busy}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => patch(l.id, { note: e.target.value })} style={{ flex: '1 1 200px' }} />
                  )}
                </Under>
              )}
              {l.detailOpen && l.hasBatch && (
                <Under style={{ color: '#4B5563' }}>
                  <FormInput type="text" value={l.batchNo} placeholder={t('receive.batchNo') as string} aria-label={t('receive.batchNo') as string} disabled={busy}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => patch(l.id, { batchNo: e.target.value })} style={{ flex: '1 1 140px' }} />
                  <span>{t('receive.expiryDate')}</span>
                  <DateField value={l.expiry} onChange={(v: string) => patch(l.id, { expiry: v })} dropdownPortal />
                </Under>
              )}
            </Row>
          );
        })}

        {lines.length > 0 && (
          <p style={{ margin: '12px 0 0', fontSize: 14, fontWeight: 600, color: anyShort ? '#92400E' : '#15803D' }} data-testid="receive-summary">
            {anyShort
              ? t('receive.summaryShort', { total: lines.length, full: lines.length - shortLines.length, short: shortLines.length })
              : t('receive.summaryAll', { total: lines.length })}
          </p>
        )}

        {anyShort && (
          <div role="radiogroup" aria-label={t('receive.restTitle') as string} style={{ marginTop: 12 }} data-testid="receive-rest">
            <strong style={{ fontSize: 14, color: '#0A2540' }}>{t('receive.restTitle')}</strong>
            {canClose && (
              <Choice $on={remainder === 'close'}>
                <input type="radio" name="receive-rest" checked={remainder === 'close'} disabled={busy} onChange={() => setRemainder('close')} />
                <span>
                  {sellerConfirms ? t('receive.restCloseAsk') : t('receive.restClose')}
                  {preview && <span className="money" data-testid="receive-money">
                    {!sellerConfirms ? <>{money(preview.total_before)} → <strong>{money(preview.total_after ?? preview.total_before)}</strong></>
                      : preview.settlement_now === 'refund' ? t('receive.ifRefund', { amount: money(preview.total_before - (preview.total_if_accepted ?? preview.total_before)) })
                      : preview.settlement_now ? t('receive.ifRewrite', { before: money(preview.total_before), after: money(preview.total_if_accepted ?? preview.total_before) })
                      : t('receive.ifLocked')}
                  </span>}
                </span>
              </Choice>
            )}
            <Choice $on={mode === 'open'}>
              <input type="radio" name="receive-rest" checked={mode === 'open'} disabled={busy} onChange={() => setRemainder('open')} />
              <span>{t('receive.restOpen')}</span>
            </Choice>
            {!canClose && blockedCode && blockedCode !== 'BAD_STATUS' && (
              <p style={{ margin: '8px 0 0', fontSize: 13, color: '#4B5563' }}>{t(`receive.blocked.${blockedCode}`)}</p>
            )}
            {blockClose && <p style={{ margin: '8px 0 0', fontSize: 13, color: '#B91C1C' }}>{sellerConfirms ? t('receive.nothingCloseAsk') : t('receive.nothingClose')}</p>}
            {blockOpen && <p data-testid="receive-nothing" style={{ margin: '8px 0 0', fontSize: 13, color: '#B91C1C' }}>{t('receive.nothingOpen')}</p>}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default ReceiveQuantitiesModal;
