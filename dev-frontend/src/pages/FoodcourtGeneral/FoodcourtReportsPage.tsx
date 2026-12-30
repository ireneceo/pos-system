import React, { useState, useEffect, useMemo } from 'react';
import styled from 'styled-components';
import { Header } from '../../components/UI/PageComponents';
import { useSearchParams } from 'react-router-dom';
import { StatsGrid, StatCard, StatValue, StatLabel, StatDescription } from '../../components/UI';
import { DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../components/UI/DataTable';
import { Tabs, Tab } from '../../components/Common/TabComponents';
import { useTabParam } from '../../hooks/useTabParam';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../utils/currency';
import { getRestaurantDisplayName } from '../../utils/restaurantDisplay';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import DatePeriodFilter, { PeriodType, calculatePeriodDateRange } from '../../components/Common/DatePeriodFilter';
import { useTranslation } from 'react-i18next';
import { getAuthToken } from '../../utils/auth';
// 매출 정의 단일 소스(f44885685) — 이 import 가 빠져 기간에 주문이 있으면 화면이 ErrorBoundary 로 죽었다(2026-10-01 mount sweep 발견)
import { isSalesOrder, isDeletedOrder, orderRevenueAmount, orderRevenueShare } from '../../utils/orderRevenue';
import { formatDateTime } from '../../utils/timezone';
import { monthLabelFromYM } from '../../components/Common/CalendarPicker';
import {
  LineChart, Line, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Legend
} from 'recharts';
import { useLiveStats, useLatestRun, useFullReloadDue } from '../../hooks/useLiveStats';
import { fetchFor, fetchRecentOrders, replaceRecentOrders } from '../../utils/liveStats';

// Styled Components
// 2026-11-10 반응형 점검: 원그래프 바깥 이름표가 폰(«…d 100%»)과 1366 노트북(사이드바 2단)에서 잘렸다 — 1400px 미만이면 이름표 대신 아래 범례
const PIE_NARROW = () => typeof window !== 'undefined' && window.innerWidth < 1400;
const ReportsContainer = styled.div`
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background-color: #F9FAFB;
  min-height: 100vh;
`;


const HeaderTitle = styled.h1`
  font-size: 24px;
  font-weight: 700;
  color: #0A2540;
  margin: 0;
  line-height: 1;

  @media (max-width: 768px) {
    font-size: 20px;
  }
`;

const FilterControlsWrapper = styled.div`
  background: #F9FAFB;
  padding: 24px 0;
  margin-bottom: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: center;

  @media (max-width: 768px) {
    gap: 12px;
    padding: 16px 0;
  }
`;

const Content = styled.main`
  padding: 32px;

  @media (max-width: 768px) {
    padding: 20px 16px;
  }
`;

const StatsRow = StatsGrid;

const ChartGrid = styled.div`
  display: grid;
  grid-template-columns: 2fr 1fr;
  gap: 24px;
  margin-bottom: 32px;

  @media (max-width: 1024px) {
    grid-template-columns: 1fr;
  }
`;

const ChartCard = styled.div`
  background: white;
  padding: 24px;
  border-radius: 8px;
  border: 1px solid #C7CED6;
`;

const ChartTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 20px;
`;

const TableCard = styled.div`
  background: white;
  padding: 24px;
  border-radius: 8px;
  border: 1px solid #C7CED6;
  /* 2026-11-10 보고서 4갈래 통일(RA 보고서와 같은 값): 폰 폭에서 표가 상자보다 넓으면 옆으로 밀어 본다(375px 455/341 잘림) */
  overflow-x: auto;

  @media (max-width: 600px) {
    padding: 16px 12px;
  }
`;

const Table = styled.table`
  width: 100%;
  border-collapse: collapse;
`;

const TableHeader = styled.th`
  padding: 12px 0;
  text-align: left;
  border-bottom: 1px solid #F4F6F9;
  font-size: 11px;
  color: #4B5563;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.3px;
`;

const TableCell = styled.td`
  padding: 12px 0;
  text-align: left;
  border-bottom: 1px solid #F4F6F9;
  font-size: 13px;
  color: #0A2540;
`;

const ProgressBar = styled.div<{ percentage: number }>`
  width: 100%;
  height: 4px;
  background: #F1F4F8;
  border-radius: 2px;
  overflow: hidden;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    left: 0;
    top: 0;
    height: 100%;
    width: ${props => props.percentage}%;
    background: #635BFF;
    transition: width 0.3s ease;
  }
`;

// Drilldown Table Styles
const DrilldownRow = styled.tr<{ level?: number; clickable?: boolean }>`
  background: ${props =>
    props.level === 0 ? '#F9FAFB' :
    props.level === 1 ? '#FFFFFF' :
    '#F1F4F8'};
  cursor: ${props => props.clickable ? 'pointer' : 'default'};
  transition: all 0.2s;

  &:hover {
    background: ${props => props.clickable ? '#F4F6F9' : 'inherit'};
  }
`;

const DrilldownCell = styled.td<{ level?: number; bold?: boolean }>`
  padding: 12px 16px;
  text-align: left;
  border-bottom: 1px solid #F1F4F8;
  font-size: 13px;
  color: ${props => props.bold ? '#0A2540' : '#4B5563'};
  font-weight: ${props => props.bold ? 600 : 400};
  padding-left: ${props => props.level ? `${16 + (props.level * 24)}px` : '16px'};
`;

const ExpandIcon = styled.span<{ expanded?: boolean }>`
  display: inline-block;
  margin-right: 8px;
  transition: transform 0.2s;
  transform: ${props => props.expanded ? 'rotate(90deg)' : 'rotate(0deg)'};
  color: #4B5563;
`;

// Brand/Restaurant Filter Dropdown Styles
const DropdownContainer = styled.div`
  position: relative;
  flex: 0 0 180px;

  @media (max-width: 600px) {
    flex: 1 1 100%;
    width: 100%;
  }
`;

const DropdownInput = styled.input`
  padding: 8px 12px;
  border: 1px solid #C7CED6;
  border-radius: 6px;
  font-size: 14px;
  background: white;
  cursor: pointer;
  width: 100%;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }

  &:hover {
    border-color: #6B7280;
  }
`;

const DropdownMenu = styled.div<{ show: boolean }>`
  position: absolute;
  top: 100%;
  left: 0;
  right: 0;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  max-height: 200px;
  overflow-y: auto;
  z-index: 1000;
  box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);
  display: ${props => props.show ? 'block' : 'none'};
`;

const DropdownItem = styled.div`
  padding: 10px 12px;
  cursor: pointer;
  border-bottom: 1px solid #F1F3F5;
  transition: background-color 0.2s;

  &:hover {
    background: #F1F4F8;
  }

  &:last-child {
    border-bottom: none;
  }
`;

const ItemName = styled.div`
  font-weight: 600;
  color: #0A2540;
  margin-bottom: 2px;
  font-size: 13px;
`;

const ItemDetails = styled.div`
  font-size: 11px;
  color: #4B5563;
`;

const ClearButton = styled.button`
  position: absolute;
  right: 8px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  font-size: 16px;
  color: #6B7280;
  cursor: pointer;
  padding: 0;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;

  &:hover {
    color: #4B5563;
  }
`;

// Ranking specific styles
const RankingCard = styled.div`
  background: white;
  padding: 24px;
  border-radius: 8px;
  border: 1px solid #C7CED6;
  margin-bottom: 24px;
