import React, { useState, useEffect } from 'react';
import { invoiceLineCells, DETAIL_CELL_STYLE, DESC_CELL_STYLE, DETAIL_CELL_CSS, DESC_CELL_CSS, DETAIL_ROW_PADDING } from '../../utils/invoiceLines';
import ExternalInvoicePayAction from '../../components/Invoices/ExternalInvoicePayAction';
import { InvoiceActionButtons, INVOICE_ACTIONS_COL } from '../../components/Invoices/InvoiceActionButtons';
import TradeInvoiceActions from '../../components/Invoices/TradeInvoiceActions';
import InvoiceModificationHistory from '../../components/Invoices/InvoiceModificationHistory';
import TradeInvoiceDates from '../../components/Invoices/TradeInvoiceDates';
import ExternalSoaReconcilePanel from '../../components/Invoices/ExternalSoaReconcilePanel';
import styled from 'styled-components';
import { printHTMLContent } from '../../utils/billPrint';
import SuspendedBanner from '../../components/Common/SuspendedBanner';
import AlertDialog from '../../components/Common/AlertDialog';
import { useAuth } from '../../contexts/AuthContext';
import { useSearchParams } from 'react-router-dom';
import { useInvoiceDeepLink } from '../../hooks/useInvoiceDeepLink';
import { formatCurrency } from '../../utils/currency';
import { formatAddressHtml, AppLocale } from '../../utils/formatAddress';
import { getRestaurantDisplayName } from '../../utils/restaurantDisplay';
import { BaseButton, StatusBadge as CommonStatusBadge } from '../../components/UI/CommonStyles';
import {
  Container,
  Header,
  Title,
  Content,
  StatsGrid,
  StatCard,
  StatValue,
  StatLabel,
  StatDescription,
  DataTableContainer,
  DataTable,
  DataTableHead,
  DataTableHeaderCell,
  DataTableRow,
  DataTableCell,
  DataTableEmpty,
  DataTableAmount
, Modal as CommonModal, Pagination, usePagination } from '../../components/UI';
import { SearchInput } from '../../components/Common/FilterComponents';
import { Tabs, Tab as CommonTab, Badge as TabBadge } from '../../components/Common/TabComponents';
import { renderIframeToPdf, INVOICE_PRINT_CSS } from '../../utils/invoicePdf';
import StripePaymentForm from '../../components/Invoice/StripePaymentForm';
import ReceiptUploadField from '../../components/Invoice/ReceiptUploadField';
import DatePeriodFilter, { PeriodType, calculatePeriodDateRange } from '../../components/Common/DatePeriodFilter';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { usePlayApp, canPayInvoiceHere } from '../../utils/playApp';
import { formatDate as formatDateTz } from '../../utils/timezone';
interface AdditionalCharge {
  name: string;
  rate: number;
  amount: number;
}

interface InvoiceItem {
  // 세부 줄(내용만) 표식 — 2026-11-28 utils/invoiceLines
  isDetail?: boolean;
  rawDescription?: string;
  itemType?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface Invoice {
  id: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  paidDate?: string;
  status: 'draft' | 'sent' | 'pending_payment' | 'payment_submitted' | 'paid' | 'overdue' | 'cancelled' | '';
  currency?: string;
  amount: number;
  tax: number;
  total: number;
  items: InvoiceItem[];
  billingPeriod: string;
  planType: string;
  paymentMethod?: string;
  transactionId?: string;
  receiptUrl?: string;
  hasPaymentInfo?: boolean;
  type?: 'automatic' | 'manual';
  payerType?: string;
  payerId?: string;
  invoiceCategory?: string;
  customDescription?: string;
  serviceDescription?: string;
  categoryDisplayName?: string;
  issuerType?: 'system_admin' | 'brand' | 'foodcourt' | 'supplier';
  /** 외부 공급업체 발행 + 연결 발주 (2026-09-11 §8-5) — 결제는 발주 결제 모달로 */
  issuerIsExternal?: boolean;
  parentSoaInvoiceId?: number | string | null;
  payViaSoa?: boolean;
  purchaseOrderId?: number | null;
  purchaseOrderNumber?: string | null;
  purchaseOrderTotal?: number | null;
  purchaseOrderEntityType?: string | null;
  purchaseOrderEntityId?: number | string | null;
  purchaseOrderStatus?: string | null;
  purchaseOrderIsExternal?: boolean;
  payableAmount?: number | null;
  payableBasis?: 'purchase_order' | 'supplier_invoice' | null;
  poOrderedAt?: string | null;
  poReceivedAt?: string | null;
  supplierInvoiceNumber?: string | null;
  supplierInvoiceDate?: string | null;
  supplierInvoiceTotal?: number | null;
  invoiceReconciledAt?: string | null;
  uploadedInvoiceUrl?: string | null;
  uploadedInvoiceFilename?: string | null;
  /** 총액 수정 창·수정 이력 (2026-10-07 Fable 판정 D5·D6) */
  reconcileInvoicedLines?: number;
  isModified?: boolean;
  modificationHistory?: any[];
  issuerId?: number | string;
  issuerName?: string;
  restaurantId?: number;
  restaurantName?: string;
  issuerInfo?: {
    name: string;
    logoUrl?: string;
    address?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    phone?: string;
    email?: string;
    website?: string;
    taxId?: string;
    businessRegistration?: string;
    bankName?: string;
    bankAccount?: string;
    bankAccountName?: string;
    swiftCode?: string;
  };
  payerInfo?: {
    name: string;
    logoUrl?: string;
    address?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    phone?: string;
    email?: string;
    taxId?: string;
    businessRegistration?: string;
  };
  additionalCharges?: AdditionalCharge[];
  externalDocument?: { url?: string; filename?: string; number?: string; date?: string; total?: number } | null;
  discountType?: string;
  discountValue?: number;
  discountAmount?: number;
  discountReason?: string;
  subtotalBeforeDiscount?: number;
}

interface PaymentMethod {
  id: string;
  name: string;
  description: string;
  bankName?: string;
  accountNumber?: string;
  accountName?: string;
  qrImage?: string;
  qrDescription?: string;
}

interface RestaurantOption {
  id: number;
  name: string;
}

// Styled Components

const RestaurantFilter = styled.select`
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 13px;
  color: #0A2540;
  background: white;
  min-width: 180px;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

const Button = styled(BaseButton)``;

const InvoiceInfo = styled.div``;

const InvoiceNumber = styled.div`
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
`;

const CompanyName = styled.div`
  font-size: 13px;
  color: #4B5563;
`;

const AutoBadge = styled.span`
  display: inline-block;
  background: #10B981;
  color: white;
  font-size: 9px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 3px;
  vertical-align: middle;
`;

const StatusBadge = styled(CommonStatusBadge)`
  max-width: 100px;
  white-space: normal;
  word-break: keep-all; /* 한국어 «대기중» 이 한 글자씩 세로로 쪼개지지 않게 — 띄어쓰기에서만 줄바꿈 */
  line-height: 1.3;
  text-align: center;
`;

const LocalActionButton = styled.button<{ variant?: 'primary' | 'danger' | 'email' | 'cancel' | 'success' }>`
  padding: 6px;
  /* as="a"(올린 인보이스 내려받기)도 버튼과 같은 32px 칸 */
  box-sizing: border-box;
  text-decoration: none;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  border: 1px solid;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  height: 32px;
  /* 글자 버튼은 한 줄 고정 — 32px 높이 안에서 두 줄로 눌리지 않게 (2026-10-07 청구서 버튼 칸 통일) */
  white-space: nowrap;
  flex-shrink: 0;

