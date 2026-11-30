import React from 'react';
import styled from 'styled-components';

/**
 * MobileListCard — 폰(≤768px) 목록 한 건 «요약 카드» (2026-11-30 Fable 설계 §2
 * `.claude/fable-design-20261130-mobile-sales-stock-products.md`).
 *
 *  - 요약 2~3줄(children)만 보인다. 칸 이름은 쓰지 않는다 — 위치·굵기로 구분.
 *  - 요약을 누르면 그 자리에서 펼쳐진다(오른쪽 ▾/▴). 펼친 곳 = expandedContent.
 *  - accent: 왼쪽 4px 색 띠 — danger(빨강 = 막힘) · warn(주황 = 내가 할 일) · none.
 *  - summaryActions: 요약 오른쪽에 두는 누름(켜기/끄기·⋯) — 눌러도 펼침으로 번지지 않는다.
 *  - footer: 버튼 줄(지금 할 일 1개 + ⋯) — 눌러도 펼침으로 번지지 않는다.
 * 판매 주문 · 재고 · 상품 화면이 같은 부품을 쓴다(로컬 카드 새로 만들지 말 것).
 */
export type MobileCardAccent = 'danger' | 'warn' | 'none';

interface MobileListCardProps {
  children: React.ReactNode;
  expanded: boolean;
  onToggle: () => void;
  expandedContent?: React.ReactNode;
  footer?: React.ReactNode;
  summaryActions?: React.ReactNode;
  accent?: MobileCardAccent;
  /** 새로 들어온 건 — 연보라 바탕 */
  highlighted?: boolean;
  /** 꺼진 항목 — 흐리게 */
  dimmed?: boolean;
  /** 펼침 버튼 읽기 이름 */
  toggleLabel?: string;
  'data-testid'?: string;
}

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

const MobileListCard: React.FC<MobileListCardProps> = ({
  children, expanded, onToggle, expandedContent, footer, summaryActions,
  accent = 'none', highlighted, dimmed, toggleLabel, ...rest
}) => (
  <Card $accent={accent} $highlighted={!!highlighted} data-testid={rest['data-testid']} data-mobile-card="1">
    <Top onClick={onToggle}>
      <Summary $dimmed={!!dimmed}>{children}</Summary>
      <Side>
        {summaryActions && <span onClick={stop} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{summaryActions}</span>}
        <Chevron
          type="button"
          aria-expanded={expanded}
          aria-label={toggleLabel || (expanded ? 'Collapse' : 'Expand')}
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
        >
          {expanded ? '▴' : '▾'}
        </Chevron>
      </Side>
    </Top>
    {expanded && expandedContent && <Expanded onClick={stop}>{expandedContent}</Expanded>}
    {footer && <Footer onClick={stop}>{footer}</Footer>}
  </Card>
);

export default MobileListCard;

const accentColor = (a: MobileCardAccent) => (a === 'danger' ? '#EF4444' : a === 'warn' ? '#F59E0B' : 'transparent');

const Card = styled.div<{ $accent: MobileCardAccent; $highlighted: boolean }>`
  position: relative;
  background: ${p => (p.$highlighted ? '#EEF2FF' : 'var(--pos-surface, #FFFFFF)')};
  border: 1px solid var(--pos-border, #E5E7EB);
  border-left: 4px solid ${p => (p.$accent === 'none' ? 'var(--pos-border, #E5E7EB)' : accentColor(p.$accent))};
  border-radius: 10px;
  overflow: hidden;
`;

const Top = styled.div`
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 12px 10px 10px 12px;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
`;

const Summary = styled.div<{ $dimmed: boolean }>`
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  opacity: ${p => (p.$dimmed ? 0.55 : 1)};
`;

const Side = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  align-self: center;
`;

const Chevron = styled.button`
  width: 32px;
  height: 44px;
  border: none;
  background: transparent;
  color: var(--pos-text-muted, #6B7280);
  font-size: 14px;
  cursor: pointer;
  padding: 0;
`;

const Expanded = styled.div`
  padding: 10px 12px 12px;
  border-top: 1px solid var(--pos-border, #F1F4F8);
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13px;
  color: var(--pos-text, #0A2540);
`;

const Footer = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px 12px;

  & > :first-child:not(:last-child) { flex: 1; }
`;

/* ── 요약 줄 조각 — 세 화면 같은 글자 크기(이름·금액 15 · 보조 12) ── */
export const MobileCardRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
`;

export const MobileCardTitle = styled.div<{ $lines?: 1 | 2 }>`
  font-size: 15px;
  font-weight: 700;
  color: var(--pos-text, #0A2540);
  min-width: 0;
  overflow: hidden;
  ${p => (p.$lines === 2
    ? 'display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word;'
    : 'white-space: nowrap; text-overflow: ellipsis;')}
`;

export const MobileCardValue = styled.div<{ $color?: string; $size?: number }>`
  font-size: ${p => p.$size || 15}px;
  font-weight: 700;
  color: ${p => p.$color || 'var(--pos-text, #0A2540)'};
  white-space: nowrap;
  flex-shrink: 0;
`;

export const MobileCardMeta = styled.div`
  font-size: 12px;
  color: var(--pos-text-muted, #6B7280);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
`;

export const MobileCardTags = styled.div`
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
`;

export type MobileTagTone = 'danger' | 'warn' | 'success' | 'info' | 'neutral';
const TAG_TONES: Record<MobileTagTone, { bg: string; fg: string }> = {
  danger: { bg: '#FEF2F2', fg: '#B91C1C' },
  warn: { bg: '#FFFBEB', fg: '#B45309' },
  success: { bg: '#ECFDF5', fg: '#047857' },
  info: { bg: '#EEF2FF', fg: '#4338CA' },
  neutral: { bg: '#F3F4F6', fg: '#4B5563' },
};

/** 꼬리표 — 12px 굵게. 가장 급한 경고 1개 + «+n» 에 쓴다. */
export const MobileTag = styled.span<{ $tone?: MobileTagTone }>`
  display: inline-flex;
  align-items: center;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
  background: ${p => TAG_TONES[p.$tone || 'neutral'].bg};
  color: ${p => TAG_TONES[p.$tone || 'neutral'].fg};
`;

/** 펼친 곳의 «이름 — 값» 한 줄 */
export const MobileDetailLine = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  line-height: 1.45;

  & > :first-child { color: var(--pos-text-muted, #6B7280); flex-shrink: 0; }
  & > :last-child { text-align: right; min-width: 0; word-break: break-word; color: var(--pos-text, #0A2540); }
`;

/** 카드 아래·펼친 곳 버튼 줄 (44px 누름) */
export const MobileButtonRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  & > button { min-height: 44px; }
`;

/** 카드 목록 틀 */
export const MobileCardList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;