`;

const RankBadge = styled.span<{ rank: number }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  font-weight: 700;
  font-size: 12px;
  background: ${props =>
    props.rank === 1 ? 'linear-gradient(135deg, #FFD700, #FFA500)' :
    props.rank === 2 ? 'linear-gradient(135deg, #C0C0C0, #A0A0A0)' :
    props.rank === 3 ? 'linear-gradient(135deg, #CD7F32, #8B4513)' :
    '#F1F4F8'};
  color: ${props => props.rank <= 3 ? 'white' : '#4B5563'};
`;

// Types
type TabType = 'sales' | 'details' | 'menu' | 'customers' | 'operations' | 'ranking';

interface Restaurant {
  id: string;
  name: string;
  brand_id?: number;
  brand_name?: string;
}

// Chart colors
const COLORS = ['#635BFF', '#6FCF97', '#FF6B6B', '#FFB800', '#0EA5E9', '#8B5CF6'];

const FoodcourtReportsPage: React.FC = () => {
  const { t } = useTranslation('foodcourt');
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const { defaultCurrency } = useBrandCurrency();
  const [selectedCurrency, setSelectedCurrency] = useState<string>('RM');

  useEffect(() => {
    if (defaultCurrency) {
      setSelectedCurrency(defaultCurrency);
    }
  }, [defaultCurrency]);

  // Tab state
  const [activeTab, handleTabChange] = useTabParam<TabType>('ranking');

  // Date range state
  const [activePeriod, setActivePeriod] = useState<PeriodType>('month');
  const [dateRange, setDateRange] = useState(() => calculatePeriodDateRange('month'));
  const [isCustomDateRange, setIsCustomDateRange] = useState(false);

  // Restaurant filter state
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [brands] = useState<{id: number; name: string}[]>([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState<string>('all');
  const [restaurantSearchQuery, setRestaurantSearchQuery] = useState('');
  const [showRestaurantDropdown, setShowRestaurantDropdown] = useState(false);
  const [filteredRestaurants, setFilteredRestaurants] = useState<Restaurant[]>([]);

  // Data state
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [customers] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Drilldown state
  const [expandedYears, setExpandedYears] = useState<Set<string>>(new Set());
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());

  // Helper functions
  function formatDateString(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // Read restaurantId from URL on initial load
  const [initialRestaurantId] = useState(() => searchParams.get('restaurantId'));
  const [initialRestaurantName] = useState(() => searchParams.get('restaurantName'));

  // Update URL when restaurant filter changes (preserve tab param)
  useEffect(() => {
    const newParams: Record<string, string> = { tab: activeTab };
    if (selectedRestaurant !== 'all') {
      newParams.restaurantId = selectedRestaurant;
    }
    setSearchParams(newParams, { replace: true });
  }, [selectedRestaurant, setSearchParams, activeTab]);

  // Fetch restaurants for Foodcourt General/Manager
  useEffect(() => {
    const fetchRestaurants = async () => {
      try {
        const token = getAuthToken();

        // Foodcourt General/Manager uses same manager endpoint
        const restaurantsUrl = user?.id ? `/api/restaurants/manager/${user.id}` : '/api/restaurants';

        const restaurantsResponse = await fetch(restaurantsUrl, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (restaurantsResponse.ok) {
          const restaurantsData = await restaurantsResponse.json();
          const formattedRestaurants = (Array.isArray(restaurantsData.data) ? restaurantsData.data : Array.isArray(restaurantsData) ? restaurantsData : []).map((r: any) => ({
            id: r.id?.toString(),
            name: r.name
          }));
          setRestaurants(formattedRestaurants);
          setFilteredRestaurants(formattedRestaurants.slice(0, 10));

          // Pre-select restaurant from URL parameter
          if (initialRestaurantId) {
            const match = formattedRestaurants.find((r: any) => r.id === initialRestaurantId);
            if (match) {
              setSelectedRestaurant(match.id);
              setRestaurantSearchQuery(match.name);
            }
          } else if (initialRestaurantName) {
            const decoded = decodeURIComponent(initialRestaurantName);
            const match = formattedRestaurants.find((r: any) => r.name === decoded);
            if (match) {
              setSelectedRestaurant(match.id);
              setRestaurantSearchQuery(match.name);
            }
          }
        }
      } catch (error) {
        console.error('Error fetching restaurants:', error);
      }
    };

    if (user) {
      fetchRestaurants();
    }
  }, [user, initialRestaurantId, initialRestaurantName]);

  // Fetch orders data
  const beginOrders = useLatestRun();
  const { markFull, fullDue } = useFullReloadDue();

  // 자동 갱신(quiet)은 «Loading» 을 띄우지 않고, 실패하면 화면의 숫자를 그대로 둔다 — hooks/useLiveStats
  const fetchData = async (quiet = false) => {
    const isLatest = beginOrders();
    // Wait for restaurants to be loaded first
    if (restaurants.length === 0) {
      setLoading(false);
      return;
    }

    if (!quiet) setLoading(true);
    try {
      const token = getAuthToken();

      // Get restaurant IDs that this user has access to
      const allowedRestaurantIds = restaurants.map(r => r.id);

      // Build query params based on filters
      let ordersUrl = '/api/orders?limit=5000';
      if (selectedRestaurant !== 'all') {
        ordersUrl += `&restaurant_id=${selectedRestaurant}`;
      }

      const ordersResponse = await fetchFor(quiet)(ordersUrl, {
        headers: { 'Authorization': `Bearer ${token}` }
      });

      if (ordersResponse.ok) {
        const ordersData = await ordersResponse.json();
        if (!isLatest()) return;
        let allOrders = (Array.isArray(ordersData?.data) ? ordersData.data : Array.isArray(ordersData) ? ordersData : []);

        // Filter orders to only include those from allowed restaurants
        allOrders = allOrders.filter((order: any) =>
          allowedRestaurantIds.includes(order.restaurant_id?.toString())
        );

        setOrders(allOrders);
        markFull();
      }
      if (quiet) return; // 메뉴·분류는 자동 갱신 때 다시 받지 않는다

      // Fetch menu items for category mapping. /api/menu requires a
      // restaurantId; aggregate over all allowed restaurants (or the single
      // selected one) since Foodcourt-scope users have no own restaurant_id.
      const targetRestaurantIds = selectedRestaurant !== 'all'
        ? [selectedRestaurant]
        : allowedRestaurantIds;
      const aggregatedItems: any[] = [];
      const aggregatedCats: any[] = [];
      const seenCatIds = new Set<string>();
      for (const rid of targetRestaurantIds) {
        try {
          const menuResponse = await fetch(`/api/menu?restaurantId=${rid}&excludeImage=true`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          if (!menuResponse.ok) continue;
          const menuData = await menuResponse.json();
          if (menuData.data?.items) aggregatedItems.push(...menuData.data.items);
          if (menuData.data?.categories) {
            for (const c of menuData.data.categories) {
              const key = String(c.id);
              if (!seenCatIds.has(key)) { seenCatIds.add(key); aggregatedCats.push(c); }
            }
          }
        } catch { /* skip a failing restaurant, keep others */ }
      }
      if (!isLatest()) return;
      setMenuItems(aggregatedItems);
      setCategories(aggregatedCats);

    } catch (error) {
      console.error('Error fetching data:', error);
    } finally {
      if (isLatest()) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRestaurant, restaurants]);

  // 숫자가 저절로 바뀌게 — 평소엔 최근 주문만, 10분에 한 번 전체를 다시 받는다
  useLiveStats(async () => {
    if (restaurants.length === 0) return;
    if (fullDue()) { await fetchData(true); return; }
    const isLatest = beginOrders();
    const recent = await fetchRecentOrders(getAuthToken(), selectedRestaurant !== 'all' ? selectedRestaurant : undefined);
    if (!isLatest()) return;
    const mine = new Set(restaurants.map(r => String(r.id)));
    setOrders(prev => replaceRecentOrders(prev, recent.orders.filter(o => mine.has(String(o.restaurant_id))), recent.from));
  }, { busy: loading, period: { active: activePeriod, custom: isCustomDateRange, range: dateRange, setRange: setDateRange } });

  // Restaurant search handler
  const handleRestaurantSearch = (query: string) => {
    setRestaurantSearchQuery(query);
    setShowRestaurantDropdown(true);

    const availableRestaurants = restaurants;

    if (query.length < 1) {
      setFilteredRestaurants(availableRestaurants.slice(0, 10));
      return;
    }
    const filtered = availableRestaurants.filter(restaurant => {
      const term = query.toLowerCase();
      return restaurant.name.toLowerCase().includes(term);
    }).slice(0, 10);
    setFilteredRestaurants(filtered);
  };

  const handleRestaurantSelect = (restaurant: Restaurant) => {
    setSelectedRestaurant(restaurant.id);
    setRestaurantSearchQuery(restaurant.name);
    setShowRestaurantDropdown(false);
  };

  const handleRestaurantClear = () => {
    setSelectedRestaurant('all');
    setRestaurantSearchQuery('');
    setShowRestaurantDropdown(false);
  };

  // Filter orders by date range
  const filteredOrders = useMemo(() => {
    if (!orders || orders.length === 0) return [];

    const startDate = new Date(dateRange.start);
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date(dateRange.end);
    endDate.setHours(23, 59, 59, 999);

    return orders.filter(order => {
      const orderDateValue = order.order_date || order.createdAt;
      if (!orderDateValue) return false;
      const orderDate = new Date(orderDateValue);
      const isInRange = orderDate >= startDate && orderDate <= endDate;
      // 기간 안의 «살아 있는 주문 전체» — 주문 수·이행률·시간대 같은 **활동** 지표용.
      //   ⛔ 「결제상태가 completed 면 포함」 금지 — 결제됐다가 취소된 주문이 매출로 샌다(2026-09-17).
      return isInRange && !isDeletedOrder(order as any);
    });
  }, [orders, dateRange.start, dateRange.end]);

  // 돈을 세는 패널은 이것만 본다 — 정의는 utils/orderRevenue 하나뿐(서버와 같은 값).
  const revenueOrders = useMemo(
    () => filteredOrders.filter(o => isSalesOrder(o as any)), // 전부 스탭밀 주문은 빠짐 (2026-12-15)
    [filteredOrders]
  );

  // 총매출·평균 = 매출 주문 금액(스탭밀 몫 뺌)의 정확한 합 ÷ 매출 주문 수 — 브랜드 리포트와 같은 식(2026-12-15).
  //   예전엔 차트 칸마다 반올림한 값을 더하고 평균은 취소·대기 포함 전체 주문 수로 나눴다.
  const revenueTotal = useMemo(
    () => Math.round(revenueOrders.reduce((sum, o: any) => sum + orderRevenueAmount(o), 0) * 100) / 100,
    [revenueOrders]
  );

  // Calculate sales data
  // 운영 지표는 실주문에서 산출한다 (이전엔 Math.random 으로 렌더마다 다시 굴러가는 가짜 수치였다).
  // BrandReportsPage 의 operationsStats 와 동일 정의 — 역할별로 숫자가 달라지지 않게.
  const operationsStats = useMemo(() => {
    const total = filteredOrders.length;
    const done = filteredOrders.filter((o: any) => o.status === 'completed' || o.status === 'served').length;
    const fulfillment = total ? Math.round((done / total) * 100) : 0;
    const served = filteredOrders.filter((o: any) => o.served_at && o.createdAt);
    const avgWait = served.length
      ? Math.round(served.reduce((s: number, o: any) => {
          const d = (new Date(o.served_at).getTime() - new Date(o.createdAt).getTime()) / 60000;
          return s + (d > 0 ? d : 0);
        }, 0) / served.length)
      : 0;
    const hourCounts: Record<number, number> = {};
    filteredOrders.forEach((o: any) => {
      const h = new Date(o.order_date || o.createdAt).getHours();
      hourCounts[h] = (hourCounts[h] || 0) + 1;
    });
    let peak = -1, peakC = -1;
    Object.entries(hourCounts).forEach(([h, c]) => { if (c > peakC) { peakC = c; peak = +h; } });
    const label = (h: number) => {
      if (h < 0) return '-';
      const to = (x: number) => `${x % 12 === 0 ? 12 : x % 12}`;
      const nh = (h + 1) % 24;
      return `${to(h)}-${to(nh)} ${nh < 12 ? 'AM' : 'PM'}`;
    };
    return { fulfillment, avgWait, peakHour: label(peak), totalOrders: total };
  }, [filteredOrders]);

  const salesData = useMemo(() => {
    if (revenueOrders.length === 0) return [];

    const getOrderDate = (order: any) => new Date(order.order_date || order.createdAt);
    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    if (activePeriod === 'today') {
      const hourlyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const hour = getOrderDate(order).getHours();
        const hourLabel = hour === 12 ? '12PM' : hour > 12 ? `${hour - 12}PM` : `${hour}AM`;
        hourlyData[hourLabel] = (hourlyData[hourLabel] || 0) + getOrderAmount(order);
      });
      return Object.entries(hourlyData).map(([date, sales]) => ({ date, sales: Math.round(sales) }));
    } else if (activePeriod === 'week') {
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const today = new Date();
      const dates: Date[] = [];
      for (let i = 6; i >= 0; i--) {
        const date = new Date(today);
        date.setDate(date.getDate() - i);
        dates.push(date);
      }

      const dailyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const orderDate = getOrderDate(order);
        const dateKey = formatDateString(orderDate);
        dailyData[dateKey] = (dailyData[dateKey] || 0) + getOrderAmount(order);
      });

      return dates.map(date => {
        const dateKey = formatDateString(date);
        const dayName = dayNames[date.getDay()];
        return { date: dayName, sales: Math.round(dailyData[dateKey] || 0) };
      });
    } else if (activePeriod === 'month') {
      const dailyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const day = getOrderDate(order).getDate().toString();
        dailyData[day] = (dailyData[day] || 0) + getOrderAmount(order);
      });
      return Object.entries(dailyData).map(([date, sales]) => ({ date, sales: Math.round(sales) })).sort((a, b) => parseInt(a.date) - parseInt(b.date));
    } else {
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthlyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const month = monthNames[getOrderDate(order).getMonth()];
        monthlyData[month] = (monthlyData[month] || 0) + getOrderAmount(order);
      });
      return monthNames.map(month => ({ date: month, sales: Math.round(monthlyData[month] || 0) }));
    }
  }, [revenueOrders, activePeriod]);

  // Calculate category data
  const categoryData = useMemo(() => {
    if (revenueOrders.length === 0) return [{ name: 'No Data', value: 100, sales: 0 }];

    const categoryIdToName: Record<string, string> = {};
    categories.forEach((cat: any) => {
      if (cat.id && cat.name) categoryIdToName[cat.id.toString()] = cat.name;
    });

    const productCategoryMap: Record<string, string> = {};
    menuItems.forEach((item: any) => {
      if (item.id) {
        const categoryName = item.categoryId ? (categoryIdToName[item.categoryId.toString()] || item.categoryId) : 'Other';
        productCategoryMap[item.id.toString()] = categoryName;
      }
    });

    const categoryTotals: Record<string, number> = {};
    let totalSales = 0;

    revenueOrders.forEach(order => {
      if (order.order_items && Array.isArray(order.order_items)) {
        order.order_items.forEach((item: any) => {
          const itemTotal = parseFloat(item.price || 0) * parseInt(item.quantity || 1) * orderRevenueShare(order as any); // 섞인 스탭밀 주문은 매출 몫만
          totalSales += itemTotal;
          const menuItemId = item.menuItem?.id?.toString() || item.product_id?.toString();
          const category = menuItemId ? (productCategoryMap[menuItemId] || 'Other') : 'Other';
          categoryTotals[category] = (categoryTotals[category] || 0) + itemTotal;
        });
      }
    });

    const result = Object.entries(categoryTotals).map(([name, sales]) => ({
      name,
      value: totalSales > 0 ? Math.round((sales / totalSales) * 100) : 0,
      sales: Math.round(sales)
    })).sort((a, b) => b.sales - a.sales);

    return result.length > 0 ? result : [{ name: 'No Data', value: 100, sales: 0 }];
  }, [revenueOrders, menuItems, categories]);

  // Calculate menu performance
  const allMenuData = useMemo(() => {
    if (filteredOrders.length === 0) return [];

    const categoryIdToName: Record<string, string> = {};
    categories.forEach((cat: any) => {
      if (cat.id && cat.name) categoryIdToName[cat.id.toString()] = cat.name;
    });

    const productCategoryMap: Record<string, string> = {};
    menuItems.forEach((item: any) => {
      if (item.id) {
        const categoryName = item.categoryId ? (categoryIdToName[item.categoryId.toString()] || item.categoryId) : 'Other';
        productCategoryMap[item.id.toString()] = categoryName;
      }
    });

    const menuStats: Record<string, { category: string; price: number; orders: number; revenue: number }> = {};

    filteredOrders.forEach(order => {
      if (order.order_items && Array.isArray(order.order_items)) {
        order.order_items.forEach((item: any) => {
          const menuName = item.menu_name || item.name || 'Unknown';
          const menuItemId = item.menuItem?.id?.toString() || item.product_id?.toString();
          const category = menuItemId ? (productCategoryMap[menuItemId] || 'Other') : (item.category || 'Other');

          if (!menuStats[menuName]) {
            menuStats[menuName] = { category, price: parseFloat(item.price || 0), orders: 0, revenue: 0 };
          }

          const quantity = parseInt(item.quantity || 1);
          const itemPrice = parseFloat(item.price || 0);
          menuStats[menuName].orders += quantity;
          menuStats[menuName].revenue += itemPrice * quantity * orderRevenueShare(order as any); // 수량은 그대로 · 금액은 매출 몫
        });
      }
    });

    const menuArray = Object.entries(menuStats).map(([name, stats]) => ({
      name, category: stats.category, price: stats.price, orders: stats.orders, revenue: Math.round(stats.revenue), performance: 0
    })).sort((a, b) => b.orders - a.orders);

    const maxOrders = menuArray[0]?.orders || 1;
    menuArray.forEach(menu => { menu.performance = Math.round((menu.orders / maxOrders) * 100); });

    return menuArray;
  }, [filteredOrders, menuItems, categories]);

  // Calculate hourly data
  const hourlyData = useMemo(() => {
    if (filteredOrders.length === 0) return [];

    const getOrderDate = (order: any) => new Date(order.order_date || order.createdAt);
    const hourlyStats: Record<string, number> = {};

    filteredOrders.forEach(order => {
      const hour = getOrderDate(order).getHours();
      const hourLabel = hour === 0 ? '12AM' : hour === 12 ? '12PM' : hour > 12 ? `${hour - 12}PM` : `${hour}AM`;
      hourlyStats[hourLabel] = (hourlyStats[hourLabel] || 0) + 1;
    });

    return Object.entries(hourlyStats)
      .map(([hour, orders]) => ({ hour, orders }))
      .sort((a, b) => {
        const getHourNum = (h: string) => {
          const num = parseInt(h);
          const isPM = h.includes('PM');
          return isPM && num !== 12 ? num + 12 : num === 12 && !isPM ? 0 : num;
        };
        return getHourNum(a.hour) - getHourNum(b.hour);
      });
  }, [filteredOrders]);

  // Calculate drilldown data
  const drilldownData = useMemo(() => {
    if (revenueOrders.length === 0) return {};

    const getOrderDate = (order: any) => new Date(order.order_date || order.createdAt);
    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    const yearData: Record<string, any> = {};

    revenueOrders.forEach(order => {
      const orderDate = getOrderDate(order);
      const year = orderDate.getFullYear().toString();
      const monthNum = (orderDate.getMonth() + 1).toString().padStart(2, '0');
      const month = `${year}-${monthNum}`;
      const day = orderDate.toISOString().split('T')[0];

      if (!yearData[year]) {
        yearData[year] = { year, revenue: 0, orders: 0, months: {} };
      }
      if (!yearData[year].months[month]) {
        yearData[year].months[month] = { month, revenue: 0, orders: 0, days: {} };
      }
      if (!yearData[year].months[month].days[day]) {
        yearData[year].months[month].days[day] = { day, revenue: 0, orders: 0 };
      }

      const amount = getOrderAmount(order);
      yearData[year].revenue += amount;
      yearData[year].orders += 1;
      yearData[year].months[month].revenue += amount;
      yearData[year].months[month].orders += 1;
      yearData[year].months[month].days[day].revenue += amount;
      yearData[year].months[month].days[day].orders += 1;
    });

    return yearData;
  }, [revenueOrders]);

  // Calculate peak times
  const peakTimesData = useMemo(() => {
    if (filteredOrders.length === 0) return [];

    const getOrderDate = (order: any) => new Date(order.order_date || order.createdAt);
    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만
    const hourlySlots: Record<string, { orders: number; revenue: number }> = {};

    filteredOrders.forEach(order => {
      const hour = getOrderDate(order).getHours();
      const timeSlot = `${hour.toString().padStart(2, '0')}:00-${(hour + 1).toString().padStart(2, '0')}:00`;

      if (!hourlySlots[timeSlot]) hourlySlots[timeSlot] = { orders: 0, revenue: 0 };
      hourlySlots[timeSlot].orders += 1;
      hourlySlots[timeSlot].revenue += getOrderAmount(order);
    });

    return Object.entries(hourlySlots)
      .map(([time, stats]) => ({
        time, orders: stats.orders, revenue: Math.round(stats.revenue),
        efficiency: Math.min(100, Math.round((stats.orders / (filteredOrders.length / 24)) * 100))
      }))
      .sort((a, b) => b.orders - a.orders)
      .slice(0, 5);
  }, [filteredOrders]);

  // Calculate brand/restaurant rankings
  const rankingData = useMemo(() => {
    if (orders.length === 0) return { brands: [], restaurants: [] };

    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    // Filter by date range
    const startDate = new Date(dateRange.start);
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date(dateRange.end);
    endDate.setHours(23, 59, 59, 999);

    const dateFilteredOrders = orders.filter(order => {
      const orderDateValue = order.order_date || order.createdAt;
      if (!orderDateValue) return false;
      const orderDate = new Date(orderDateValue);
      return orderDate >= startDate && orderDate <= endDate && order.status === 'completed';
    });

    // Restaurant rankings
    const restaurantStats: Record<string, { name: string; brandName: string; orders: number; revenue: number }> = {};

    dateFilteredOrders.forEach(order => {
      const restaurantId = order.restaurant_id?.toString();
      if (!restaurantId) return;

      const restaurant = restaurants.find(r => r.id === restaurantId);
      const restaurantName = restaurant?.name || order.restaurant_name || 'Unknown';
      const brandName = restaurant?.brand_name || brands.find(b => b.id === restaurant?.brand_id)?.name || 'Independent';

      if (!restaurantStats[restaurantId]) {
        restaurantStats[restaurantId] = { name: restaurantName, brandName, orders: 0, revenue: 0 };
      }
      restaurantStats[restaurantId].orders += 1;
      restaurantStats[restaurantId].revenue += getOrderAmount(order);
    });

    const restaurantRankings = Object.entries(restaurantStats)
      .map(([id, stats]) => ({ id, ...stats, revenue: Math.round(stats.revenue) }))
      .sort((a, b) => b.revenue - a.revenue);

    // Brand rankings - only include brands that have connected restaurants
    const brandStats: Record<string, { name: string; orders: number; revenue: number; restaurantCount: number }> = {};

    // Initialize with brands that have connected restaurants only
    const connectedBrandIds = new Set(restaurants.map(r => r.brand_id?.toString()).filter(Boolean));
    brands.forEach(brand => {
      if (connectedBrandIds.has(brand.id.toString())) {
        brandStats[brand.id.toString()] = { name: brand.name, orders: 0, revenue: 0, restaurantCount: 0 };
      }
    });
    // Add 'independent' only if there are restaurants without brand
    if (restaurants.some(r => !r.brand_id)) {
      brandStats['independent'] = { name: 'Independent', orders: 0, revenue: 0, restaurantCount: 0 };
    }

    // Count restaurants per brand
    restaurants.forEach(restaurant => {
      const brandId = restaurant.brand_id?.toString() || 'independent';
      if (brandStats[brandId]) {
        brandStats[brandId].restaurantCount += 1;
      }
    });

    // Aggregate orders by brand
    dateFilteredOrders.forEach(order => {
      const restaurantId = order.restaurant_id?.toString();
      const restaurant = restaurants.find(r => r.id === restaurantId);
      const brandId = restaurant?.brand_id?.toString() || 'independent';

      if (brandStats[brandId]) {
        brandStats[brandId].orders += 1;
        brandStats[brandId].revenue += getOrderAmount(order);
      }
    });

    const brandRankings = Object.entries(brandStats)
      .map(([id, stats]) => ({ id, ...stats, revenue: Math.round(stats.revenue) }))
      .filter(b => b.orders > 0 || b.restaurantCount > 0)
      .sort((a, b) => b.revenue - a.revenue);

    return { brands: brandRankings, restaurants: restaurantRankings };
  }, [orders, restaurants, brands, dateRange]);

  // Date range helpers
  const getDateRangeDays = () => {
    const start = new Date(dateRange.start);
    const end = new Date(dateRange.end);
    return Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  };

  // Auto-expand drilldown based on date range
  // 달 목록이 바뀔 때만 자동으로 펼친다 — 자동 갱신이 사용자가 접어 둔 줄을 다시 펼치지 않게
  const drilldownMonths = Object.keys(drilldownData).map(y => Object.keys(drilldownData[y].months).join()).join();
  useEffect(() => {
    const days = getDateRangeDays();
    if (days <= 31) {
      const allYears = new Set(Object.keys(drilldownData));
      const allMonths = new Set<string>();
      Object.keys(drilldownData).forEach(year => {
        Object.keys(drilldownData[year].months).forEach(month => {
          allMonths.add(`${year}-${month}`);
        });
      });
      setExpandedYears(allYears);
      setExpandedMonths(allMonths);
    } else if (days <= 365) {
      setExpandedYears(new Set(Object.keys(drilldownData)));
      setExpandedMonths(new Set());
    } else {
      setExpandedYears(new Set());
      setExpandedMonths(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateRange.start, dateRange.end, drilldownMonths]);

  // Toggle functions
  const toggleYear = (year: string) => {
    const newExpanded = new Set(expandedYears);
    if (newExpanded.has(year)) {
      newExpanded.delete(year);
      const newMonthsExpanded = new Set(expandedMonths);
      Object.keys(drilldownData[year]?.months || {}).forEach(month => {
        newMonthsExpanded.delete(`${year}-${month}`);
      });
      setExpandedMonths(newMonthsExpanded);
    } else {
      newExpanded.add(year);
    }
    setExpandedYears(newExpanded);
  };

  const toggleMonth = (yearMonth: string) => {
    const newExpanded = new Set(expandedMonths);
    if (newExpanded.has(yearMonth)) newExpanded.delete(yearMonth);
    else newExpanded.add(yearMonth);
    setExpandedMonths(newExpanded);
  };

  // Period change handler
  const handlePeriodChange = (period: PeriodType) => {
    setActivePeriod(period);
    setIsCustomDateRange(false);
    setDateRange(calculatePeriodDateRange(period));
  };

  // Calendar range select handler
  const handleCalendarRangeSelect = (start: string, end: string) => {
    setIsCustomDateRange(true);
    setActivePeriod('all');
    setDateRange({ start, end });
  };

  // Filter component
  const FilterComponent = () => (
    <>
      <FilterControlsWrapper>
        {/* Restaurant Filter */}
        <DropdownContainer>
          <DropdownInput
            type="text"
            placeholder="All Restaurants"
            value={restaurantSearchQuery}
            onChange={(e) => handleRestaurantSearch(e.target.value)}
            onFocus={() => {
              setShowRestaurantDropdown(true);
              setFilteredRestaurants(restaurants.slice(0, 10));
            }}
            onBlur={() => setTimeout(() => setShowRestaurantDropdown(false), 200)}
          />
          {selectedRestaurant !== 'all' && restaurantSearchQuery && (
            <ClearButton onClick={handleRestaurantClear}>×</ClearButton>
          )}
          <DropdownMenu show={showRestaurantDropdown}>
            <DropdownItem onClick={() => { setSelectedRestaurant('all'); setRestaurantSearchQuery(''); setShowRestaurantDropdown(false); }}>
              <ItemName>{t('foodcourt:foodcourtReportsPage.allRestaurants')}</ItemName>
              <ItemDetails>{t('foodcourt:foodcourtReportsPage.showAllRestaurantData')}</ItemDetails>
            </DropdownItem>
            {filteredRestaurants.map(restaurant => (
              <DropdownItem key={restaurant.id} onClick={() => handleRestaurantSelect(restaurant)}>
                <ItemName>{getRestaurantDisplayName(restaurant)}</ItemName>
                <ItemDetails>{restaurant.brand_name || 'Independent'}</ItemDetails>
              </DropdownItem>
            ))}
          </DropdownMenu>
        </DropdownContainer>
      </FilterControlsWrapper>

      <DatePeriodFilter
        activePeriod={activePeriod}
        dateRange={dateRange}
        isCustomDateRange={isCustomDateRange}
        onPeriodChange={handlePeriodChange}
        onCalendarRangeSelect={handleCalendarRangeSelect}
      />
    </>
  );

  return (
    <>
      <ReportsContainer>
        <Header>
          <HeaderTitle>{t('foodcourt:foodcourtReportsPage.foodcourtReports')}</HeaderTitle>
        </Header>

        <Content>
          <Tabs>
            <Tab active={activeTab === 'ranking'} onClick={() => handleTabChange('ranking')}>{t('foodcourt:foodcourtReportsPage.salesRanking')}</Tab>
            <Tab active={activeTab === 'sales'} onClick={() => handleTabChange('sales')}>{t('foodcourt:foodcourtReportsPage.salesReport')}</Tab>
            <Tab active={activeTab === 'details'} onClick={() => handleTabChange('details')}>{t('foodcourt:foodcourtReportsPage.salesDetails')}</Tab>
            <Tab active={activeTab === 'menu'} onClick={() => handleTabChange('menu')}>{t('foodcourt:foodcourtReportsPage.menuAnalysis')}</Tab>
            <Tab active={activeTab === 'customers'} onClick={() => handleTabChange('customers')}>{t('foodcourt:foodcourtReportsPage.customerInsights')}</Tab>
            <Tab active={activeTab === 'operations'} onClick={() => handleTabChange('operations')}>{t('foodcourt:foodcourtReportsPage.operations')}</Tab>
          </Tabs>

          {/* Sales Tab */}
          <div style={{ display: activeTab === 'sales' ? 'block' : 'none' }}>
            <FilterComponent />
            {loading && filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px' }}>{t('foodcourt:foodcourtReportsPage.loading')}</div>
            ) : filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('foodcourt:foodcourtReportsPage.noOrderDataAvailableForTheSelectedPeriod')}</div>
            ) : (
              <div>
                <StatsRow>
                  <StatCard color="#059669">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.totalRevenue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueTotal, selectedCurrency)}</StatValue>
                    <StatDescription>{filteredOrders.length} orders in selected period</StatDescription>
                  </StatCard>
                  <StatCard color="#2563EB">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.totalOrders')}</StatLabel>
                    <StatValue>{filteredOrders.length.toLocaleString()}</StatValue>
                    <StatDescription>{t('foodcourt:foodcourtReportsPage.forSelectedPeriod')}</StatDescription>
                  </StatCard>
                  <StatCard color="#DC2626">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.averageOrderValue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueOrders.length > 0 ? (revenueTotal / revenueOrders.length) : 0, selectedCurrency)}</StatValue>
                    <StatDescription>{t('foodcourt:foodcourtReportsPage.perOrder')}</StatDescription>
                  </StatCard>
                  <StatCard color="#7C3AED">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.completedOrders')}</StatLabel>
                    <StatValue>{filteredOrders.filter(o => o.status === 'completed').length}</StatValue>
                    <StatDescription>{Math.round(filteredOrders.filter(o => o.status === 'completed').length / filteredOrders.length * 100 || 0)}% completion rate</StatDescription>
                  </StatCard>
                </StatsRow>

                <ChartGrid>
                  <ChartCard>
                    <ChartTitle>{t('foodcourt:foodcourtReportsPage.revenueTrend')}</ChartTitle>
                    <ResponsiveContainer width="100%" height={300}>
                      <LineChart data={salesData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#F4F6F9" />
                        <XAxis dataKey="date" stroke="#4B5563" fontSize={12} />
                        <YAxis stroke="#4B5563" fontSize={12} width={60} />
                        <Tooltip contentStyle={{ background: 'white', border: '1px solid #C7CED6', borderRadius: '6px' }} />
                        <Line type="monotone" dataKey="sales" stroke="#635BFF" strokeWidth={2} dot={{ fill: '#635BFF', r: 4 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </ChartCard>

                  <ChartCard>
                    <ChartTitle>{t('foodcourt:foodcourtReportsPage.salesByCategory')}</ChartTitle>
                    <ResponsiveContainer width="100%" height={300}>
                      <PieChart>
                        <Pie data={categoryData} cx="50%" cy="50%" labelLine={true} label={PIE_NARROW() ? false : ({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} outerRadius={70} fill="#8884d8" dataKey="value">
                          {categoryData.map((_, index) => (<Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />))}
                        </Pie>
                        {PIE_NARROW() && <Legend formatter={(v: string) => <span style={{ fontSize: 12, color: '#374151' }}>{v}</span>} />}
                        <Tooltip formatter={(value) => `${value}%`} />
                      </PieChart>
                    </ResponsiveContainer>
                  </ChartCard>
                </ChartGrid>

                <ChartCard>
                  <ChartTitle>{t('foodcourt:foodcourtReportsPage.hourlyOrdersDistribution')}</ChartTitle>
                  <ResponsiveContainer width="100%" height={250}>
                    <BarChart data={hourlyData} margin={{ top: 5, right: 20, left: 0, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#F4F6F9" />
                      <XAxis dataKey="hour" stroke="#4B5563" fontSize={12} />
                      <YAxis stroke="#4B5563" fontSize={12} width={60} />
                      <Tooltip contentStyle={{ background: 'white', border: '1px solid #C7CED6', borderRadius: '6px' }} />
                      <Bar dataKey="orders" fill="#635BFF" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </ChartCard>
              </div>
            )}
          </div>

          {/* Sales Details Tab */}
          <div style={{ display: activeTab === 'details' ? 'block' : 'none' }}>
            <FilterComponent />
            {loading && filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px' }}>{t('foodcourt:foodcourtReportsPage.loading')}</div>
            ) : filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('foodcourt:foodcourtReportsPage.noOrderDataAvailableForTheSelectedPeriod')}</div>
            ) : (
              <div>
                <StatsRow>
                  <StatCard color="#059669">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.totalRevenue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueTotal, selectedCurrency)}</StatValue>
                    <StatDescription>{filteredOrders.length} orders in selected period</StatDescription>
                  </StatCard>
                  <StatCard color="#2563EB">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.totalOrders')}</StatLabel>
                    <StatValue>{filteredOrders.length.toLocaleString()}</StatValue>
                    <StatDescription>{filteredOrders.filter(o => o.status === 'completed').length} completed</StatDescription>
                  </StatCard>
                  <StatCard color="#DC2626">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.averageOrderValue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueOrders.length > 0 ? (revenueTotal / revenueOrders.length) : 0, selectedCurrency)}</StatValue>
                    <StatDescription>{t('foodcourt:foodcourtReportsPage.perOrderAverage')}</StatDescription>
                  </StatCard>
                  <StatCard color="#7C3AED">
                    <StatLabel>{t('foodcourt:foodcourtReportsPage.period')}</StatLabel>
                    <StatValue>{getDateRangeDays()}</StatValue>
                    <StatDescription>{t('foodcourt:foodcourtReportsPage.days')}</StatDescription>
                  </StatCard>
                </StatsRow>

                <TableCard>
                  <ChartTitle>{t('foodcourt:foodcourtReportsPage.detailedSalesBreakdown')}</ChartTitle>
                  <Table>
                    <thead>
                      <tr>
                        <TableHeader style={{ width: '40%' }}>{t('foodcourt:foodcourtReportsPage.period')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('foodcourt:foodcourtReportsPage.revenue')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('foodcourt:foodcourtReportsPage.orders')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('foodcourt:foodcourtReportsPage.avgOrderValue')}</TableHeader>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.keys(drilldownData).sort((a, b) => b.localeCompare(a)).map(year => {
                        const yearInfo = drilldownData[year];
                        const isYearExpanded = expandedYears.has(year);

                        return (
                          <React.Fragment key={year}>
                            <DrilldownRow level={0} clickable onClick={() => toggleYear(year)}>
                              <DrilldownCell level={0} bold>
                                <ExpandIcon expanded={isYearExpanded}>▶</ExpandIcon>
                                {year}
                              </DrilldownCell>
                              <DrilldownCell level={0} bold style={{ textAlign: 'right' }}>{formatCurrency(yearInfo.revenue, selectedCurrency)}</DrilldownCell>
                              <DrilldownCell level={0} bold style={{ textAlign: 'right' }}>{yearInfo.orders}</DrilldownCell>
                              <DrilldownCell level={0} bold style={{ textAlign: 'right' }}>{formatCurrency(yearInfo.revenue / yearInfo.orders, selectedCurrency)}</DrilldownCell>
                            </DrilldownRow>

                            {isYearExpanded && Object.keys(yearInfo.months).sort((a, b) => b.localeCompare(a)).map(month => {
                              const monthInfo = yearInfo.months[month];
                              const yearMonthKey = `${year}-${month}`;
                              const isMonthExpanded = expandedMonths.has(yearMonthKey);
                              const monthName = monthLabelFromYM(month);   // 월 이름은 (연,월) 라벨이지 시각이 아니다 — CalendarPicker 단일 소스

                              return (
                                <React.Fragment key={yearMonthKey}>
                                  <DrilldownRow level={1} clickable onClick={() => toggleMonth(yearMonthKey)}>
                                    <DrilldownCell level={1} bold>
                                      <ExpandIcon expanded={isMonthExpanded}>▶</ExpandIcon>
                                      {monthName}
                                    </DrilldownCell>
                                    <DrilldownCell level={1} style={{ textAlign: 'right' }}>{formatCurrency(monthInfo.revenue, selectedCurrency)}</DrilldownCell>
                                    <DrilldownCell level={1} style={{ textAlign: 'right' }}>{monthInfo.orders}</DrilldownCell>
                                    <DrilldownCell level={1} style={{ textAlign: 'right' }}>{formatCurrency(monthInfo.revenue / monthInfo.orders, selectedCurrency)}</DrilldownCell>
                                  </DrilldownRow>

                                  {isMonthExpanded && Object.keys(monthInfo.days).sort((a, b) => b.localeCompare(a)).map(day => {
                                    const dayInfo = monthInfo.days[day];
                                    const dayName = formatDateTime(new Date(day), null, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: undefined, minute: undefined, hour12: undefined });

                                    return (
                                      <DrilldownRow key={day} level={2}>
                                        <DrilldownCell level={2}>{dayName}</DrilldownCell>
                                        <DrilldownCell level={2} style={{ textAlign: 'right', color: '#059669', fontWeight: 500 }}>{formatCurrency(dayInfo.revenue, selectedCurrency)}</DrilldownCell>
                                        <DrilldownCell level={2} style={{ textAlign: 'right' }}>{dayInfo.orders}</DrilldownCell>
                                        <DrilldownCell level={2} style={{ textAlign: 'right' }}>{formatCurrency(dayInfo.revenue / dayInfo.orders, selectedCurrency)}</DrilldownCell>
                                      </DrilldownRow>
                                    );
                                  })}
                                </React.Fragment>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </Table>
                </TableCard>
              </div>
            )}
          </div>

          {/* Menu Tab */}
          <div style={{ display: activeTab === 'menu' ? 'block' : 'none' }}>
            <FilterComponent />
            <StatsRow>
              <StatCard color="#F59E0B">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.bestSeller')}</StatLabel>
                <StatValue>{allMenuData[0]?.name || 'N/A'}</StatValue>
                <StatDescription>{allMenuData[0]?.orders || 0} orders</StatDescription>
              </StatCard>
              <StatCard color="#10B981">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalItemsAnalyzed')}</StatLabel>
                <StatValue>{allMenuData.length}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.completeMenuAnalysis')}</StatDescription>
              </StatCard>
              <StatCard color="#3B82F6">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalOrders')}</StatLabel>
                <StatValue>{allMenuData.reduce((sum, item) => sum + item.orders, 0).toLocaleString()}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.forSelectedPeriod')}</StatDescription>
              </StatCard>
              <StatCard color="#8B5CF6">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalRevenue')}</StatLabel>
                <StatValue>{formatCurrency(allMenuData.reduce((sum, item) => sum + item.revenue, 0), selectedCurrency)}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.forSelectedPeriod')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('foodcourt:foodcourtReportsPage.completeMenuPerformanceRanking')}</ChartTitle>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.rank')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.menuItem')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.category')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.price')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.orders')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.revenue')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.performance')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {allMenuData.map((menu, index) => {
                    const maxOrders = allMenuData[0]?.orders || 1;
                    return (
                      <DataTableRow key={index} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.rank')} style={{ fontWeight: 600, color: index < 3 ? (index === 0 ? '#FFB800' : index === 1 ? '#0EA5E9' : '#6FCF97') : '#0A2540' }}>
                          #{index + 1}
                        </DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.menuItem')} style={{ fontWeight: 600 }}>{menu.name}</DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.category')}><span style={{ padding: '2px 6px', borderRadius: '4px', fontSize: '11px', backgroundColor: '#F1F4F8', color: '#4B5563' }}>{menu.category}</span></DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.price')}>{formatCurrency(menu.price, selectedCurrency)}</DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.orders')}>{menu.orders.toLocaleString()}</DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.revenue')}>{formatCurrency(menu.revenue, selectedCurrency)}</DataTableCell>
                        <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.performance')}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <ProgressBar percentage={(menu.orders / maxOrders) * 100} />
                            <span style={{ fontSize: '12px', color: '#4B5563', minWidth: '40px' }}>{Math.round((menu.orders / maxOrders) * 100)}%</span>
                          </div>
                        </DataTableCell>
                      </DataTableRow>
                    );
                  })}
                </tbody>
              </DataTable>
            </TableCard>
          </div>

          {/* Customers Tab */}
          <div style={{ display: activeTab === 'customers' ? 'block' : 'none' }}>
            <FilterComponent />
            <StatsRow>
              <StatCard color="#635BFF">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalCustomers')}</StatLabel>
                <StatValue>{customers.length.toLocaleString()}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.acrossAllRestaurants')}</StatDescription>
              </StatCard>
              <StatCard color="#6FCF97">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.repeatCustomers')}</StatLabel>
                <StatValue>{customers.filter((c: any) => c.total_orders > 1).length}</StatValue>
                <StatDescription>{customers.length > 0 ? Math.round((customers.filter((c: any) => c.total_orders > 1).length / customers.length) * 100) : 0}% return rate</StatDescription>
              </StatCard>
              <StatCard color="#FFB800">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.averageSpent')}</StatLabel>
                <StatValue>{formatCurrency(customers.length > 0 ? (customers.reduce((sum: number, c: any) => sum + parseFloat(c.total_spent || 0), 0) / customers.length) : 0, selectedCurrency)}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.perCustomer')}</StatDescription>
              </StatCard>
              <StatCard color="#8B5CF6">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalPoints')}</StatLabel>
                <StatValue>{customers.reduce((sum: number, c: any) => sum + (c.points || 0), 0).toLocaleString()}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.acrossAllCustomers')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('foodcourt:foodcourtReportsPage.customerInsightsWillBeAvailableWhenCustomerDataIsLoaded')}</ChartTitle>
            </TableCard>
          </div>

          {/* Operations Tab */}
          <div style={{ display: activeTab === 'operations' ? 'block' : 'none' }}>
            <FilterComponent />
            <StatsRow>
              <StatCard color="#10B981">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.orderFulfillment')}</StatLabel>
                <StatValue>{operationsStats.fulfillment}%</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.ontimeCompletion')}</StatDescription>
              </StatCard>
              <StatCard color="#F59E0B">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.avgWaitTime')}</StatLabel>
                <StatValue>{operationsStats.avgWait} min</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.estimated')}</StatDescription>
              </StatCard>
              <StatCard color="#EF4444">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.peakHour')}</StatLabel>
                <StatValue>{operationsStats.peakHour}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.busiestTime')}</StatDescription>
              </StatCard>
              <StatCard color="#6366F1">
                <StatLabel>{t('foodcourt:foodcourtReportsPage.totalOrders')}</StatLabel>
                <StatValue>{operationsStats.totalOrders}</StatValue>
                <StatDescription>{t('foodcourt:foodcourtReportsPage.inPeriod', 'In selected period')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('foodcourt:foodcourtReportsPage.peakHoursPerformance')}</ChartTitle>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.timeSlot')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.orders')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.revenue')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.efficiency')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {peakTimesData.map((item, index) => (
                    <DataTableRow key={index}>
                      <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.timeSlot')} style={{ fontWeight: 600 }}>{item.time}</DataTableCell>
                      <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.orders')}>{item.orders}</DataTableCell>
                      <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.revenue')}>{formatCurrency(item.revenue, selectedCurrency)}</DataTableCell>
                      <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.efficiency')}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <ProgressBar percentage={item.efficiency} />
                          <span style={{ fontSize: '12px', color: '#4B5563' }}>{item.efficiency}%</span>
                        </div>
                      </DataTableCell>
                    </DataTableRow>
                  ))}
                </tbody>
              </DataTable>
            </TableCard>
          </div>

          {/* Sales Ranking Tab */}
          <div style={{ display: activeTab === 'ranking' ? 'block' : 'none' }}>
            {/* Date filter only - no brand/restaurant filters needed for ranking */}
            <DatePeriodFilter
              activePeriod={activePeriod}
              dateRange={dateRange}
              isCustomDateRange={isCustomDateRange}
              onPeriodChange={handlePeriodChange}
              onCalendarRangeSelect={handleCalendarRangeSelect}
            />

            {/* Brand Rankings */}
            <RankingCard>
              <ChartTitle>{t('foodcourt:foodcourtReportsPage.brandSalesRanking')}</ChartTitle>
              {rankingData.brands.length === 0 ? (
                <DataTableEmpty>{t('foodcourt:foodcourtReportsPage.noBrandDataAvailable')}</DataTableEmpty>
              ) : (
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left" width="60px">{t('foodcourt:foodcourtReportsPage.rank')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.brandName')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('foodcourt:foodcourtReportsPage.restaurants')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('foodcourt:foodcourtReportsPage.orders')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('foodcourt:foodcourtReportsPage.revenue')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left" width="150px">{t('foodcourt:foodcourtReportsPage.performance')}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {rankingData.brands.map((brand, index) => {
                      const maxRevenue = rankingData.brands[0]?.revenue || 1;
                      const percentage = Math.round((brand.revenue / maxRevenue) * 100);
                      return (
                        <DataTableRow key={brand.id} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.rank')}>
                            <RankBadge rank={index + 1}>{index + 1}</RankBadge>
                          </DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.brandName')} style={{ fontWeight: 600 }}>{brand.name}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.restaurants')} align="right">{brand.restaurantCount}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.orders')} align="right">{brand.orders.toLocaleString()}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.revenue')} align="right" style={{ fontWeight: 600, color: '#635BFF' }}>{formatCurrency(brand.revenue, selectedCurrency)}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.performance')}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <ProgressBar percentage={percentage} />
                              <span style={{ fontSize: '12px', color: '#4B5563', minWidth: '40px' }}>{percentage}%</span>
                            </div>
                          </DataTableCell>
                        </DataTableRow>
                      );
                    })}
                  </tbody>
                </DataTable>
              )}
            </RankingCard>

            {/* Restaurant Rankings */}
            <RankingCard>
              <ChartTitle>{t('foodcourt:foodcourtReportsPage.restaurantSalesRanking')}</ChartTitle>
              {rankingData.restaurants.length === 0 ? (
                <DataTableEmpty>{t('foodcourt:foodcourtReportsPage.noRestaurantDataAvailable')}</DataTableEmpty>
              ) : (
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left" width="60px">{t('foodcourt:foodcourtReportsPage.rank')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.restaurantName')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('foodcourt:foodcourtReportsPage.brand')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('foodcourt:foodcourtReportsPage.orders')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('foodcourt:foodcourtReportsPage.revenue')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left" width="150px">{t('foodcourt:foodcourtReportsPage.performance')}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {rankingData.restaurants.slice(0, 20).map((restaurant, index) => {
                      const maxRevenue = rankingData.restaurants[0]?.revenue || 1;
                      const percentage = Math.round((restaurant.revenue / maxRevenue) * 100);
                      return (
                        <DataTableRow key={restaurant.id} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.rank')}>
                            <RankBadge rank={index + 1}>{index + 1}</RankBadge>
                          </DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.restaurantName')} style={{ fontWeight: 600 }}>{getRestaurantDisplayName(restaurant)}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.brand')}>
                            <span style={{ padding: '2px 8px', borderRadius: '4px', fontSize: '11px', backgroundColor: restaurant.brandName === 'Independent' ? '#F1F4F8' : '#E0E7FF', color: restaurant.brandName === 'Independent' ? '#4B5563' : '#4338CA' }}>
                              {restaurant.brandName}
                            </span>
                          </DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.orders')} align="right">{restaurant.orders.toLocaleString()}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.revenue')} align="right" style={{ fontWeight: 600, color: '#635BFF' }}>{formatCurrency(restaurant.revenue, selectedCurrency)}</DataTableCell>
                          <DataTableCell data-label={t('foodcourt:foodcourtReportsPage.performance')}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <ProgressBar percentage={percentage} />
                              <span style={{ fontSize: '12px', color: '#4B5563', minWidth: '40px' }}>{percentage}%</span>
                            </div>
                          </DataTableCell>
                        </DataTableRow>
                      );
                    })}
                  </tbody>
                </DataTable>
              )}
            </RankingCard>
          </div>

        </Content>
      </ReportsContainer>
    </>
  );
};

export default FoodcourtReportsPage;
