// 유입 판정·비율 (설계 .claude/fable-design-20261228-growth-analytics.md §6 C6·C8·C9)
const { channelOf, groupOf, cleanUtm } = require('../services/trafficSource');

describe('channelOf', () => {
  const ref = (referrer) => channelOf({ referrer });
  test.each([
    ['https://www.google.com', 'google'], ['https://www.google.com.my', 'google'], ['https://gemini.google.com', 'gemini'],
    ['https://notgoogle.example', 'notgoogle.example'], ['android-app://com.google.android.googlequicksearchbox', 'google'],
    ['android-app://com.facebook.katana', 'facebook'], ['android-app://org.example.mail', 'app'],
    ['https://chatgpt.com', 'chatgpt'], ['https://copilot.microsoft.com', 'copilot'], ['https://www.bing.com', 'bing'],
    ['https://l.facebook.com', 'facebook'], ['https://netflix.com', 'netflix.com'], ['https://t.co', 'x'],
    ['https://search.yahoo.com', 'yahoo'], ['https://www.xiaohongshu.com', 'xiaohongshu'],
    ['https://dev.purplehere.com', 'internal'], ['https://evilpurplehere.com', 'evilpurplehere.com'],
    ['internal', 'internal'], ['', 'direct'], [undefined, 'direct'], ['%%%', 'other'], ['javascript:alert(1)', 'other'],
  ])('%s → %s', (r, want) => expect(ref(r)).toBe(want));

  test('utm 이 리퍼러보다 먼저 · 별칭 통일', () => {
    expect(channelOf({ utm: { source: 'facebook' }, referrer: 'https://www.google.com' })).toBe('facebook');
    expect(channelOf({ utm: { source: 'XHS' } })).toBe('xiaohongshu');
    expect(channelOf({ utm: { source: 'chatgpt.com' } })).toBe('chatgpt');
    expect(channelOf({ utm: { source: 'softwaresuggest', medium: 'listing' } })).toBe('utm:softwaresuggest');
  });
  test('광고는 따로', () => {
    expect(channelOf({ utm: { source: 'fb', medium: 'cpc' } })).toBe('paid:facebook');
    expect(channelOf({ clickKind: 'gclid', referrer: 'https://www.google.com' })).toBe('paid:google');
    expect(channelOf({ clickKind: 'fbclid', referrer: 'https://l.facebook.com' })).toBe('facebook');
  });
  test('모양이 틀린 칸은 그 칸만 버린다', () => {
    expect(cleanUtm({ source: '<script>', campaign: 'raya-2027' })).toMatchObject({ source: '(invalid)', campaign: 'raya-2027' });
    expect(channelOf({ utm: { source: '<script>' }, referrer: 'https://www.bing.com' })).toBe('bing');
    expect(channelOf({ utm: 'x', referrer: { a: 1 } })).toBe('direct');
  });
  test('묶음', () => {
    expect(['google', 'gemini', 'paid:google', 'utm:x', 'direct', 'a.com', 'whatsapp'].map(groupOf))
      .toEqual(['search', 'ai', 'paid', 'campaign', 'direct', 'referral', 'social']);
  });
});

describe('비율·기간', () => {
  const { rate, resolveRange } = require('../services/growthStats');
  test('분모 10 미만은 null', () => {
    expect(rate(1, 9)).toBeNull();
    expect(rate(1, 10)).toBe(10);
  });
  test('기간은 최대 400일 · 이상한 값은 최근 30일', () => {
    const r = resolveRange({ from: '2020-01-01', to: '2026-12-01' }, 'Asia/Kuala_Lumpur');
    expect(r).toEqual({ from: '2025-10-28', to: '2026-12-01' });
    const d = resolveRange({ from: 'x', to: '2026-13-40' }, 'Asia/Kuala_Lumpur');
    expect((Date.parse(d.to) - Date.parse(d.from)) / 86400000).toBe(29);
  });
});
