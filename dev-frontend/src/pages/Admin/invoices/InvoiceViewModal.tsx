import React from 'react';
import { invoiceLineCells, DETAIL_CELL_STYLE, DESC_CELL_STYLE, DETAIL_ROW_PADDING } from '../../../utils/invoiceLines';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../../utils/currency';
import { formatDateTime } from '../../../utils/timezone';
import { getRestaurantDisplayName } from '../../../utils/restaurantDisplay';
import { formatAddressLines, formatEntityAddress, AppLocale } from '../../../utils/formatAddress';
import { Modal as CommonModal } from '../../../components/UI';
import { Invoice, Manager, Restaurant, CompanySettings } from './types';
import {
  Button,
  StatusBadge,
  InvoiceSummary,
  SummaryRow,
  FormGroup,
  FormLabel,
  FormInput,
} from './styles';

interface InvoiceViewModalProps {
  show: boolean;
  invoice: Invoice | null;
  companySettings: CompanySettings | null;
  operationSettings: any;
  onClose: () => void;
  formatDate: (dateString: string) => string;
  // Link account
  showLinkAccountModal: boolean;
  onOpenLinkAccountModal: () => void;
  onCloseLinkAccountModal: () => void;
  linkSearchQuery: string;
  onLinkSearch: (query: string) => void;
  showLinkSearchDropdown: boolean;
  onShowLinkSearchDropdown: (show: boolean) => void;
  linkSearchResults: { managers: Manager[]; restaurants: Restaurant[] };
  onLinkAccount: (targetType: 'restaurant' | 'manager', targetData: Restaurant | Manager) => void;
}

