import React, { useState, useEffect, useMemo } from 'react';
import styled from 'styled-components';
import { Header } from '../../components/UI/PageComponents';
import { useSearchParams } from 'react-router-dom';
import { getRestaurantDisplayName } from '../../utils/restaurantDisplay';
import { StatsGrid, StatCard, StatValue, StatLabel, StatDescription } from '../../components/UI';
import { DataTable, DataTableHead, DataTableHeaderCell, DataTableRow, DataTableCell, DataTableEmpty } from '../../components/UI/DataTable';
import { Tabs, Tab } from '../../components/Common/TabComponents';
import { useTabParam } from '../../hooks/useTabParam';
import { useAuth } from '../../contexts/AuthContext';
import { formatCurrency } from '../../utils/currency';
import { useBrandCurrency } from '../../hooks/useBrandCurrency';
import DatePeriodFilter, { PeriodType, calculatePeriodDateRange } from '../../components/Common/DatePeriodFilter';
import { localDateKey, localHour, inDateRange, shiftDateKey, fetchWindow, daysBetween, restaurantTimeZone, DEFAULT_TZ } from '../../utils/orderLocalTime';
import { useTranslation } from 'react-i18next';
import { isSalesOrder, isReceivedOrder, orderRevenueAmount, orderRevenueShare } from '../../utils/orderRevenue';
import { getAuthToken } from '../../utils/auth';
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

interface Brand {
  id: number;
  name: string;
  code: string;
  currency: string;
}

interface Restaurant {
  id: string;
  name: string;
  branch_name?: string | null;
  brand_id?: number;
  brand_name?: string;
  timeZone: string;
}

// Chart colors
const COLORS = ['#635BFF', '#6FCF97', '#FF6B6B', '#FFB800', '#0EA5E9', '#8B5CF6'];

