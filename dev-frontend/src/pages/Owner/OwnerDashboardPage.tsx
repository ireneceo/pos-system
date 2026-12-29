import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useContextSwitchQuickAction } from '../../components/ContextSwitchQuickAction';
import styled from 'styled-components';
import { Header, Title } from '../../components/UI/PageComponents';
import { DashboardStatsGrid, DashboardStatCard, DashboardStatLabel, DashboardStatValue } from '../../components/UI';
import { formatCurrency } from '../../utils/currency';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { usePaymentStatus } from '../../contexts/PaymentStatusContext';
import { useAuth } from '../../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import type { DashboardAlert } from '../../types/dashboardAlert';
import { useRoleDisplayName } from '../../utils/roleDisplay';
import { SetupGuide, WelcomeModal } from '../../components/Common';
import { Walkthrough, TourTrigger, type TourStep } from '../../components/Walkthrough';
import { useSetupStatus } from '../../hooks/useSetupStatus';

import { getAuthToken } from '../../utils/auth';
import { formatDate as tzFormatDate } from '../../utils/timezone';
import { usePlayApp } from '../../utils/playApp';
import { statusLabel } from '../../utils/statusLabel';
import { useLiveStats, useLatestRun } from '../../hooks/useLiveStats';
import { fetchFor, LIVE_DASHBOARD_MS } from '../../utils/liveStats';
// ============================================================================
// Styled Components — RestaurantDashboard 기준 통일
// ============================================================================

const Container = styled.div`
  min-height: 100vh;
`;


const Content = styled.div`
  padding: 32px;
  background: #F9FAFB;
  min-height: calc(100vh - 120px);

  @media (max-width: 768px) {
    padding: 20px;
  }
`;


const Subtitle = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  color: #4B5563;
  margin-top: 4px;
`;

const SubscriptionBadge = styled.span<{ variant: 'trial' | 'active' | 'expiring' | 'expired' }>`
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  ${({ variant }) => {
    switch (variant) {
      case 'trial': return 'background: #FEF3C7; color: #92400E; border: 1px solid #FCD34D;';
      case 'active': return 'background: #ECFDF5; color: #065F46; border: 1px solid #A7F3D0;';
      case 'expiring': return 'background: #FFF7ED; color: #9A3412; border: 1px solid #FDBA74;';
      case 'expired': return 'background: #FEF2F2; color: #991B1B; border: 1px solid #FECACA;';
    }
  }}
  &:hover { opacity: 0.8; }
`;

const MainGrid = styled.div`
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 32px;
  margin-bottom: 32px;
  align-items: stretch;

  @media (max-width: 1200px) {
    grid-template-columns: 1fr;
    align-items: stretch;
  }
`;

const ChartContainer = styled.div`
  background: white;
  border-radius: 16px;
  padding: 28px;
  border: 1px solid #C7CED6;

  @media (max-width: 768px) {
    padding: 20px;
  }

  h3 {
    margin: 0 0 24px 0;
    color: #0A2540;
    font-size: 18px;
    font-weight: 600;
  }