  ${props => props.variant === 'primary' ? `
    background: #635BFF;
    color: white;
    border-color: #635BFF;
    padding: 6px 12px;

    &:hover {
      background: #4B45C6;
    }
  ` : props.variant === 'success' ? `
    background: #10B981;
    color: white;
    border-color: #10B981;
    padding: 6px 12px;

    &:hover {
      background: #059669;
    }
  ` : props.variant === 'danger' ? `
    background: #FEF2F2;
    color: #EF4444;
    border-color: #EF4444;
    padding: 6px 12px;

    &:hover {
      background: #FEE2E2;
    }
  ` : props.variant === 'email' ? `
    background: white;
    color: #3B82F6;
    border-color: #3B82F6;

    &:hover {
      background: #EFF6FF;
    }
  ` : `
    background: white;
    color: #1F2937;
    border-color: #6B7280;

    &:hover {
      background: #F9FAFB;
      border-color: #6B7280;
    }
  `}
`;

// Form components
const FormGroup = styled.div`
  margin-bottom: 16px;
`;

const FormLabel = styled.label`
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #1F2937;
  margin-bottom: 6px;
`;

const FormInput = styled.input`
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  color: #0A2540;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

type TabType = 'all' | 'to_pay';

const OwnerInvoicesPage: React.FC = () => {
  const { t, i18n } = useTranslation('owner');
  // 안드로이드 앱(Play) 안: 실물 발주 청구서(trade·soa)만 결제 칸 — 구독·서비스 청구서는 보기만 (2026-11-18 · utils/playApp)
  const playApp = usePlayApp();
  const { refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  // States
  const [allInvoices, setAllInvoices] = useState<Invoice[]>([]);
  const [invoicesToPay, setInvoicesToPay] = useState<Invoice[]>([]);
  const [alertDlg, setAlertDlg] = useState<{ title: string; message: string } | null>(null);
  const [restaurants, setRestaurants] = useState<RestaurantOption[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  // to_pay(결제대기) 탭은 기간 기본값 'all' — 오래된 미결제가 가려져 결제 누락되는 것 방지. all 탭은 'month'.
  const tabDefaultPeriod = (t: string | null): PeriodType => (t === 'to_pay' ? 'all' : 'month');
  const [activePeriod, setActivePeriod] = useState<PeriodType>(() => tabDefaultPeriod(searchParams.get('tab')));
  const [isCustomDateRange, setIsCustomDateRange] = useState(false);
  const [dateRange, setDateRange] = useState(() => calculatePeriodDateRange(tabDefaultPeriod(searchParams.get('tab'))));

  // Modal states
  const [showViewModal, setShowViewModal] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [showPaymentSubmitModal, setShowPaymentSubmitModal] = useState(false);
  const [availablePaymentMethods, setAvailablePaymentMethods] = useState<PaymentMethod[]>([]);
  const [loadingPaymentMethods, setLoadingPaymentMethods] = useState(false);
  const [paymentData, setPaymentData] = useState({
    paymentMethod: '',
    transactionId: '',
    receiptImage: '',
    notes: ''
  });
  const [isSubmittingPayment, setIsSubmittingPayment] = useState(false);
  const [paymentSubmitError, setPaymentSubmitError] = useState('');

  // URL-based tab management
  const activeTab = (searchParams.get('tab') as TabType) || 'all';
  const handleTabChange = (tab: TabType) => {
    setSearchParams({ tab });
    const def = tabDefaultPeriod(tab);
    setActivePeriod(def);
    setIsCustomDateRange(false);
    setDateRange(calculatePeriodDateRange(def));
  };

  // Period filter handlers
  const handlePeriodChange = (period: PeriodType) => {
    setActivePeriod(period);
    setIsCustomDateRange(false);
    setDateRange(calculatePeriodDateRange(period));
  };

  const handleCalendarRangeSelect = (start: string, end: string) => {
    setIsCustomDateRange(true);
    setActivePeriod('all');
    setDateRange({ start, end });
  };

  // Transform API response to Invoice interface
  const transformInvoice = (inv: any): Invoice => ({
    id: inv.id?.toString() || '',
    invoiceNumber: inv.invoice_number || '',
    issueDate: inv.issued_at || inv.issue_date || '',
    dueDate: inv.due_date || '',
    paidDate: inv.paid_at || inv.paid_date || '',
    status: inv.status || '',
    currency: inv.currency || 'MYR',
    amount: parseFloat(inv.subtotal || inv.amount || 0),
    // Tax now lives in additional_charges (Path B canonical). Sum charge amounts;
    // legacy `tax_amount` column was retired so we keep it as a final fallback only.
    tax: parseFloat(
      (Array.isArray(inv.additional_charges)
        ? inv.additional_charges.reduce((s: number, c: any) => s + (parseFloat(c?.amount) || 0), 0)
        : 0) || inv.tax_amount || inv.tax || 0
    ),
    total: parseFloat(inv.total_amount || inv.total || 0),
    items: inv.items || [],
    billingPeriod: inv.billing_period_start && inv.billing_period_end
      ? `${formatDate(inv.billing_period_start)} - ${formatDate(inv.billing_period_end)}`
      : '',
    planType: inv.category_display_name || inv.plan_type || 'Service',
    paymentMethod: inv.payment_method || '',
    transactionId: inv.transaction_id || '',
    receiptUrl: inv.receipt_url || '',
    hasPaymentInfo: !!inv.transaction_id || !!inv.receipt_url,
    type: inv.type || 'manual',
    payerType: inv.payer_type || 'restaurant',
    payerId: inv.payer_id?.toString() || '',
    invoiceCategory: inv.invoice_category || '',
    categoryDisplayName: inv.category_display_name || '',
    issuerType: inv.issuer_type || inv.issuerType || 'system_admin',
    issuerId: inv.issuer_id || inv.issuerId || null,
    issuerName: inv.issuer_name || inv.issuerName || '',
    restaurantId: inv.restaurant_id,
    restaurantName: inv.restaurant_name || '',
    issuerInfo: inv.issuerInfo || inv.issuer_info || null,
    issuerIsExternal: !!inv.issuer_is_external,
    // 월결제(정산서로만 냄) — 매장 화면과 같은 규칙 (2026-10-07 ⑩)
    parentSoaInvoiceId: inv.parent_soa_invoice_id ?? null,
    payViaSoa: !!inv.pay_via_soa,
    purchaseOrderId: inv.purchase_order_id ?? null,
    purchaseOrderNumber: inv.purchase_order_number ?? null,
    purchaseOrderTotal: inv.purchase_order_total != null ? parseFloat(inv.purchase_order_total) : null,
    purchaseOrderEntityType: inv.purchase_order_entity_type ?? null,
    purchaseOrderEntityId: inv.purchase_order_entity_id ?? null,
    purchaseOrderStatus: inv.purchase_order_status ?? null,
    purchaseOrderIsExternal: !!inv.purchase_order_is_external,
    payableAmount: inv.payable_amount != null ? parseFloat(inv.payable_amount) : null,
    payableBasis: inv.payable_basis ?? null,
    poOrderedAt: inv.po_ordered_at ?? null,
    poReceivedAt: inv.po_received_at ?? null,
    supplierInvoiceNumber: inv.supplier_invoice_number ?? null,
    supplierInvoiceDate: inv.supplier_invoice_date ?? null,
    supplierInvoiceTotal: inv.supplier_invoice_total != null ? parseFloat(inv.supplier_invoice_total) : null,
    invoiceReconciledAt: inv.invoice_reconciled_at ?? null,
    uploadedInvoiceUrl: inv.uploaded_invoice_url ?? null,
    uploadedInvoiceFilename: inv.uploaded_invoice_filename ?? null,
    reconcileInvoicedLines: Number(inv.reconcile_invoiced_lines || 0) || 0,
    isModified: !!inv.is_modified,
    modificationHistory: inv.modification_history || [],
    payerInfo: inv.payerInfo || inv.payer_info || null,
    discountType: inv.discount_type || inv.discountType || 'none',
    discountValue: parseFloat(inv.discount_value || inv.discountValue || 0),
    discountAmount: parseFloat(inv.discount_amount || inv.discountAmount || 0),
    discountReason: inv.discount_reason || inv.discountReason || null,
    subtotalBeforeDiscount: parseFloat(inv.subtotal || inv.subtotalBeforeDiscount || 0) || undefined,
    additionalCharges: inv.additional_charges || inv.additionalCharges || [],
    // 외부 공급업체 정산서에 붙인 «공급업체가 보낸 SOA» — 대조 칸이 읽는다 (매장 화면과 같은 칸)
    externalDocument: inv.external_document || null
  });

  // Fetch all invoices
  // 정산서에 묶인 청구서 — 매장 화면 soaChildrenOf 와 같은 규칙
  const soaChildrenOf = (soa: Invoice): Invoice[] =>
    allInvoices
      .filter((c) => c.parentSoaInvoiceId != null && String(c.parentSoaInvoiceId) === String(soa.id))
      .sort((a, b) => String(a.issueDate).localeCompare(String(b.issueDate)));

  const fetchAllInvoices = async () => {
    try {
      const token = getAuthToken();
      if (!token) return;

      const params = new URLSearchParams();
      if (selectedRestaurant) params.append('restaurant_id', selectedRestaurant);
      // 이 화면은 쪽 넘김이 없다 — 서버 기본 50건이면 정산서에 묶인 옛 청구서가 빠져 대조 표가 비므로 넉넉히 받는다 (2026-11-10)
      params.append('limit', '1000');

      const response = await fetch(`/api/owner/invoices?${params}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          const invoices = (data.data || []).map(transformInvoice);
          setAllInvoices(invoices);
          if (data.restaurants) {
            setRestaurants(data.restaurants);
          }
        }
      }
    } catch (error) {
      console.error('Error fetching all invoices:', error);
    }
  };

  // Fetch invoices to pay
  const fetchInvoicesToPay = async () => {
    try {
      const token = getAuthToken();
      if (!token) {
        setInvoicesToPay([]);
        return;
      }

      const params = new URLSearchParams();
      if (selectedRestaurant) params.append('restaurant_id', selectedRestaurant);

      const response = await fetch(`/api/owner/invoices/to-pay?${params}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const data = await response.json();
        if (data.success) {
          setInvoicesToPay((data.data || []).map(transformInvoice));
          // Reflect server-side restoreSubscription right away (suspended → active).
          refreshUser();
        }
      } else {
        setInvoicesToPay([]);
      }
    } catch (error) {
      console.error('Error fetching invoices to pay:', error);
      setInvoicesToPay([]);
    }
  };

  // Fetch payment methods based on invoice issuer
  const fetchPaymentMethods = async (currency: string, issuerType?: string, issuerId?: number | string) => {
    setLoadingPaymentMethods(true);
    try {
      let url = `/api/admin/payment-settings/available/${currency}`;
      if (issuerType === 'brand' && issuerId) {
        url = `/api/brands/${issuerId}/payment-settings/available/${currency}`;
      } else if (issuerType === 'foodcourt' && issuerId) {
        url = `/api/foodcourts/${issuerId}/payment-settings/available/${currency}`;
      }
      const token = getAuthToken();
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setAvailablePaymentMethods(data.methods || []);
        if (data.methods && data.methods.length > 0) {
          setPaymentData(prev => ({ ...prev, paymentMethod: data.methods[0].id }));
        }
      }
    } catch (error) {
      console.error('Error fetching payment methods:', error);
    } finally {
      setLoadingPaymentMethods(false);
    }
  };

  // Submit payment
  const handleSubmitPayment = async () => {
    if (!selectedInvoice) return;

    if (!paymentData.transactionId && !paymentData.receiptImage) {
      setPaymentSubmitError('Please provide either a Transaction ID or upload a Receipt Image');
      return;
    }

    setIsSubmittingPayment(true);
    setPaymentSubmitError('');

    try {
      const token = getAuthToken();
      const response = await fetch(`/api/invoices/${selectedInvoice.id}/submit-payment`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          payment_method: paymentData.paymentMethod,
          transaction_id: paymentData.transactionId,
          notes: paymentData.notes || null,
          receipt_url: paymentData.receiptImage || null
        })
      });

      if (response.ok) {
        setShowPaymentSubmitModal(false);
        setPaymentData({ paymentMethod: '', transactionId: '', receiptImage: '', notes: '' });
        await fetchAllInvoices();
        await fetchInvoicesToPay();
        window.dispatchEvent(new Event('refreshBadgeCounts'));
      } else {
        const errorData = await response.json();
        setPaymentSubmitError(errorData.error || errorData.message || 'Failed to submit payment');
      }
    } catch (error) {
      console.error('Error submitting payment:', error);
      setPaymentSubmitError('Network error. Please check your connection and try again.');
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  // Initial data fetch
  useEffect(() => {
    fetchAllInvoices();
    fetchInvoicesToPay();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRestaurant]);

  // Helper functions
  const formatDate = (dateStr: string) => {
    if (!dateStr) return '-';
    return formatDateTz(dateStr, null);
  };

  const isInvoiceOverdue = (invoice: Invoice): boolean => {
    if (invoice.status !== 'pending_payment') return false;
    // 마감일이 없는 청구서(외부 공급업체 — 결제조건을 합의한 적이 없다)는 **연체가 되지 않는다.**
    // `new Date(null|undefined)` 는 1970 / Invalid Date 라, 가드가 없으면 «연체» 로 오판한다.
    if (!invoice.dueDate) return false;
    const now = new Date();
    const dueDate = new Date(invoice.dueDate);
    return dueDate < now;
  };

  const getEffectiveStatus = (invoice: Invoice): 'draft' | 'pending_payment' | 'payment_submitted' | 'paid' | 'overdue' | 'cancelled' | 'active' | 'inactive' | '' => {
    if (isInvoiceOverdue(invoice)) return 'overdue';
    return invoice.status;
  };

  const getStatusDisplay = (status: string) => {
    const statusMap: { [key: string]: string } = {
      'draft': 'Draft',
      'pending_payment': 'Pending',
      'payment_submitted': 'Confirming',
      'paid': 'Paid',
      'overdue': 'Overdue',
      'cancelled': 'Cancelled'
    };
    return statusMap[status] || status;
  };

  // Filter invoices based on search and date
  const filterInvoices = (invoices: Invoice[]) => {
    return invoices.filter(invoice => {
      const searchLower = searchTerm.toLowerCase();
      const matchesSearch = !searchTerm ||
        invoice.invoiceNumber?.toLowerCase().includes(searchLower) ||
        invoice.issuerName?.toLowerCase().includes(searchLower) ||
        invoice.restaurantName?.toLowerCase().includes(searchLower) ||
        invoice.status?.toLowerCase().includes(searchLower) ||
        invoice.categoryDisplayName?.toLowerCase().includes(searchLower);

      const invoiceDate = new Date(invoice.issueDate);
      const startDate = new Date(dateRange.start);
      const endDate = new Date(dateRange.end);
      endDate.setHours(23, 59, 59, 999);
      const matchesDate = invoiceDate >= startDate && invoiceDate <= endDate;

      return matchesSearch && matchesDate;
    });
  };

  const filteredAllInvoices = filterInvoices(allInvoices);
  const filteredInvoicesToPay = filterInvoices(invoicesToPay);

  const pgAll = usePagination(filteredAllInvoices, 20);
  const pgToPay = usePagination(filteredInvoicesToPay, 20);

  // Calculate stats
  const stats = {
    total: allInvoices.length,
    pending: allInvoices.filter(i => i.status === 'pending_payment' || i.status === 'overdue').length,
    confirming: allInvoices.filter(i => i.status === 'payment_submitted').length,
    paid: allInvoices.filter(i => i.status === 'paid').length,
    totalAmount: allInvoices.reduce((sum, i) => sum + (i.total || 0), 0),
    pendingAmount: allInvoices.filter(i => i.status === 'pending_payment' || i.status === 'overdue').reduce((sum, i) => sum + (i.total || 0), 0)
  };

  // Handlers
  const handleViewInvoice = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setShowViewModal(true);
  };
  // 발주 상세 «청구서 보기» 링크(?invoice=) — 그 청구서 상세 창을 바로 연다 (2026-10-09 Fable C-2 ②)
  useInvoiceDeepLink([invoicesToPay, allInvoices], handleViewInvoice);

