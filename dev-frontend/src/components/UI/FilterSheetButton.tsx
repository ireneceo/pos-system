import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';

/**
 * FilterSheetButton — 폰(≤768px) 목록 위 «Filters (n)» 버튼 하나 + 아래에서 올라오는 창.
 * 창 안에는 화면이 원래 쓰던 고르기 칸(children)을 그대로 넣는다 — 거르는 동작·값은 바꾸지 않는 껍데기.
 * n = 기본값이 아닌 조건 수(activeCount). 창 아래 «Clear»(onClear 가 있을 때) · «Done».
 * 2026-11-30 Fable 설계 §2 (`.claude/fable-design-20261130-mobile-sales-stock-products.md`).
 */
interface FilterSheetButtonProps {
  children: React.ReactNode;
  activeCount?: number;
  onClear?: () => void;
  title?: string;
  'data-testid'?: string;
}

const FilterSheetButton: React.FC<FilterSheetButtonProps> = ({ children, activeCount = 0, onClear, title, ...rest }) => {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const label = t('mobileList.filters', 'Filters') as string;
  return (
    <>
      <Trigger
        type="button"
        $active={activeCount > 0}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        data-testid={rest['data-testid']}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <line x1="4" y1="6" x2="20" y2="6" /><line x1="7" y1="12" x2="17" y2="12" /><line x1="10" y1="18" x2="14" y2="18" />
        </svg>
        {label}{activeCount > 0 ? ` (${activeCount})` : ''}
      </Trigger>
      {open && typeof document !== 'undefined' && ReactDOM.createPortal(
        <Overlay onClick={(e) => { e.stopPropagation(); setOpen(false); }} data-filter-sheet="1">
          <Sheet role="dialog" aria-label={title || label} onClick={e => e.stopPropagation()}>
            <SheetHead>{title || label}</SheetHead>
            <SheetBody>{children}</SheetBody>
            <SheetFoot>
              {onClear && (
                <FootButton type="button" onClick={() => onClear()} disabled={activeCount === 0}>
                  {t('mobileList.clear', 'Clear')}
                </FootButton>
              )}
              <FootButton type="button" $primary onClick={() => setOpen(false)}>
                {t('mobileList.done', 'Done')}
              </FootButton>
            </SheetFoot>
          </Sheet>
        </Overlay>,
        document.body
      )}
    </>
  );
};

export default FilterSheetButton;

const Trigger = styled.button<{ $active: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 14px;
  flex-shrink: 0;
  border-radius: 8px;
  border: 1px solid ${p => (p.$active ? '#635BFF' : 'var(--pos-border, #C7CED6)')};
  background: ${p => (p.$active ? '#EEF2FF' : 'var(--pos-surface, white)')};
  color: ${p => (p.$active ? '#4338CA' : 'var(--pos-text, #1F2937)')};
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
`;

const Overlay = styled.div`
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  z-index: 2050;
  display: flex;
  align-items: flex-end;
  justify-content: center;
`;

const Sheet = styled.div`
  width: 100%;
  max-width: 560px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  background: var(--pos-surface, white);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.18);
`;

const SheetHead = styled.div`
  padding: 16px 16px 8px;
  font-size: 16px;
  font-weight: 700;
  color: var(--pos-text, #0A2540);
`;

const SheetBody = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 4px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;

  & select, & input { min-height: 44px; width: 100%; max-width: 100%; box-sizing: border-box; }
`;

const SheetFoot = styled.div`
  display: flex;
  gap: 8px;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid var(--pos-border, #E5E7EB);
`;

const FootButton = styled.button<{ $primary?: boolean }>`
  flex: 1;
  min-height: 48px;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  border: ${p => (p.$primary ? 'none' : '1px solid var(--pos-border, #C7CED6)')};
  background: ${p => (p.$primary ? '#635BFF' : 'var(--pos-surface, white)')};
  color: ${p => (p.$primary ? 'white' : 'var(--pos-text, #1F2937)')};

  &:disabled { opacity: 0.5; cursor: not-allowed; }
`;
