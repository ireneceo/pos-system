import styled from 'styled-components';

/**
 * 폰(≤768px) 목록 위쪽 조각 — 화면마다 styled.button 을 새로 만들지 않게 공용으로 (2026-11-30 Fable 설계 §2·§3).
 *  - MobilePill: 동그란 꼬리표 단추(«Needs attention (n)» · 보드 칸 고르기). $on = 켜짐 · $color = 켜졌을 때 색
 *  - MobileSegment / MobileSegmentButton: 붙은 2칸 전환(Board｜List)
 *  - MobileLineButton: 한 줄 단추(«4 orders short on stock ›» · «Total RM … ▾»)
 * 누르는 곳 높이 40~44px 이상.
 */
export const MobilePill = styled.button<{ $on: boolean; $color?: string }>`
  flex-shrink: 0;
  min-height: 44px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid ${p => (p.$on ? (p.$color || '#B45309') : 'var(--pos-border, #C7CED6)')};
  background: ${p => (p.$on ? (p.$color ? p.$color : '#FFFBEB') : 'var(--pos-surface, white)')};
  color: ${p => (p.$on ? (p.$color ? 'white' : '#B45309') : 'var(--pos-text, #1F2937)')};
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;

  b { margin-left: 4px; font-weight: 800; }
`;

export const MobileSegment = styled.div`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  width: 100%;
  border: 1px solid var(--pos-border, #C7CED6);
  border-radius: 8px;
  overflow: hidden;
`;

export const MobileSegmentButton = styled.button<{ $on: boolean }>`
  min-height: 40px;
  border: none;
  background: ${p => (p.$on ? '#635BFF' : 'var(--pos-surface, white)')};
  color: ${p => (p.$on ? 'white' : 'var(--pos-text, #1F2937)')};
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
`;

export const MobileLineButton = styled.button<{ $tone?: 'danger' | 'muted' }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  margin: 0 0 8px;
  border-radius: 8px;
  border: 1px solid ${p => (p.$tone === 'danger' ? '#FCA5A5' : 'var(--pos-border, #C7CED6)')};
  background: ${p => (p.$tone === 'danger' ? '#FEF2F2' : '#F1F4F8')};
  color: ${p => (p.$tone === 'danger' ? '#991B1B' : '#1F2937')};
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
`;