const BrandReportsPage: React.FC = () => {
  const { t } = useTranslation('brand');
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
  const [dateRange, setDateRange] = useState(() => calculatePeriodDateRange('month', DEFAULT_TZ));
  const [isCustomDateRange, setIsCustomDateRange] = useState(false);

  // Brand/Restaurant filter state
  const [brands, setBrands] = useState<Brand[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [selectedRestaurant, setSelectedRestaurant] = useState<string>('all');
  const [brandSearchQuery, setBrandSearchQuery] = useState('');
  const [restaurantSearchQuery, setRestaurantSearchQuery] = useState('');
  const [showBrandDropdown, setShowBrandDropdown] = useState(false);
  const [showRestaurantDropdown, setShowRestaurantDropdown] = useState(false);
  const [filteredBrands, setFilteredBrands] = useState<Brand[]>([]);
  const [filteredRestaurants, setFilteredRestaurants] = useState<Restaurant[]>([]);

  // Data state
  const [orders, setOrders] = useState<any[]>([]);
  // 긴 기간(366일 초과)에서 5,000건 상한에 걸렸을 때 — 숨기지 않고 안내한다(2026-11-01 Fable 설계 §2-4-11)
  const [truncatedFrom, setTruncatedFrom] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [customers] = useState<any[]>([]);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);

  // Drilldown state
  const [expandedYears, setExpandedYears] = useState<Set<string>>(new Set());
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());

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

  // Fetch brands and restaurants
  useEffect(() => {
    const fetchBrandsAndRestaurants = async () => {
      try {
        const token = getAuthToken();

        // Fetch brands
        const brandsResponse = await fetch('/api/brands', {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (brandsResponse.ok) {
          const brandsData = await brandsResponse.json();
          setBrands(brandsData);
          setFilteredBrands(brandsData.slice(0, 10));
        }

        // 매장 목록 = Overview 와 같은 GET /api/restaurants (BG/BM = 브랜드 매장 ∪ 매니저 행 · 2026-11-01)
        const restaurantsUrl = '/api/restaurants';

        const restaurantsResponse = await fetch(restaurantsUrl, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (restaurantsResponse.ok) {
          const restaurantsData = await restaurantsResponse.json();
          const formattedRestaurants = (Array.isArray(restaurantsData.data) ? restaurantsData.data : Array.isArray(restaurantsData) ? restaurantsData : []).map((r: any) => ({
            id: r.id?.toString(),
            name: r.name,
            branch_name: r.branch_name || null,
            brand_id: r.brand_id,
            brand_name: r.brand_name || r.brand?.name,
            timeZone: restaurantTimeZone(r)
          }));
          setRestaurants(formattedRestaurants);
          setFilteredRestaurants(formattedRestaurants.slice(0, 10));

          // Pre-select restaurant from URL parameter
          if (initialRestaurantId) {
            const match = formattedRestaurants.find((r: any) => r.id === initialRestaurantId);
            if (match) {
              setSelectedRestaurant(match.id);
              setRestaurantSearchQuery(getRestaurantDisplayName(match));
            }
          } else if (initialRestaurantName) {
            const decoded = decodeURIComponent(initialRestaurantName);
            const match = formattedRestaurants.find((r: any) => r.name === decoded);
            if (match) {
              setSelectedRestaurant(match.id);
              setRestaurantSearchQuery(getRestaurantDisplayName(match));
            }
          }
        }
      } catch (error) {
        console.error('Error fetching brands/restaurants:', error);
      }
    };

    if (user) {
      fetchBrandsAndRestaurants();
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
      // 기간에 맞춰 받는다(예전엔 기간 없이 최근 5,000건 → 운영 Year 가 정답의 28%).
      //   서버는 UTC 자정으로 자르므로 앞뒤 하루 넓혀 받고 화면에서 매장 시간대로 자른다.
      //   366일 이하는 상한 없음 · 그보다 길면 5,000건 + 잘림 안내.
      const win = fetchWindow(dateRange.start, dateRange.end);
      const cap = daysBetween(dateRange.start, dateRange.end) <= 366 ? 0 : 5000;
      let ordersUrl = `/api/orders?start_date=${win.start_date}&end_date=${win.end_date}&limit=${cap}`;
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
        if (cap > 0 && allOrders.length >= cap) {
          const oldest = allOrders.reduce((m: string, o: any) => (o.createdAt && o.createdAt < m ? o.createdAt : m), allOrders[0]?.createdAt || '');
          setTruncatedFrom(oldest ? localDateKey(oldest, restaurants[0]?.timeZone || DEFAULT_TZ) : null);
        } else {
          setTruncatedFrom(null);
        }

        // Filter orders to only include those from allowed restaurants
        allOrders = allOrders.filter((order: any) =>
          allowedRestaurantIds.includes(order.restaurant_id?.toString())
        );

        // Filter by brand if selected
        if (selectedBrand !== 'all') {
          const brandRestaurantIds = restaurants
            .filter(r => r.brand_id?.toString() === selectedBrand)
            .map(r => r.id);
          allOrders = allOrders.filter((order: any) =>
            brandRestaurantIds.includes(order.restaurant_id?.toString())
          );
        }

        setOrders(allOrders);
        markFull();
      }
      if (quiet) return; // 메뉴·분류는 자동 갱신 때 다시 받지 않는다

      // Fetch menu items for category mapping. /api/menu requires a
      // restaurantId; aggregate over all allowed restaurants (or the single
      // selected one) since Brand-scope users have no own restaurant_id.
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
  }, [selectedBrand, selectedRestaurant, restaurants, dateRange.start, dateRange.end]);

  // 숫자가 저절로 바뀌게 — 평소엔 최근 주문만, 10분에 한 번 전체를 다시 받는다
  useLiveStats(async () => {
    if (restaurants.length === 0) return;
    if (fullDue()) { await fetchData(true); return; }
    const isLatest = beginOrders();
    const recent = await fetchRecentOrders(getAuthToken(), selectedRestaurant !== 'all' ? selectedRestaurant : undefined);
    if (!isLatest()) return;
    const mine = new Set(restaurants.filter(r => selectedBrand === 'all' || r.brand_id?.toString() === selectedBrand).map(r => String(r.id)));
    setOrders(prev => replaceRecentOrders(prev, recent.orders.filter(o => mine.has(String(o.restaurant_id))), recent.from));
  }, { busy: loading, period: { active: activePeriod, custom: isCustomDateRange, range: dateRange, setRange: setDateRange, timeZone: restaurants[0]?.timeZone || DEFAULT_TZ } });

  // Brand search handler
  const handleBrandSearch = (query: string) => {
    setBrandSearchQuery(query);
    setShowBrandDropdown(true);
    if (query.length < 1) {
      setFilteredBrands(brands.slice(0, 10));
      return;
    }
    const filtered = brands.filter(brand => {
      const term = query.toLowerCase();
      return brand.name.toLowerCase().includes(term) || brand.code.toLowerCase().includes(term);
    }).slice(0, 10);
    setFilteredBrands(filtered);
  };

  const handleBrandSelect = (brand: Brand) => {
    setSelectedBrand(brand.id.toString());
    setBrandSearchQuery(brand.name);
    setShowBrandDropdown(false);
    // Reset restaurant filter when brand changes
    setSelectedRestaurant('all');
    setRestaurantSearchQuery('');
  };

  const handleBrandClear = () => {
    setSelectedBrand('all');
    setBrandSearchQuery('');
    setShowBrandDropdown(false);
  };

  // Restaurant search handler
  const handleRestaurantSearch = (query: string) => {
    setRestaurantSearchQuery(query);
    setShowRestaurantDropdown(true);

    let availableRestaurants = restaurants;
    if (selectedBrand !== 'all') {
      availableRestaurants = restaurants.filter(r => r.brand_id?.toString() === selectedBrand);
    }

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
    setRestaurantSearchQuery(getRestaurantDisplayName(restaurant));
    setShowRestaurantDropdown(false);
  };

  const handleRestaurantClear = () => {
    setSelectedRestaurant('all');
    setRestaurantSearchQuery('');
    setShowRestaurantDropdown(false);
  };

  // 주문 날짜·시각은 «그 주문 매장의 시간대» · 근거 createdAt 하나(utils/orderLocalTime · 2026-11-01)
  const reportTz = restaurants[0]?.timeZone || DEFAULT_TZ;
  const tzByRestaurant = useMemo(() => {
    const m: Record<string, string> = {};
    restaurants.forEach(r => { m[String(r.id)] = r.timeZone; });
    return m;
  }, [restaurants]);
  const { orderKey, orderHour } = useMemo(() => {
    const tzOf = (o: any) => tzByRestaurant[String(o.restaurant_id)] || reportTz;
    return {
      orderKey: (o: any) => localDateKey(o.createdAt, tzOf(o)),
      orderHour: (o: any) => localHour(o.createdAt, tzOf(o))
    };
  }, [tzByRestaurant, reportTz]);

  useEffect(() => {
    if (isCustomDateRange) return;
    const next = calculatePeriodDateRange(activePeriod, reportTz);
    setDateRange(prev => (prev.start === next.start && prev.end === next.end ? prev : next));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reportTz]);

  // Filter orders by date range
  const filteredOrders = useMemo(() => {
    if (!orders || orders.length === 0) return [];
    // 기간 안의 «받은 주문»(진행 중 포함 · 취소·삭제·전부 스탭밀 제외) — 주문 수·완료율·시간대용. 실적 화면과 같은 기준(D77).
    //   ⛔ 여기에 「결제상태가 completed 면 포함」을 두면 안 된다 — 결제됐다가 취소된 주문이
    //      실제로 있어서 매출이 샌다(운영 실측 176건 5,196.40, 2026-09-17).
    return orders.filter(order =>
      inDateRange(orderKey(order), dateRange.start, dateRange.end) && isReceivedOrder(order as any));
  }, [orders, dateRange.start, dateRange.end, orderKey]);

  // 돈을 세는 패널은 이것만 본다 — 정의는 utils/orderRevenue 하나뿐이고 서버와 같은 값이다.
  const revenueOrders = useMemo(
    () => filteredOrders.filter(o => isSalesOrder(o as any)), // 전부 스탭밀 주문은 빠짐 (2026-12-15)
    [filteredOrders]
  );

  // 총매출 = 매출 주문 금액의 정확한 합(2026-11-01). 예전엔 차트 칸(날·시간)마다 반올림한 값을 더해
  //   데모 30일 RM 2,761.71 이 RM 2,764.00 으로 보였다. 차트 막대는 그대로 반올림.
  const revenueTotal = useMemo(
    () => Math.round(revenueOrders.reduce((sum, o: any) => sum + orderRevenueAmount(o), 0) * 100) / 100, // 스탭밀 몫 뺌
    [revenueOrders]
  );

  // Calculate sales data
  const salesData = useMemo(() => {
    if (revenueOrders.length === 0) return [];

    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    if (activePeriod === 'today') {
      const hourlyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const hour = orderHour(order);
        const hourLabel = hour === 12 ? '12PM' : hour > 12 ? `${hour - 12}PM` : `${hour}AM`;
        hourlyData[hourLabel] = (hourlyData[hourLabel] || 0) + getOrderAmount(order);
      });
      return Object.entries(hourlyData).map(([date, sales]) => ({ date, sales: Math.round(sales) }));
    } else if (activePeriod === 'week') {
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const dates: string[] = [];
      for (let i = 6; i >= 0; i--) dates.push(shiftDateKey(dateRange.end, -i));

      const dailyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const dateKey = orderKey(order);
        dailyData[dateKey] = (dailyData[dateKey] || 0) + getOrderAmount(order);
      });

      return dates.map(dateKey => {
        const dayName = dayNames[new Date(`${dateKey}T00:00:00Z`).getUTCDay()];
        return { date: dayName, sales: Math.round(dailyData[dateKey] || 0) };
      });
    } else if (activePeriod === 'month') {
      const dailyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const day = String(parseInt(orderKey(order).slice(8, 10), 10));
        dailyData[day] = (dailyData[day] || 0) + getOrderAmount(order);
      });
      return Object.entries(dailyData).map(([date, sales]) => ({ date, sales: Math.round(sales) })).sort((a, b) => parseInt(a.date) - parseInt(b.date));
    } else {
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const monthlyData: Record<string, number> = {};
      revenueOrders.forEach(order => {
        const month = monthNames[parseInt(orderKey(order).slice(5, 7), 10) - 1];
        monthlyData[month] = (monthlyData[month] || 0) + getOrderAmount(order);
      });
      return monthNames.map(month => ({ date: month, sales: Math.round(monthlyData[month] || 0) }));
    }
  }, [revenueOrders, activePeriod, dateRange.end, orderKey, orderHour]);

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

  // Operations stats derived from real orders (previously fabricated with Math.random,
  // which re-rolled on every render). Stable + real.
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
      const h = orderHour(o);
      hourCounts[h] = (hourCounts[h] || 0) + 1;
    });
    let peak = -1, peakC = -1;
    Object.entries(hourCounts).forEach(([h, c]) => { if (c > peakC) { peakC = c; peak = +h; } });
    const label = (h: number) => {
      if (h < 0) return '—';
      const to = (x: number) => `${x % 12 === 0 ? 12 : x % 12}`;
      const nh = (h + 1) % 24;
      return `${to(h)}-${to(nh)} ${nh < 12 ? 'AM' : 'PM'}`;
    };
    return { fulfillment, avgWait, peakHour: label(peak), totalOrders: total };
  }, [filteredOrders, orderHour]);

  // Calculate menu performance
  const allMenuData = useMemo(() => {
    if (revenueOrders.length === 0) return [];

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

    revenueOrders.forEach(order => {
      if (order.order_items && Array.isArray(order.order_items)) {
        order.order_items.forEach((item: any) => {
          const menuName = item.menu_name || item.name || item.menuItem?.name || 'Unknown';
          const menuItemId = item.menuItem?.id?.toString() || item.product_id?.toString();
          const category = menuItemId ? (productCategoryMap[menuItemId] || 'Other') : (item.category || 'Other');

          if (!menuStats[menuName]) {
            menuStats[menuName] = { category, price: parseFloat(item.price || item.menuItem?.price || 0), orders: 0, revenue: 0 };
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
  }, [revenueOrders, menuItems, categories]);

  // Calculate hourly data
  const hourlyData = useMemo(() => {
    if (filteredOrders.length === 0) return [];

    const hourlyStats: Record<string, number> = {};

    filteredOrders.forEach(order => {
      const hour = orderHour(order);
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
  }, [filteredOrders, orderHour]);

  // Calculate drilldown data
  const drilldownData = useMemo(() => {
    if (revenueOrders.length === 0) return {};

    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    const yearData: Record<string, any> = {};

    revenueOrders.forEach(order => {
      const day = orderKey(order);
      if (!day) return;
      const year = day.slice(0, 4);
      const month = day.slice(0, 7);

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
  }, [revenueOrders, orderKey]);

  // Calculate peak times
  const peakTimesData = useMemo(() => {
    if (filteredOrders.length === 0) return [];

    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만
    const hourlySlots: Record<string, { orders: number; revenue: number }> = {};

    filteredOrders.forEach(order => {
      const hour = orderHour(order);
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
  }, [filteredOrders, orderHour]);

  // Calculate brand/restaurant rankings
  const rankingData = useMemo(() => {
    if (orders.length === 0) return { brands: [], restaurants: [] };

    const getOrderAmount = (order: any) => (isSalesOrder(order) ? orderRevenueAmount(order) : 0); // 스탭밀 몫 뺌 · 매출 주문만

    // 기간 안 매출 주문 — 다른 탭과 같은 정의(isRevenueOrder · 매장 시간대 · createdAt). 예전엔 completed 만 셌다.
    const dateFilteredOrders = revenueOrders;

    // Restaurant rankings
    const restaurantStats: Record<string, { name: string; brandName: string; orders: number; revenue: number }> = {};

    dateFilteredOrders.forEach(order => {
      const restaurantId = order.restaurant_id?.toString();
      if (!restaurantId) return;

      const restaurant = restaurants.find(r => r.id === restaurantId);
      const restaurantName = restaurant ? getRestaurantDisplayName(restaurant) : (order.restaurant_name || 'Unknown');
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
  }, [orders, revenueOrders, restaurants, brands]);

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
    setDateRange(calculatePeriodDateRange(period, reportTz));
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
        {/* Brand Filter */}
        <DropdownContainer>
          <DropdownInput
            type="text"
            placeholder={t('brand:brandReportsPage.allBrands')}
            value={brandSearchQuery}
            onChange={(e) => handleBrandSearch(e.target.value)}
            onFocus={() => {
              setShowBrandDropdown(true);
              if (brandSearchQuery.length === 0) setFilteredBrands(brands.slice(0, 10));
            }}
            onBlur={() => setTimeout(() => setShowBrandDropdown(false), 200)}
          />
          {selectedBrand !== 'all' && brandSearchQuery && (
            <ClearButton onClick={handleBrandClear}>×</ClearButton>
          )}
          <DropdownMenu show={showBrandDropdown}>
            <DropdownItem onClick={() => { setSelectedBrand('all'); setBrandSearchQuery(''); setShowBrandDropdown(false); }}>
              <ItemName>{t('brand:brandReportsPage.allBrands')}</ItemName>
              <ItemDetails>{t('brand:brandReportsPage.showAllBrandData')}</ItemDetails>
            </DropdownItem>
            {filteredBrands.map(brand => (
              <DropdownItem key={brand.id} onClick={() => handleBrandSelect(brand)}>
                <ItemName>{brand.name}</ItemName>
                <ItemDetails>{brand.code} • {brand.currency}</ItemDetails>
              </DropdownItem>
            ))}
          </DropdownMenu>
        </DropdownContainer>

        {/* Restaurant Filter */}
        <DropdownContainer>
          <DropdownInput
            type="text"
            placeholder={t('brand:brandReportsPage.allRestaurants')}
            value={restaurantSearchQuery}
            onChange={(e) => handleRestaurantSearch(e.target.value)}
            onFocus={() => {
              setShowRestaurantDropdown(true);
              let available = restaurants;
              if (selectedBrand !== 'all') {
                available = restaurants.filter(r => r.brand_id?.toString() === selectedBrand);
              }
              setFilteredRestaurants(available.slice(0, 10));
            }}
            onBlur={() => setTimeout(() => setShowRestaurantDropdown(false), 200)}
          />
          {selectedRestaurant !== 'all' && restaurantSearchQuery && (
            <ClearButton onClick={handleRestaurantClear}>×</ClearButton>
          )}
          <DropdownMenu show={showRestaurantDropdown}>
            <DropdownItem onClick={() => { setSelectedRestaurant('all'); setRestaurantSearchQuery(''); setShowRestaurantDropdown(false); }}>
              <ItemName>{t('brand:brandReportsPage.allRestaurants')}</ItemName>
              <ItemDetails>{t('brand:brandReportsPage.showAllRestaurantData')}</ItemDetails>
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
      {truncatedFrom && (
        <div role="status" style={{ margin: '8px 0 0', padding: '8px 12px', borderRadius: 8, background: '#FEF3C7', color: '#92400E', fontSize: 13 }}>
          {t('brand:brandReportsPage.truncatedNotice', { count: 5000, from: truncatedFrom, defaultValue: 'Showing the most recent {{count}} orders (from {{from}}). Narrow the period for complete figures.' })}
        </div>
      )}
    </>
  );

  return (
    <>
      <ReportsContainer>
        <Header>
          <HeaderTitle>{t('brand:brandReportsPage.brandReports')}</HeaderTitle>
        </Header>

        <Content>
          <Tabs>
            <Tab active={activeTab === 'ranking'} onClick={() => handleTabChange('ranking')}>{t('brand:brandReportsPage.salesRanking')}</Tab>
            <Tab active={activeTab === 'sales'} onClick={() => handleTabChange('sales')}>{t('brand:brandReportsPage.salesReport')}</Tab>
            <Tab active={activeTab === 'details'} onClick={() => handleTabChange('details')}>{t('brand:brandReportsPage.salesDetails')}</Tab>
            <Tab active={activeTab === 'menu'} onClick={() => handleTabChange('menu')}>{t('brand:brandReportsPage.menuAnalysis')}</Tab>
            <Tab active={activeTab === 'customers'} onClick={() => handleTabChange('customers')}>{t('brand:brandReportsPage.customerInsights')}</Tab>
            <Tab active={activeTab === 'operations'} onClick={() => handleTabChange('operations')}>{t('brand:brandReportsPage.operations')}</Tab>
          </Tabs>

          {/* Sales Tab */}
          <div style={{ display: activeTab === 'sales' ? 'block' : 'none' }}>
            {FilterComponent()}
            {loading && filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px' }}>{t('brand:brandReportsPage.loading')}</div>
            ) : filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('brand:brandReportsPage.noOrderDataAvailableForTheSelectedPeriod')}</div>
            ) : (
              <div>
                <StatsRow>
                  <StatCard color="#059669">
                    <StatLabel>{t('brand:brandReportsPage.totalRevenue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueTotal, selectedCurrency)}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.ordersInPeriod', { count: filteredOrders.length })}</StatDescription>
                  </StatCard>
                  <StatCard color="#2563EB">
                    <StatLabel>{t('brand:brandReportsPage.totalOrders')}</StatLabel>
                    <StatValue>{filteredOrders.length.toLocaleString()}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.forSelectedPeriod')}</StatDescription>
                  </StatCard>
                  <StatCard color="#DC2626">
                    <StatLabel>{t('brand:brandReportsPage.averageOrderValue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueOrders.length > 0 ? (revenueTotal / revenueOrders.length) : 0, selectedCurrency)}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.perOrder')}</StatDescription>
                  </StatCard>
                  <StatCard color="#7C3AED">
                    <StatLabel>{t('brand:brandReportsPage.completedOrders')}</StatLabel>
                    <StatValue>{revenueOrders.length}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.completionRate', { percent: Math.round(revenueOrders.length / filteredOrders.length * 100 || 0) })}</StatDescription>
                  </StatCard>
                </StatsRow>

                <ChartGrid>
                  <ChartCard>
                    <ChartTitle>{t('brand:brandReportsPage.revenueTrend')}</ChartTitle>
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
                    <ChartTitle>{t('brand:brandReportsPage.salesByCategory')}</ChartTitle>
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
                  <ChartTitle>{t('brand:brandReportsPage.hourlyOrdersDistribution')}</ChartTitle>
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
            {FilterComponent()}
            {loading && filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px' }}>{t('brand:brandReportsPage.loading')}</div>
            ) : filteredOrders.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '40px', color: '#4B5563' }}>{t('brand:brandReportsPage.noOrderDataAvailableForTheSelectedPeriod')}</div>
            ) : (
              <div>
                <StatsRow>
                  <StatCard color="#059669">
                    <StatLabel>{t('brand:brandReportsPage.totalRevenue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueTotal, selectedCurrency)}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.ordersInPeriod', { count: filteredOrders.length })}</StatDescription>
                  </StatCard>
                  <StatCard color="#2563EB">
                    <StatLabel>{t('brand:brandReportsPage.totalOrders')}</StatLabel>
                    <StatValue>{filteredOrders.length.toLocaleString()}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.completedCount', { count: revenueOrders.length })}</StatDescription>
                  </StatCard>
                  <StatCard color="#DC2626">
                    <StatLabel>{t('brand:brandReportsPage.averageOrderValue')}</StatLabel>
                    <StatValue>{formatCurrency(revenueOrders.length > 0 ? (revenueTotal / revenueOrders.length) : 0, selectedCurrency)}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.perOrderAverage')}</StatDescription>
                  </StatCard>
                  <StatCard color="#7C3AED">
                    <StatLabel>{t('brand:brandReportsPage.period')}</StatLabel>
                    <StatValue>{getDateRangeDays()}</StatValue>
                    <StatDescription>{t('brand:brandReportsPage.days')}</StatDescription>
                  </StatCard>
                </StatsRow>

                <TableCard>
                  <ChartTitle>{t('brand:brandReportsPage.detailedSalesBreakdown')}</ChartTitle>
                  <Table>
                    <thead>
                      <tr>
                        <TableHeader style={{ width: '40%' }}>{t('brand:brandReportsPage.period')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('brand:brandReportsPage.revenue')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('brand:brandReportsPage.orders')}</TableHeader>
                        <TableHeader style={{ textAlign: 'right' }}>{t('brand:brandReportsPage.avgOrderValue')}</TableHeader>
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
            {FilterComponent()}
            <StatsRow>
              <StatCard color="#F59E0B">
                <StatLabel>{t('brand:brandReportsPage.bestSeller')}</StatLabel>
                <StatValue>{allMenuData[0]?.name || 'N/A'}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.orderCount', { count: allMenuData[0]?.orders || 0 })}</StatDescription>
              </StatCard>
              <StatCard color="#10B981">
                <StatLabel>{t('brand:brandReportsPage.totalItemsAnalyzed')}</StatLabel>
                <StatValue>{allMenuData.length}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.completeMenuAnalysis')}</StatDescription>
              </StatCard>
              <StatCard color="#3B82F6">
                <StatLabel>{t('brand:brandReportsPage.totalOrders')}</StatLabel>
                <StatValue>{allMenuData.reduce((sum, item) => sum + item.orders, 0).toLocaleString()}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.forSelectedPeriod')}</StatDescription>
              </StatCard>
              <StatCard color="#8B5CF6">
                <StatLabel>{t('brand:brandReportsPage.totalRevenue')}</StatLabel>
                <StatValue>{formatCurrency(allMenuData.reduce((sum, item) => sum + item.revenue, 0), selectedCurrency)}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.forSelectedPeriod')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('brand:brandReportsPage.completeMenuPerformanceRanking')}</ChartTitle>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.rank')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.menuItem')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.category')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.price')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.orders')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.revenue')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.performance')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {allMenuData.map((menu, index) => {
                    const maxOrders = allMenuData[0]?.orders || 1;
                    return (
                      <DataTableRow key={index} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                        <DataTableCell data-label={t('brand:brandReportsPage.rank')} style={{ fontWeight: 600, color: index < 3 ? (index === 0 ? '#FFB800' : index === 1 ? '#0EA5E9' : '#6FCF97') : '#0A2540' }}>
                          #{index + 1}
                        </DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.menuItem')} style={{ fontWeight: 600 }}>{menu.name}</DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.category')}><span style={{ padding: '2px 6px', borderRadius: '4px', fontSize: '11px', backgroundColor: '#F1F4F8', color: '#4B5563' }}>{menu.category}</span></DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.price')}>{formatCurrency(menu.price, selectedCurrency)}</DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.orders')}>{menu.orders.toLocaleString()}</DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.revenue')}>{formatCurrency(menu.revenue, selectedCurrency)}</DataTableCell>
                        <DataTableCell data-label={t('brand:brandReportsPage.performance')}>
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
            {FilterComponent()}
            <StatsRow>
              <StatCard color="#635BFF">
                <StatLabel>{t('brand:brandReportsPage.totalCustomers')}</StatLabel>
                <StatValue>{customers.length.toLocaleString()}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.acrossAllRestaurants')}</StatDescription>
              </StatCard>
              <StatCard color="#6FCF97">
                <StatLabel>{t('brand:brandReportsPage.repeatCustomers')}</StatLabel>
                <StatValue>{customers.filter((c: any) => c.total_orders > 1).length}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.returnRate', { percent: customers.length > 0 ? Math.round((customers.filter((c: any) => c.total_orders > 1).length / customers.length) * 100) : 0 })}</StatDescription>
              </StatCard>
              <StatCard color="#FFB800">
                <StatLabel>{t('brand:brandReportsPage.averageSpent')}</StatLabel>
                <StatValue>{formatCurrency(customers.length > 0 ? (customers.reduce((sum: number, c: any) => sum + parseFloat(c.total_spent || 0), 0) / customers.length) : 0, selectedCurrency)}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.perCustomer')}</StatDescription>
              </StatCard>
              <StatCard color="#8B5CF6">
                <StatLabel>{t('brand:brandReportsPage.totalPoints')}</StatLabel>
                <StatValue>{customers.reduce((sum: number, c: any) => sum + (c.points || 0), 0).toLocaleString()}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.acrossAllCustomers')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('brand:brandReportsPage.customerInsightsWillBeAvailableWhenCustomerDataIsLoaded')}</ChartTitle>
            </TableCard>
          </div>

          {/* Operations Tab */}
          <div style={{ display: activeTab === 'operations' ? 'block' : 'none' }}>
            {FilterComponent()}
            <StatsRow>
              <StatCard color="#10B981">
                <StatLabel>{t('brand:brandReportsPage.orderFulfillment')}</StatLabel>
                <StatValue>{operationsStats.fulfillment}%</StatValue>
                <StatDescription>{t('brand:brandReportsPage.ontimeCompletion')}</StatDescription>
              </StatCard>
              <StatCard color="#F59E0B">
                <StatLabel>{t('brand:brandReportsPage.avgWaitTime')}</StatLabel>
                <StatValue>{t('brand:brandReportsPage.minutes', { value: operationsStats.avgWait })}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.estimated')}</StatDescription>
              </StatCard>
              <StatCard color="#EF4444">
                <StatLabel>{t('brand:brandReportsPage.peakHour')}</StatLabel>
                <StatValue>{operationsStats.peakHour}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.busiestTime')}</StatDescription>
              </StatCard>
              <StatCard color="#6366F1">
                <StatLabel>{t('brand:brandReportsPage.totalOrders', 'Total Orders')}</StatLabel>
                <StatValue>{operationsStats.totalOrders}</StatValue>
                <StatDescription>{t('brand:brandReportsPage.inPeriod', 'In selected period')}</StatDescription>
              </StatCard>
            </StatsRow>

            <TableCard>
              <ChartTitle>{t('brand:brandReportsPage.peakHoursPerformance')}</ChartTitle>
              <DataTable>
                <DataTableHead>
                  <tr>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.timeSlot')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.orders')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.revenue')}</DataTableHeaderCell>
                    <DataTableHeaderCell align="left">{t('brand:brandReportsPage.efficiency')}</DataTableHeaderCell>
                  </tr>
                </DataTableHead>
                <tbody>
                  {peakTimesData.map((item, index) => (
                    <DataTableRow key={index}>
                      <DataTableCell data-label={t('brand:brandReportsPage.timeSlot')} style={{ fontWeight: 600 }}>{item.time}</DataTableCell>
                      <DataTableCell data-label={t('brand:brandReportsPage.orders')}>{item.orders}</DataTableCell>
                      <DataTableCell data-label={t('brand:brandReportsPage.revenue')}>{formatCurrency(item.revenue, selectedCurrency)}</DataTableCell>
                      <DataTableCell data-label={t('brand:brandReportsPage.efficiency')}>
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
            {truncatedFrom && (
              <div role="status" style={{ margin: '8px 0 0', padding: '8px 12px', borderRadius: 8, background: '#FEF3C7', color: '#92400E', fontSize: 13 }}>
                {t('brand:brandReportsPage.truncatedNotice', { count: 5000, from: truncatedFrom, defaultValue: 'Showing the most recent {{count}} orders (from {{from}}). Narrow the period for complete figures.' })}
              </div>
            )}

            {/* Brand Rankings */}
            <RankingCard>
              <ChartTitle>{t('brand:brandReportsPage.brandSalesRanking')}</ChartTitle>
              {rankingData.brands.length === 0 ? (
                <DataTableEmpty>{t('brand:brandReportsPage.noBrandDataAvailable')}</DataTableEmpty>
              ) : (
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left" width="60px">{t('brand:brandReportsPage.rank')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('brand:brandReportsPage.brandName')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('brand:brandReportsPage.restaurants')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('brand:brandReportsPage.orders')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('brand:brandReportsPage.revenue')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left" width="150px">{t('brand:brandReportsPage.performance')}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {rankingData.brands.map((brand, index) => {
                      const maxRevenue = rankingData.brands[0]?.revenue || 1;
                      const percentage = Math.round((brand.revenue / maxRevenue) * 100);
                      return (
                        <DataTableRow key={brand.id} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                          <DataTableCell data-label={t('brand:brandReportsPage.rank')}>
                            <RankBadge rank={index + 1}>{index + 1}</RankBadge>
                          </DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.brandName')} style={{ fontWeight: 600 }}>{brand.name}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.restaurants')} align="right">{brand.restaurantCount}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.orders')} align="right">{brand.orders.toLocaleString()}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.revenue')} align="right" style={{ fontWeight: 600, color: '#635BFF' }}>{formatCurrency(brand.revenue, selectedCurrency)}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.performance')}>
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
              <ChartTitle>{t('brand:brandReportsPage.restaurantSalesRanking')}</ChartTitle>
              {rankingData.restaurants.length === 0 ? (
                <DataTableEmpty>{t('brand:brandReportsPage.noRestaurantDataAvailable')}</DataTableEmpty>
              ) : (
                <DataTable>
                  <DataTableHead>
                    <tr>
                      <DataTableHeaderCell align="left" width="60px">{t('brand:brandReportsPage.rank')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('brand:brandReportsPage.restaurantName')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left">{t('brand:brandReportsPage.brand')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('brand:brandReportsPage.orders')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="right">{t('brand:brandReportsPage.revenue')}</DataTableHeaderCell>
                      <DataTableHeaderCell align="left" width="150px">{t('brand:brandReportsPage.performance')}</DataTableHeaderCell>
                    </tr>
                  </DataTableHead>
                  <tbody>
                    {rankingData.restaurants.slice(0, 20).map((restaurant, index) => {
                      const maxRevenue = rankingData.restaurants[0]?.revenue || 1;
                      const percentage = Math.round((restaurant.revenue / maxRevenue) * 100);
                      return (
                        <DataTableRow key={restaurant.id} style={{ backgroundColor: index < 3 ? (index === 0 ? '#FFF9E6' : index === 1 ? '#F0F9FF' : '#F0FDF4') : 'transparent' }}>
                          <DataTableCell data-label={t('brand:brandReportsPage.rank')}>
                            <RankBadge rank={index + 1}>{index + 1}</RankBadge>
                          </DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.restaurantName')} style={{ fontWeight: 600 }}>{getRestaurantDisplayName(restaurant)}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.brand')}>
                            <span style={{ padding: '2px 8px', borderRadius: '4px', fontSize: '11px', backgroundColor: restaurant.brandName === 'Independent' ? '#F1F4F8' : '#E0E7FF', color: restaurant.brandName === 'Independent' ? '#4B5563' : '#4338CA' }}>
                              {restaurant.brandName}
                            </span>
                          </DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.orders')} align="right">{restaurant.orders.toLocaleString()}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.revenue')} align="right" style={{ fontWeight: 600, color: '#635BFF' }}>{formatCurrency(restaurant.revenue, selectedCurrency)}</DataTableCell>
                          <DataTableCell data-label={t('brand:brandReportsPage.performance')}>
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

export default BrandReportsPage;
