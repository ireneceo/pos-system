import React from 'react';
import { invoiceLineCells, DETAIL_CELL_STYLE, DESC_CELL_STYLE, DETAIL_ROW_PADDING } from '../../../utils/invoiceLines';
import { useTranslation } from 'react-i18next';
import { Modal as CommonModal } from '../../../components/UI';
import { formatCurrency } from '../../../utils/currency';
import { formatDateTime } from '../../../utils/timezone';
import { getRestaurantDisplayName } from '../../../utils/restaurantDisplay';
import { formatAddress, formatEntityAddress, AppLocale } from '../../../utils/formatAddress';
import { Invoice, CompanySettings, Manager, Restaurant } from './types';
import TradeInvoiceActions from '../../../components/Invoices/TradeInvoiceActions';
import { usePlayApp, canPayInvoiceHere } from '../../../utils/playApp';
import {
  Button,
  StatusBadge,
  InvoiceSummary,
  SummaryRow,
  FormGroup,
  FormLabel,
  FormInput,
} from './styles';
import { useManagerAccess } from '../../../hooks/useManagerAccess';

interface BrandInvoiceViewModalProps {
  invoice: Invoice;
  companySettings: CompanySettings | null;
  operationSettings: any;
  formatDate: (dateString: string) => string;
  getStatusDisplay: (status: string) => string;
  onClose: () => void;
  // Link account props
  showLinkAccountModal: boolean;
  setShowLinkAccountModal: (show: boolean) => void;
  linkSearchQuery: string;
  setLinkSearchQuery: (query: string) => void;
  linkSearchResults: { managers: Manager[]; restaurants: Restaurant[] };
  setLinkSearchResults: (results: { managers: Manager[]; restaurants: Restaurant[] }) => void;
  showLinkSearchDropdown: boolean;
  setShowLinkSearchDropdown: (show: boolean) => void;
  handleLinkSearch: (query: string) => void;
  handleLinkAccount: (targetType: 'restaurant' | 'manager', targetData: Restaurant | Manager) => void;
  /** 정산서(SOA)일 때 묶인 청구서 — 품목표 대신 이 목록을 보여준다 (레스토랑 화면과 같은 표, 2026-10-05) */
  soaChildren?: Invoice[];
  /** 공급업체 인보이스 올리기·총액 수정 뒤 (목록 새로고침) — 2026-10-09 Fable 판정 A-1 */
  onChanged?: () => void;
}

