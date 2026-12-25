/**
 * 판매 주문 — 폰(≤768px) 요약 카드 목록 (2026-11-30 Fable 설계 §3-2
 * `.claude/fable-design-20261130-mobile-sales-stock-products.md`).
 *
 *  요약 3줄: 구매자·금액 / 주문번호·품목 수·시간 / 상태·결제·가장 급한 경고 1개(+n)
 *  버튼 줄: «지금 할 일» 1개 + ⋯(아래에서 올라오는 목록 · 못 하는 이유를 글로)
 *  누르면 그 자리에서 펼침: 품목 · 배송 · 경고 전부 · 구매자 종류 · [Details] [Print]
 *
 * 버튼·경고 조건은 sellerOrderActions.ts 한 곳 — 여기서 새 조건을 만들지 않는다.
 * 실행은 화면(IncomingOrdersView)의 기존 핸들러로 onAction(row, id).
 */
import React, { useState } from 'react';
import styled from 'styled-components';
import MobileListCard, {
  MobileCardList, MobileCardRow, MobileCardTitle, MobileCardValue, MobileCardMeta,
  MobileCardTags, MobileTag, MobileTagTone, MobileButtonRow,
} from '../../components/UI/MobileListCard';
import OverflowMenu from '../../components/UI/OverflowMenu';
import { ThemedButton } from '../../components/Theme/ThemedButton';
import SplitOrderTag, { SplitLinks } from '../../components/PurchaseOrders/SplitOrderTag';
import { DataTableEmpty } from '../../components/UI';
import {
  sellerOrderActions, sellerOrderAlerts, sellerOrderAccent,
  SellerAction, SellerActionId, SellerActionReasons, SellerAlert,
} from './sellerOrderActions';

type TNs = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;

export interface PhoneOrderRow extends SplitLinks {
  id: number;
  po_number: string;
  status: string;
  buyer_name?: string | null;
  buyer_entity_type?: string | null;
  total_amount?: number | string | null;
  delivery_fee?: number | string | null;
  delivery_method?: 'delivery' | 'pickup' | null;
  delivery_address?: string | null;
  currency?: string;
  ordered_at?: string | null;
  created_at?: string | null;
  tracking_info?: any;
  items?: any[];
  [k: string]: any;
}

interface Props {
  rows: PhoneOrderRow[];
  loading: boolean;
  emptyText: string;
  newPoIds: Set<number>;
  tNs: TNs;
  formatMoney: (amount: number | string | null | undefined, currency?: string) => string;
  timeAgo: (iso: string | null | undefined) => string;
  statusLabel: (row: PhoneOrderRow) => string;
  statusTone: (row: PhoneOrderRow) => MobileTagTone;
  paymentLabel: (row: PhoneOrderRow) => string;
  paymentTone: (row: PhoneOrderRow) => MobileTagTone;
  buyerTypeLabel: (row: PhoneOrderRow) => string;
  itemName: (it: any) => string;
  itemQty: (it: any) => string;
  /** 회색 안내 줄(승인 대기 사유 · 아직 안 보냄 · 자동 완료 날짜 · 환불 보냄) — PC 상태 칸과 같은 글 */
  infoLines: (row: PhoneOrderRow) => string[];
  reasonsFor: (row: PhoneOrderRow) => SellerActionReasons;
  onAction: (row: PhoneOrderRow, id: SellerActionId) => void;
}

export const alertText = (a: SellerAlert, tNs: TNs, money: (n: number) => string) =>
  tNs(a.labelKey, a.fallback)
    .replace('{{count}}', String(a.count ?? ''))
    .replace('{{amount}}', a.amount != null ? money(a.amount) : '');

export const actionLabel = (a: SellerAction, tNs: TNs) => tNs(a.labelKey, a.fallback);

