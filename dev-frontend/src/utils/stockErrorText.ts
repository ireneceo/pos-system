// 재고·재료 저장/삭제가 거절됐을 때 까닭을 보는 사람의 언어로 바꾼다 (2026-12-29).
//   서버 문장은 영어 한 벌(dev-backend/utils/stockInput.js · ingredientRecipeUsage.js · inventory-core.js)이라
//   그대로 띄우면 한국어 화면에도 영어가 나왔다. 아는 문장만 바꾸고, 모르는 문장은 서버 글 그대로 보여 준다(까닭을 숨기지 않는다).
//   서버 문장을 바꾸면 여기도 같이 바꾼다 — 어긋나면 tests 의 stockErrorText.test.ts 가 잡는다.
import { getErrorMessage } from './apiError';

export const STOCK_ERROR_KEYS: Record<string, string> = {
  'Enter a quantity as a number': 'stockError.notNumber',
  'Quantity is too large': 'stockError.tooLarge',
  'Quantity must be greater than 0': 'stockError.notPositive',
  'Quantity cannot be negative': 'stockError.negative',
  'Quantity cannot be 0': 'stockError.zero',
  'Stock take not found or not in progress': 'stockError.stockTakeClosed',
  'No items have been counted yet': 'stockError.nothingCounted',
};

type Translate = (key: string, options?: Record<string, unknown>) => unknown;

/** @param body 서버 응답 본문 또는 { message } · 부르는 화면은 'inventory' 번역 묶음을 불러 둔다 */
export function stockErrorText(body: any, t: Translate, fallback: string): string {
  const recipes = body?.data?.recipes;
  if (body?.code === 'IN_USE_BY_RECIPES' && Array.isArray(recipes) && recipes.length) {
    return String(t('inventory:stockError.usedByRecipes', {
      n: recipes.length,
      names: recipes.map((r: any) => r?.name).filter(Boolean).join(', '),
    }));
  }
  const message = getErrorMessage(body, fallback);
  const key = STOCK_ERROR_KEYS[message];
  return key ? String(t(`inventory:${key}`)) : message;
}
