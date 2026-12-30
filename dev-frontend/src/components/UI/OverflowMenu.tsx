import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import styled from 'styled-components';

/**
 * OverflowMenu — kebab (⋯) menu trigger + dropdown panel.
 *
 * Used on Floor Plan / POS Terminal headers to collapse rarely-used actions on
 * narrow screens (≤1280px, e.g. 10-inch tablets) so the visible toolbar stays
 * usable. Matches Toast / Square / Linear overflow-menu pattern.
 *
 * Behaviour:
 *  - Click outside or press Escape to close.
 *  - Right-aligned dropdown anchored to the trigger; shifted sideways when it would leave the screen (phones).
 *  - Each item runs its onClick then auto-closes the menu.
 */
export interface OverflowMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'default' | 'destructive';
  disabled?: boolean;
  /** Highlight indicator dot (e.g. "auto-open enabled"). */
  indicator?: boolean;
  /** 못 하는 이유 등 한 줄 설명 — 폰에서 마우스 올림 글(title)을 볼 수 없어 글로 보여 준다(2026-11-30). */
  description?: string;
}

interface OverflowMenuProps {
  items: OverflowMenuItem[];
  ariaLabel?: string;
  /** Override trigger label — defaults to "More". */
  triggerTitle?: string;
  /** Override the trigger glyph — defaults to the kebab (⋯). e.g. a gear icon. */
  triggerIcon?: React.ReactNode;
  /** Square trigger size in px (default 32). Set to 38 to line up with 38px header buttons. */
  triggerSize?: number;
  /**
   * 'dropdown'(기본 — Floor Plan·POS 그대로) | 'sheet'(폰: 아래에서 올라오는 목록, 항목 48px,
   * 바깥 누르면 닫힘, destructive 는 맨 아래 빨강). 2026-11-30 Fable 설계 §2.
   */
  presentation?: 'dropdown' | 'sheet';
  /** 글자 단추로 열기(예: «Share») — 주면 네모 ⋯ 대신 글자 단추(높이 = triggerSize) */
  triggerLabel?: string;
  /** sheet 제목(선택) */
  sheetTitle?: string;
  /** sheet 닫기 글자(선택 · 기본 «Close») */
  closeLabel?: string;
}

/** 펼친 목록과 화면 끝 사이 여백(px) */
const EDGE_GAP = 8;

const OverflowMenu: React.FC<OverflowMenuProps> = ({ items, ariaLabel = 'More actions', triggerTitle = 'More', triggerIcon, triggerSize = 32, presentation = 'dropdown', sheetTitle, closeLabel = 'Close', triggerLabel }) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // 단추가 화면 왼쪽에 있으면 오른쪽 맞춤 목록이 화면 밖으로 나간다 → 나간 만큼만 옆으로 민다(2026-12-30).
  useLayoutEffect(() => {
    if (!open || presentation === 'sheet') return;
    const keepOnScreen = () => {
      const el = panelRef.current;
      if (!el) return;
      el.style.transform = '';
      const { left, right } = el.getBoundingClientRect();
      const maxRight = document.documentElement.clientWidth - EDGE_GAP;
      const shift = left < EDGE_GAP ? EDGE_GAP - left : right > maxRight ? maxRight - right : 0;
      if (shift) el.style.transform = `translateX(${shift}px)`;
    };
    keepOnScreen();
    window.addEventListener('resize', keepOnScreen);
    return () => window.removeEventListener('resize', keepOnScreen);
  }, [open, presentation]);

  useEffect(() => {
    if (!open || presentation === 'sheet') return;
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, presentation]);

  // sheet: Escape 로 닫기(바깥 누름은 덮개가 받는다)
  useEffect(() => {
    if (!open || presentation !== 'sheet') return;
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, presentation]);

  const handleSelect = (item: OverflowMenuItem) => {
    if (item.disabled) return;
    setOpen(false);
    // Run after the close paint so the dropdown disappearance feels immediate.
    setTimeout(() => item.onClick(), 0);
  };

  return (
    <Wrapper ref={wrapperRef}>
      <Trigger
        type="button"
        $size={triggerSize}
        $wide={!!triggerLabel}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        title={triggerTitle}
        onClick={() => setOpen(prev => !prev)}
      >
        {triggerLabel ? <span style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap' }}>{triggerLabel}</span> : triggerIcon || (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="2" />
            <circle cx="12" cy="12" r="2" />
            <circle cx="19" cy="12" r="2" />
          </svg>
        )}
      </Trigger>
      {open && presentation === 'sheet' && typeof document !== 'undefined' && ReactDOM.createPortal(
        <SheetOverlay onClick={(e) => { e.stopPropagation(); setOpen(false); }} data-overflow-sheet="1">
          <Sheet role="menu" aria-label={ariaLabel} onClick={e => e.stopPropagation()}>
            {sheetTitle && <SheetTitle>{sheetTitle}</SheetTitle>}
            {[...items.filter(i => i.variant !== 'destructive'), ...items.filter(i => i.variant === 'destructive')].map(item => (
              <SheetItem
                key={item.id}
                type="button"
                role="menuitem"
                $destructive={item.variant === 'destructive'}
                aria-disabled={item.disabled || undefined}
                $disabled={!!item.disabled}
                onClick={() => handleSelect(item)}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 10, color: item.disabled ? '#9CA3AF' : undefined }}>
                  {item.icon && <IconSlot aria-hidden="true">{item.icon}</IconSlot>}
                  <Label>{item.label}</Label>
                  {item.indicator && <Indicator aria-hidden="true" />}
                </span>
                {item.description && <SheetItemDesc>{item.description}</SheetItemDesc>}
              </SheetItem>
            ))}
            <SheetClose type="button" onClick={() => setOpen(false)}>{closeLabel}</SheetClose>
          </Sheet>
        </SheetOverlay>,
        document.body
      )}
      {open && presentation !== 'sheet' && (
        <Panel ref={panelRef} role="menu" aria-label={ariaLabel}>
          {items.map(item => (
            <MenuItem
              key={item.id}
              type="button"
              role="menuitem"
              $destructive={item.variant === 'destructive'}
              disabled={item.disabled}
              onClick={() => handleSelect(item)}
            >
              {item.icon && <IconSlot aria-hidden="true">{item.icon}</IconSlot>}
              <Label>{item.label}</Label>
              {item.indicator && <Indicator aria-hidden="true" />}
            </MenuItem>
          ))}
        </Panel>
      )}
    </Wrapper>
  );
};

