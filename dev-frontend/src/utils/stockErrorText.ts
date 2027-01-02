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
  // 재고 품목 저장 (2026-12-30)
  'Name is required': 'stockError.nameRequired',
  'Name cannot be longer than 100 characters': 'stockError.nameTooLong',
  'Cost must be 0 or more': 'stockError.costNegative',
  'Cost is too large': 'stockError.costTooLarge',
  'Minimum stock must be 0 or more': 'stockError.minStockNegative',
  'Minimum stock is too large': 'stockError.minStockTooLarge',
  'base_quantity must be greater than 0': 'stockError.baseQtyNotPositive',
  'base_quantity is too large': 'stockError.baseQtyTooLarge',
  'package_quantity must be greater than 0': 'stockError.packageQtyNotPositive',
  'package_quantity is too large': 'stockError.packageQtyTooLarge',
  'Brand-owned stock item is read-only. Only the brand can change it.': 'stockError.brandReadonly',
};

// 문장에 값이 섞여 있어 코드로 알아보는 거절
const STOCK_ERROR_CODES: Record<string, string> = {
  PREP_INGREDIENT_READONLY: 'stockError.prepReadonly',
  MIRROR_READONLY: 'stockError.mirrorReadonly',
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
  const code = body?.code || body?.error?.code;
  const message = getErrorMessage(body, fallback);
  if (code === 'DUPLICATE_NAME') {
    // 이미 있는 품목의 이름은 서버 문장 맨 앞 따옴표 안에 있다
    const name = /^"([\s\S]*)" already exists\./.exec(message)?.[1];
    if (name) return String(t('inventory:stockError.duplicateName', { name }));
  }
  if (STOCK_ERROR_CODES[code]) return String(t(`inventory:${STOCK_ERROR_CODES[code]}`));
  const key = STOCK_ERROR_KEYS[message];
  return key ? String(t(`inventory:${key}`)) : message;
}

/** 확인 창에 보일 레시피 이름 목록 — 한 줄에 하나, 8개까지 + «외 N개» (부르는 화면은 'ingredients' 번역 묶음을 불러 둔다) */
export function recipeNameLines(recipes: { name: string }[], t: Translate): string {
  const names = Array.from(new Set(recipes.map(r => r.name).filter(Boolean)));
  const lines = names.slice(0, 8).map(n => `• ${n}`);
  if (names.length > 8) lines.push(String(t('ingredients:stock.turnOffMore', { n: names.length - 8 })));
  return lines.join('\n');
}
