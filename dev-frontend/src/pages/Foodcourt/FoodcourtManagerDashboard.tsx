import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import { Header, Title } from '../../components/UI/PageComponents';
import { DashboardStatsGrid, DashboardStatCard, DashboardStatLabel, DashboardStatValue } from '../../components/UI';
import { DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty, DataTableScroll } from '../../components/UI/DataTable';
import { useAuth } from '../../contexts/AuthContext';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import { formatCurrency } from '../../utils/currency';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { getTodayInTimezone } from '../../utils/timezone';
import { localDateKey, restaurantTimeZone } from '../../utils/orderLocalTime';
import { isSalesOrder, orderRevenueAmount } from '../../utils/orderRevenue';
import { useLiveStats, useFullReloadDue } from '../../hooks/useLiveStats';
import { fetchFor, fetchRecentOrders, LIVE_DASHBOARD_MS, replaceRecentOrders } from '../../utils/liveStats';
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
  gap: 12px;
  font-size: 14px;
  color: #4B5563;
  margin: 8px 0 0 16px;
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
  padding: 24px;
  border: 1px solid #C7CED6;

  h3 {
    margin: 0 0 20px 0;
    color: #0A2540;
    font-size: 18px;
    font-weight: 600;
  }

  /* 2026-11-10 같은 기능 형제 화면과 같은 폰 규칙 */
  @media (max-width: 768px) {
    padding: 20px;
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

const SummaryItem = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 0;
  border-bottom: 1px solid #F1F4F8;

  &:last-child {
    border-bottom: none;
  }
`;

const SummaryLabel = styled.span`
  font-size: 14px;
  color: #4B5563;
`;

const SummaryValue = styled.span`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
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

const RecentOrdersSection = styled.div`
  h3 {
    background: white;
    padding: 20px 24px;
    margin: 0;
    color: #0A2540;
    font-size: 18px;
    font-weight: 600;
    border: 1px solid #C7CED6;
    border-radius: 16px 16px 0 0;
  }
`;

const StatusBadge = styled.span<{ status: string }>`
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  ${props => {
    switch (props.status) {
      case 'active': return 'background: #D1FAE5; color: #065F46;';
      case 'trial': return 'background: #DBEAFE; color: #1E40AF;';
      case 'expired': return 'background: #FEE2E2; color: #991B1B;';
      case 'suspended': return 'background: #FEF3C7; color: #92400E;';
      default: return 'background: #F1F4F8; color: #4B5563;';
    }
  }}
`;

// ============================================================================
// Component
// ============================================================================

interface TenantSummary {
  id: number;
  name: string;
  branch_name?: string | null;
  status: string;
  address: string;
  cuisine: string;
  planType: string;
  adminName: string;
  todayOrders: number;
  todayRevenue: number;
  monthlyRevenue: number;
}

const FoodcourtManagerDashboard: React.FC = () => {
  const { t } = useTranslation('common');
  const navigate = useNavigate();
  const { user } = useAuth();
  const [tenants, setTenants] = useState<TenantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [foodcourtName, setFoodcourtName] = useState('');
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');
  const [alerts, setAlerts] = useState<Array<{ type: 'warning' | 'error' | 'info' | 'success'; title: string; message: string; link?: string }>>([]);

  useEffect(() => {
    if (defaultCurrency) setSelectedCurrency(defaultCurrency);
  }, [defaultCurrency]);

  // 이달 주문 — 자동 갱신 때는 최근 것만 갈아 끼우고, 10분에 한 번 전체를 다시 받는다
  const monthOrders = useRef<any[]>([]);
  const { markFull, fullDue } = useFullReloadDue();
  const loadMonthOrders = async (quiet: boolean, url: string): Promise<any[]> => {
    const token = getAuthToken();
    if (quiet && !fullDue()) {
      const recent = await fetchRecentOrders(token);
      monthOrders.current = replaceRecentOrders(monthOrders.current, recent.orders, recent.from);
    } else {
      const res = await fetchFor(quiet)(url, { headers: { 'Authorization': `Bearer ${token}` } });
      const json = res.ok ? await res.json() : [];
      monthOrders.current = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : [];
      if (res.ok) markFull();
    }
    return monthOrders.current;
  };

  // 자동 갱신(quiet)은 «Loading» 을 띄우지 않고, 실패하면 화면의 숫자를 그대로 둔다 — hooks/useLiveStats
  const fetchData = async (quiet = false) => {
    const fetch = fetchFor(quiet);
    try {
      const token = getAuthToken();
      const headers = { 'Authorization': `Bearer ${token}` };

      // Fetch foodcourt info
      const fcRes = await fetch('/api/foodcourts', { headers });
      if (fcRes.ok) {
        const foodcourts = await fcRes.json();
        const fcData = Array.isArray(foodcourts) ? foodcourts : (foodcourts.data || []);
        if (fcData.length > 0) {
          setFoodcourtName(fcData[0].name || '');
        }
      }

      // Fetch restaurants (API filters by user role automatically)
      const restRes = await fetch('/api/restaurants', { headers });
      if (restRes.ok) {
        const restData = await restRes.json();

        // Fetch orders for today's stats
        // 이달 주문 전부(limit=0) — 기본 50건만 받으면 «이달 매출» 이 최근 50건 합이 된다(2026-12-15).
        //   시작은 지난달 말일(UTC) — 매장 시간대가 UTC 보다 앞서도 이달 1일 자정 주문이 빠지지 않게.
        const nowUtc = new Date();
        const qStart = new Date(Date.UTC(nowUtc.getUTCFullYear(), nowUtc.getUTCMonth(), 0)).toISOString().slice(0, 10);
        const qEnd = new Date(nowUtc.getTime() + 86400000).toISOString().slice(0, 10);
        const [orders, invoicesRes, badgeRes] = await Promise.all([
          loadMonthOrders(quiet, `/api/orders?start_date=${qStart}&end_date=${qEnd}&limit=0`),
          fetch('/api/invoices', { headers }),
          fetch('/api/badge-counts', { headers }),
        ]);

        const invoicesData = invoicesRes.ok ? await invoicesRes.json() : { data: [] };
        const invoices = (Array.isArray(invoicesData?.data) ? invoicesData.data : Array.isArray(invoicesData) ? invoicesData : []);
        const overdueInvoices = invoices.filter((inv: any) => inv.status === 'overdue').length;
        const pendingInvoices = invoices.filter((inv: any) => inv.status === 'pending_payment' || inv.status === 'sent').length;

        let fetchedBadges = { systemInquiry: 0, operationInquiry: 0, notices: 0, invoices: 0 };
        if (badgeRes.ok) {
          const badgeData = await badgeRes.json();
          if (badgeData.success) fetchedBadges = badgeData.data;
        }

        const transformed: TenantSummary[] = restData.map((r: any) => {
          const restaurantOrders = orders.filter((o: any) =>
            o.restaurant_id?.toString() === r.id?.toString()
          );
          // «오늘»·«이달» = 매장 시간대 날짜(UTC 날짜로 잡으면 매장 자정 뒤 몇 시간 동안 전날이 보임 · 2026-12-13)
          const tz = restaurantTimeZone(r);
          const todayKey = getTodayInTimezone(tz);
          const monthKey = `${todayKey.slice(0, 8)}01`;
          const todayOrders = restaurantOrders.filter((o: any) =>
            localDateKey(o.order_date, tz) === todayKey
          );
          const todayRevenue = todayOrders.reduce((sum: number, o: any) =>
            sum + (isSalesOrder(o) ? orderRevenueAmount(o) : 0), 0 // 매출 = 완료/서빙 주문 · 스탭밀 몫 뺌 (utils/orderRevenue)
          );
          const monthlyOrders = restaurantOrders.filter((o: any) => {
            const k = localDateKey(o.order_date, tz);
            return !!k && k >= monthKey && k <= todayKey;
          });
          const monthlyRevenue = monthlyOrders.reduce((sum: number, o: any) =>
            sum + (isSalesOrder(o) ? orderRevenueAmount(o) : 0), 0 // 매출 = 완료/서빙 주문 · 스탭밀 몫 뺌 (utils/orderRevenue)
          );

          return {
            id: r.id,
            name: r.name,
            branch_name: r.branch_name || null,
            status: r.status || 'active',
            address: r.address || 'No address',
            cuisine: r.cuisine || 'Various',
            planType: r.plan_type || r.planType || 'Basic Plan',
            adminName: r.admin_name || r.managerName || '-',
            todayOrders: todayOrders.length,
            todayRevenue,
            monthlyRevenue
          };
        });

        setTenants(transformed);

        // Build alerts
        const alertList: Array<{ type: 'warning' | 'error' | 'info' | 'success'; title: string; message: string; link?: string }> = [];
        if (overdueInvoices > 0) {
          alertList.push({ type: 'warning', title: 'Overdue Invoices', message: `${overdueInvoices} invoice(s) need attention`, link: '/pos/foodcourt/invoices' });
        }
        if (pendingInvoices > 0) {
          alertList.push({ type: 'info', title: 'Pending Invoices', message: `${pendingInvoices} invoice(s) pending payment`, link: '/pos/foodcourt/invoices' });
        }
        const noOrderTenants = transformed.filter((t) => t.todayOrders === 0);
        if (noOrderTenants.length > 0) {
          alertList.push({ type: 'info', title: 'No Orders Today', message: `${noOrderTenants.length} tenant(s) with no orders today`, link: '/pos/manager/restaurants' });
        }
        if (fetchedBadges.notices > 0) {
          alertList.push({ type: 'info', title: 'Unread Notices', message: `${fetchedBadges.notices} unread notice(s)`, link: '/pos/foodcourt/notices' });
        }
        if (fetchedBadges.systemInquiry > 0) {
          alertList.push({ type: 'info', title: 'System Inquiry', message: `${fetchedBadges.systemInquiry} inquiry(s) with new replies`, link: '/pos/foodcourt/system-inquiry' });
        }
        if (alertList.length === 0) {
          alertList.push({ type: 'success', title: 'All Clear', message: 'All systems running smoothly. No issues detected.' });
        }
        setAlerts(alertList);
      }
    } catch (error) {
      console.error('Error fetching foodcourt manager data:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // 숫자가 저절로 바뀌게
  useLiveStats(async () => { if (user) await fetchData(true); }, { busy: loading, intervalMs: LIVE_DASHBOARD_MS });

  const totalTenants = tenants.length;
  const activeTenants = tenants.filter(r => r.status === 'active').length;
  const totalTodayRevenue = tenants.reduce((sum, r) => sum + r.todayRevenue, 0);
  const totalTodayOrders = tenants.reduce((sum, r) => sum + r.todayOrders, 0);
  const totalMonthlyRevenue = tenants.reduce((sum, r) => sum + r.monthlyRevenue, 0);
  const occupancyRate = totalTenants > 0 ? Math.round((activeTenants / totalTenants) * 100) : 0;

  if (loading) {
    return (
      <Container>
        <Header><Title>{t('common:foodcourtManagerDashboard.foodcourtManagerDashboard')}</Title></Header>
        <Content>
          <div style={{ textAlign: 'center', padding: '40px' }}>{t('common:foodcourtManagerDashboard.loadingDashboard')}</div>
        </Content>
      </Container>
    );
  }

  return (
    <Container>
      <Header>
        <Title>{t('common:foodcourtManagerDashboard.foodcourtManagerDashboard')}</Title>
        {foodcourtName && (
          <Subtitle>
            <span>{foodcourtName}</span>
          </Subtitle>
        )}
      </Header>

      <Content>
        {/* KPI Cards */}
        <DashboardStatsGrid>
          <DashboardStatCard color="#059669">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.totalTenants')}</DashboardStatLabel>
            <DashboardStatValue>{totalTenants}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#10B981">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.activeTenants')}</DashboardStatLabel>
            <DashboardStatValue>{activeTenants}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#F59E0B">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.todaysRevenue')}</DashboardStatLabel>
            <DashboardStatValue>{formatCurrency(totalTodayRevenue, selectedCurrency)}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#2563EB">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.todaysOrders')}</DashboardStatLabel>
            <DashboardStatValue>{totalTodayOrders}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#7C3AED">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.monthlyRevenue')}</DashboardStatLabel>
            <DashboardStatValue>{formatCurrency(totalMonthlyRevenue, selectedCurrency)}</DashboardStatValue>
          </DashboardStatCard>
          <DashboardStatCard color="#EA580C">
            <DashboardStatLabel>{t('common:foodcourtManagerDashboard.occupancyRate')}</DashboardStatLabel>
            <DashboardStatValue>{occupancyRate}%</DashboardStatValue>
          </DashboardStatCard>
        </DashboardStatsGrid>

        {/* Summary + Notifications */}
        <MainGrid>
          <ChartContainer>
            <h3>{t('common:foodcourtManagerDashboard.foodcourtSummary')}</h3>
            <SummaryItem>
              <SummaryLabel>{t('common:foodcourtManagerDashboard.monthlyRevenue')}</SummaryLabel>
              <SummaryValue>{formatCurrency(totalMonthlyRevenue, selectedCurrency)}</SummaryValue>
            </SummaryItem>
            <SummaryItem>
              <SummaryLabel>{t('common:foodcourtManagerDashboard.occupancyRate')}</SummaryLabel>
              <SummaryValue>{occupancyRate}%</SummaryValue>
            </SummaryItem>
            <SummaryItem>
              <SummaryLabel>{t('common:foodcourtManagerDashboard.activeTenants')}</SummaryLabel>
              <SummaryValue>{activeTenants} / {totalTenants}</SummaryValue>
            </SummaryItem>
            <SummaryItem>
              <SummaryLabel>{t('common:foodcourtManagerDashboard.todaysTotalOrders')}</SummaryLabel>
              <SummaryValue>{totalTodayOrders}</SummaryValue>
            </SummaryItem>
          </ChartContainer>

          <AlertsPanel>
            <h3>{t('common:foodcourtManagerDashboard.notifications')}</h3>
            <AlertsList>
              {alerts.map((alert, idx) => (
                <Alert key={idx} type={alert.type} onClick={() => alert.link && navigate(alert.link)}>
                  <AlertContent>
                    <AlertTitle type={alert.type}>{alert.title}</AlertTitle>
                    <AlertDescription>{alert.message}</AlertDescription>
                  </AlertContent>
                </Alert>
              ))}
            </AlertsList>
          </AlertsPanel>
        </MainGrid>

        {/* Quick Actions */}
        <QuickActionsSection>
          <h3>{t('common:foodcourtManagerDashboard.quickActions')}</h3>
          <QuickActionsGrid>
            <QuickActionCard onClick={() => navigate('/pos/manager/restaurants')}>
              <div className="icon">◐</div>
              <div className="title">{t('common:foodcourtManagerDashboard.restaurants')}</div>
              <div className="description">{t('common:foodcourtManagerDashboard.tenantManagement')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/foodcourt/invoices')}>
              <div className="icon">▦</div>
              <div className="title">{t('common:foodcourtManagerDashboard.invoices')}</div>
              <div className="description">{t('common:foodcourtManagerDashboard.invoiceManagement')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/foodcourt/general/reports')}>
              <div className="icon">▲</div>
              <div className="title">{t('common:foodcourtManagerDashboard.statistics')}</div>
              <div className="description">{t('common:foodcourtManagerDashboard.performanceAnalytics')}</div>
            </QuickActionCard>
            <QuickActionCard onClick={() => navigate('/pos/manager/admins')}>
              <div className="icon">◆</div>
              <div className="title">{t('common:foodcourtManagerDashboard.restaurantAdmins')}</div>
              <div className="description">{t('common:foodcourtManagerDashboard.adminManagement')}</div>
            </QuickActionCard>
          </QuickActionsGrid>
        </QuickActionsSection>

        {/* Tenant Performance Table */}
        <RecentOrdersSection>
          <h3>{t('common:foodcourtManagerDashboard.tenantPerformance')}</h3>
        </RecentOrdersSection>
        {tenants.length === 0 ? (
          <DataTableEmpty>No tenants registered yet. Click "Manage Tenants" to add your first tenant restaurant.</DataTableEmpty>
        ) : (
          <DataTableScroll>
          <DataTable>
            <DataTableHead>
              <tr>
                <DataTableHeaderCell align="left">{t('common:foodcourtManagerDashboard.tenant')}</DataTableHeaderCell>
                <DataTableHeaderCell align="left">{t('common:foodcourtManagerDashboard.admin')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('common:foodcourtManagerDashboard.status')}</DataTableHeaderCell>
                <DataTableHeaderCell align="center">{t('common:foodcourtManagerDashboard.todaysOrders')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('common:foodcourtManagerDashboard.todaysRevenue')}</DataTableHeaderCell>
                <DataTableHeaderCell align="right">{t('common:foodcourtManagerDashboard.monthlyRevenue')}</DataTableHeaderCell>
              </tr>
            </DataTableHead>
            <tbody>
              {tenants.map((tenant) => (
                <DataTableRow key={tenant.id} onClick={() => navigate(`/pos/manager/reports?tab=sales&restaurantId=${tenant.id}&restaurantName=${encodeURIComponent(tenant.name)}`)} style={{ cursor: 'pointer' }}>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.tenant')} style={{ fontWeight: 600, color: '#0A2540' }}>{tenant.name}{tenant.branch_name && <span style={{ fontSize: '12px', fontWeight: 500, color: '#4B5563', background: '#F1F4F8', padding: '1px 8px', borderRadius: '4px', marginLeft: '6px' }}>{tenant.branch_name}</span>}</DataTableCell>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.admin')}>{tenant.adminName}</DataTableCell>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.status')} align="center">
                    <StatusBadge status={tenant.status}>{tenant.status}</StatusBadge>
                  </DataTableCell>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.todaysOrders')} align="center">{tenant.todayOrders}</DataTableCell>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.todaysRevenue')} align="right">{formatCurrency(tenant.todayRevenue, selectedCurrency)}</DataTableCell>
                  <DataTableCell data-label={t('common:foodcourtManagerDashboard.monthlyRevenue')} align="right" style={{ fontWeight: 600 }}>{formatCurrency(tenant.monthlyRevenue, selectedCurrency)}</DataTableCell>
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
          </DataTableScroll>
        )}
      </Content>
    </Container>
  );
};

export default FoodcourtManagerDashboard;