const BrandInvoiceViewModal: React.FC<BrandInvoiceViewModalProps> = ({
  invoice,
  companySettings,
  operationSettings,
  formatDate,
  getStatusDisplay,
  onClose,
  showLinkAccountModal,
  setShowLinkAccountModal,
  linkSearchQuery,
  setLinkSearchQuery,
  linkSearchResults,
  setLinkSearchResults,
  showLinkSearchDropdown,
  setShowLinkSearchDropdown,
  handleLinkSearch,
  handleLinkAccount,
  soaChildren,
  onChanged,
}) => {
  const canWrite = useManagerAccess().canEditAny(['operations', 'plans_payments']); // 매니저 «보기만» 이면 false · 다른 역할은 늘 true
  const { t, i18n } = useTranslation('brand');
  const playApp = usePlayApp();

  // Prefer issuerInfo (has bank details from payment_settings), fall back to companySettings.
  const hasIssuerInfo = !!invoice.issuerInfo;
  const displayCompany = hasIssuerInfo ? {
    companyName: invoice.issuerInfo?.name || companySettings?.companyName,
    companyLogo: invoice.issuerInfo?.logoUrl || companySettings?.companyLogo,
    address: invoice.issuerInfo?.address || companySettings?.address,
    city: invoice.issuerInfo?.city || companySettings?.city,
    state: invoice.issuerInfo?.state || companySettings?.state,
    postalCode: invoice.issuerInfo?.postalCode || companySettings?.postalCode,
    country: invoice.issuerInfo?.country || companySettings?.country,
    phone: invoice.issuerInfo?.phone || companySettings?.phone,
    email: invoice.issuerInfo?.email || companySettings?.email,
    bankName: invoice.issuerInfo?.bankName || companySettings?.bankName,
    bankAccount: invoice.issuerInfo?.bankAccount || companySettings?.bankAccount,
    bankAccountName: invoice.issuerInfo?.bankAccountName || companySettings?.bankAccountName,
    swiftCode: invoice.issuerInfo?.swiftCode || '',
    taxNumber: invoice.issuerInfo?.taxId || companySettings?.taxNumber,
    registrationNumber: invoice.issuerInfo?.businessRegistration || companySettings?.registrationNumber
  } : companySettings;

  // isReceivedInvoice is not defined in the original code either - it evaluates to undefined (falsy)
  const isReceivedInvoice = false;

  return (
    <>
      <CommonModal isOpen={true} onClose={onClose} title="Invoice Details" size="large" footer={<>{/* 공급업체 인보이스 네 가지 일 — 매장·오너 창과 같은 조각 (2026-10-09 Fable 판정 A-1) */}<TradeInvoiceActions invoice={invoice as any} onChanged={onChanged} /><Button variant="secondary" onClick={onClose}>{t('brand:brandInvoicesPage.close')}</Button></>}>

        {/* Invoice Header with Company Info */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px', paddingBottom: '24px', borderBottom: '2px solid #C7CED6' }}>
          <div style={{ flex: '0 0 55%' }}>
            {displayCompany?.companyLogo && (
              <img src={displayCompany.companyLogo} alt="Company Logo" style={{ maxHeight: '60px', marginBottom: '8px' }} />
            )}
            <div style={{ fontSize: displayCompany?.companyLogo ? '16px' : '20px', fontWeight: '700', color: '#0A2540', marginBottom: '8px' }}>
              {displayCompany?.companyName || 'Company Name'}
            </div>
            <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: '1.6' }}>
              {(() => {
                const locale = (['en', 'ko', 'zh', 'ms'].includes(i18n.language) ? i18n.language : 'en') as AppLocale;
                const full = formatAddress({
                  address: displayCompany?.address as any,
                  address_line_2: (displayCompany as any)?.address_line_2,
                  city: displayCompany?.city as any,
                  state: displayCompany?.state as any,
                  postal_code: (displayCompany as any)?.postalCode,
                  country: displayCompany?.country as any
                }, 'full', locale);
                return full.split('\n').map((line, i) => <div key={i}>{line}</div>);
              })()}
              {displayCompany?.phone && <div>Tel: {displayCompany.phone}</div>}
              {displayCompany?.email && <div>Email: {displayCompany.email}</div>}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '24px', fontWeight: '700', color: '#635BFF', marginBottom: '8px' }}>{t('brand:brandInvoicesPage.invoice')}</div>
            <div style={{ fontSize: '16px', fontWeight: '600', color: '#0A2540' }}>{invoice.invoiceNumber}</div>
            <StatusBadge status={invoice.status} style={{ marginTop: '8px' }}>
              {getStatusDisplay(invoice.status)}
            </StatusBadge>
            {invoice.isModified && (
              <span style={{ display: 'inline-block', marginTop: '4px', padding: '2px 8px', fontSize: '11px', fontWeight: 600, color: '#B45309', background: '#FEF3C7', borderRadius: '4px' }}>{t('brand:brandInvoicesPage.modified')}</span>
            )}
          </div>
        </div>

        {/* Bill To + Dates Section (Side by Side) */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px' }}>
          {/* Bill To */}
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('brand:brandInvoicesPage.billTo')}</div>
            {isReceivedInvoice ? (
              <>
                <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{companySettings?.companyName || 'Your Company'}</div>
                {(() => {
                  const locale = (['en', 'ko', 'zh', 'ms'].includes(i18n.language) ? i18n.language : 'en') as AppLocale;
                  const oneline = formatAddress({
                    address: companySettings?.address as any,
                    address_line_2: (companySettings as any)?.address_line_2,
                    city: companySettings?.city as any,
                    state: companySettings?.state as any,
                    postal_code: (companySettings as any)?.postalCode,
                    country: companySettings?.country as any
                  }, 'oneline', locale);
                  return oneline ? <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>{oneline}</div> : null;
                })()}
                {companySettings?.email && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '2px' }}>{companySettings.email}</div>
                )}
              </>
            ) : invoice.payerType === 'external' ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{invoice.externalPayerName || invoice.customerName}</div>
                  <span style={{ padding: '2px 8px', fontSize: '11px', fontWeight: 600, color: '#7C3AED', background: '#EDE9FE', borderRadius: '4px' }}>{t('brand:brandInvoicesPage.nonmember')}</span>
                </div>
                {invoice.externalPayerCompany && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Company: {invoice.externalPayerCompany}</div>
                )}
                {invoice.externalPayerEmail && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Email: {invoice.externalPayerEmail}</div>
                )}
                {invoice.externalPayerPhone && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Phone: {invoice.externalPayerPhone}</div>
                )}
                {invoice.externalPayerAddress && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>{invoice.externalPayerAddress}</div>
                )}
                {invoice.externalPayerTaxId && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Tax ID: {invoice.externalPayerTaxId}</div>
                )}
                {canWrite && (<button
                  onClick={() => { setShowLinkAccountModal(true); setLinkSearchQuery(''); setLinkSearchResults({managers: [], restaurants: []}); }}
                  style={{ marginTop: '10px', padding: '6px 14px', fontSize: '12px', fontWeight: 600, color: '#635BFF', background: '#F0F0FF', border: '1px solid #635BFF', borderRadius: '6px', cursor: 'pointer' }}
                >
                  Link to Member Account
                </button>)}
              </>
            ) : (
              <>
                <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{invoice.customerName}</div>
                {invoice.customerAddress && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>{invoice.customerAddress}</div>
                )}
                {invoice.payerType === 'restaurant' && invoice.restaurantName && invoice.restaurantName !== 'Unknown' && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Restaurant: {invoice.restaurantName}</div>
                )}
              </>
            )}
          </div>
          {/* Dates */}
          <div style={{ textAlign: 'right' }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
              <span style={{ color: '#4B5563' }}>Billing Period:</span>
              <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{invoice.billingPeriod || '-'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
              <span style={{ color: '#4B5563' }}>Issue Date:</span>
              <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(invoice.issueDate)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
              <span style={{ color: '#4B5563' }}>Due Date:</span>
              <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(invoice.dueDate)}</span>
            </div>
            {invoice.paidDate && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: '#4B5563' }}>Paid Date:</span>
                <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(invoice.paidDate)}</span>
              </div>
            )}
          </div>
        </div>

        {/* 정산서(SOA) — 묶인 청구서 번호·날짜·상태·금액 (레스토랑 화면 soa2 §5-C 와 같은 표) */}
        {invoice.invoiceCategory === 'soa' && (
        <div style={{ marginBottom: '24px' }}>
          <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '12px', textTransform: 'uppercase' }}>
            {t('settings:invoicesPage.soaInvoices', 'Invoices in this statement')} ({(soaChildren || []).length})
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #C7CED6' }}>
                <th style={{ textAlign: 'left', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('settings:invoicesPage.soaInvoiceNumber', 'Invoice No.')}</th>
                <th style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('settings:invoicesPage.soaInvoiceDate', 'Date')}</th>
                <th style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.status', 'Status')}</th>
                <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {(soaChildren || []).map((c) => (
                <tr key={c.id} style={{ borderBottom: '1px solid #F1F4F8' }}>
                  <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937' }}>{c.invoiceNumber}</td>
                  <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'center' }}>{formatDate(c.issueDate)}</td>
                  <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'center' }}>{getStatusDisplay(c.status)}</td>
                  <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(c.total, c.currency || invoice.currency || 'MYR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {/* Items Table */}
        {invoice.invoiceCategory !== 'soa' && (
        <div style={{ marginBottom: '24px' }}>
          <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '12px', textTransform: 'uppercase' }}>{t('brand:brandInvoicesPage.items')}</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #C7CED6' }}>
                <th style={{ textAlign: 'left', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.description')}</th>
                <th style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.qty')}</th>
                <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.unitPrice')}</th>
                <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('brand:brandInvoicesPage.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.map((item, index) => {
                // 세부 줄(내용만)은 «- 내용» · 단가/금액 빈칸 — 규칙 utils/invoiceLines (2026-11-28)
                const c = invoiceLineCells(item, (n) => formatCurrency(n, invoice.currency || 'MYR'));
                const pad = c.detail ? DETAIL_ROW_PADDING : '12px 8px';
                return (
                  <tr key={index} style={{ borderBottom: '1px solid #F1F4F8' }}>
                    <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', ...(c.detail ? DETAIL_CELL_STYLE : DESC_CELL_STYLE) }}>{c.description}</td>
                    <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'center' }}>{c.qty}</td>
                    <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{c.unitPrice}</td>
                    <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{c.amount}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}

        {/* Summary */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '24px' }}>
          <div style={{ width: '280px' }}>
            <InvoiceSummary>
              <SummaryRow>
                <span>Subtotal:</span>
                <span>{formatCurrency(invoice.subtotalBeforeDiscount || invoice.amount, invoice.currency || 'MYR')}</span>
              </SummaryRow>
              {invoice.discountType && invoice.discountType !== 'none' && (invoice.discountAmount ?? 0) > 0 && (
                <SummaryRow>
                  <span style={{color: '#15803D'}}>Discount{invoice.discountType === 'percentage' ? ` (${invoice.discountValue}%)` : ''}:</span>
                  <span style={{color: '#15803D'}}>-{formatCurrency(invoice.discountAmount!, invoice.currency || 'MYR')}</span>
                </SummaryRow>
              )}
              {(invoice.additionalCharges || []).map((charge: any, idx: number) => (
                <SummaryRow key={idx}>
                  <span>{charge.name}{charge.rate != null && String(charge.rate) !== '' ? ` (${charge.rate}%)` : ''}:</span>
                  <span>{formatCurrency(charge.amount, invoice.currency || 'MYR')}</span>
                </SummaryRow>
              ))}
              {(invoice.additionalCharges || []).length === 0 && invoice.tax > 0 && (
                <SummaryRow>
                  <span>Tax:</span>
                  <span>{formatCurrency(invoice.tax, invoice.currency || 'MYR')}</span>
                </SummaryRow>
              )}
              <SummaryRow highlight>
                <span>Total:</span>
                <span><strong>{formatCurrency(invoice.total, invoice.currency || 'MYR')}</strong></span>
              </SummaryRow>
            </InvoiceSummary>
          </div>
        </div>

        {/* Bank Details (if company has bank info) — 안드로이드 앱(Play) 안에서는 실물 발주 청구서(trade·soa)만 은행 안내 (2026-11-18 Fable gate · utils/playApp) */}
        {displayCompany?.bankName && canPayInvoiceHere(playApp, invoice as any) && (
          <div style={{ background: '#F1F4F8', borderRadius: '8px', padding: '16px', marginBottom: '16px' }}>
            <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('brand:brandInvoicesPage.paymentDetails')}</div>
            <div style={{ fontSize: '13px', color: '#1F2937', lineHeight: '1.6' }}>
              <div><strong>Bank:</strong> {displayCompany.bankName}</div>
              <div><strong>Account Name:</strong> {displayCompany.bankAccountName || '-'}</div>
              <div><strong>Account Number:</strong> {displayCompany.bankAccount || '-'}</div>
              {displayCompany.swiftCode && <div><strong>SWIFT Code:</strong> {displayCompany.swiftCode}</div>}
            </div>
          </div>
        )}

        {/* Registration Info */}
        {(displayCompany?.taxNumber || displayCompany?.registrationNumber) && (
          <div style={{ fontSize: '12px', color: '#6B7280', textAlign: 'center', marginTop: '16px' }}>
            {displayCompany?.registrationNumber && <span>Reg No: {displayCompany.registrationNumber}</span>}
            {displayCompany?.registrationNumber && displayCompany?.taxNumber && <span> | </span>}
            {displayCompany?.taxNumber && <span>Tax No: {displayCompany.taxNumber}</span>}
          </div>
        )}

        {/* Modification History in View Modal */}
        {invoice.isModified && Array.isArray(invoice.modificationHistory) && invoice.modificationHistory.length > 0 && (
          <div style={{ marginTop: '20px', padding: '16px', background: '#FEF3C7', borderRadius: '8px', border: '1px solid #FDE68A' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: '#92400E', marginBottom: '12px' }}>{t('brand:brandInvoicesPage.modificationHistory')}</div>
            {(invoice.modificationHistory as any[]).map((mod: any, idx: number) => {
              const ts = mod.modified_at || mod.timestamp;
              const who = mod.modified_by_name || (mod.reason === 'payment_settings_updated' ? 'System (payment settings)' : mod.reason === 'subscription_updated' ? 'System (subscription)' : 'System');
              const isLast = idx >= (invoice.modificationHistory as any[]).length - 1;
              return (
                <div key={idx} style={{ fontSize: '12px', color: '#78350F', marginBottom: isLast ? '0' : '10px', paddingBottom: isLast ? '0' : '10px', borderBottom: isLast ? 'none' : '1px solid #FDE68A' }}>
                  <div style={{ fontWeight: 500 }}>{ts ? formatDateTime(ts, operationSettings) : ''}{who ? ` - ${who}` : ''}</div>
                  {mod.reason && <div style={{ marginTop: '3px' }}>Reason: {mod.reason}</div>}
                  {mod.changes && typeof mod.changes === 'object' && Object.keys(mod.changes).length > 0 && (
                    <div style={{ marginTop: '3px', color: '#92400E' }}>
                      {Object.entries(mod.changes).map(([field, change]: [string, any]) => (
                        <div key={field}>{field}: {String(change?.from)} → {String(change?.to)}</div>
                      ))}
                    </div>
                  )}
                  {!mod.changes && (mod.before || mod.after) && (
                    <div style={{ marginTop: '3px', color: '#92400E' }}>
                      {mod.before?.total_amount !== undefined && mod.after?.total_amount !== undefined && (
                        <div>total: {String(mod.before.total_amount)} → {String(mod.after.total_amount)}</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

      </CommonModal>

      {/* Link Account Modal */}
      {showLinkAccountModal && (
        <CommonModal isOpen={true} onClose={() => setShowLinkAccountModal(false)} title="Link to Member Account" footer={<Button variant="secondary" onClick={() => setShowLinkAccountModal(false)}>{t('brand:brandInvoicesPage.cancel')}</Button>}>
          <FormGroup>
            <FormLabel>Search Restaurant *</FormLabel>
            <div style={{position: 'relative'}}>
              <FormInput
                type="text"
                value={linkSearchQuery}
                onChange={(e) => handleLinkSearch(e.target.value)}
                onFocus={() => setShowLinkSearchDropdown(true)}
                onBlur={() => setTimeout(() => setShowLinkSearchDropdown(false), 200)}
                placeholder="Type to search for restaurants"
              />
              {showLinkSearchDropdown && linkSearchResults.restaurants.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #C7CED6', borderRadius: '8px', maxHeight: '300px', overflowY: 'auto', zIndex: 1000, boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                  <div>
                    <div style={{padding: '8px 12px', background: '#F1F4F8', fontSize: '12px', fontWeight: '600', color: '#4B5563'}}>{t('brand:brandInvoicesPage.restaurants')}</div>
                    {linkSearchResults.restaurants.map(restaurant => (
                      <div key={restaurant.id} onClick={() => handleLinkAccount('restaurant', restaurant)} style={{ padding: '12px', cursor: 'pointer', borderBottom: '1px solid #F1F4F8' }} onMouseEnter={(e) => e.currentTarget.style.background = '#F1F4F8'} onMouseLeave={(e) => e.currentTarget.style.background = 'white'}>
                        <div style={{fontWeight: '500', color: '#0A2540'}}>{getRestaurantDisplayName(restaurant)}</div>
                        <div style={{fontSize: '13px', color: '#4B5563'}}>{formatEntityAddress(restaurant, (i18n.language as AppLocale) || 'en') || 'No address'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div style={{ marginTop: '12px', padding: '12px', background: '#FEF3C7', borderRadius: '8px', fontSize: '13px', color: '#92400E' }}>
              This will convert the non-member invoice to a member invoice and link it to the selected restaurant.
            </div>
          </FormGroup>
        </CommonModal>
      )}
    </>
  );
};

export default BrandInvoiceViewModal;
