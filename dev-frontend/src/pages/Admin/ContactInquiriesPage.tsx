import React, { useState, useEffect, useCallback } from 'react';
import styled from 'styled-components';
import { Header } from '../../components/UI/PageComponents';
import { EmptyState } from '../../components/UI/TableComponents';
import { Modal as CommonModal, StatsGrid, StatCard, StatValue, StatLabel } from '../../components/UI';
import { Tabs, Tab } from '../../components/Common/TabComponents';
import { useTabParam } from '../../hooks/useTabParam';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { formatDateTime as formatDateTimeTz } from '../../utils/timezone';
import { statusLabel } from '../../utils/statusLabel';
interface ContactInquiry {
  id: number;
  name: string;
  email: string;
  phone?: string;
  company_name?: string;
  inquiry_type?: 'free_trial' | 'pricing' | 'demo' | 'support' | 'partnership' | 'other' | 'card_terminal';
  interested_plan?: string;
  preferred_username?: string;
  message: string;
  restaurant_id?: number | null;
  /** 카드단말기 신청의 고른 값들(서버 services/cardTerminalRequest.js) — DB 종류에 따라 글자로 올 수 있다 */
  details?: Record<string, string | null> | string | null;
  status: 'new' | 'in_progress' | 'resolved' | 'closed';
  notes?: string;
  reply_message?: string;
  replied_by_name?: string;
  replied_at?: string;
  email_sent?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface Stats {
  total: number;
  new: number;
  in_progress: number;
  resolved: number;
}

const Container = styled.div`
  min-height: 100vh;
`;


const Title = styled.h1`
  font-size: 24px;
  font-weight: 700;
  color: #0A2540;
  margin: 0;
`;

const Content = styled.div`
  padding: 32px;
  background: #F9FAFB;
  min-height: calc(100vh - 120px);

  @media (max-width: 768px) {
    padding: 20px;
  }
`;


const FilterBar = styled.div`
  display: flex;
  gap: 16px;
  margin-bottom: 24px;
  flex-wrap: wrap;
`;

const SearchInput = styled.input`
  padding: 10px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  min-width: 250px;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const FilterSelect = styled.select`
  padding: 10px 16px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  background: white;
  cursor: pointer;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const InquiryGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 20px;

  @media (max-width: 968px) {
    grid-template-columns: 1fr;
  }
`;

const InquiryCard = styled.div`
  background: white;
  border-radius: 12px;
  padding: 24px;
  border: 1px solid #C7CED6;
  transition: all 0.2s;
  overflow: hidden;
  cursor: pointer;
  display: flex;
  flex-direction: column;

