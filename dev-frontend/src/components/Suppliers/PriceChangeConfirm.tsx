/**
 * 공통 공급업체 상품 가격 — 30% 이상 오르내릴 때 «이전 → 새 가격» 을 보고 한 번 더 확인 (2026-12-26 Irene)
 *   판정은 서버 한 곳(services/supplierPriceEdit.needsConfirm)이 한다: 409 PRICE_CONFIRM_REQUIRED → 이 창 → confirm_price_change 로 다시 저장.
 *   쓰는 곳 둘: SupplierProfilePage · «All Products» 탭.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import ConfirmModal from '../ConfirmModal';
import { formatCurrency } from '../../utils/currency';

export interface PriceJump { from: number; to: number; percent: number }

/** 저장 응답에서 확인이 필요한 가격 변화를 꺼낸다(아니면 null) */
export const priceJumpOf = (j: any): PriceJump | null => (j?.code === 'PRICE_CONFIRM_REQUIRED' && j.data ? j.data : null);

/** 매장이 고칠 수 없는 칸(이름·단위)을 바꿨을 때의 안내 */
export const isSpecOwnerOnly = (j: any): boolean => j?.code === 'SPEC_OWNER_ONLY';

export default function PriceChangeConfirm({ jump, currency, onConfirm, onCancel }: { jump: PriceJump | null; currency?: string | null; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useTranslation('supplier');
  if (!jump) return null;
  const money = (n: number) => formatCurrency(n, currency || 'MYR');
  return (
    <ConfirmModal
      isOpen
      type="warning"
      title={t('sharedPrice.confirmTitle', 'Check the new price') as string}
      message={t('sharedPrice.confirmBody', '{{from}} → {{to}} ({{percent}}%)\n\nThis applies to the next orders of every restaurant that uses this supplier.', {
        from: money(jump.from), to: money(jump.to), percent: `${jump.percent > 0 ? '+' : ''}${jump.percent}`,
      }) as string}
      confirmText={t('sharedPrice.confirmYes', 'Yes, change the price') as string}
      cancelText={t('sharedPrice.confirmNo', 'Go back') as string}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
