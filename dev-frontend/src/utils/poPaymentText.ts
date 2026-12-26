import { formatDate } from './timezone';

interface PoPaidInfo { payment_method?: string | null; paid_at?: string | null }

/** 결제된 발주 한 줄 «결제됨 · 현금 · 26/12/2026» — 발주 목록·상세가 같은 글자를 쓴다. */
export const poPaidText = (t: (key: string, fallback: string) => unknown, po: PoPaidInfo): string => [
  t('purchaseOrders:list.payment.paid', 'Paid'),
  po.payment_method
    ? t(`purchaseOrders:pay.method.${po.payment_method === 'bank_transfer' ? 'bank' : po.payment_method}`, po.payment_method)
    : null,
  po.paid_at ? formatDate(po.paid_at) : null,
].filter(Boolean).join(' · ');