  &:hover {
    box-shadow: 0 6px 16px rgba(0, 0, 0, 0.1);
    transform: translateY(-2px);
  }
`;

const InquiryHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
  gap: 16px;
`;

const InquiryInfo = styled.div`
  flex: 1;
  min-width: 0;
`;

const InquiryName = styled.div`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const InquiryEmail = styled.div`
  font-size: 14px;
  color: #635BFF;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const InquiryCompany = styled.div`
  font-size: 14px;
  color: #4B5563;
  margin-top: 4px;
`;

const StatusBadge = styled.span<{ status: string }>`
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  text-transform: uppercase;
  flex-shrink: 0;
  background: ${props => {
    switch(props.status) {
      case 'new': return '#FEF3C7';
      case 'in_progress': return '#DBEAFE';
      case 'resolved': return '#ECFDF5';
      case 'closed': return '#F1F4F8';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.status) {
      case 'new': return '#D97706';
      case 'in_progress': return '#1E40AF';
      case 'resolved': return '#059669';
      case 'closed': return '#4B5563';
      default: return '#4B5563';
    }
  }};
`;

const PlanBadge = styled.span`
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  background: #F0F4FF;
  color: #635BFF;
  margin-left: 8px;
`;

const InquiryTypeBadge = styled.span<{ type?: string }>`
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  margin-left: 8px;
  background: ${props => {
    switch(props.type) {
      case 'free_trial': return '#ECFDF5';
      case 'pricing': return '#FEF3C7';
      case 'demo': return '#DBEAFE';
      case 'support': return '#FEE2E2';
      case 'partnership': return '#F3E8FF';
      case 'card_terminal': return '#EEF2FF';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.type) {
      case 'free_trial': return '#059669';
      case 'pricing': return '#D97706';
      case 'demo': return '#1E40AF';
      case 'support': return '#DC2626';
      case 'partnership': return '#7C3AED';
      case 'card_terminal': return '#4338CA';
      default: return '#4B5563';
    }
  }};
`;

const InquiryMessage = styled.div`
  font-size: 14px;
  color: #1F2937;
  line-height: 1.6;
  padding: 16px;
  background: #F1F4F8;
  border-radius: 8px;
  border-left: 3px solid #C7CED6;
  margin: 16px 0;
  white-space: pre-wrap;
  word-break: break-word;
`;

const CardMessagePreview = styled.div`
  font-size: 14px;
  color: #1F2937;
  line-height: 1.5;
  margin: 12px 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
`;

const ReplySection = styled.div`
  margin-top: 16px;
  padding: 16px;
  background: #ECFDF5;
  border-radius: 8px;
  border-left: 3px solid #10B981;
`;

const ReplyLabel = styled.div`
  font-size: 12px;
  font-weight: 600;
  color: #059669;
  text-transform: uppercase;
  margin-bottom: 8px;
`;

const ReplyContent = styled.div`
  font-size: 14px;
  color: #065F46;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
`;

const ReplyMeta = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 8px;
`;

const CardSpacer = styled.div`
  flex: 1;
  min-height: 12px;
`;

const InquiryMeta = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 16px;
  border-top: 1px solid #F1F4F8;
  font-size: 12px;
  color: #4B5563;
  flex-wrap: wrap;
  gap: 12px;
`;

const RepliedBadge = styled.span`
  font-size: 11px;
  font-weight: 600;
  color: #059669;
  background: #ECFDF5;
  padding: 2px 8px;
  border-radius: 4px;
`;


const CloseInquiryButton = styled.button`
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 500;
  border: 1px solid #6B7280;
  border-radius: 6px;
  background: #fff;
  color: #4B5563;
  cursor: pointer;
  transition: all 0.15s;
  &:hover {
    background: #C7CED6;
    color: #1F2937;
  }
`;

const FormGroup = styled.div`
  margin-bottom: 20px;
`;

const FormLabel = styled.label`
  display: block;
  font-size: 14px;
  font-weight: 500;
  color: #1F2937;
  margin-bottom: 8px;
`;

const FormTextArea = styled.textarea`
  width: 100%;
  padding: 12px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  font-size: 14px;
  min-height: 150px;
  resize: vertical;
  font-family: inherit;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const Checkbox = styled.label`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: #1F2937;
  cursor: pointer;

  input {
    width: 18px;
    height: 18px;
    cursor: pointer;
  }
`;

const DetailGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  margin-bottom: 20px;
`;

const DetailItem = styled.div`
  font-size: 14px;
`;

const DetailItemLabel = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-bottom: 4px;
  text-transform: uppercase;
  font-weight: 600;
`;

const DetailItemValue = styled.div`
  font-size: 14px;
  color: #0A2540;
  word-break: break-word;
`;

const StatusSelect = styled.select`
  padding: 6px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 13px;
  background: white;
  cursor: pointer;
  font-weight: 500;
  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const ActionButton = styled.button<{ variant?: 'primary' | 'secondary' | 'danger' }>`
  padding: 8px 16px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  border: 1px solid;

