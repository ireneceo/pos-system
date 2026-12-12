/**
 * Migration: 저장된 일별 매출 통계(restaurant_daily_stats)에서 스탭밀 빼고 다시 계산 (2026-12-12)
 *
 * 왜: 대시보드 매출 그래프의 지난 날짜는 이 표에서 읽는다. 집계 식을 «스탭밀 제외»(Reports 와 같은 규칙)로
 *     바꿨으니, 스탭밀 주문이 있던 날의 저장값도 같은 식으로 맞춘다(안 하면 어제까지는 포함 · 오늘은 제외로 섞임).
 * 설계: Fable 설계 판정(calc) 2026-12-12 · Irene «권고대로 진행해 줘».
 *
 * 대상: 스탭밀 주문(payment_method='staffMeal' 또는 staff_meal_amount > 0, status completed, 삭제 여부 무관 —
 *       집계 식과 같은 범위)이 있는 (매장, 매장 시간대 날짜) 쌍만. 집계 식 = services/dailyStatsScheduler.aggregateRestaurantDay.
 * 안전: 이미 저장된 행만, 값이 다를 때만 upsert(onlyIfChanged — 없는 날짜에 새 행 안 만듦) · 멱등(2회차 바뀐 행 0) · 주문 표는 읽기만 · 끝나면 종료.
 *       orders.staff_meal_amount 칸이 없으면(앞 마이그 migrate-staff-meal-allowance.js 미실행) 아무것도 안 하고 끝.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');

(async () => {
  try {
    console.log('[migrate-daily-stats-exclude-staff-meal] Starting...');
    const [col] = await sequelize.query("SHOW COLUMNS FROM orders LIKE 'staff_meal_amount'");
    if (!col.length) { console.log('  - orders.staff_meal_amount 없음 — 건너뜀'); process.exit(0); }

    const { Restaurant } = require('../models');
    const { aggregateRestaurantDay } = require('../services/dailyStatsScheduler');

    const [rows] = await sequelize.query(`
      SELECT restaurant_id, order_date FROM orders
      WHERE status = 'completed'
        AND (LOWER(payment_method) = 'staffmeal' OR staff_meal_amount > 0)
    `);
    const byR = {};
    rows.forEach((r) => { (byR[r.restaurant_id] = byR[r.restaurant_id] || []).push(r.order_date); });
    const rids = Object.keys(byR).map(Number);
    const restaurants = rids.length
      ? await Restaurant.findAll({ where: { id: rids }, attributes: ['id', 'operation_settings'] })
      : [];

    let pairs = 0, changed = 0;
    for (const r of restaurants) {
      const tz = r.operation_settings?.timeZone || 'Asia/Kuala_Lumpur';
      const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: tz });
      const dates = new Set(byR[r.id].map((d) => new Date(d).toLocaleDateString('en-CA', { timeZone: tz })));
      for (const dateStr of dates) {
        if (dateStr >= todayStr) continue; // 오늘 이후는 화면이 실시간 계산(표에 안 씀)
        pairs += 1;
        const res = await aggregateRestaurantDay(r, dateStr, { onlyIfChanged: true });
        if (res.changed) changed += 1;
      }
    }
    console.log(`  ✓ 스탭밀 있는 (매장, 날짜) ${pairs}쌍 · 바뀐 행 ${changed}`);
    process.exit(0);
  } catch (e) {
    console.error('  ✗ Migration failed:', e.message);
    process.exit(1);
  }
})();
