import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { formatDate } from '../../utils/timezone';

/**
 * 일부 배송으로 이어진 주문 표시 (2026-12-25 · 서버 services/poSplit.attachSplitLinks) — 판매자 목록·보드·폰·상세와 구매자 발주가 같이 쓴다.
 *   이어진 주문: «↳ 처음 주문 번호»(+예정일) · 처음 주문: «→ 이어진 주문 번호»(여럿이면 개수, full 이면 전부).
 */
export interface SplitOrderRef { id: number; po_number: string | null; status?: string; expected_delivery_date?: string | null }
export interface SplitLinks {
  split_root?: SplitOrderRef | null;
  split_children?: SplitOrderRef[] | null;
  expected_delivery_date?: string | null;
}

const Line = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.4;
  color: #4B5563;

  a { color: #635BFF; font-weight: 600; text-decoration: none; }
  a:hover { text-decoration: underline; }
`;

interface Props {
  order: SplitLinks;
  /** 없으면 글자만(폰 카드처럼 카드 자체가 눌리는 곳) */
  onOpen?: (ref: SplitOrderRef) => void;
  /** 상세 — 이어진 주문을 전부 예정일과 함께 */
  full?: boolean;
}

const SplitOrderTag: React.FC<Props> = ({ order, onOpen, full }) => {
  const { t } = useTranslation('purchaseOrders');
  const root = order.split_root;
  const kids = order.split_children || [];
  if (!root && kids.length === 0) return null;
  const link = (r: SplitOrderRef, glyph: string) => {
    const text = `${glyph} ${r.po_number || `#${r.id}`}`;
    if (!onOpen) return <span>{text}</span>;
    return (
      <a href={`#${r.id}`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onOpen(r); }}
        onKeyDown={(e) => e.stopPropagation()}>{text}</a>
    );
  };
  const due = (d?: string | null) => (d ? t('split.expected', { date: formatDate(d) }) : t('split.noDate'));
  return (
    <div data-testid="split-order-tag">
      {root && (
        <Line>
          {link(root, '↳')}
          {full && <span>{t('split.partOf')}</span>}
          <span>{due(order.expected_delivery_date)}</span>
        </Line>
      )}
      {!full && kids.length > 1 && <Line><span>→ {t('split.count', { count: kids.length })}</span></Line>}
      {(full || kids.length === 1) && kids.map(k => (
        <Line key={k.id}>
          {link(k, '→')}
          {full && <span>{t('split.rest')}</span>}
          {full && k.status && <span>· {t(`status.${k.status}`)}</span>}
          {full && k.status === 'confirmed' && <span>· {due(k.expected_delivery_date)}</span>}
        </Line>
      ))}
    </div>
  );
};

export default SplitOrderTag;