  ${props => props.variant === 'primary' ? `
    background: #635BFF;
    color: white;
    border-color: #635BFF;
    &:hover { background: #5A51E6; }
  ` : props.variant === 'danger' ? `
    background: transparent;
    color: #DC2626;
    border-color: #FCA5A5;
    &:hover { background: #FEE2E2; }
  ` : `
    background: transparent;
    color: #4B5563;
    border-color: #C7CED6;
    &:hover { background: #F1F4F8; color: #0A2540; }
  `}

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const ContactInquiriesPage: React.FC = () => {
  const { t } = useTranslation('admin');
  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [stats, setStats] = useState<Stats>({ total: 0, new: 0, in_progress: 0, resolved: 0 });
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [activeTab, handleTabChange] = useTabParam<'active' | 'closed'>('active');

  // Detail modal state
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [selectedInquiry, setSelectedInquiry] = useState<ContactInquiry | null>(null);
  const [detailStatus, setDetailStatus] = useState('');

  // Reply modal state
  const [showReplyModal, setShowReplyModal] = useState(false);
  const [replyMessage, setReplyMessage] = useState('');
  const [sendEmail, setSendEmail] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Delete confirm state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const token = getAuthToken();
      const params = new URLSearchParams();
      if (searchTerm) params.append('search', searchTerm);

      const [inquiriesRes, statsRes] = await Promise.all([
        fetch(`/api/public/admin/inquiries?${params}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        }),
        fetch('/api/public/admin/inquiries-stats', {
          headers: { 'Authorization': `Bearer ${token}` }
        })
      ]);

      if (inquiriesRes.ok) {
        setInquiries(await inquiriesRes.json());
      }
      if (statsRes.ok) {
        setStats(await statsRes.json());
      }
    } catch (error) {
      console.error('Error loading data:', error);
    } finally {
      setLoading(false);
    }
  }, [searchTerm]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // 10초 polling
  useEffect(() => {
    const interval = setInterval(() => loadData(true), 10000);
  // useTranslation moved to component level

  return () => clearInterval(interval);
  }, [loadData]);

  const openDetail = (inquiry: ContactInquiry) => {
    setSelectedInquiry(inquiry);
    setDetailStatus(inquiry.status);
    setShowDetailModal(true);
  };

  const handleStatusChange = async (newStatus: string) => {
    if (!selectedInquiry) return;
    setDetailStatus(newStatus);
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/public/admin/inquiries/${selectedInquiry.id}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (response.ok) {
        setInquiries(prev => prev.map(i =>
          i.id === selectedInquiry.id ? { ...i, status: newStatus as ContactInquiry['status'] } : i
        ));
        setSelectedInquiry(prev => prev ? { ...prev, status: newStatus as ContactInquiry['status'] } : null);
      }
    } catch (error) {
      console.error('Error updating status:', error);
    }
  };

  const openReplyModal = () => {
    setReplyMessage('');
    setSendEmail(true);
    setShowReplyModal(true);
  };

  const submitReply = async () => {
    if (!selectedInquiry || !replyMessage.trim()) return;

    setSubmitting(true);
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/public/admin/inquiries/${selectedInquiry.id}/reply`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          reply_message: replyMessage,
          send_email: sendEmail
        })
      });