`;

const AlertsPanel = styled.div`
  background: white;
  border-radius: 16px;
  padding: 20px;
  border: 1px solid #C7CED6;
  display: flex;
  flex-direction: column;

  h3 {
    margin: 0 0 16px 0;
    color: #0A2540;
    font-size: 16px;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
`;

const AlertsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  overflow-y: auto;

  &::-webkit-scrollbar { width: 4px; }
  &::-webkit-scrollbar-track { background: transparent; }
  &::-webkit-scrollbar-thumb { background: #64748B; border-radius: 4px; }
`;

const Alert = styled.div<{ type: 'warning' | 'error' | 'info' | 'success' }>`
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.15s;
  background: ${props => {
    switch(props.type) {
      case 'error': return '#FEF2F2';
      case 'warning': return '#FFFBEB';
      case 'success': return '#ECFDF5';
      case 'info': return '#EFF6FF';
      default: return '#F1F4F8';
    }
  }};
  border: 1px solid ${props => {
    switch(props.type) {
      case 'error': return '#FECACA';
      case 'warning': return '#FDE68A';
      case 'success': return '#A7F3D0';
      case 'info': return '#BFDBFE';
      default: return '#C7CED6';
    }
  }};
  flex-shrink: 0;

  &:hover { box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06); }
`;

const AlertContent = styled.div`
  flex: 1;
  min-width: 0;
`;

const AlertTitle = styled.div<{ type: 'warning' | 'error' | 'info' | 'success' }>`
  font-size: 13px;
  font-weight: 600;
  color: ${props => {
    switch(props.type) {
      case 'error': return '#DC2626';
      case 'warning': return '#D97706';
      case 'success': return '#059669';
      case 'info': return '#2563EB';
      default: return '#1F2937';
    }
  }};
`;

const AlertDescription = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 2px;
`;

const QuickActionsSection = styled.div`
  margin-bottom: 32px;

  h3 {
    margin: 0 0 20px 0;
    color: #0A2540;
    font-size: 18px;
    font-weight: 600;
  }
`;

const QuickActionsGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 20px;

  @media (max-width: 768px) {
    grid-template-columns: repeat(2, 1fr);
    gap: 12px;
  }
`;

const QuickActionCard = styled.div`
  padding: 24px;
  background: white;
  border-radius: 12px;
  border: 1px solid #C7CED6;
  text-align: center;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    background: #F4F6F9;
    .icon { color: #0A2540; }
    .title { color: #0A2540; }
  }

  .icon {
    font-size: 32px;
    margin-bottom: 12px;
    color: #4B5563;
    transition: color 0.2s;
    font-family: 'Lucida Console', 'Courier New', monospace;
  }

  .title {
    font-weight: 600;
    font-size: 16px;
    color: #0A2540;
    margin-bottom: 4px;
    transition: color 0.2s;
  }

  .description {
    font-size: 13px;
    color: #4B5563;
  }
`;

const ChartGrid = styled.div`
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 32px;
  margin-bottom: 32px;

  @media (max-width: 1200px) {
    grid-template-columns: 1fr;
  }
`;

const ChartCard = styled.div`
  background: white;
  border-radius: 16px;
  padding: 28px;
  border: 1px solid #C7CED6;

  @media (max-width: 768px) {
    padding: 20px;
  }
`;

const ChartHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
`;

const ChartTitle = styled.h3`
  font-size: 18px;
  font-weight: 600;
  color: #0A2540;
  margin: 0;
`;

// Restaurant Cards (Owner-specific)
const RestaurantGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
  gap: 16px;
  margin-bottom: 32px;
`;

const RestaurantCard = styled.div`
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 12px;
  padding: 20px;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    border-color: #635BFF;
    box-shadow: 0 2px 8px rgba(99, 91, 255, 0.1);
  }
`;

const CardHeader = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 16px;
`;

const RestaurantName = styled.div`
  font-size: 15px;
  font-weight: 600;
  color: #0A2540;
`;

const AdminName = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 4px;
`;

const StatusBadge = styled.span<{ status: string }>`
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  background: ${props => {
    switch(props.status) {
      case 'active': return '#ECFDF5';
      case 'trial': return '#FEF3C7';
      case 'inactive': case 'overdue': return '#FEE2E2';
      default: return '#F1F4F8';
    }
  }};
  color: ${props => {
    switch(props.status) {
      case 'active': return '#059669';
      case 'trial': return '#92400E';
      case 'inactive': case 'overdue': return '#DC2626';
      default: return '#4B5563';
    }
  }};
`;

const CardStats = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
`;

const CardStatLabel = styled.div`
  font-size: 11px;
  color: #8898AA;
  margin-bottom: 2px;
`;

const CardStatValue = styled.div`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
`;

const SectionTitle = styled.h3`
  margin: 0 0 20px 0;
  color: #0A2540;
  font-size: 18px;
  font-weight: 600;
`;

const LoadingContainer = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 200px;
  color: #4B5563;
  font-size: 14px;
`;

const PIE_COLORS = ['#635BFF', '#818CF8', '#A5B4FC', '#C7D2FE', '#E0E7FF', '#EEF2FF', '#F5F3FF'];

// Owner walkthrough — 2 step (restaurants management + replay).
const ownerTourSteps = (t: (k: string, fallback?: string) => string): TourStep[] => ([
  {
    selector: '[data-tour="sidebar-owner-restaurants"]',
    title: t('walkthrough:owner.step1.title', 'Manage your restaurants'),
    description: t('walkthrough:owner.step1.description', 'Register restaurants, assign admins and choose subscription plans here.'),
    position: 'right'
  },
  {
    selector: '[data-tour="header-tour-trigger"]',
    title: t('walkthrough:owner.step2.title', 'Replay anytime'),
    description: t('walkthrough:owner.step2.description', 'Use the Show me around button in the header whenever you want to see this tour again.'),
    position: 'bottom'
  }
]);

// ============================================================================
// Component
// ============================================================================

interface RestaurantSummary {
  id: number;
  name: string;
  status: string;
  plan_type: string;
  currency: string;
  admin_name: string | null;
  todayRevenue: number;
  monthRevenue: number;
}

const SubscriptionBanner = styled.div<{ $type: 'trial' | 'warning' | 'danger' }>`
  padding: 12px 20px;
  border-radius: 8px;
  margin-bottom: 20px;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 14px;
  background: ${p => p.$type === 'danger' ? '#FEF2F2' : p.$type === 'warning' ? '#FFFBEB' : '#EFF6FF'};
  border: 1px solid ${p => p.$type === 'danger' ? '#FECACA' : p.$type === 'warning' ? '#FDE68A' : '#BFDBFE'};
  color: ${p => p.$type === 'danger' ? '#991B1B' : p.$type === 'warning' ? '#92400E' : '#1E40AF'};
`;

const OwnerDashboardPage: React.FC = () => {
  const ctxSwitchItem = useContextSwitchQuickAction();
  const { t } = useTranslation('owner');
  const displayRole = useRoleDisplayName();
  const navigate = useNavigate();
  // 안드로이드 앱(Play) 안: 구독 배지는 글자만(구독 탭으로 안 감) · 결제하라는 배너 문구 없음 (2026-11-18 · utils/playApp)
  const playApp = usePlayApp();
  const goSubscription = playApp ? undefined : () => navigate('/pos/profile?tab=subscription');
  const badgeStyle: React.CSSProperties | undefined = playApp ? { cursor: 'default' } : undefined;
  const { user } = useAuth();
  const { paymentStatus } = usePaymentStatus();
  const [loading, setLoading] = useState(true);
  const [chartPeriod, setChartPeriod] = useState('month');
  const { items: setupItems } = useSetupStatus({ role: user?.role || '' });

  const [stats, setStats] = useState({
    totalRestaurants: 0,
    todayRevenue: 0,
    monthRevenue: 0,
    monthOrders: 0,
    pendingInvoices: 0,
    avgOrderValue: 0,
    bestRestaurant: '-',
    activeRestaurants: 0,
  });

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [compareData, setCompareData] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<DashboardAlert[]>([]);
  const [subscriptionInfo, setSubscriptionInfo] = useState<{ planType?: string; status?: string; daysLeft?: number }>({});
  const [currency, setCurrency] = useState('MYR');
  // 알림 줄에만 쓴다 — 대시보드가 이 값을 기다렸다가 알림을 만든다(예전엔 늦게 와서 처음 열 때 공지·문의 알림이 빠졌다)
  const badgeRef = useRef({ systemInquiry: 0, operationInquiry: 0, notices: 0, invoices: 0 });

  useEffect(() => {
    fetchDashboardData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchBadgeCounts = async () => {
    try {
      const token = getAuthToken();
      if (!token) return;
      const res = await fetch('/api/badge-counts', { headers: { 'Authorization': `Bearer ${token}` } });
      if (res.ok) {
        const data = await res.json();
        if (data.success) badgeRef.current = data.data;
      }
    } catch { /* silent */ }
  };

  useEffect(() => {
    fetchCompareData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartPeriod]);

  // 숫자가 저절로 바뀌게
  useLiveStats(async () => { await fetchDashboardData(true); }, { busy: loading, intervalMs: LIVE_DASHBOARD_MS });

  const getHeaders = () => ({
    'Authorization': `Bearer ${getAuthToken()}`,
    'Content-Type': 'application/json'
  });

  const beginCompare = useLatestRun();
  // 자동 갱신(quiet)은 «Loading» 을 띄우지 않고, 실패하면 화면의 숫자를 그대로 둔다 — hooks/useLiveStats
  const fetchDashboardData = async (quiet = false) => {
    const fetch = fetchFor(quiet);
    const badges = fetchBadgeCounts();
    const isLatestCompare = beginCompare();
    try {
      if (!quiet) setLoading(true);
      const headers = getHeaders();

      const [dashRes, compareRes, invoicesRes] = await Promise.all([
        fetch('/api/owner/dashboard', { headers }),
        fetch(`/api/owner/statistics/compare?period=${chartPeriod}`, { headers }),
        fetch('/api/owner/invoices?status=overdue', { headers }),
      ]);

      const [dashData, compareResult, overdueData] = await Promise.all([
        dashRes.json(), compareRes.json(), invoicesRes.json(),
      ]);

      const dash = dashData.data || dashData;
      const restaurantList: RestaurantSummary[] = dash.restaurants || [];
      setRestaurants(restaurantList);

      if (restaurantList.length > 0 && restaurantList[0].currency) {
        setCurrency(restaurantList[0].currency);
      }

      const compare = (Array.isArray(compareResult?.data) ? compareResult.data : Array.isArray(compareResult) ? compareResult : []);
      if (isLatestCompare()) setCompareData(compare);

      const totalRevenue = compare.reduce((sum: number, r: any) => sum + parseFloat(r.revenue || 0), 0);
      const totalOrders = compare.reduce((sum: number, r: any) => sum + (r.orderCount || 0), 0);
      const avgOrderVal = totalOrders > 0 ? totalRevenue / totalOrders : 0;
      const bestRest = compare.length > 0
        ? compare.reduce((best: any, r: any) => parseFloat(r.revenue || 0) > parseFloat(best.revenue || 0) ? r : best, compare[0])
        : null;

      const overdue = overdueData.data || [];
      const overdueCount = Array.isArray(overdue) ? overdue.length : 0;
      const activeCount = restaurantList.filter((r: RestaurantSummary) => r.status !== 'inactive').length;

      setStats({
        totalRestaurants: dash.totalRestaurants || restaurantList.length,
        todayRevenue: dash.todayRevenue || 0,
        monthRevenue: dash.monthRevenue || 0,
        monthOrders: dash.totalOrders || totalOrders,
        pendingInvoices: dash.pendingInvoices || 0,
        avgOrderValue: avgOrderVal,
        bestRestaurant: bestRest?.restaurantName || '-',
        activeRestaurants: activeCount,
      });

      // Alerts
      const alertList: DashboardAlert[] = [];
      if (overdueCount > 0) {
        alertList.push({ type: 'warning', title: (t) => t('brand:brandGeneralDashboard.overdueInvoices'), message: (t) => t('owner:ui.ownerDashboard.alertOverdueMsg', { count: overdueCount }), link: '/pos/owner/invoices' });
      }
      if ((dash.pendingInvoices || 0) > 0) {
        alertList.push({ type: 'info', title: (t) => t('owner:ownerDashboardPage.pendingInvoices'), message: (t) => t('owner:ui.ownerDashboard.alertPendingMsg', { count: dash.pendingInvoices }), link: '/pos/owner/invoices' });
      }
      const inactiveRestaurants = restaurantList.filter((r: RestaurantSummary) => r.status === 'inactive');
      if (inactiveRestaurants.length > 0) {
        alertList.push({ type: 'warning', title: (t) => t('owner:ui.ownerDashboard.alertInactiveTitle'), message: (t) => t('owner:ui.ownerDashboard.alertInactiveMsg', { count: inactiveRestaurants.length }), link: '/pos/owner/restaurants' });
      }
      const noRevenueToday = restaurantList.filter((r: RestaurantSummary) => (r.todayRevenue || 0) === 0 && r.status === 'active');
      if (noRevenueToday.length > 0 && noRevenueToday.length < restaurantList.length) {
        alertList.push({ type: 'info', title: (t) => t('owner:ui.ownerDashboard.alertNoOrdersTitle'), message: (t) => t('owner:ui.ownerDashboard.alertNoOrdersMsg', { count: noRevenueToday.length }), link: '/pos/owner/restaurants' });
      }
      await badges;
      const badgeCounts = badgeRef.current;
      if (badgeCounts.notices > 0) {
        alertList.push({ type: 'info', title: (t) => t('settings:restaurantDashboard.unreadNotices'), message: (t) => t('owner:ui.ownerDashboard.alertNoticesMsg', { count: badgeCounts.notices }), link: '/pos/owner/notices' });
      }
      if (badgeCounts.systemInquiry > 0) {
        alertList.push({ type: 'info', title: (t) => t('common:nav.systemInquiry'), message: (t) => t('owner:ui.ownerDashboard.alertSystemInquiryMsg', { count: badgeCounts.systemInquiry }), link: '/pos/owner/system-inquiry' });
      }
      if (badgeCounts.operationInquiry > 0) {
        alertList.push({ type: 'info', title: (t) => t('common:nav.operationInquiry'), message: (t) => t('owner:ui.ownerDashboard.alertOperationInquiryMsg', { count: badgeCounts.operationInquiry }), link: '/pos/owner/operation-inquiry' });
      }
      if (alertList.length === 0) {
        alertList.push({ type: 'success', title: (t) => t('owner:ui.ownerDashboard.alertAllClearTitle'), message: (t) => t('owner:ui.ownerDashboard.alertAllClearMsg') });
      }
      setAlerts(alertList);

      // Subscription info
      try {
        const subRes = await fetch('/api/restaurants/subscription-status', { headers });
        const subData = await subRes.json();
        const s = subData.data || subData;
        const userRes2 = await fetch(`/api/users/${user?.id}`, { headers });
        const uData = await userRes2.json();
        const u = uData.data || uData;
        setSubscriptionInfo({
          planType: u.plan_type,
          status: s.subscriptionStatus,
          daysLeft: u.subscription_end ? Math.ceil((new Date(u.subscription_end).getTime() - Date.now()) / (1000 * 60 * 60 * 24)) : undefined
        });
      } catch (e) { /* silent */ }
    } catch (error) {
      console.error('Error fetching dashboard:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchCompareData = async () => {
    const isLatestCompare = beginCompare();
    try {
      const headers = getHeaders();
      const res = await fetch(`/api/owner/statistics/compare?period=${chartPeriod}`, { headers });
      const data = await res.json();
      if (isLatestCompare()) setCompareData(Array.isArray(data.data) ? data.data : Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Error fetching compare data:', error);
    }
  };

  const barData = compareData.map((r: any) => ({
    name: (r.restaurantName || 'Unknown').length > 12
      ? (r.restaurantName || 'Unknown').substring(0, 12) + '...'
      : (r.restaurantName || 'Unknown'),
    revenue: parseFloat(r.revenue || 0),
    orders: r.orderCount || 0,
  }));

  const pieData = compareData
    .filter((r: any) => parseFloat(r.revenue || 0) > 0)
    .map((r: any) => ({ name: r.restaurantName || 'Unknown', value: parseFloat(r.revenue || 0) }));

  if (loading) {
    return (
      <Container>
        <Header><Title>{t('owner:ownerDashboardPage.ownerDashboard')}</Title></Header>
        <Content>
          <div style={{ textAlign: 'center', padding: '40px' }}>{t('owner:ownerDashboardPage.loadingDashboard')}</div>
        </Content>
      </Container>
    );
  }

  return (
    <Container>
      <Walkthrough tourKey="owner_dashboard" steps={ownerTourSteps(t)} version={1} autoStart />
      <Header>
        <Title>{t('owner:ownerDashboardPage.ownerDashboard')}</Title>
        <TourTrigger tourKey="owner_dashboard" />
        {subscriptionInfo.planType && (
          <Subtitle>
            <span>{subscriptionInfo.planType}</span>
            {(() => {
              const s = subscriptionInfo;
              if (s.status === 'trial') return <SubscriptionBadge variant="trial" onClick={goSubscription} style={badgeStyle}>{t('common:status.trial')}{s.daysLeft !== undefined ? ` • ${s.daysLeft > 0 ? t('owner:ui.ownerDashboard.daysLeft', { count: s.daysLeft }) : t('owner:ownerDashboardPage.expired')}` : ''}</SubscriptionBadge>;
              if (s.status === 'active' && s.daysLeft !== undefined) {
                if (s.daysLeft <= 0) return <SubscriptionBadge variant="expired" onClick={goSubscription} style={badgeStyle}>{t('owner:ownerDashboardPage.expired')}</SubscriptionBadge>;
                if (s.daysLeft <= 30) return <SubscriptionBadge variant="expiring" onClick={goSubscription} style={badgeStyle}>{t('owner:ui.ownerDashboard.daysLeft', { count: s.daysLeft })}</SubscriptionBadge>;
                return <SubscriptionBadge variant="active" onClick={goSubscription} style={badgeStyle}>{t('owner:ui.ownerDashboard.daysLeft', { count: s.daysLeft })}</SubscriptionBadge>;
              }
              if (s.status === 'expired' || s.status === 'suspended') return <SubscriptionBadge variant="expired" onClick={goSubscription} style={badgeStyle}>{statusLabel(t, s.status)}</SubscriptionBadge>;
              return <SubscriptionBadge variant="active" onClick={goSubscription} style={badgeStyle}>{t('owner:ownerDashboardPage.active')}</SubscriptionBadge>;
            })()}
          </Subtitle>
        )}
      </Header>

      <Content>
        {user?.id && (
          <WelcomeModal
            userKey={user.id}
            userName={user.fullName || user.username}
            roleLabel={displayRole(user.role)}
            items={setupItems}
          />
        )}
        {setupItems.length > 0 && <SetupGuide items={setupItems} entityId={user?.id} />}
        {/* Subscription Status Banner */}
        {!playApp && paymentStatus.subscriptionStatus === 'trial' && paymentStatus.trialEndDate && (
          <SubscriptionBanner $type="trial">
            {t('owner:ui.ownerDashboard.trialBanner', { date: tzFormatDate(paymentStatus.trialEndDate, null) })}
          </SubscriptionBanner>
        )}
        {paymentStatus.restrictionLevel === 'warning' && (
          <SubscriptionBanner $type="warning">
            {playApp ? t('common:appUnavailable.overdue') : <>{t('owner:ui.ownerDashboard.overdueBanner', { days: paymentStatus.overdueDays, amount: paymentStatus.currency ? formatCurrency(paymentStatus.overdueAmount, paymentStatus.currency) : `$${paymentStatus.overdueAmount}` })}</>}
          </SubscriptionBanner>
        )}
        {(paymentStatus.restrictionLevel === 'partial' || paymentStatus.restrictionLevel === 'blocked') && (
          <SubscriptionBanner $type="danger">
            {paymentStatus.restrictionLevel === 'blocked'
              ? (playApp ? t('common:appUnavailable.suspended') : t('owner:ui.ownerDashboard.suspendedBanner'))
              : t('owner:ui.ownerDashboard.partialBanner', { days: paymentStatus.overdueDays })}
          </SubscriptionBanner>
        )}

        {/* KPI Cards */}
        <DashboardStatsGrid>
          <DashboardStatCard color="#635BFF">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.myRestaurants')}</DashboardStatLabel>
            <DashboardStatValue>{stats.totalRestaurants}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#059669">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.todaysRevenue')}</DashboardStatLabel>
            <DashboardStatValue>{formatCurrency(stats.todayRevenue, currency)}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#10B981">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.monthlyRevenue')}</DashboardStatLabel>
            <DashboardStatValue>{formatCurrency(stats.monthRevenue, currency)}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#2563EB">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.monthlyOrders')}</DashboardStatLabel>
            <DashboardStatValue>{stats.monthOrders.toLocaleString()}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#F59E0B">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.pendingInvoices')}</DashboardStatLabel>
            <DashboardStatValue>{stats.pendingInvoices}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#7C3AED">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.avgOrderValue')}</DashboardStatLabel>
            <DashboardStatValue>{formatCurrency(stats.avgOrderValue, currency)}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#DC2626">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.bestRestaurant')}</DashboardStatLabel>
            <DashboardStatValue style={{ fontSize: stats.bestRestaurant.length > 15 ? '16px' : undefined }}>
              {stats.bestRestaurant}
            </DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#059669">
            <DashboardStatLabel>{t('owner:ownerDashboardPage.activeRestaurants')}</DashboardStatLabel>
            <DashboardStatValue>{stats.activeRestaurants}</DashboardStatValue>
          </DashboardStatCard>
        </DashboardStatsGrid>

        {/* Chart + Notifications */}
        <MainGrid>
          <ChartContainer>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
              <h3 style={{ margin: 0 }}>{t('owner:ownerDashboardPage.revenueComparison')}</h3>
              <div style={{ display: 'flex', gap: '8px' }}>
                {(['week', 'month', 'year'] as const).map(p => (
                  <button
                    key={p}
                    onClick={() => setChartPeriod(p)}
                    style={{
                      padding: '6px 12px',
                      minHeight: '32px',
                      background: chartPeriod === p ? '#635BFF' : 'transparent',
                      color: chartPeriod === p ? 'white' : '#4B5563',
                      border: '1px solid #C7CED6',
                      borderRadius: '6px',
                      cursor: 'pointer',
                      fontSize: '13px'
                    }}
                  >
                    {t(`common:time.${p}`)}
                  </button>
                ))}
              </div>
            </div>
            {barData.length > 0 ? (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={barData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F4F8" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#4B5563' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#4B5563' }} tickFormatter={(v) => v >= 1000 ? `${Number((v / 1000).toFixed(v % 1000 === 0 ? 0 : 1))}k` : v} />
                  <Tooltip
                    formatter={(value: any, name: string) => [
                      name === 'revenue' ? formatCurrency(value, currency) : value,
                      name === 'revenue' ? t('owner:ownerPerformance.revenue') : t('owner:ownerPerformance.orders')
                    ]}
                    labelStyle={{ color: '#0A2540', fontWeight: 600 }}
                    contentStyle={{ borderRadius: 8, border: '1px solid #C7CED6' }}
                  />
                  <Bar dataKey="revenue" fill="#635BFF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <LoadingContainer>{t('owner:ownerDashboardPage.noComparisonDataAvailable')}</LoadingContainer>
            )}
          </ChartContainer>

          <AlertsPanel>
            <h3>{t('owner:ownerDashboardPage.notifications')}</h3>
            <AlertsList>
              {alerts.map((alert, idx) => (
                <Alert key={idx} type={alert.type} onClick={() => alert.link && navigate(alert.link)}>
                  <AlertContent>
                    <AlertTitle type={alert.type}>{alert.title(t)}</AlertTitle>
                    <AlertDescription>{alert.message(t)}</AlertDescription>
                  </AlertContent>
                </Alert>
              ))}
            </AlertsList>
          </AlertsPanel>
        </MainGrid>

        {/* Quick Actions */}
        <QuickActionsSection>
          <h3>{t('owner:ownerDashboardPage.quickActions')}</h3>
          <QuickActionsGrid>
            <QuickActionCard onClick={() => navigate('/pos/owner/restaurants')}>
              <div className="icon">◐</div>
              <div className="title">{t('owner:ownerDashboardPage.restaurants')}</div>
              <div className="description">{t('owner:ownerDashboardPage.restaurantManagement')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/owner/invoices')}>
              <div className="icon">▦</div>
              <div className="title">{t('owner:ownerDashboardPage.invoices')}</div>
              <div className="description">{t('owner:ownerDashboardPage.invoiceManagement')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/owner/performance')}>
              <div className="icon">◈</div>
              <div className="title">{t('owner:ownerDashboardPage.performance')}</div>
              <div className="description">{t('owner:ownerDashboardPage.performanceAnalytics')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/owner/reports')}>
              <div className="icon">☰</div>
              <div className="title">{t('owner:ownerDashboardPage.reports')}</div>
              <div className="description">{t('owner:ownerDashboardPage.detailedReports')}</div>
            </QuickActionCard>
                      {/* 컨텍스트 전환 — 고를 자격이 2개 이상일 때만 나타난다(설계 §6.2) */}
            {ctxSwitchItem && (
              <QuickActionCard onClick={ctxSwitchItem.onClick}>
                <div className="icon">{ctxSwitchItem.icon}</div>
                <div className="title">{ctxSwitchItem.title}</div>
                <div className="description">{ctxSwitchItem.desc}</div>
              </QuickActionCard>
            )}
</QuickActionsGrid>
        </QuickActionsSection>

        {/* Revenue Distribution Chart */}
        <ChartGrid>
          <ChartCard>
            <ChartHeader>
              <ChartTitle>{t('owner:ownerDashboardPage.revenueDistribution')}</ChartTitle>
            </ChartHeader>
            {pieData.length > 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '24px' }}>
                <ResponsiveContainer width="50%" height={220}>
                  <PieChart>
                    <Pie data={pieData} cx="50%" cy="50%" innerRadius={60} outerRadius={100} paddingAngle={2} dataKey="value">
                      {pieData.map((_: any, index: number) => (
                        <Cell key={index} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value: any) => formatCurrency(value, currency)} />
                  </PieChart>
                </ResponsiveContainer>
                <div style={{ flex: 1 }}>
                  {pieData.map((item: any, idx: number) => (
                    <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 13, color: '#1F2937' }}>
                      <div style={{ width: 10, height: 10, borderRadius: 2, background: PIE_COLORS[idx % PIE_COLORS.length], flexShrink: 0 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{item.name}</span>
                      <span style={{ fontWeight: 600, flexShrink: 0 }}>{formatCurrency(item.value, currency)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <LoadingContainer>{t('owner:ownerDashboardPage.noRevenueDataAvailable')}</LoadingContainer>
            )}
          </ChartCard>
        </ChartGrid>

        {/* Restaurant Performance Cards */}
        <SectionTitle>{t('owner:ownerDashboardPage.restaurantPerformance')}</SectionTitle>
        <RestaurantGrid>
          {restaurants.map(restaurant => (
            <RestaurantCard
              key={restaurant.id}
              onClick={() => navigate(`/pos/owner/reports?tab=sales&restaurantId=${restaurant.id}`)}
            >
              <CardHeader>
                <div>
                  <RestaurantName>{restaurant.name}{restaurant.branch_name && <span style={{ fontSize: '12px', fontWeight: 500, color: '#4B5563', background: '#F1F4F8', padding: '1px 8px', borderRadius: '4px', marginLeft: '6px' }}>{restaurant.branch_name}</span>}</RestaurantName>
                  <AdminName>{restaurant.admin_name || t('owner:ui.ownerDashboard.noAdmin')}</AdminName>
                </div>
                <StatusBadge status={restaurant.status}>{statusLabel(t, restaurant.status)}</StatusBadge>
              </CardHeader>
              <CardStats>
                <div>
                  <CardStatLabel>{t('owner:ownerDashboardPage.today')}</CardStatLabel>
                  <CardStatValue>{formatCurrency(restaurant.todayRevenue, restaurant.currency || currency)}</CardStatValue>
                </div>
                <div>
                  <CardStatLabel>{t('owner:ownerDashboardPage.thisMonth')}</CardStatLabel>
                  <CardStatValue>{formatCurrency(restaurant.monthRevenue, restaurant.currency || currency)}</CardStatValue>
                </div>
              </CardStats>
            </RestaurantCard>
          ))}
        </RestaurantGrid>
      </Content>
    </Container>
  );
};

export default OwnerDashboardPage;
