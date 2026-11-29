/**
 * 근무표 보드 색 한 곳 (fable-design-20261129-roster-board §4-7) — 화면 곳곳에 hex 를 흩지 않는다.
 * 직원 8색: 참고 근무표 계열 연한 색 6 + 2. 글자색 #1F2937 과 대비 4.5:1 이상(모두 8:1 넘음 — 밝은 바탕).
 * 색 순서 = 그 매장 직원을 user_id 오름차순으로 놓은 index % 8 → 새 직원이 와도 기존 직원 색은 그대로.
 */
export const STAFF_COLORS = ['#EBC3A4', '#A9C9E2', '#A9D3BD', '#E8B7C1', '#E6D29C', '#C7BBE3', '#B5DCE0', '#D9C8B4'] as const;
export const BAR_TEXT = '#1F2937';

export function staffColorMap(userIds: number[]): Map<number, string> {
  const sorted = Array.from(new Set(userIds)).sort((a, b) => a - b);
  return new Map(sorted.map((id, i) => [id, STAFF_COLORS[i % STAFF_COLORS.length]]));
}

/** 칩 색 — 이 매장 근무 / 다른 매장 근무 / 쉼 */
export const CHIP = {
  home: { bg: '#E8F0F8', edge: '#3F6F96', ink: '#2F5878' },
  away: { bg: '#F7EADB', edge: '#9A6A3C', ink: '#7A5230' },
  off: { bg: '#F1EFEC', ink: '#8A6B66' },
} as const;

/** 식사 칸 — 첫 식사(연노랑) · 둘째 이후(연초록) 점선 */
export const MEAL = [
  { bg: '#FFF3D6', edge: '#C9962A', ink: '#7A5A12' },
  { bg: '#DFF3EE', edge: '#3D9B85', ink: '#1F6152' },
] as const;
export const mealColor = (i: number) => MEAL[Math.min(i, MEAL.length - 1)];