      if (response.ok) {
        setShowReplyModal(false);
        setShowDetailModal(false);
        loadData();
      }
    } catch (error) {
      console.error('Error sending reply:', error);
    } finally {
      setSubmitting(false);
    }
  };

  const deleteInquiry = async () => {
    if (!selectedInquiry) return;
    try {
      const token = getAuthToken();
      await fetch(`/api/public/admin/inquiries/${selectedInquiry.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      setShowDeleteConfirm(false);
      setShowDetailModal(false);
      loadData();
    } catch (error) {
      console.error('Error deleting inquiry:', error);
    }
  };

  const handleCloseInquiry = async (inquiryId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const token = getAuthToken();
      const response = await fetch(`/api/public/admin/inquiries/${inquiryId}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status: 'closed' })
      });
      if (response.ok) {
        setInquiries(prev => prev.map(i =>
          i.id === inquiryId ? { ...i, status: 'closed' as ContactInquiry['status'] } : i
        ));
      }
    } catch (error) {
      console.error('Error closing inquiry:', error);
    }
  };

  const activeCount = inquiries.filter(i => i.status === 'new' || i.status === 'in_progress').length;
  const closedCount = inquiries.filter(i => i.status === 'resolved' || i.status === 'closed').length;

  const filteredInquiries = inquiries.filter(inquiry => {
    const matchesTab = activeTab === 'active'
      ? (inquiry.status === 'new' || inquiry.status === 'in_progress')
      : (inquiry.status === 'resolved' || inquiry.status === 'closed');
    const matchesStatus = statusFilter === 'all' || inquiry.status === statusFilter;
    return matchesTab && matchesStatus;
  });

  const formatDate = (dateStr: string) => {
    return formatDateTimeTz(dateStr, null);
  };

  const formatPlan = (plan: string) => {
    if (!plan) return null;
    return plan.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  };

  const formatInquiryType = (type: string) => {
    const labels: Record<string, string> = {
      free_trial: t('admin:ui.contactInquiries.typeFreeTrial', 'Free Trial'),
      pricing: t('admin:ui.contactInquiries.typePricing', 'Pricing'),
      demo: t('admin:ui.contactInquiries.typeDemo', 'Demo'),
      support: t('admin:ui.contactInquiries.typeSupport', 'Support'),
      partnership: t('admin:ui.contactInquiries.typePartnership', 'Partnership'),
      card_terminal: t('admin:ui.contactInquiries.typeCardTerminal', 'Card terminal'),
      other: t('admin:ui.contactInquiries.typeOther', 'Other')
    };
    return labels[type] || type;
  };

  // 카드단말기 신청 상세(매장·계산대 수·기기·지금 단말기·들어온 곳)
  const requestDetailRows = (inquiry: ContactInquiry): Array<[string, string]> => {
    let d: Record<string, string | null> | null = null;
    try { d = typeof inquiry.details === 'string' ? JSON.parse(inquiry.details) : inquiry.details || null; } catch { d = null; }
    if (!d) return [];
    const tr = (key: string) => t(`common:cardTerminalRequest.${key}`) as string;
    const terminal = d.current_terminal ? tr(`terminal_${d.current_terminal}`) + (d.current_terminal_model ? ` — ${d.current_terminal_model}` : '') : '';
    const rows: Array<[string, string | null | undefined]> = [
      [tr('outlet'), inquiry.restaurant_id ? `#${inquiry.restaurant_id} · ${d.outlet_name || ''}` : d.outlet_name],
      [tr('city'), d.city],
      [tr('counters'), d.counters],
      [tr('device'), d.device && tr(`device_${d.device}`)],
      [tr('currentTerminal'), terminal],
      [tr('uses'), d.uses_purplehere && tr(`uses_${d.uses_purplehere}`)],
      [t('admin:contactInquiriesPage.sentFrom'), t(d.source === 'store_settings' ? 'admin:contactInquiriesPage.fromStore' : 'admin:contactInquiriesPage.fromPublic')],
    ];
    return rows.filter((r): r is [string, string] => !!r[1]);
  };

  return (
    <>
      <Container>
        <Header>
          <Title>{t('admin:contactInquiriesPage.contactInquiries')}</Title>
        </Header>

        <Content>
          <StatsGrid>
            <StatCard color="#635BFF">
              <StatValue>{stats.total}</StatValue>
              <StatLabel>{t('admin:contactInquiriesPage.totalInquiries')}</StatLabel>
            </StatCard>
            <StatCard color="#F59E0B">
              <StatValue>{stats.new}</StatValue>
              <StatLabel>{t('admin:contactInquiriesPage.new')}</StatLabel>
            </StatCard>
            <StatCard color="#3B82F6">
              <StatValue>{stats.in_progress}</StatValue>
              <StatLabel>{t('admin:contactInquiriesPage.inProgress')}</StatLabel>
            </StatCard>
            <StatCard color="#10B981">
              <StatValue>{stats.resolved}</StatValue>
              <StatLabel>{t('admin:contactInquiriesPage.resolved')}</StatLabel>
            </StatCard>
          </StatsGrid>

          <Tabs>
            <Tab active={activeTab === 'active'} onClick={() => { handleTabChange('active'); setStatusFilter('all'); }}>
              {t('admin:ui.contactInquiries.tabActive', 'Active')} ({activeCount})
            </Tab>
            <Tab active={activeTab === 'closed'} onClick={() => { handleTabChange('closed'); setStatusFilter('all'); }}>
              {t('admin:contactInquiriesPage.closed', 'Closed')} ({closedCount})
            </Tab>
          </Tabs>

          <FilterBar>
            <FilterSelect
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              {activeTab === 'active' ? (
                <>
                  <option value="all">{t('admin:contactInquiriesPage.allStatus')}</option>
                  <option value="new">{t('admin:contactInquiriesPage.new')}</option>
                  <option value="in_progress">{t('admin:contactInquiriesPage.inProgress')}</option>
                </>
              ) : (
                <>
                  <option value="all">{t('admin:contactInquiriesPage.allStatus')}</option>
                  <option value="resolved">{t('admin:contactInquiriesPage.resolved')}</option>
                  <option value="closed">{t('admin:contactInquiriesPage.closed')}</option>
                </>
              )}
            </FilterSelect>
            <SearchInput
              placeholder={t('admin:ui.contactInquiries.searchPh', 'Search by name, email, company...')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </FilterBar>

          {loading && filteredInquiries.length === 0 ? (
            <EmptyState>{t('admin:contactInquiriesPage.loading')}</EmptyState>
          ) : filteredInquiries.length === 0 ? (
            <EmptyState>{t('admin:ui.contactInquiries.noneFound', 'No inquiries found')}</EmptyState>
          ) : (
            <InquiryGrid>
              {filteredInquiries.map((inquiry) => (
                <InquiryCard key={inquiry.id} onClick={() => openDetail(inquiry)}>
                  <InquiryHeader>
                    <InquiryInfo>
                      <InquiryName>
                        {inquiry.name}
                      </InquiryName>
                      <InquiryEmail>{inquiry.email}</InquiryEmail>
                      {inquiry.company_name && (
                        <InquiryCompany>{inquiry.company_name}</InquiryCompany>
                      )}
                    </InquiryInfo>
                    <StatusBadge status={inquiry.status}>
                      {statusLabel(t, inquiry.status)}
                    </StatusBadge>
                  </InquiryHeader>

                  <CardMessagePreview>{inquiry.message}</CardMessagePreview>

                  <CardSpacer />
                  <InquiryMeta>
                    <span>{formatDate(inquiry.createdAt)}</span>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      {inquiry.inquiry_type && (
                        <InquiryTypeBadge type={inquiry.inquiry_type} style={{ marginLeft: 0 }}>
                          {formatInquiryType(inquiry.inquiry_type)}
                        </InquiryTypeBadge>
                      )}
                      {inquiry.reply_message && (
                        <RepliedBadge>{t('admin:contactInquiriesPage.replied')}</RepliedBadge>
                      )}
                      {activeTab === 'active' && (
                        <CloseInquiryButton onClick={(e) => handleCloseInquiry(inquiry.id, e)}>
                          {t('common:button.close', 'Close')}
                        </CloseInquiryButton>
                      )}
                    </div>
                  </InquiryMeta>
                </InquiryCard>
              ))}
            </InquiryGrid>
          )}
        </Content>

        {/* Detail Modal */}
        {showDetailModal && selectedInquiry && (
                    <CommonModal isOpen={true} onClose={() => setShowDetailModal(false)} title={t('admin:ui.contactInquiries.detailTitle', 'Inquiry Details')} footer={<><ActionButton variant="danger" onClick={() => setShowDeleteConfirm(true)}> {t('common:button.delete', 'Delete')} </ActionButton><div style={{ flex: 1 }} /> {!selectedInquiry.reply_message && ( <ActionButton variant="primary" onClick={openReplyModal}> {t('admin:ui.contactInquiries.reply', 'Reply')} </ActionButton> )} <ActionButton onClick={() => setShowDetailModal(false)}> {t('common:button.close', 'Close')} </ActionButton></>}>

                <DetailGrid>
                  <DetailItem>
                    <DetailItemLabel>{t('admin:contactInquiriesPage.name')}</DetailItemLabel>
                    <DetailItemValue>{selectedInquiry.name}</DetailItemValue>
                  </DetailItem>
                  <DetailItem>
                    <DetailItemLabel>{t('admin:contactInquiriesPage.email')}</DetailItemLabel>
                    <DetailItemValue>{selectedInquiry.email}</DetailItemValue>
                  </DetailItem>
                  {selectedInquiry.company_name && (
                    <DetailItem>
                      <DetailItemLabel>{t('admin:contactInquiriesPage.company')}</DetailItemLabel>
                      <DetailItemValue>{selectedInquiry.company_name}</DetailItemValue>
                    </DetailItem>
                  )}
                  {selectedInquiry.phone && (
                    <DetailItem>
                      <DetailItemLabel>{t('admin:contactInquiriesPage.phone')}</DetailItemLabel>
                      <DetailItemValue>{selectedInquiry.phone}</DetailItemValue>
                    </DetailItem>
                  )}
                  {selectedInquiry.inquiry_type && (
                    <DetailItem>
                      <DetailItemLabel>{t('admin:contactInquiriesPage.type')}</DetailItemLabel>
                      <DetailItemValue>
                        <InquiryTypeBadge type={selectedInquiry.inquiry_type} style={{ marginLeft: 0 }}>
                          {formatInquiryType(selectedInquiry.inquiry_type)}
                        </InquiryTypeBadge>
                      </DetailItemValue>
                    </DetailItem>
                  )}
                  {selectedInquiry.interested_plan && (
                    <DetailItem>
                      <DetailItemLabel>{t('admin:contactInquiriesPage.interestedPlan')}</DetailItemLabel>
                      <DetailItemValue>
                        <PlanBadge style={{ marginLeft: 0 }}>{formatPlan(selectedInquiry.interested_plan)}</PlanBadge>
                      </DetailItemValue>
                    </DetailItem>
                  )}
                  {selectedInquiry.preferred_username && (
                    <DetailItem>
                      <DetailItemLabel>{t('admin:contactInquiriesPage.preferredUsername')}</DetailItemLabel>
                      <DetailItemValue><strong>{selectedInquiry.preferred_username}</strong></DetailItemValue>
                    </DetailItem>
                  )}
                  <DetailItem>
                    <DetailItemLabel>{t('admin:contactInquiriesPage.status')}</DetailItemLabel>
                    <DetailItemValue>
                      <StatusSelect
                        value={detailStatus}
                        onChange={(e) => handleStatusChange(e.target.value)}
                      >
                        <option value="new">{t('admin:contactInquiriesPage.new')}</option>
                        <option value="in_progress">{t('admin:contactInquiriesPage.inProgress')}</option>
                        <option value="resolved">{t('admin:contactInquiriesPage.resolved')}</option>
                        <option value="closed">{t('admin:contactInquiriesPage.closed')}</option>
                      </StatusSelect>
                    </DetailItemValue>
                  </DetailItem>
                  <DetailItem>
                    <DetailItemLabel>{t('admin:contactInquiriesPage.received')}</DetailItemLabel>
                    <DetailItemValue>{formatDate(selectedInquiry.createdAt)}</DetailItemValue>
                  </DetailItem>
                </DetailGrid>

                {requestDetailRows(selectedInquiry).length > 0 && (
                  <FormGroup data-testid="inquiry-request-details">
                    <FormLabel>{t('admin:contactInquiriesPage.requestDetails')}</FormLabel>
                    <DetailGrid>
                      {requestDetailRows(selectedInquiry).map(([label, text]) => (
                        <DetailItem key={label}>
                          <DetailItemLabel>{label}</DetailItemLabel>
                          <DetailItemValue>{text}</DetailItemValue>
                        </DetailItem>
                      ))}
                    </DetailGrid>
                  </FormGroup>
                )}

                <FormGroup>
                  <FormLabel>{t('admin:contactInquiriesPage.message')}</FormLabel>
                  <InquiryMessage style={{ margin: 0 }}>
                    {selectedInquiry.message}
                  </InquiryMessage>
                </FormGroup>

                {selectedInquiry.reply_message && (
                  <ReplySection>
                    <ReplyLabel>
                      {t('admin:ui.contactInquiries.reply', 'Reply')} {selectedInquiry.email_sent && t('admin:ui.contactInquiries.emailSent', '(Email Sent)')}
                    </ReplyLabel>
                    <ReplyContent>{selectedInquiry.reply_message}</ReplyContent>
                    <ReplyMeta>
                      {t('admin:ui.contactInquiries.repliedBy', { name: selectedInquiry.replied_by_name, date: formatDate(selectedInquiry.replied_at!), defaultValue: `Replied by ${selectedInquiry.replied_by_name} on ${formatDate(selectedInquiry.replied_at!)}` })}
                    </ReplyMeta>
                  </ReplySection>
                )}
              
          </CommonModal>
        )}

        {/* Reply Modal */}
        {showReplyModal && selectedInquiry && (
                    <CommonModal isOpen={true} onClose={() => setShowReplyModal(false)} title={t('admin:ui.contactInquiries.replyTo', { name: selectedInquiry.name, defaultValue: `Reply to ${selectedInquiry.name}` })} footer={<><ActionButton onClick={() => setShowReplyModal(false)}> {t('common:button.cancel', 'Cancel')} </ActionButton><ActionButton variant="primary" onClick={submitReply} disabled={submitting || !replyMessage.trim()} > {submitting ? t('admin:ui.contactInquiries.sending', 'Sending...') : (sendEmail ? t('admin:ui.contactInquiries.sendReplyEmail', 'Send Reply & Email') : t('admin:ui.contactInquiries.saveReply', 'Save Reply'))} </ActionButton></>}>

                <FormGroup>
                  <FormLabel>{t('admin:contactInquiriesPage.originalMessage')}</FormLabel>
                  <InquiryMessage style={{ margin: 0 }}>
                    {selectedInquiry.message}
                  </InquiryMessage>
                </FormGroup>

                <FormGroup>
                  <FormLabel>{t('admin:contactInquiriesPage.yourReply')}</FormLabel>
                  <FormTextArea
                    value={replyMessage}
                    onChange={(e) => setReplyMessage(e.target.value)}
                    placeholder={t('admin:ui.contactInquiries.replyPh', 'Type your reply here...')}
                  />
                </FormGroup>

                <Checkbox>
                  <input
                    type="checkbox"
                    checked={sendEmail}
                    onChange={(e) => setSendEmail(e.target.checked)}
                  />
                  {t('admin:ui.contactInquiries.sendViaEmail', { email: selectedInquiry.email, defaultValue: `Send reply via email to ${selectedInquiry.email}` })}
                </Checkbox>
              
          </CommonModal>
        )}

        {/* Delete Confirm Modal */}
        {showDeleteConfirm && (
                    <CommonModal isOpen={true} onClose={() => setShowDeleteConfirm(false)} title={t('admin:ui.contactInquiries.confirmDelete', 'Confirm Delete')} footer={<><ActionButton onClick={() => setShowDeleteConfirm(false)}> {t('common:button.cancel', 'Cancel')} </ActionButton><ActionButton variant="danger" onClick={deleteInquiry}> {t('common:button.delete', 'Delete')} </ActionButton></>}>

                <p style={{ margin: 0, color: '#1F2937', fontSize: '14px' }}>
                  {t('admin:ui.contactInquiries.deleteQ1', 'Are you sure you want to delete this inquiry from')} <strong>{selectedInquiry?.name}</strong>{t('admin:ui.contactInquiries.deleteQ2', '? This action cannot be undone.')}
                </p>
              
          </CommonModal>
        )}
      </Container>
    </>
  );
};

export default ContactInquiriesPage;