const InvoiceViewModal: React.FC<InvoiceViewModalProps> = ({
  show,
  invoice,
  companySettings,
  operationSettings,
  onClose,
  formatDate,
  showLinkAccountModal,
  onOpenLinkAccountModal,
  onCloseLinkAccountModal,
  linkSearchQuery,
  onLinkSearch,
  showLinkSearchDropdown,
  onShowLinkSearchDropdown,
  linkSearchResults,
  onLinkAccount,
}) => {
  const { t, i18n } = useTranslation('admin');

  const getStatusDisplay = (status: string) => {
    switch(status) {
      case 'draft': return 'Draft';
      case 'pending_payment': return 'Pending';
      case 'payment_submitted': return 'Payment Submitted';
      case 'paid': return 'Paid';
      case 'overdue': return 'Overdue';
      case 'cancelled': return 'Cancelled';
      case '': case null: case undefined: return 'Pending';
      default: return status;
    }
  };

  if (!show || !invoice) return null;

  return (
    <>
      <CommonModal isOpen={true} onClose={onClose} title="Invoice Details" size="large" footer={<><Button variant="secondary" onClick={onClose}>{t('admin:invoicesPage.close')}</Button></>}>

        {/* Invoice Header with Company Info */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px', paddingBottom: '24px', borderBottom: '2px solid #C7CED6' }}>
          <div style={{ flex: '0 0 55%' }}>
            {companySettings?.companyLogo && (
              <img src={companySettings.companyLogo} alt="Company Logo" style={{ maxHeight: '60px', marginBottom: '8px' }} />
            )}
            <div style={{ fontSize: companySettings?.companyLogo ? '16px' : '20px', fontWeight: '700', color: '#0A2540', marginBottom: '8px' }}>
              {companySettings?.companyName || 'Company Name'}
            </div>
            <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: '1.6' }}>
              {formatAddressLines({
                address: companySettings?.address,
                city: companySettings?.city,
                state: companySettings?.state,
                postal_code: companySettings?.postalCode,
                country: companySettings?.country
              }, (i18n.language as AppLocale) || 'en').map((line, idx) => (
                <div key={idx}>{line}</div>
              ))}
              {companySettings?.phone && <div>Tel: {companySettings.phone}</div>}
              {companySettings?.email && <div>Email: {companySettings.email}</div>}
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '24px', fontWeight: '700', color: '#635BFF', marginBottom: '8px' }}>{t('admin:invoicesPage.invoice')}</div>
            <div style={{ fontSize: '16px', fontWeight: '600', color: '#0A2540' }}>{invoice.invoiceNumber}</div>
            <StatusBadge status={invoice.status} style={{ marginTop: '8px' }}>
              {getStatusDisplay(invoice.status)}
            </StatusBadge>
            {invoice.isModified && (
              <span style={{ display: 'inline-block', marginTop: '4px', padding: '2px 8px', fontSize: '11px', fontWeight: 600, color: '#B45309', background: '#FEF3C7', borderRadius: '4px' }}>{t('admin:invoicesPage.modified')}</span>
            )}
          </div>
        </div>

        {/* Bill To + Dates Section (Side by Side) */}
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px' }}>
          {/* Bill To */}
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('admin:invoicesPage.billTo')}</div>
            {invoice.payerType === 'external' ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{invoice.externalPayerName || invoice.customerName}</div>
                  <span style={{ padding: '2px 8px', fontSize: '11px', fontWeight: 600, color: '#7C3AED', background: '#EDE9FE', borderRadius: '4px' }}>{t('admin:invoicesPage.nonmember')}</span>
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
                <button
                  onClick={onOpenLinkAccountModal}
                  style={{ marginTop: '10px', padding: '6px 14px', fontSize: '12px', fontWeight: 600, color: '#635BFF', background: '#F0F0FF', border: '1px solid #635BFF', borderRadius: '6px', cursor: 'pointer' }}
                >
                  Link to Member Account
                </button>
              </>
            ) : (
              <>
                <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{invoice.customerName}</div>
                {invoice.customerAddress && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>{invoice.customerAddress}</div>
                )}
                {invoice.payerType === 'restaurant' && invoice.restaurantName && invoice.restaurantName !== 'Unknown Restaurant' && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Restaurant: {invoice.restaurantName}</div>
                )}
                {invoice.companyName && invoice.companyName !== invoice.customerName && (
                  <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>Company: {invoice.companyName}</div>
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

        {/* Items Table */}
        <div style={{ marginBottom: '24px' }}>
          <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '12px', textTransform: 'uppercase' }}>{t('admin:invoicesPage.items')}</div>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #C7CED6' }}>
                <th style={{ textAlign: 'left', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('admin:invoicesPage.description')}</th>
                <th style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('admin:invoicesPage.qty')}</th>
                <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563', whiteSpace: 'nowrap' }}>{t('admin:invoicesPage.unitPrice')}</th>
                <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563', whiteSpace: 'nowrap' }}>{t('admin:invoicesPage.amount')}</th>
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

        {/* Summary */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '24px' }}>
          <div style={{ width: '280px' }}>
            <InvoiceSummary>
              <SummaryRow>
                <span>Subtotal:</span>
                <span>{formatCurrency(invoice.subtotalBeforeDiscount || invoice.amount, invoice.currency || 'MYR')}</span>
              </SummaryRow>
              {invoice.discountType && invoice.discountType !== 'none' && invoice.discountAmount && invoice.discountAmount > 0 && (
                <SummaryRow>
                  <span style={{color: '#15803D'}}>Discount{invoice.discountType === 'percentage' ? ` (${invoice.discountValue}%)` : ''}:</span>
                  <span style={{color: '#15803D'}}>-{formatCurrency(invoice.discountAmount, invoice.currency || 'MYR')}</span>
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

        {/* Bank Details (prefer issuerInfo from payment settings, fall back to companySettings) */}
        {(() => {
          const bankName = invoice.issuerInfo?.bankName || companySettings?.bankName;
          const bankAccount = invoice.issuerInfo?.bankAccount || companySettings?.bankAccount;
          const bankAccountName = invoice.issuerInfo?.bankAccountName || companySettings?.bankAccountName;
          const swiftCode = invoice.issuerInfo?.swiftCode || companySettings?.swiftCode;
          if (!bankName) return null;
          return (
            <div style={{ background: '#F1F4F8', borderRadius: '8px', padding: '16px', marginBottom: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('admin:invoicesPage.paymentDetails')}</div>
              <div style={{ fontSize: '13px', color: '#1F2937', lineHeight: '1.6' }}>
                <div><strong>Bank:</strong> {bankName}</div>
                <div><strong>Account Name:</strong> {bankAccountName || '-'}</div>
                <div><strong>Account Number:</strong> {bankAccount || '-'}</div>
                {swiftCode && <div><strong>SWIFT Code:</strong> {swiftCode}</div>}
              </div>
            </div>
          );
        })()}

        {/* Registration Info */}
        {(companySettings?.taxNumber || companySettings?.registrationNumber) && (
          <div style={{ fontSize: '12px', color: '#6B7280', textAlign: 'center', marginTop: '16px' }}>
            {companySettings?.registrationNumber && <span>Reg No: {companySettings.registrationNumber}</span>}
            {companySettings?.registrationNumber && companySettings?.taxNumber && <span> | </span>}
            {companySettings?.taxNumber && <span>Tax No: {companySettings.taxNumber}</span>}
          </div>
        )}

        {/* Modification History in View Modal */}
        {invoice.isModified && Array.isArray(invoice.modificationHistory) && invoice.modificationHistory.length > 0 && (
          <div style={{ marginTop: '20px', padding: '16px', background: '#FEF3C7', borderRadius: '8px', border: '1px solid #FDE68A' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, color: '#92400E', marginBottom: '12px' }}>{t('admin:invoicesPage.modificationHistory')}</div>
            {(invoice.modificationHistory as any[]).map((mod: any, idx: number) => {
              const ts = mod.modified_at || mod.timestamp;
              const who = mod.modified_by_name || (mod.reason === 'payment_settings_updated' ? 'System (payment settings)' : mod.reason === 'subscription_updated' ? 'System (subscription)' : 'System');
              const isLast = idx >= (invoice.modificationHistory as any[]).length - 1;
              return (
                <div key={idx} style={{ fontSize: '12px', color: '#78350F', marginBottom: isLast ? '0' : '10px', paddingBottom: isLast ? '0' : '10px', borderBottom: isLast ? 'none' : '1px solid #FDE68A' }}>
                  <div style={{ fontWeight: 500 }}>{ts ? formatDateTime(ts, operationSettings) : ''}{who ? ` - ${who}` : ''}</div>
                  {mod.reason && !mod.modified_by_name && <div style={{ marginTop: '3px' }}>Reason: {mod.reason}</div>}
                  {mod.reason && mod.modified_by_name && <div style={{ marginTop: '3px' }}>Reason: {mod.reason}</div>}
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
                      {mod.before?.additional_charges !== undefined && (
                        <div>additional charges updated</div>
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
      {showLinkAccountModal && invoice && (
        <CommonModal isOpen={true} onClose={onCloseLinkAccountModal} title="Link to Member Account" footer={<Button variant="secondary" onClick={onCloseLinkAccountModal}>{t('admin:invoicesPage.cancel')}</Button>}>
          <FormGroup>
            <FormLabel>Search Member *</FormLabel>
            <div style={{position: 'relative'}}>
              <FormInput
                type="text"
                value={linkSearchQuery}
                onChange={(e) => onLinkSearch(e.target.value)}
                onFocus={() => onShowLinkSearchDropdown(true)}
                onBlur={() => setTimeout(() => onShowLinkSearchDropdown(false), 200)}
                placeholder="Type to search for managers or restaurants"
              />
              {showLinkSearchDropdown && (linkSearchResults.managers.length > 0 || linkSearchResults.restaurants.length > 0) && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #C7CED6', borderRadius: '8px', maxHeight: '300px', overflowY: 'auto', zIndex: 1000, boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}>
                  {linkSearchResults.managers.length > 0 && (
                    <div>
                      <div style={{padding: '8px 12px', background: '#F1F4F8', fontSize: '12px', fontWeight: '600', color: '#4B5563'}}>{t('admin:invoicesPage.managers')}</div>
                      {linkSearchResults.managers.map(manager => (
                        <div key={manager.id} onClick={() => onLinkAccount('manager', manager)} style={{ padding: '12px', cursor: 'pointer', borderBottom: '1px solid #F1F4F8' }} onMouseEnter={(e) => e.currentTarget.style.background = '#F1F4F8'} onMouseLeave={(e) => e.currentTarget.style.background = 'white'}>
                          <div style={{fontWeight: '500', color: '#0A2540'}}>{manager.fullName}</div>
                          <div style={{fontSize: '13px', color: '#4B5563'}}>{manager.companyName || manager.email} - {manager.role}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {linkSearchResults.restaurants.length > 0 && (
                    <div>
                      <div style={{padding: '8px 12px', background: '#F1F4F8', fontSize: '12px', fontWeight: '600', color: '#4B5563'}}>{t('admin:invoicesPage.restaurants')}</div>
                      {linkSearchResults.restaurants.map(restaurant => (
                        <div key={restaurant.id} onClick={() => onLinkAccount('restaurant', restaurant)} style={{ padding: '12px', cursor: 'pointer', borderBottom: '1px solid #F1F4F8' }} onMouseEnter={(e) => e.currentTarget.style.background = '#F1F4F8'} onMouseLeave={(e) => e.currentTarget.style.background = 'white'}>
                          <div style={{fontWeight: '500', color: '#0A2540'}}>{getRestaurantDisplayName(restaurant)}</div>
                          <div style={{fontSize: '13px', color: '#4B5563'}}>{formatEntityAddress(restaurant, (i18n.language as AppLocale) || 'en') || 'No address'}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div style={{ marginTop: '12px', padding: '12px', background: '#FEF3C7', borderRadius: '8px', fontSize: '13px', color: '#92400E' }}>
              This will convert the non-member invoice to a member invoice and link it to the selected account.
            </div>
          </FormGroup>
        </CommonModal>
      )}
    </>
  );
};

export default InvoiceViewModal;