/** ⋯ 목록 항목 — 못 하는 것은 흐리게 + 이유 글 */
export const toMenuItems = (actions: SellerAction[], tNs: TNs, run: (id: SellerActionId) => void) =>
  actions.map(a => ({
    id: a.id,
    label: actionLabel(a, tNs),
    onClick: () => run(a.id),
    variant: a.kind === 'danger' ? ('destructive' as const) : ('default' as const),
    disabled: !!a.disabled,
    description: a.disabled ? a.reason : undefined,
  }));

const IncomingOrdersPhoneList: React.FC<Props> = ({
  rows, loading, emptyText, newPoIds, tNs, formatMoney, timeAgo,
  statusLabel, statusTone, paymentLabel, paymentTone, buyerTypeLabel,
  itemName, itemQty, infoLines, reasonsFor, onAction,
}) => {
  const [open, setOpen] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setOpen(prev => {
    const s = new Set(prev);
    if (s.has(id)) s.delete(id); else s.add(id);
    return s;
  });

  if (loading) return <DataTableEmpty>{tNs('orders.loading', 'Loading…')}</DataTableEmpty>;
  if (rows.length === 0) return <DataTableEmpty>{emptyText}</DataTableEmpty>;

  const moreLabel = tNs('orders.phone.more', 'More actions');
  const closeLabel = tNs('orders.detail.close', 'Close');

  return (
    <MobileCardList data-testid="incoming-orders-phone-list">
      {rows.map(row => {
        const isNew = newPoIds.has(row.id);
        const items = row.items || [];
        const alerts = sellerOrderAlerts(row);
        // 상태 꼬리표가 이미 «오너 승인 대기» 면 같은 경고 꼬리표를 또 붙이지 않는다(띠 색은 그대로)
        const tagAlerts = row.status === 'pending_approval' ? alerts.filter(a => a.id !== 'hold') : alerts;
        const { primary, more } = sellerOrderActions(row, reasonsFor(row));
        const money = (n: number) => formatMoney(n, row.currency);
        const ti: any = row.tracking_info || {};
        const menu = (
          <OverflowMenu
            presentation="sheet"
            triggerSize={44}
            ariaLabel={moreLabel}
            triggerTitle={moreLabel}
            sheetTitle={row.po_number}
            closeLabel={closeLabel}
            items={toMenuItems(more, tNs, (id) => onAction(row, id))}
          />
        );
        return (
          <MobileListCard
            key={row.id}
            data-testid={`phone-order-${row.id}`}
            expanded={open.has(row.id)}
            onToggle={() => toggle(row.id)}
            accent={sellerOrderAccent(alerts)}
            highlighted={isNew}
            toggleLabel={tNs('orders.phone.toggle', 'Show more')}
            footer={primary ? (
              <>
                <ThemedButton
                  variant="primary"
                  onClick={() => onAction(row, primary.id)}
                  style={{ minHeight: 44, width: '100%' }}
                  data-testid={`phone-order-primary-${row.id}`}
                >
                  {actionLabel(primary, tNs)}
                </ThemedButton>
                {menu}
              </>
            ) : undefined}
            expandedContent={(
              <>
                <Section>
                  {items.slice(0, 5).map((it: any) => (
                    <ItemLine key={it.id}>
                      <span className="n">{itemName(it)}</span>
                      <span className="q">{itemQty(it)}</span>
                    </ItemLine>
                  ))}
                  {items.length > 5 && (
                    <Muted>{tNs('orders.phone.moreItems', '+{{count}} more').replace('{{count}}', String(items.length - 5))}</Muted>
                  )}
                </Section>
                <Section>
                  <Muted>
                    {row.delivery_method === 'pickup'
                      ? tNs('orders.list.selfPickup', 'Self-pickup')
                      : (row.delivery_address || tNs('orders.phone.noAddress', 'No delivery address'))}
                  </Muted>
                  {(ti.carrier_name || ti.carrier_code) && (
                    ti.tracking_url
                      ? <a href={ti.tracking_url} target="_blank" rel="noopener noreferrer" style={{ color: '#635BFF', fontWeight: 600, fontSize: 13 }}>
                          {ti.carrier_name || ti.carrier_code}{ti.tracking_number ? ` · ${ti.tracking_number}` : ''}
                        </a>
                      : <span style={{ fontSize: 13, fontWeight: 600 }}>{ti.carrier_name || ti.carrier_code}{ti.tracking_number ? ` · ${ti.tracking_number}` : ''}</span>
                  )}
                  {Number(row.delivery_fee) > 0 && (
                    <Muted>{tNs('orders.list.inclDelivery', 'incl. delivery {{fee}}', { fee: formatMoney(row.delivery_fee, row.currency) })}</Muted>
                  )}
                </Section>
                {(alerts.length > 0 || infoLines(row).length > 0) && (
                  <Section>
                    {alerts.map(a => (
                      <AlertLine key={a.id} $tone={a.tone}>{alertText(a, tNs, money)}</AlertLine>
                    ))}
                    {infoLines(row).map((l, i) => <Muted key={i}>{l}</Muted>)}
                  </Section>
                )}
                <Muted>{buyerTypeLabel(row)}</Muted>
                <MobileButtonRow>
                  <ThemedButton variant="outline" onClick={() => onAction(row, 'view')} style={{ flex: 1 }}>{tNs('orders.phone.details', 'Details')}</ThemedButton>
                  <ThemedButton variant="outline" onClick={() => onAction(row, 'print')} style={{ flex: 1 }}>{tNs('orders.actions.print', 'Print')}</ThemedButton>
                  {!primary && menu}
                </MobileButtonRow>
              </>
            )}
          >
            <MobileCardRow>
              <MobileCardTitle>
                {isNew && <NewDot aria-hidden="true" />}
                {row.buyer_name || '—'}
              </MobileCardTitle>
              <MobileCardValue>{formatMoney(row.total_amount, row.currency)}</MobileCardValue>
            </MobileCardRow>
            <MobileCardMeta>
              {row.po_number} · {items.length} {tNs('orders.table.itemsUnit', 'items')} · {timeAgo(row.ordered_at || row.created_at)}
            </MobileCardMeta>
            <SplitOrderTag order={row} />
            <MobileCardTags style={{ flexWrap: 'nowrap', overflow: 'hidden' }}>
              <MobileTag $tone={statusTone(row)} style={{ flexShrink: 0 }}>{statusLabel(row)}</MobileTag>
              <MobileTag $tone={paymentTone(row)} style={{ flexShrink: 0 }}>{paymentLabel(row)}</MobileTag>
              {tagAlerts[0] && <MobileTag $tone={tagAlerts[0].tone} style={{ minWidth: 0, display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis' }} title={alertText(tagAlerts[0], tNs, money)}>{alertText(tagAlerts[0], tNs, money)}</MobileTag>}
              {tagAlerts.length > 1 && <MobileTag $tone="neutral" style={{ flexShrink: 0 }}>+{tagAlerts.length - 1}</MobileTag>}
            </MobileCardTags>
          </MobileListCard>
        );
      })}
    </MobileCardList>
  );
};

export default IncomingOrdersPhoneList;

const Section = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const ItemLine = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  .n { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--pos-text, #0A2540); }
  .q { flex-shrink: 0; font-weight: 600; color: var(--pos-text, #0A2540); }
`;

const Muted = styled.div`
  font-size: 12px;
  color: var(--pos-text-muted, #6B7280);
  word-break: break-word;
`;

const AlertLine = styled.div<{ $tone: 'danger' | 'warn' }>`
  font-size: 13px;
  font-weight: 700;
  color: ${p => (p.$tone === 'danger' ? '#B91C1C' : '#B45309')};
`;

const NewDot = styled.span`
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #635BFF;
  margin-right: 6px;
  vertical-align: middle;
`;
