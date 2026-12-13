import React, { useState, useEffect, useRef } from 'react';
import styled from 'styled-components';
import { FloorTable, TableStatus, TableStatusInfo, STATUS_COLORS, STATUS_LABELS } from './types';
import { useTranslation } from 'react-i18next';

import { getAuthToken } from '../../utils/auth';
import { useStore } from '../../contexts/StoreContext';
import { getTodayInTimezone } from '../../utils/timezone';
import { fetchWindow, localDateKey, DEFAULT_TZ } from '../../utils/orderLocalTime';
interface FloorPlanStatsBarProps {
  tables: FloorTable[];
  tableStatuses: Record<string, TableStatusInfo>;
  currency: string;
  restaurantId: number;
}

const Bar = styled.div`
  background: var(--pos-surface, white);
  padding: 10px 24px;
  border-top: 1px solid var(--pos-border, #C7CED6);
  display: flex;
  align-items: center;
  gap: 16px;
  flex-shrink: 0;
  flex-wrap: wrap;
  font-size: 12px;

  @media (max-width: 768px) {
    padding: 8px 12px;
    gap: 10px;
    font-size: 11px;
  }
`;

const LegendGroup = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  /* 2026-11-10 반응형 점검: 폰 폭에서 범례 6개가 한 줄로 안 들어가 «Reserved» 가 화면 밖으로 나갔다 */
  flex-wrap: wrap;
  row-gap: 6px;
  min-width: 0;
`;

const LegendItem = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--pos-text-muted, #4B5563);
  font-weight: 500;
`;

const LegendDot = styled.div<{ $color: string }>`
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: ${p => p.$color};
`;

const Divider = styled.div`
  width: 1px;
  height: 18px;
  background: var(--pos-border, #C7CED6);
`;

const StatItem = styled.div`
  color: var(--pos-text-muted, #4B5563);
  font-weight: 500;
  white-space: nowrap;

  span {
    font-weight: 700;
    color: var(--pos-text, #0A2540);
  }
`;

const ThresholdInput = styled.input`
  width: 36px;
  border: none;
  border-bottom: 1px dashed var(--pos-brand, #635BFF);
  background: transparent;
  font-size: 12px;
  font-weight: 700;
  color: var(--pos-text, #0A2540);
  text-align: center;
  padding: 0;
  outline: none;

  &:focus {
    border-bottom-style: solid;
    border-bottom-color: #635BFF;
  }
`;

interface OrderStats {
  totalSales: number;
  avgAmount: number;
  maxAmount: number;
  orderCount: number;
  avgServeTime: number;
  maxServeTime: number;
  minServeTime: number;
  aboveThresholdPercent: number;
}

