/**
 * 스탭밀 제외 매출 — SQL 조각(REVENUE_SQL · FULL_STAFF_MEAL_SQL)과 JS(revenuePart)가 같은 답을 내는지 대조.
 * 라이브오더 숫자줄(raw SQL)과 대시보드·리포트(JS)가 갈라지지 않게 하는 검사. 개발 DB 에 SELECT 만 한다(쓰기 0).
 * Fable 설계 판정 2026-12-12.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');
const SMA = require('../utils/staffMealAllowance');

// [total_amount, staff_meal_amount, payment_method]
const CASES = [
  [100, null, 'cash'],        // 일반
  [30, 30, 'staffMeal'],      // 한도 안 — 전부 스탭밀
  [50, 20, 'cash'],           // 섞인 주문 — 30 만 매출
  [40, null, 'staffMeal'],    // 옛 스탭밀 주문
  [0, null, 'cash'],          // 0원 일반 주문 — 건수엔 남음
  [0, null, 'staffMeal'],     // 0원 스탭밀
  [25, 0, 'cash'],            // 스탭밀 칸 0 (직원이 전액)
  [20, 25, 'staffMeal'],      // 칸 값이 합계보다 큼 — 0 으로 막힘
  [60, null, null],           // 결제 전
  [33.33, 11.11, 'card'],
];

describe('staff meal revenue — SQL matches revenuePart', () => {
  afterAll(async () => { await sequelize.close(); });

  test('every fixed row gives the same amount and count rule', async () => {
    const lit = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : sequelize.escape(v));
    const rows = CASES.map(([t, s, p], i) =>
      `SELECT ${i} AS i, CAST(${lit(t)} AS DECIMAL(10,2)) AS total_amount, CAST(${lit(s)} AS DECIMAL(10,2)) AS staff_meal_amount, ${p === null ? 'CAST(NULL AS CHAR)' : lit(p)} AS payment_method`
    ).join(' UNION ALL ');
    const [out] = await sequelize.query(
      `SELECT i, ${SMA.REVENUE_SQL} AS rev, (CASE WHEN ${SMA.FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END) AS cnt FROM (${rows}) x ORDER BY i`
    );
    expect(out).toHaveLength(CASES.length);
    out.forEach((r) => {
      const [t, s, p] = CASES[r.i];
      const js = SMA.revenuePart({ total_amount: t, staff_meal_amount: s, payment_method: p });
      expect(Number(r.rev)).toBeCloseTo(js.amount, 2);
      expect(Number(r.cnt)).toBe(js.counts ? 1 : 0);
    });
  });

  test('revenuePart throws when the staff meal columns were not read', () => {
    expect(() => SMA.revenuePart({ total_amount: 10 })).toThrow(/staff_meal_amount/);
    // 한 칸만 읽어도 던진다 — payment_method 만 읽고 staff_meal_amount 를 빠뜨리면 섞인 주문이 전액으로 샘
    expect(() => SMA.revenuePart({ total_amount: 50, payment_method: 'cash' })).toThrow(/staff_meal_amount/);
    expect(() => SMA.revenuePart({ total_amount: 50, staff_meal_amount: 20 })).toThrow(/staff_meal_amount/);
  });
});
