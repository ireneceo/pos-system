// DB 를 안 여는 순수 판정만 — 모델 자리는 빈 것으로
jest.mock('../db', () => ({ sequelize: {} }));
['Restaurant', 'Category', 'Product', 'Order'].forEach((m) => jest.doMock(`../models/${m}`, () => ({})));

const { onboardingStage, onboardingEmail, STAGE_MARK } = require('../utils/trialOnboarding');
const { TRIAL_PERIOD_DAYS, trialEndFrom } = require('../config/trial');
const { samplePrice, orderedProductIds, isEdited } = require('../services/sampleMenu');

const start = new Date('2026-12-01T10:00:00');
const at = (d) => new Date(start.getTime() + d * 86400000);
const stage = (day, menuCount, orderCount, len = 14, lastMark = null) => onboardingStage({ start, end: at(len), menuCount, orderCount, lastMark, today: at(day) });
// 하루 한 번씩 돌며 deliver(day) 가 참일 때만 «보냄» 표식 — 실제 스케줄러와 같은 흐름
const run = (menus, orders, len, deliver = () => true) => {
  const got = {}; let mark = null;
  for (let d = 0; d <= 16; d += 1) { const s = stage(d, menus, orders, len, mark); if (s && deliver(d)) { got[d] = s; mark = STAGE_MARK[s]; } }
  return got;
};

describe('체험 안내 메일 시점', () => {
  test('14일 체험: 1·3·7일째만', () => {
    expect(run(0, 0, 14)).toEqual({ 1: 'first_steps', 3: 'help', 7: 'midway' });
  });
  test('그날 못 보냈으면(메일 미인증·실패) 인증한 뒤 다음 날 지금 단계만 보낸다', () => {
    expect(run(0, 0, 14, (d) => d >= 4)).toEqual({ 4: 'help', 7: 'midway' });
    expect(run(0, 0, 14, (d) => d >= 9)).toEqual({ 9: 'midway' });
  });
  test('이미 쓰고 있으면 재촉하지 않는다', () => {
    expect(stage(1, 3, 1)).toBeNull();
    expect(stage(3, 3, 1)).toBeNull();
    expect(stage(3, 3, 0)).toBe('help');
    expect(stage(7, 3, 1)).toBe('midway');
  });
  test('옛 7일 체험: 만료 알림(3·0일 전)과 같은 날 겹치지 않는다', () => {
    expect(Object.keys(run(0, 0, 7)).map(Number)).toEqual([1, 3]);
    [4, 5, 6, 7].forEach((d) => expect(stage(d, 0, 0, 7)).toBeNull());
  });
  test('날짜는 매장 시간대로 센다', () => {
    // 말레이시아 12-01 23:30 가입 → 12-02 00:30 은 1일째, 서버(UTC)로는 아직 같은 날
    const s = new Date('2026-12-01T15:30:00Z'); const now = new Date('2026-12-01T16:30:00Z');
    const base = { start: s, end: new Date('2026-12-15T15:30:00Z'), menuCount: 0, orderCount: 0, today: now };
    expect(onboardingStage({ ...base, timeZone: 'Asia/Kuala_Lumpur' })).toBe('first_steps');
    expect(onboardingStage({ ...base, timeZone: 'UTC' })).toBeNull();
  });
  test('길게 연장된 체험: 15일째부터는 안내하지 않는다', () => {
    expect(stage(14, 0, 0, 90)).toBe('midway');
    expect(stage(15, 0, 0, 90)).toBeNull();
  });
  test('표식이 만료 알림 값(3·0·-1)과 다르다', () => {
    Object.values(STAGE_MARK).forEach((v) => expect([3, 0, -1]).not.toContain(v));
  });
  test('4언어 본문에 날것 키·빈칸이 없고 매장 이름을 이스케이프한다', () => {
    for (const lang of ['en', 'ko', 'zh', 'ms']) for (const s of Object.keys(STAGE_MARK)) {
      const m = onboardingEmail(s, { storeName: 'A<b>', menuCount: 0, orderCount: 0, trialEnd: '2026-12-15', dashboardUrl: 'https://x/d', demoUrl: 'https://x/demo', contactUrl: 'https://x/c' }, lang);
      expect(m.subject + m.html + m.text).not.toMatch(/trialOnboarding\.|\{\{|undefined/);
      expect(m.html).not.toContain('A<b>');
    }
  });
});

test('체험 기간은 14일', () => {
  expect(TRIAL_PERIOD_DAYS).toBe(14);
  expect(Math.round((trialEndFrom(start) - start) / 86400000)).toBe(14);
});

test('예시 메뉴 가격과 주문 줄의 메뉴 번호', () => {
  expect(samplePrice(12, 'MYR')).toBe(12);
  expect(samplePrice(12, 'KRW')).toBe(3600);
  expect(samplePrice(12, 'XXX')).toBe(12);
  expect(isEdited({ code: 'SAMPLE-01', name: 'Nasi Lemak', price: '12.00' })).toBe(false);
  expect(isEdited({ code: 'SAMPLE-01', name: 'Nasi Lemak', price: '15.00' })).toBe(true);
  expect(isEdited({ code: 'SAMPLE-01', name: 'My Rice', price: '12.00' })).toBe(true);
  const lines = JSON.stringify([{ id: 'order-1', menuItem: { id: '61992' } }]);
  expect([...orderedProductIds([{ order_items: JSON.stringify(lines) }])]).toContain('61992');
});