const FloorPlanStatsBar: React.FC<FloorPlanStatsBarProps> = ({ tables, tableStatuses, currency, restaurantId }) => {
  const { t } = useTranslation('floorplan');
  const { operationSettings } = useStore();
  const storeTz = operationSettings?.timeZone || DEFAULT_TZ;
  const [orderStats, setOrderStats] = useState<OrderStats | null>(null);
  const [threshold, setThreshold] = useState(20);
  const [, setEditingThreshold] = useState(false);
  const thresholdInputRef = useRef<HTMLInputElement>(null);
  const thresholdSaveRef = useRef<NodeJS.Timeout | null>(null);

  const counts: Record<TableStatus, number> = {
    available: 0,
    occupied: 0,
    ready: 0,
    'needs-attention': 0,
    completed: 0
  };

  tables.forEach(t => {
    const info = tableStatuses[t.tableNumber];
    const s = info?.status || 'available';
    counts[s]++;
  });

  // Fetch order stats + threshold from server
  useEffect(() => {
    const fetchStats = async () => {
      try {
        const token = getAuthToken();
        // «오늘» = 매장 시간대 날짜(라이브오더와 같음). UTC 날짜로 잡으면 매장 자정 뒤 몇 시간 동안 전날 매출이 보였다(2026-12-13).
        const today = getTodayInTimezone(storeTz);
        const win = fetchWindow(today, today); // 주문 목록 API 는 날짜를 UTC 로 자름 → 앞뒤 하루 넓혀 받고 아래에서 매장 날짜로 거름

        // Fetch order counts
        const res = await fetch(`/api/orders/restaurant/${restaurantId}/counts?startDate=${today}&endDate=${today}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          // 매출 Sales/Avg/Max = 라이브오더 숫자줄과 같은 서버 값(스탭밀 제외 · 2026-12-12). 응답 위치는 data.data.statistics.
          const stats = (data && data.data && data.data.statistics) || null;

          // 2026-06-03 FIX: 통계 전부 0 버그 — 기존 `status=all` 은 백엔드가 status='all'
          // 로 필터해 0건, `startDate/endDate`(camel)도 백엔드는 안 읽음(snake_case 만).
          // 라이브오더처럼 "주문 받으면 포함"하도록 오늘 받은 주문(취소 제외)에서 직접 집계.
          const ordersRes = await fetch(`/api/orders?restaurantId=${restaurantId}&start_date=${win.start_date}&end_date=${win.end_date}&limit=500`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          let serveTimes = { avg: 0, max: 0, min: 0 };
          let abovePercent = 0;
          let orderCount = 0;
          let totalSales = 0, avgAmount = 0, maxAmount = 0;

          if (ordersRes.ok) {
            const ordersData = await ordersRes.json();
            const fetched = ordersData.data || ordersData.orders || ordersData || [];
            const orders = Array.isArray(fetched)
              ? fetched.filter((o: any) => localDateKey(o.order_date || o.createdAt, storeTz) === today)
              : [];
            orderCount = Array.isArray(orders) ? orders.length : 0;

            if (Array.isArray(orders) && orders.length > 0) {
              // 받은 주문(취소 제외) — 건수·≥기준% 는 주문 금액 그대로. 매출 Sales/Avg/Max 는 아래에서 서버 값(스탭밀 제외)으로.
              const received = orders.filter((o: any) => o.status !== 'cancelled');
              orderCount = received.length;

              // Calculate serve times — MATCH Live Orders exactly: served_at − createdAt.
              // (Was created_at/completed_at: the orders API returns camelCase `createdAt`,
              //  so `o.created_at` was undefined → serve times always blank on Floor Plan.)
              const times: number[] = [];
              orders.forEach((o: any) => {
                if (o.status === 'cancelled') return;
                const created = o.createdAt || o.created_at;
                const served = o.served_at || o.completed_at;
                if (created && served) {
                  const diff = (new Date(served).getTime() - new Date(created).getTime()) / 60000;
                  if (diff > 0 && diff < 300) times.push(diff);
                }
              });
              if (times.length > 0) {
                serveTimes.avg = parseFloat((times.reduce((a, b) => a + b, 0) / times.length).toFixed(1));
                serveTimes.max = parseFloat(Math.max(...times).toFixed(1));
                serveTimes.min = parseFloat(Math.min(...times).toFixed(1));
              }

              // Calculate threshold percentage
              const validOrders = orders.filter((o: any) => o.status !== 'cancelled');
              const above = validOrders.filter((o: any) => parseFloat(o.total_amount) >= threshold).length;
              abovePercent = validOrders.length > 0 ? parseFloat(((above / validOrders.length) * 100).toFixed(1)) : 0;
            }
          }

          if (stats) {
            totalSales = Number(stats.totalSales) || 0;
            avgAmount = Number(stats.avgAmount) || 0;
            maxAmount = Number(stats.maxAmount) || 0;
          }

          setOrderStats({
            totalSales: parseFloat(totalSales.toFixed(2)),
            avgAmount: parseFloat(avgAmount.toFixed(2)),
            maxAmount: parseFloat(maxAmount.toFixed(2)),
            orderCount,
            avgServeTime: serveTimes.avg,
            maxServeTime: serveTimes.max,
            minServeTime: serveTimes.min,
            aboveThresholdPercent: abovePercent
          });
        }
      } catch (e) {
        console.error('Failed to fetch floor plan stats:', e);
      }
    };

    // Load threshold from restaurant settings
    const loadThreshold = async () => {
      try {
        const token = getAuthToken();
        const res = await fetch(`/api/restaurants/${restaurantId}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          const restaurant = data.data || data;
          const opSettings = typeof restaurant.operation_settings === 'string'
            ? JSON.parse(restaurant.operation_settings)
            : restaurant.operation_settings;
          if (opSettings?.salesThreshold) {
            setThreshold(opSettings.salesThreshold);
          }
        }
      } catch (e) {
        // Keep default
      }
    };

    loadThreshold();
    fetchStats();
    const interval = setInterval(fetchStats, 30000); // Refresh every 30s
  // useTranslation moved to component level

  return () => clearInterval(interval);
  }, [restaurantId, threshold, storeTz]);

  const handleThresholdChange = (value: string) => {
    const num = parseInt(value) || 0;
    setThreshold(num);

    // Debounce save to server
    if (thresholdSaveRef.current) clearTimeout(thresholdSaveRef.current);
    thresholdSaveRef.current = setTimeout(async () => {
      try {
        const token = getAuthToken();
        // Fetch current operation_settings first
        const res = await fetch(`/api/restaurants/${restaurantId}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          const data = await res.json();
          const restaurant = data.data || data;
          const opSettings = typeof restaurant.operation_settings === 'string'
            ? JSON.parse(restaurant.operation_settings)
            : (restaurant.operation_settings || {});
          opSettings.salesThreshold = num;

          await fetch(`/api/restaurants/${restaurantId}`, {
            method: 'PUT',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ operation_settings: opSettings })
          });
        }
      } catch (e) {
        console.error('Failed to save threshold:', e);
      }
    }, 1000);
  };

  const sym = currency === 'MYR' ? 'RM' : currency;

  return (
    <Bar>
      <LegendGroup>
        {(Object.keys(STATUS_COLORS) as TableStatus[]).map(status => (
          <LegendItem key={status}>
            <LegendDot $color={STATUS_COLORS[status].border} />
            {STATUS_LABELS[status]} {counts[status]}
          </LegendItem>
        ))}
      </LegendGroup>

      {orderStats && (
        <>
          <Divider />
          <StatItem>{t('floorplan:floorPlanStatsBar.sales')}<span>{sym}{orderStats.totalSales.toLocaleString(undefined, { minimumFractionDigits: currency === 'KRW' ? 0 : 2, maximumFractionDigits: currency === 'KRW' ? 0 : 2 })}</span></StatItem>
          <StatItem>{t('floorplan:floorPlanStatsBar.avg')}<span>{sym}{orderStats.avgAmount.toLocaleString(undefined, { minimumFractionDigits: currency === 'KRW' ? 0 : 2, maximumFractionDigits: currency === 'KRW' ? 0 : 2 })}</span></StatItem>
          <StatItem>{t('floorplan:floorPlanStatsBar.max')}<span>{sym}{orderStats.maxAmount.toLocaleString(undefined, { minimumFractionDigits: currency === 'KRW' ? 0 : 2, maximumFractionDigits: currency === 'KRW' ? 0 : 2 })}</span></StatItem>
          <StatItem>
            ≥{sym}
            <ThresholdInput
              ref={thresholdInputRef}
              type="number"
              value={threshold}
              onChange={(e) => handleThresholdChange(e.target.value)}
              onFocus={() => setEditingThreshold(true)}
              onBlur={() => setEditingThreshold(false)}
              min="0"
            />
            {' '}<span>{orderStats.aboveThresholdPercent}%</span>
          </StatItem>
          {orderStats.avgServeTime > 0 && (
            <>
              <Divider />
              <StatItem>{t('floorplan:floorPlanStatsBar.avgServe')}<span>{orderStats.avgServeTime}m</span></StatItem>
              <StatItem>{t('floorplan:floorPlanStatsBar.max')}<span>{orderStats.maxServeTime}m</span></StatItem>
              <StatItem>{t('floorplan:floorPlanStatsBar.min')}<span>{orderStats.minServeTime}m</span></StatItem>
            </>
          )}
        </>
      )}
    </Bar>
  );
};

export default FloorPlanStatsBar;