  const handleConfirmFreeInvoice = async (invoice: Invoice) => {
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/invoices/${invoice.id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          status: 'paid',
          paid_amount: 0,
          payment_notes: 'Free invoice - confirmed by recipient'
        })
      });
      // 2026-12-19 (Irene «컨펌버튼이 안돼» · 운영 1006 은 paid 로 저장돼 있었다) — 저장은 됐는데
      //   «All» 목록만 다시 읽어서 이 버튼이 있는 «Invoices to Pay» 목록에 그대로 남아 «안 눌린다» 로 보였다.
      //   브랜드·푸드코트 화면(2026-09-28 F5)과 같게: 두 목록 + 사이드바 숫자를 다시 읽고, 실패는 그대로 보여 준다.
      if (response.ok) {
        await Promise.all([fetchInvoicesToPay(), fetchAllInvoices()]);
        window.dispatchEvent(new Event('refreshBadgeCounts'));
        return;
      }
      const body = await response.json().catch(() => null);
      setAlertDlg({
        title: t('common:error.title', 'Error') as string,
        message: body?.error?.message || body?.message
          || (t('invoices.confirmFreeFailed', 'Could not confirm this invoice. Please try again or contact support.') as string),
      });
    } catch (error) {
      console.error('Failed to confirm free invoice:', error);
      setAlertDlg({
        title: t('common:error.title', 'Error') as string,
        message: (error as Error)?.message || (t('invoices.confirmFreeFailed', 'Could not confirm this invoice. Please try again or contact support.') as string),
      });
    }
  };

  const handlePayInvoice = async (invoice: Invoice) => {
    if (!canPayInvoiceHere(playApp, invoice)) return;
    setSelectedInvoice(invoice);
    setPaymentSubmitError('');
    setPaymentData({ paymentMethod: '', transactionId: '', receiptImage: '', notes: '' });
    await fetchPaymentMethods(invoice.currency || 'MYR', invoice.issuerType, invoice.issuerId);
    setShowPaymentSubmitModal(true);
  };


  // Generate Invoice HTML for PDF/Print
  const generateInvoiceHTML = (invoice: Invoice) => {
    const issuerInfo = invoice.issuerInfo;
    const payerCompany = invoice.payerInfo;

    const getStatusClass = (status: string) => {
      switch (status) {
        case 'paid': return 'status-paid';
        case 'pending_payment': return 'status-pending';
        case 'payment_submitted': return 'status-submitted';
        case 'overdue': return 'status-overdue';
        case 'cancelled': return 'status-cancelled';
        case 'draft': return 'status-draft';
        default: return 'status-pending';
      }
    };

    const getStatusText = (status: string) => {
      switch (status) {
        case 'paid': return 'PAID';
        case 'pending_payment': return 'PENDING PAYMENT';
        case 'payment_submitted': return 'PAYMENT SUBMITTED';
        case 'overdue': return 'OVERDUE';
        case 'cancelled': return 'CANCELLED';
        case 'draft': return 'DRAFT';
        default: return 'PENDING';
      }
    };

    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>Invoice ${invoice.invoiceNumber}</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; line-height: 1.5; color: #333; background: #fff; }
        .invoice-container { max-width: 800px; margin: 0 auto; padding: 40px; }
        .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 30px; padding-bottom: 24px; border-bottom: 2px solid #C7CED6; }
        .logo-section { flex: 1; max-width: 400px; }
        .company-logo { max-height: 60px; margin-bottom: 10px; }
        .company-name { font-size: 20px; font-weight: 700; color: #0A2540; margin-bottom: 8px; }
        .company-details { font-size: 13px; color: #4B5563; line-height: 1.6; }
        .invoice-title { text-align: right; }
        .invoice-label { font-size: 24px; font-weight: 700; color: #635BFF; margin-bottom: 8px; }
        .invoice-number { font-size: 16px; font-weight: 600; color: #0A2540; margin-bottom: 8px; }
        .invoice-status { display: inline-block; padding: 4px 12px; border-radius: 20px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.5px; }
        .status-paid { background: #ECFDF5; color: #059669; }
        .status-pending { background: #FEF3C7; color: #D97706; }
        .status-submitted { background: #DBEAFE; color: #1E40AF; }
        .status-overdue { background: #FEE2E2; color: #DC2626; }
        .status-cancelled { background: #FEF2F2; color: #DC2626; }
        .status-draft { background: #F1F4F8; color: #4B5563; }

        .billing-info { display: flex; justify-content: space-between; margin-bottom: 24px; }
        .bill-to-section { flex: 1; }
        .section-label { font-size: 12px; font-weight: 600; color: #4B5563; margin-bottom: 8px; text-transform: uppercase; letter-spacing: 0.5px; }
        .customer-name { font-size: 15px; font-weight: 600; color: #0A2540; }
        .customer-details { font-size: 13px; color: #4B5563; margin-top: 4px; }

        .dates-section { text-align: right; }
        .date-row { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 6px; font-size: 13px; }
        .date-label { color: #4B5563; }
        .date-value { color: #0A2540; font-weight: 500; min-width: 140px; }

        .items-section { margin-bottom: 24px; }
        .items-table { width: 100%; border-collapse: collapse; }
        .items-table th { text-align: left; padding: 12px 8px; font-size: 12px; font-weight: 600; color: #4B5563; text-transform: uppercase; border-bottom: 2px solid #C7CED6; }
        .items-table th.text-center { text-align: center; }
        .items-table th.text-right { text-align: right; }
        .items-table td { padding: 12px 8px; font-size: 14px; color: #1F2937; border-bottom: 1px solid #F1F4F8; }
        .items-table td.text-center { text-align: center; }
        .items-table td.text-right { text-align: right; white-space: nowrap; }
        .items-table th.text-right { white-space: nowrap; }

        .summary-section { display: flex; justify-content: flex-end; margin-bottom: 24px; }
        .summary-box { width: 280px; }
        .summary-row { display: flex; justify-content: space-between; padding: 8px 12px; font-size: 14px; white-space: nowrap; }
        .summary-row.subtotal { color: #4B5563; }
        .summary-row.tax { color: #4B5563; }
        .summary-row.total { background: #F1F4F8; border-radius: 6px; font-weight: 700; font-size: 16px; color: #0A2540; margin-top: 8px; }

        .bank-section { background: #F1F4F8; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
        .bank-title { font-size: 12px; font-weight: 600; color: #4B5563; margin-bottom: 8px; text-transform: uppercase; }
        .bank-details { font-size: 13px; color: #1F2937; line-height: 1.6; }

        .registration-info { font-size: 12px; color: #6B7280; text-align: center; margin-top: 16px; }

        .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #C7CED6; text-align: center; }
        .footer-text { font-size: 12px; color: #4B5563; margin-bottom: 4px; }

        ${INVOICE_PRINT_CSS}
    </style>
</head>
<body>
    <div class="invoice-container">
        <div class="header">
            <div class="logo-section">
                ${issuerInfo?.logoUrl ? `<img src="${issuerInfo.logoUrl}" alt="Company Logo" class="company-logo">` : ''}
                <div class="company-name" style="${issuerInfo?.logoUrl ? 'font-size: 14px;' : ''}">${issuerInfo?.name || invoice.issuerName || 'Issuer'}</div>
                <div class="company-details">
                    ${formatAddressHtml({
                      address: issuerInfo?.address,
                      city: issuerInfo?.city,
                      state: issuerInfo?.state,
                      postal_code: issuerInfo?.postalCode,
                      country: issuerInfo?.country
                    }, (i18n.language as AppLocale) || 'en')}
                    ${issuerInfo?.phone ? `Tel: ${issuerInfo.phone}<br>` : ''}
                    ${issuerInfo?.email ? `Email: ${issuerInfo.email}` : ''}
                </div>
            </div>
            <div class="invoice-title">
                <div class="invoice-label">${t('owner:ownerInvoicesPage.invoice')}</div>
                <div class="invoice-number">${invoice.invoiceNumber}</div>
                <span class="invoice-status ${getStatusClass(invoice.status)}">${getStatusText(invoice.status)}</span>
            </div>
        </div>

        <div class="billing-info">
            <div class="bill-to-section">
                <div class="section-label">${t('owner:ownerInvoicesPage.billTo')}</div>
                <div class="customer-name">${payerCompany?.name || invoice.restaurantName || 'Restaurant'}</div>
                ${(() => {
                  const html = formatAddressHtml({
                    address: payerCompany?.address,
                    city: payerCompany?.city,
                    state: payerCompany?.state,
                    postal_code: payerCompany?.postalCode,
                    country: payerCompany?.country
                  }, (i18n.language as AppLocale) || 'en');
                  return html ? `<div class="customer-details">${html.replace(/<br>$/, '')}</div>` : '';
                })()}
                ${payerCompany?.email ? `<div class="customer-details">${payerCompany.email}</div>` : ''}
            </div>
            <div class="dates-section">
                <div class="date-row">
                    <span class="date-label">Billing Period:</span>
                    <span class="date-value">${invoice.billingPeriod || '-'}</span>
                </div>
                <div class="date-row">
                    <span class="date-label">Issue Date:</span>
                    <span class="date-value">${formatDate(invoice.issueDate)}</span>
                </div>
                <div class="date-row">
                    <span class="date-label">Due Date:</span>
                    <span class="date-value">${formatDate(invoice.dueDate)}</span>
                </div>
                ${invoice.paidDate ? `
                <div class="date-row">
                    <span class="date-label">Paid Date:</span>
                    <span class="date-value">${formatDate(invoice.paidDate)}</span>
                </div>
                ` : ''}
            </div>
        </div>

        <div class="items-section">
            <div class="section-label">${t('owner:ownerInvoicesPage.items')}</div>
            <table class="items-table">
                <thead>
                    <tr>
                        <th>${t('owner:ownerInvoicesPage.description')}</th>
                        <th class="text-center">${t('owner:ownerInvoicesPage.qty')}</th>
                        <th class="text-right">${t('owner:ownerInvoicesPage.unitPrice')}</th>
                        <th class="text-right">${t('owner:ownerInvoicesPage.amount')}</th>
                    </tr>
                </thead>
                <tbody>
                    ${invoice.items && invoice.items.length > 0 ? invoice.items.map(item => { const c = invoiceLineCells(item, (n) => formatCurrency(n, invoice.currency || 'MYR')); return `
                    <tr>
                        <td style="${c.detail ? DETAIL_CELL_CSS : DESC_CELL_CSS}">${c.description}</td>
                        <td class="text-center">${c.qty}</td>
                        <td class="text-right">${c.unitPrice}</td>
                        <td class="text-right">${c.amount}</td>
                    </tr>
                    `; }).join('') : `
                    <tr>
                        <td>${invoice.categoryDisplayName || invoice.planType || 'Service'}</td>
                        <td class="text-center">1</td>
                        <td class="text-right">${formatCurrency(invoice.amount, invoice.currency || 'MYR')}</td>
                        <td class="text-right">${formatCurrency(invoice.amount, invoice.currency || 'MYR')}</td>
                    </tr>
                    `}
                </tbody>
            </table>
        </div>

        <div class="summary-section">
            <div class="summary-box">
                <div class="summary-row subtotal">
                    <span>Subtotal:</span>
                    <span>${formatCurrency(invoice.amount, invoice.currency || 'MYR')}</span>
                </div>
                ${invoice.discountType && invoice.discountType !== 'none' && invoice.discountAmount > 0 ? `
                <div class="summary-row tax" style="color: #15803D;">
                    <span>Discount${invoice.discountType === 'percentage' ? ` (${invoice.discountValue}%)` : ''}:</span>
                    <span>-${formatCurrency(invoice.discountAmount, invoice.currency || 'MYR')}</span>
                </div>
                ${invoice.discountReason ? `<div style="font-size: 11px; color: #4B5563; padding: 0 12px 6px; text-align: right;">${invoice.discountReason}</div>` : ''}
                ` : ''}
                ${(invoice.additionalCharges || []).map(charge => `
                <div class="summary-row tax">
                    <span>${charge.name} (${charge.rate}%):</span>
                    <span>${formatCurrency(charge.amount, invoice.currency || 'MYR')}</span>
                </div>
                `).join('')}
                <div class="summary-row total">
                    <span>Total:</span>
                    <span>${formatCurrency(invoice.total, invoice.currency || 'MYR')}</span>
                </div>
            </div>
        </div>

        ${issuerInfo?.bankName ? `
        <div class="bank-section">
            <div class="bank-title">${t('owner:ownerInvoicesPage.paymentDetails')}</div>
            <div class="bank-details">
                <strong>Bank:</strong> ${issuerInfo.bankName}<br>
                <strong>Account Name:</strong> ${issuerInfo.bankAccountName || '-'}<br>
                <strong>Account Number:</strong> ${issuerInfo.bankAccount || '-'}
                ${issuerInfo.swiftCode ? `<br><strong>SWIFT Code:</strong> ${issuerInfo.swiftCode}` : ''}
            </div>
        </div>
        ` : ''}

        ${(issuerInfo?.taxId || issuerInfo?.businessRegistration) ? `
        <div class="registration-info">
            ${issuerInfo.businessRegistration ? `Reg No: ${issuerInfo.businessRegistration}` : ''}
            ${issuerInfo.businessRegistration && issuerInfo.taxId ? ' | ' : ''}
            ${issuerInfo.taxId ? `Tax No: ${issuerInfo.taxId}` : ''}
        </div>
        ` : ''}

        <div class="footer">
            <div class="footer-text">${t('owner:ownerInvoicesPage.thankYouForYourBusiness')}</div>
            <div class="footer-text">${t('owner:ownerInvoicesPage.thisIsAComputergeneratedInvoiceAndDoesNotRequireASignature')}</div>
        </div>
    </div>
</body>
</html>`;
  };

  // Generate PDF
  const generateInvoicePDF = async (invoice: Invoice) => {
    try {
      const invoiceHTML = generateInvoiceHTML(invoice);

      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.left = '-10000px';
      iframe.style.top = '-10000px';
      iframe.style.width = '800px';
      iframe.style.height = '1200px';
      iframe.style.visibility = 'hidden';
      iframe.style.pointerEvents = 'none';
      document.body.appendChild(iframe);

      const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!iframeDoc) {
        document.body.removeChild(iframe);
        throw new Error('Could not access iframe document');
      }
      iframeDoc.open();
      iframeDoc.write(invoiceHTML);
      iframeDoc.close();

      try {
        await renderIframeToPdf(iframe, `Invoice-${invoice.invoiceNumber}.pdf`);
      } finally {
        document.body.removeChild(iframe);
      }
    } catch (error) {
      console.error('Error generating PDF:', error);
    }
  };

  // Print invoice via hidden iframe — popup-blocker proof.
  const handlePrintInvoice = (invoice: Invoice) => {
    printHTMLContent(generateInvoiceHTML(invoice), `Invoice ${invoice.invoiceNumber}`);
  };

  // Render table
  const renderInvoiceTable = (invoices: Invoice[], showPayButton: boolean = false) => (
    <DataTableContainer>
      <DataTable data-card-upto="1280">
        <DataTableHead>
          <tr>
            <DataTableHeaderCell align="left">{t('owner:ownerInvoicesPage.invoice')}</DataTableHeaderCell>
            <DataTableHeaderCell align="left">{t('owner:ownerInvoicesPage.restaurant')}</DataTableHeaderCell>
            <DataTableHeaderCell align="left">{t('owner:ownerInvoicesPage.issuer')}</DataTableHeaderCell>
            <DataTableHeaderCell align="center">{t('owner:ownerInvoicesPage.period')}</DataTableHeaderCell>
            <DataTableHeaderCell align="center">{t('owner:ownerInvoicesPage.issued')}</DataTableHeaderCell>
            <DataTableHeaderCell align="center">{t('owner:ownerInvoicesPage.due')}</DataTableHeaderCell>
            <DataTableHeaderCell align="center">{t('owner:ownerInvoicesPage.status')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('owner:ownerInvoicesPage.amount')}</DataTableHeaderCell>
            <DataTableHeaderCell align="right">{t('owner:ownerInvoicesPage.total')}</DataTableHeaderCell>
            <DataTableHeaderCell style={INVOICE_ACTIONS_COL} align="left">{t('owner:ownerInvoicesPage.actions')}</DataTableHeaderCell>
          </tr>
        </DataTableHead>
        <tbody>
          {invoices.length > 0 ? (
            invoices.map(invoice => (
              <DataTableRow key={invoice.id}>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.invoice')} align="left">
                  <InvoiceInfo>
                    <InvoiceNumber>
                      {invoice.invoiceNumber}
                      {invoice.type === 'automatic' && <AutoBadge style={{ marginLeft: '6px' }}>{t('owner:ownerInvoicesPage.auto')}</AutoBadge>}
                    </InvoiceNumber>
                    <CompanyName>{invoice.categoryDisplayName || invoice.planType || 'Service'}</CompanyName>
                    {/* 매장이 올린 공급업체 인보이스 — 매장 청구서 화면과 같은 링크 (2026-10-07 Irene «실제 인보이스» 오너에서도) */}
                    {invoice.uploadedInvoiceUrl && (
                      <CompanyName>
                        <a href={invoice.uploadedInvoiceUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#635BFF', fontWeight: 600 }}>
                          {t('settings:invoicesPage.viewUploadedInvoice', '올린 인보이스 보기')}
                        </a>
                      </CompanyName>
                    )}
                  </InvoiceInfo>
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.restaurant')} align="left">
                  <span style={{ fontSize: '13px', fontWeight: 500, color: '#0A2540' }}>
                    {invoice.restaurantName || '-'}
                  </span>
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.issuer')} align="left">
                  <InvoiceInfo>
                    <InvoiceNumber>
                      {invoice.issuerName || (invoice.issuerType === 'system_admin' ? 'System Admin' : invoice.issuerType === 'brand' ? 'Brand' : 'Foodcourt')}
                    </InvoiceNumber>
                  </InvoiceInfo>
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.period')} align="center" style={{ fontSize: '12px' }}>
                  {/* 구입 청구서는 «기간» 대신 발주일 / 수령일 (§8-3 C-4 · §8-5 E-2) */}
                  {invoice.invoiceCategory === 'trade' && invoice.purchaseOrderId ? (
                    <TradeInvoiceDates variant="cell" orderedAt={invoice.poOrderedAt} receivedAt={invoice.poReceivedAt} formatDate={formatDate} />
                  ) : (invoice.billingPeriod || '-')}
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.issued')} align="center" style={{ fontSize: '13px' }}>
                  {formatDate(invoice.issueDate)}
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.due')} align="center" style={{ fontSize: '13px' }}>
                  {formatDate(invoice.dueDate)}
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.status')} align="center">
                  <StatusBadge status={getEffectiveStatus(invoice)}>
                    {getStatusDisplay(getEffectiveStatus(invoice))}
                  </StatusBadge>
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.amount')} align="right">
                  <DataTableAmount>{formatCurrency(invoice.amount, invoice.currency || 'MYR')}</DataTableAmount>
                </DataTableCell>
                <DataTableCell data-label={t('owner:ownerInvoicesPage.total')} align="right">
                  <DataTableAmount highlight>{Number(invoice.total) === 0 ? <span style={{ color: '#10B981', fontWeight: 600 }}>{t('owner:ownerInvoicesPage.free')}</span> : formatCurrency(invoice.total, invoice.currency || 'MYR')}</DataTableAmount>
                </DataTableCell>
                <DataTableCell data-label="" mobileFullWidth>
                  <InvoiceActionButtons>
                    <LocalActionButton variant="primary" onClick={() => handleViewInvoice(invoice)}>
                      View
                    </LocalActionButton>

                    {showPayButton && canPayInvoiceHere(playApp, invoice) && !invoice.parentSoaInvoiceId && !invoice.payViaSoa && (invoice.status === 'sent' || invoice.status === 'pending_payment' || invoice.status === 'overdue') && Number(invoice.total) > 0 && (
                      // 외부 공급업체 청구서는 발주 결제 모달로 (2026-09-11 §8-5 E-2) — 게이트웨이 결제는 외부 발행자에게 닿지 않는다
                      invoice.issuerIsExternal ? (
                        <ExternalInvoicePayAction
                          invoice={invoice}
                          onPaid={() => { fetchInvoicesToPay(); fetchAllInvoices(); }}
                          renderTrigger={(open) => (
                            <LocalActionButton variant="success" onClick={open}>
                              {t('settings:invoicesPage.markPaid', 'Mark paid')}
                            </LocalActionButton>
                          )}
                        />
                      ) : (
                        <LocalActionButton variant="success" onClick={() => handlePayInvoice(invoice)}>
                          Pay
                        </LocalActionButton>
                      )
                    )}

                    {/* 정산서로만 내는 청구서 — 개별 버튼 대신 한 줄 (매장 화면과 같은 규칙, 2026-10-07 ⑩) */}
                    {showPayButton && (invoice.parentSoaInvoiceId || invoice.payViaSoa) && invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                      <span style={{ fontSize: 11, color: '#6B7280', alignSelf: 'center' }}>
                        {t('settings:invoicesPage.payViaSoa', 'Pay via SOA')}
                      </span>
                    )}

                    {showPayButton && (invoice.status === 'sent' || invoice.status === 'pending_payment' || invoice.status === 'overdue') && Number(invoice.total) === 0 && (
                      <LocalActionButton variant="success" onClick={() => handleConfirmFreeInvoice(invoice)}>
                        Confirm
                      </LocalActionButton>
                    )}

                    <LocalActionButton onClick={() => generateInvoicePDF(invoice)} title="Download PDF">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                        <polyline points="7,10 12,15 17,10"/>
                        <line x1="12" y1="15" x2="12" y2="3"/>
                      </svg>
                    </LocalActionButton>

                    {/* 매장이 올린 공급업체 인보이스 원본 — 우리 청구서 PDF 와 따로 내려받기 (2026-10-19 Irene «우리 내역 말고») */}
                    {invoice.uploadedInvoiceUrl && (
                      <LocalActionButton
                        as="a"
                        href={invoice.uploadedInvoiceUrl}
                        download={invoice.uploadedInvoiceFilename || ''}
                        title={t('settings:invoicesPage.downloadUploadedInvoice', 'Download uploaded invoice')}
                        aria-label={t('settings:invoicesPage.downloadUploadedInvoice', 'Download uploaded invoice')}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                          <polyline points="14,2 14,8 20,8"/>
                          <line x1="12" y1="11" x2="12" y2="18"/>
                          <polyline points="9,15 12,18 15,15"/>
                        </svg>
                      </LocalActionButton>
                    )}

                    <LocalActionButton onClick={() => handlePrintInvoice(invoice)} title="Print Invoice">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6,9 6,2 18,2 18,9"/>
                        <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
                        <rect x="6" y="14" width="12" height="8"/>
                      </svg>
                    </LocalActionButton>
                  </InvoiceActionButtons>
                </DataTableCell>
              </DataTableRow>
            ))
          ) : (
            <DataTableRow>
              <DataTableCell colSpan={10}>
                <DataTableEmpty>{t('owner:ownerInvoicesPage.noInvoicesFound')}</DataTableEmpty>
              </DataTableCell>
            </DataTableRow>
          )}
        </tbody>
      </DataTable>
    </DataTableContainer>
  );
  return (
    <>
      <Container>
        <Header>
          <Title>{t('owner:ownerInvoicesPage.invoices')}</Title>
        </Header>

        <Content>
          <SuspendedBanner />
          {/* Stats */}
          <StatsGrid>
            <StatCard>
              <StatValue>{stats.total}</StatValue>
              <StatLabel>{t('owner:ownerInvoicesPage.totalInvoices')}</StatLabel>
            </StatCard>
            <StatCard color="#F59E0B">
              <StatValue>{stats.pending}</StatValue>
              <StatLabel>{t('owner:ownerInvoicesPage.toPay')}</StatLabel>
              <StatDescription>{formatCurrency(stats.pendingAmount, 'MYR')}</StatDescription>
            </StatCard>
            <StatCard color="#3B82F6">
              <StatValue>{stats.confirming}</StatValue>
              <StatLabel>{t('owner:ownerInvoicesPage.confirming')}</StatLabel>
            </StatCard>
            <StatCard color="#10B981">
              <StatValue>{stats.paid}</StatValue>
              <StatLabel>{t('owner:ownerInvoicesPage.paid')}</StatLabel>
            </StatCard>
          </StatsGrid>

          {/* Tabs */}
          <Tabs>
            <CommonTab active={activeTab === 'all'} onClick={() => handleTabChange('all')}>
              All Invoices<TabBadge count={allInvoices.length} />
            </CommonTab>
            <CommonTab active={activeTab === 'to_pay'} onClick={() => handleTabChange('to_pay')}>
              Invoices to Pay<TabBadge count={invoicesToPay.filter(i => i.status === 'pending_payment' || i.status === 'overdue' || i.status === 'payment_submitted').length} variant="warning" />
            </CommonTab>
          </Tabs>

          {/* Filters */}
          <DatePeriodFilter
            activePeriod={activePeriod}
            dateRange={dateRange}
            isCustomDateRange={isCustomDateRange}
            onPeriodChange={handlePeriodChange}
            onCalendarRangeSelect={handleCalendarRangeSelect}
          >
            <RestaurantFilter
              value={selectedRestaurant}
              onChange={(e) => setSelectedRestaurant(e.target.value)}
            >
              <option value="">{t('owner:ownerInvoicesPage.allRestaurants')}</option>
              {restaurants.map(r => (
                <option key={r.id} value={r.id}>{getRestaurantDisplayName(r)}</option>
              ))}
            </RestaurantFilter>

            <SearchInput
              placeholder={t('owner:ui.ownerInvoices.searchPh')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </DatePeriodFilter>

          {/* Invoice Table */}
          {activeTab === 'all' && (
            <>
              {renderInvoiceTable(pgAll.pageItems, true)}
              <Pagination page={pgAll.page} totalPages={pgAll.totalPages} total={pgAll.total} pageSize={pgAll.pageSize} onChange={pgAll.setPage} label="invoices" />
            </>
          )}
          {activeTab === 'to_pay' && (
            <>
              {renderInvoiceTable(pgToPay.pageItems, true)}
              <Pagination page={pgToPay.page} totalPages={pgToPay.totalPages} total={pgToPay.total} pageSize={pgToPay.pageSize} onChange={pgToPay.setPage} label="invoices" />
            </>
          )}
        </Content>

        {/* View Invoice Modal */}
        {showViewModal && selectedInvoice && (() => {
          const issuerInfo = selectedInvoice.issuerInfo;
          const payerCompany = selectedInvoice.payerInfo;

          return (
          <CommonModal isOpen={true} onClose={() => setShowViewModal(false)} title="Invoice Details" size="large" footer={<>{canPayInvoiceHere(playApp, selectedInvoice) && !selectedInvoice.parentSoaInvoiceId && !selectedInvoice.payViaSoa && (selectedInvoice.status === 'sent' || selectedInvoice.status === 'pending_payment' || selectedInvoice.status === 'overdue') && Number(selectedInvoice.total) > 0 && ( selectedInvoice.issuerIsExternal ? ( <ExternalInvoicePayAction invoice={selectedInvoice} onPaid={() => { setShowViewModal(false); fetchInvoicesToPay(); fetchAllInvoices(); }} renderTrigger={(open) => ( <Button variant="success" onClick={open}> {t('settings:invoicesPage.markPaidLong', 'Mark as paid')} </Button> )} /> ) : ( <Button variant="success" onClick={() => { setShowViewModal(false); handlePayInvoice(selectedInvoice); }}> Pay Now </Button> ) )}{(selectedInvoice.status === 'sent' || selectedInvoice.status === 'pending_payment' || selectedInvoice.status === 'overdue') && Number(selectedInvoice.total) === 0 && ( <Button variant="success" onClick={() => { setShowViewModal(false); handleConfirmFreeInvoice(selectedInvoice); }}> Confirm </Button> )}{/* 공급업체 인보이스 네 가지 일 (2026-10-09 Fable 판정 A-1·A-6 · §3-1 Irene «권고대로» — 오너도 가격 대조) — 매장 창과 같은 조각 */}<TradeInvoiceActions invoice={selectedInvoice} onChanged={() => { setShowViewModal(false); fetchInvoicesToPay(); fetchAllInvoices(); }} /> <Button onClick={() => generateInvoicePDF(selectedInvoice)}> Download PDF </Button><Button onClick={() => handlePrintInvoice(selectedInvoice)}> Print </Button><Button variant="secondary" onClick={() => setShowViewModal(false)}> Close </Button></>}>
                {/* Invoice Header with Issuer Info */}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px', paddingBottom: '24px', borderBottom: '2px solid #C7CED6' }}>
                  <div style={{ flex: '0 0 55%' }}>
                    {issuerInfo?.logoUrl && (
                      <img src={issuerInfo.logoUrl} alt="Company Logo" style={{ maxHeight: '60px', marginBottom: '8px' }} />
                    )}
                    <div style={{ fontSize: issuerInfo?.logoUrl ? '16px' : '20px', fontWeight: '700', color: '#0A2540', marginBottom: '8px' }}>
                      {issuerInfo?.name || selectedInvoice.issuerName || 'Issuer'}
                    </div>
                    <div style={{ fontSize: '13px', color: '#4B5563', lineHeight: '1.6' }}>
                      {issuerInfo?.address && <div>{issuerInfo.address}</div>}
                      {(issuerInfo?.city || issuerInfo?.state || issuerInfo?.postalCode) && (
                        <div>{[issuerInfo?.city, issuerInfo?.state, issuerInfo?.postalCode].filter(Boolean).join(', ')}</div>
                      )}
                      {issuerInfo?.country && <div>{issuerInfo.country}</div>}
                      {issuerInfo?.phone && <div>Tel: {issuerInfo.phone}</div>}
                      {issuerInfo?.email && <div>Email: {issuerInfo.email}</div>}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '24px', fontWeight: '700', color: '#635BFF', marginBottom: '8px' }}>{t('owner:ownerInvoicesPage.invoice')}</div>
                    <div style={{ fontSize: '16px', fontWeight: '600', color: '#0A2540' }}>{selectedInvoice.invoiceNumber}</div>
                    <StatusBadge status={selectedInvoice.status} style={{ marginTop: '8px' }}>
                      {getStatusDisplay(selectedInvoice.status)}
                    </StatusBadge>
                  </div>
                </div>

                {/* Bill To + Dates Section */}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '24px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('owner:ownerInvoicesPage.billTo')}</div>
                    <div style={{ fontSize: '15px', fontWeight: '600', color: '#0A2540' }}>{payerCompany?.name || selectedInvoice.restaurantName || 'Restaurant'}</div>
                    {payerCompany?.address && (
                      <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '4px' }}>{payerCompany.address}</div>
                    )}
                    {(payerCompany?.city || payerCompany?.state || payerCompany?.postalCode) && (
                      <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '2px' }}>
                        {[payerCompany?.city, payerCompany?.state, payerCompany?.postalCode].filter(Boolean).join(', ')}
                      </div>
                    )}
                    {payerCompany?.country && (
                      <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '2px' }}>{payerCompany.country}</div>
                    )}
                    {payerCompany?.email && (
                      <div style={{ fontSize: '13px', color: '#4B5563', marginTop: '2px' }}>{payerCompany.email}</div>
                    )}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {selectedInvoice.invoiceCategory === 'trade' && selectedInvoice.purchaseOrderId ? (
                      <TradeInvoiceDates
                        variant="detail"
                        orderedAt={selectedInvoice.poOrderedAt}
                        receivedAt={selectedInvoice.poReceivedAt}
                        supplierInvoiceNumber={selectedInvoice.supplierInvoiceNumber}
                        supplierInvoiceDate={selectedInvoice.supplierInvoiceDate}
                        reconciledAt={selectedInvoice.invoiceReconciledAt}
                        formatDate={formatDate}
                      />
                    ) : (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                        <span style={{ color: '#4B5563' }}>Billing Period:</span>
                        <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{selectedInvoice.billingPeriod || '-'}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                      <span style={{ color: '#4B5563' }}>Issue Date:</span>
                      <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(selectedInvoice.issueDate)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                      <span style={{ color: '#4B5563' }}>Due Date:</span>
                      <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(selectedInvoice.dueDate)}</span>
                    </div>
                    {selectedInvoice.paidDate && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginBottom: '6px', fontSize: '13px' }}>
                        <span style={{ color: '#4B5563' }}>Paid Date:</span>
                        <span style={{ color: '#0A2540', fontWeight: '500', minWidth: '140px' }}>{formatDate(selectedInvoice.paidDate)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Restaurant Info for Owner */}
                {selectedInvoice.restaurantName && (
                  <div style={{ padding: '12px 16px', background: '#F0F0FF', borderRadius: '8px', marginBottom: '24px', fontSize: '13px', color: '#635BFF' }}>
                    <strong>Restaurant:</strong> {selectedInvoice.restaurantName}
                  </div>
                )}

                {/* 외부 공급업체 정산서 — 묶인 청구서 표(줄마다 총액 수정) + 공급업체 SOA 대조·최종 금액 확정.
                    매장 창과 같은 조각 (2026-11-10 Irene «레스토랑관리자가 하는 비교 인보이스처럼 오너도 … 최종결제금액 수정도 오너는 해야 해») */}
                {selectedInvoice.invoiceCategory === 'soa' && selectedInvoice.issuerIsExternal ? (
                  <ExternalSoaReconcilePanel
                    soa={selectedInvoice}
                    children={soaChildrenOf(selectedInvoice)}
                    onChanged={() => { setShowViewModal(false); fetchInvoicesToPay(); fetchAllInvoices(); }}
                  />
                ) : (
                /* Items Table */
                <div style={{ marginBottom: '24px' }}>
                  <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '12px', textTransform: 'uppercase' }}>{t('owner:ownerInvoicesPage.items')}</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid #C7CED6' }}>
                        <th style={{ textAlign: 'left', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('owner:ownerInvoicesPage.description')}</th>
                        <th style={{ textAlign: 'center', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('owner:ownerInvoicesPage.qty')}</th>
                        <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('owner:ownerInvoicesPage.unitPrice')}</th>
                        <th style={{ textAlign: 'right', padding: '12px 8px', fontSize: '12px', fontWeight: '600', color: '#4B5563' }}>{t('owner:ownerInvoicesPage.amount')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedInvoice.items && selectedInvoice.items.length > 0 ? (
                        selectedInvoice.items.map((item, index) => {
                          // 세부 줄(내용만)은 «- 내용» · 단가/금액 빈칸 — 규칙 utils/invoiceLines (2026-11-28)
                          const c = invoiceLineCells(item, (n) => formatCurrency(n, selectedInvoice.currency || 'MYR'));
                          const pad = c.detail ? DETAIL_ROW_PADDING : '12px 8px';
                          return (
                            <tr key={index} style={{ borderBottom: '1px solid #F1F4F8' }}>
                              <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', ...(c.detail ? DETAIL_CELL_STYLE : DESC_CELL_STYLE) }}>{c.description}</td>
                              <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'center' }}>{c.qty}</td>
                              <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{c.unitPrice}</td>
                              <td style={{ padding: pad, fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{c.amount}</td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr style={{ borderBottom: '1px solid #F1F4F8' }}>
                          <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937' }}>{selectedInvoice.categoryDisplayName || selectedInvoice.planType || 'Service'}</td>
                          <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'center' }}>1</td>
                          <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(selectedInvoice.amount, selectedInvoice.currency || 'MYR')}</td>
                          <td style={{ padding: '12px 8px', fontSize: '14px', color: '#1F2937', textAlign: 'right', whiteSpace: 'nowrap' }}>{formatCurrency(selectedInvoice.amount, selectedInvoice.currency || 'MYR')}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                )}

                {/* Summary */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '24px' }}>
                  <div style={{ width: '280px', whiteSpace: 'nowrap' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: '14px', color: '#4B5563' }}>
                      <span>Subtotal:</span>
                      <span>{formatCurrency(selectedInvoice.subtotalBeforeDiscount || selectedInvoice.amount, selectedInvoice.currency || 'MYR')}</span>
                    </div>
                    {selectedInvoice.discountType && selectedInvoice.discountType !== 'none' && selectedInvoice.discountAmount > 0 && (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: '14px', color: '#15803D' }}>
                          <span>Discount{selectedInvoice.discountType === 'percentage' ? ` (${selectedInvoice.discountValue}%)` : ''}:</span>
                          <span>-{formatCurrency(selectedInvoice.discountAmount, selectedInvoice.currency || 'MYR')}</span>
                        </div>
                        {selectedInvoice.discountReason && (
                          <div style={{ padding: '0 12px 6px', fontSize: '11px', color: '#4B5563', textAlign: 'right' }}>
                            {selectedInvoice.discountReason}
                          </div>
                        )}
                      </>
                    )}
                    {(selectedInvoice.additionalCharges || []).map((charge: any, idx: number) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: '14px', color: '#4B5563' }}>
                        <span>{charge.name}{charge.rate != null && String(charge.rate) !== '' ? ` (${charge.rate}%)` : ''}:</span>
                        <span>{formatCurrency(charge.amount, selectedInvoice.currency || 'MYR')}</span>
                      </div>
                    ))}
                    {(selectedInvoice.additionalCharges || []).length === 0 && selectedInvoice.tax > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: '14px', color: '#4B5563' }}>
                        <span>Tax:</span>
                        <span>{formatCurrency(selectedInvoice.tax, selectedInvoice.currency || 'MYR')}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: '16px', fontWeight: '700', color: '#0A2540', background: '#F1F4F8', borderRadius: '6px', marginTop: '8px' }}>
                      <span>Total:</span>
                      <span>{formatCurrency(selectedInvoice.total, selectedInvoice.currency || 'MYR')}</span>
                    </div>
                  </div>
                </div>

                {/* 수정 이력 (2026-10-07 Fable 판정 D5) — 오너 화면은 날짜를 기본 타임존으로 그린다(이 화면의 다른 날짜와 같게) */}
                <InvoiceModificationHistory history={selectedInvoice.modificationHistory} currency={selectedInvoice.currency || 'MYR'} />

                {/* Bank Details (from issuer) — 안드로이드 앱(Play) 안에서는 실물 발주 청구서(trade·soa)만 (2026-11-18 Fable gate · utils/playApp) */}
                {issuerInfo?.bankName && canPayInvoiceHere(playApp, selectedInvoice) && (
                  <div style={{ background: '#F1F4F8', borderRadius: '8px', padding: '16px', marginBottom: '16px' }}>
                    <div style={{ fontSize: '12px', fontWeight: '600', color: '#4B5563', marginBottom: '8px', textTransform: 'uppercase' }}>{t('owner:ownerInvoicesPage.paymentDetails')}</div>
                    <div style={{ fontSize: '13px', color: '#1F2937', lineHeight: '1.6' }}>
                      <div><strong>Bank:</strong> {issuerInfo.bankName}</div>
                      <div><strong>Account Name:</strong> {issuerInfo.bankAccountName || '-'}</div>
                      <div><strong>Account Number:</strong> {issuerInfo.bankAccount || '-'}</div>
                      {issuerInfo.swiftCode && <div><strong>SWIFT Code:</strong> {issuerInfo.swiftCode}</div>}
                    </div>
                  </div>
                )}

                {/* Registration Info */}
                {(issuerInfo?.taxId || issuerInfo?.businessRegistration) && (
                  <div style={{ fontSize: '12px', color: '#6B7280', textAlign: 'center', marginTop: '16px' }}>
                    {issuerInfo?.businessRegistration && <span>Reg No: {issuerInfo.businessRegistration}</span>}
                    {issuerInfo?.businessRegistration && issuerInfo?.taxId && <span> | </span>}
                    {issuerInfo?.taxId && <span>Tax No: {issuerInfo.taxId}</span>}
                  </div>
                )}
          </CommonModal>
          );
        })()}

        {/* Payment Submit Modal */}
        {showPaymentSubmitModal && selectedInvoice && (
          <CommonModal isOpen={true} onClose={() => setShowPaymentSubmitModal(false)} title="Submit Payment" footer={<><Button variant="secondary" onClick={() => setShowPaymentSubmitModal(false)}> Cancel </Button> {paymentData.paymentMethod && paymentData.paymentMethod !== 'stripe' && paymentData.paymentMethod !== 'paypal' && ( <Button variant="success" onClick={handleSubmitPayment} disabled={isSubmittingPayment || availablePaymentMethods.length === 0} > {isSubmittingPayment ? 'Submitting...' : 'Submit Payment'} </Button> )}</>}>
                <div style={{ marginBottom: '20px', padding: '16px', background: '#F1F4F8', borderRadius: '8px' }}>
                  <p style={{ margin: '0 0 4px 0', fontSize: '13px', color: '#4B5563' }}>
                    {selectedInvoice.restaurantName && <span>{selectedInvoice.restaurantName} &middot; </span>}
                    Invoice: <strong>{selectedInvoice.invoiceNumber}</strong>
                  </p>
                  <p style={{ margin: '0', fontSize: '20px', fontWeight: '700', color: '#0A2540' }}>
                    {formatCurrency(selectedInvoice.total, selectedInvoice.currency)}
                  </p>
                </div>

                {loadingPaymentMethods ? (
                  <div style={{ textAlign: 'center', padding: '20px', color: '#4B5563' }}>{t('owner:ownerInvoicesPage.loadingPaymentMethods')}</div>
                ) : availablePaymentMethods.length === 0 ? (
                  <div style={{ padding: '20px', background: '#FEF3C7', borderRadius: '8px', marginBottom: '16px' }}>
                    <p style={{ margin: '0 0 8px 0', fontWeight: '600', color: '#92400E', fontSize: '15px' }}>{t('owner:ownerInvoicesPage.paymentNotAvailable')}</p>
                    <p style={{ margin: 0, color: '#92400E', fontSize: '14px', lineHeight: '1.5' }}>
                      <strong>{selectedInvoice.issuerName || (selectedInvoice.issuerType === 'brand' ? 'Brand' : selectedInvoice.issuerType === 'foodcourt' ? 'Foodcourt' : 'System Admin')}</strong> has not configured payment methods for <strong>{selectedInvoice.currency || 'MYR'}</strong> yet. Please contact the invoice issuer to set up payment options.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Payment Method Selection - Card Style */}
                    <div style={{ marginBottom: '20px' }}>
                      <FormLabel>Payment Method *</FormLabel>
                      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(availablePaymentMethods.length, 3)}, 1fr)`, gap: '10px', marginTop: '8px' }}>
                        {availablePaymentMethods.map(method => (
                          <button
                            key={method.id}
                            onClick={() => { setPaymentData(prev => ({ ...prev, paymentMethod: method.id })); setPaymentSubmitError(''); }}
                            style={{
                              padding: '12px 16px', minHeight: '44px',
                              borderRadius: '8px',
                              border: `1px solid ${paymentData.paymentMethod === method.id ? '#635BFF' : '#C7CED6'}`,
                              background: paymentData.paymentMethod === method.id ? 'rgba(99, 91, 255, 0.1)' : 'white',
                              color: paymentData.paymentMethod === method.id ? '#635BFF' : '#1F2937',
                              fontSize: '14px', fontWeight: '500',
                              cursor: 'pointer', transition: 'all 0.15s',
                              textAlign: 'center'
                            }}
                          >
                            {method.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Stripe Card Payment Form */}
                    {paymentData.paymentMethod === 'stripe' && selectedInvoice && (
                      <StripePaymentForm
                        invoiceId={selectedInvoice.id}
                        onSuccess={() => {
                          setShowPaymentSubmitModal(false);
                          setPaymentData({ paymentMethod: '', transactionId: '', receiptImage: '', notes: '' });
                          fetchAllInvoices();
                          fetchInvoicesToPay();
                          window.dispatchEvent(new Event('refreshBadgeCounts'));
                        }}
                        onError={() => {}}
                      />
                    )}

                    {/* Bank Transfer Details */}
                    {paymentData.paymentMethod === 'bank_transfer' && (() => {
                      const m = availablePaymentMethods.find(m => m.id === 'bank_transfer');
                      return m ? (
                        <div style={{ padding: '16px', background: '#EFF6FF', borderRadius: '8px', marginBottom: '16px', fontSize: '14px', lineHeight: '1.8' }}>
                          <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#1E40AF' }}>{t('owner:ownerInvoicesPage.bankTransferDetails')}</h4>
                          <p style={{ margin: '0' }}><strong>Bank:</strong> {m.bankName}</p>
                          <p style={{ margin: '0' }}><strong>Account Number:</strong> {m.accountNumber}</p>
                          <p style={{ margin: '0' }}><strong>Account Name:</strong> {m.accountName}</p>
                        </div>
                      ) : null;
                    })()}

                    {/* QR Payment Details */}
                    {paymentData.paymentMethod === 'qr_payment' && (() => {
                      const m = availablePaymentMethods.find(m => m.id === 'qr_payment');
                      return m ? (
                        <div style={{ padding: '16px', background: '#EFF6FF', borderRadius: '8px', marginBottom: '16px', textAlign: 'center' }}>
                          <h4 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#1E40AF' }}>{t('owner:ownerInvoicesPage.qrPayment')}</h4>
                          {m.qrImage && <img src={m.qrImage} alt="Payment QR Code" style={{ maxWidth: '200px', maxHeight: '200px', border: '1px solid #C7CED6', borderRadius: '8px' }} />}
                          {m.qrDescription && <p style={{ margin: '8px 0 0 0', fontSize: '13px', color: '#4B5563' }}>{m.qrDescription}</p>}
                        </div>
                      ) : null;
                    })()}

                    {/* Manual payment fields (bank_transfer, qr_payment only) */}
                    {paymentData.paymentMethod && paymentData.paymentMethod !== 'stripe' && paymentData.paymentMethod !== 'paypal' && (
                      <>
                        <div style={{ padding: '12px 16px', background: '#FEF3C7', borderRadius: '8px', marginBottom: '16px', fontSize: '13px', color: '#92400E', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                          <span style={{ fontWeight: '600', flexShrink: 0 }}>*</span>
                          <span>{t('owner:ownerInvoicesPage.pleaseProvideEitherA')}<strong>{t('owner:ownerInvoicesPage.transactionIdReferenceNumber')}</strong> or upload a <strong>{t('owner:ownerInvoicesPage.paymentReceiptImage')}</strong> to submit your payment.</span>
                        </div>
                        <FormGroup>
                          <FormLabel>{t('owner:ownerInvoicesPage.transactionIdReferenceNumber')}</FormLabel>
                          <FormInput type="text" placeholder="Enter transaction ID or reference number" value={paymentData.transactionId} onChange={(e) => setPaymentData(prev => ({ ...prev, transactionId: e.target.value }))} />
                        </FormGroup>
                        <FormGroup>
                          <FormLabel>{t('owner:ownerInvoicesPage.notesOptional')}</FormLabel>
                          <textarea
                            placeholder="Any additional information about the payment..."
                            value={paymentData.notes}
                            onChange={(e) => setPaymentData(prev => ({ ...prev, notes: e.target.value }))}
                            style={{ width: '100%', boxSizing: 'border-box', padding: '8px 12px', border: '1px solid #C7CED6', borderRadius: '6px', fontSize: '14px', minHeight: '60px', resize: 'vertical', fontFamily: 'inherit' }}
                          />
                        </FormGroup>
                        <FormGroup>
                          <FormLabel>{t('owner:ownerInvoicesPage.paymentReceiptImage')}</FormLabel>
                          <ReceiptUploadField
                            value={paymentData.receiptImage}
                            onChange={(v) => setPaymentData(prev => ({ ...prev, receiptImage: v }))}
                            onError={setPaymentSubmitError}
                          />
                        </FormGroup>
                      </>
                    )}
                  </>
                )}

                {paymentSubmitError && (
                  <div style={{ padding: '12px', background: '#FEE2E2', borderRadius: '6px', marginTop: '16px' }}>
                    <p style={{ margin: 0, color: '#DC2626', fontSize: '13px' }}>{paymentSubmitError}</p>
                  </div>
                )}
          </CommonModal>
        )}
      </Container>
      <AlertDialog
        isOpen={!!alertDlg}
        onClose={() => setAlertDlg(null)}
        title={alertDlg?.title || ''}
        message={alertDlg?.message || ''}
        variant="error"
      />
    </>
  );
};

export default OwnerInvoicesPage;