export default OverflowMenu;

const Wrapper = styled.div`
  position: relative;
  display: inline-flex;
`;

const Trigger = styled.button<{ $size: number; $wide?: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: ${p => (p.$wide ? 'auto' : `${p.$size}px`)};
  ${p => (p.$wide ? 'padding: 0 14px;' : '')}
  height: ${p => p.$size}px;
  background: var(--pos-surface, white);
  border: 1px solid var(--pos-border, #C7CED6);
  border-radius: 6px;
  color: var(--pos-text, #1F2937);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;

  &:hover {
    background: var(--pos-surface-2, #F1F4F8);
    border-color: var(--pos-brand, #B0BEC5);
  }

  &:focus-visible {
    outline: 2px solid rgba(99, 91, 255, 0.35);
    outline-offset: 1px;
  }
`;

const Panel = styled.div`
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  min-width: 200px;
  width: max-content;
  max-width: calc(100vw - ${EDGE_GAP * 2}px);
  background: var(--pos-surface, white);
  border: 1px solid var(--pos-border, rgba(15, 23, 42, 0.08));
  border-radius: 12px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06);
  padding: 6px;
  z-index: 1600;
  display: flex;
  flex-direction: column;
  gap: 2px;
`;

const MenuItem = styled.button<{ $destructive?: boolean }>`
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  background: transparent;
  border: none;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 500;
  color: ${p => p.$destructive ? '#DC2626' : 'var(--pos-text, #1F2937)'};
  cursor: pointer;
  text-align: left;
  transition: background 0.12s;

  &:hover:not(:disabled) {
    background: ${p => p.$destructive ? 'rgba(220, 38, 38, 0.08)' : 'var(--pos-surface-2, #F4F6F9)'};
  }

  &:focus-visible {
    outline: 2px solid rgba(99, 91, 255, 0.35);
    outline-offset: -2px;
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
`;

const IconSlot = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: currentColor;
  flex-shrink: 0;

  svg { width: 16px; height: 16px; }
`;

const Label = styled.span`
  flex: 1;
`;

const Indicator = styled.span`
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #635BFF;
  flex-shrink: 0;
`;

/* ── sheet (폰) ── */
const SheetOverlay = styled.div`
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  z-index: 2100;
  display: flex;
  align-items: flex-end;
  justify-content: center;
`;

const Sheet = styled.div`
  width: 100%;
  max-width: 560px;
  max-height: 80vh;
  overflow-y: auto;
  background: var(--pos-surface, white);
  border-radius: 16px 16px 0 0;
  padding: 8px 8px calc(8px + env(safe-area-inset-bottom, 0px));
  box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.18);
  display: flex;
  flex-direction: column;
  gap: 2px;
`;

const SheetTitle = styled.div`
  font-size: 13px;
  font-weight: 700;
  color: var(--pos-text-muted, #4B5563);
  padding: 10px 12px 6px;
`;

const SheetItem = styled.button<{ $destructive?: boolean; $disabled?: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 2px;
  min-height: 48px;
  width: 100%;
  padding: 10px 12px;
  background: transparent;
  border: none;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 500;
  text-align: left;
  color: ${p => p.$destructive ? '#DC2626' : 'var(--pos-text, #1F2937)'};
  cursor: ${p => p.$disabled ? 'not-allowed' : 'pointer'};
  opacity: 1;

  &:active { background: ${p => p.$disabled ? 'transparent' : 'var(--pos-surface-2, #F4F6F9)'}; }
`;

const SheetItemDesc = styled.span`
  font-size: 13px;
  font-weight: 600;
  color: #B45309;
  line-height: 1.4;
  white-space: normal;
`;

const SheetClose = styled.button`
  margin-top: 6px;
  min-height: 48px;
  border: 1px solid var(--pos-border, #C7CED6);
  background: var(--pos-surface, white);
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  color: var(--pos-text, #1F2937);
  cursor: pointer;
`;
