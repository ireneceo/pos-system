/**
 * 글자 칸 길이 검사 — 한 곳 (2026-12-27 · 브랜드 상품 이름 334자 → 500 «Failed to update product» 만 뜨던 것)
 *
 * 제한 숫자는 여기 적지 않고 **모델의 STRING(n)** 에서 읽는다 — 칸을 넓히면 검사도 따라간다.
 * 응답: 400 { code:'FIELD_TOO_LONG', field, max, length, message } — 화면은 code·field 로 4개 언어 글을 고른다
 *   (dev-frontend/src/components/UI/FormSaveError.tsx).
 */
const charLength = (v) => Array.from(String(v)).length; // MySQL VARCHAR(n) 과 같은 셈(이모지 1개 = 1자)

const maxLengthOf = (Model, field) => Model.rawAttributes[field]?.type?.options?.length || null;

const cutChars = (v, max) => (v == null ? v : Array.from(String(v)).slice(0, max).join(''));

const tooLongBody = (field, label, max, length) => ({
  success: false,
  error: {
    code: 'FIELD_TOO_LONG', field, max, length,
    message: max ? `${label} is too long — ${length} characters, the limit is ${max}.` : `${label} is too long.`
  }
});

/**
 * @param {object} Model  Sequelize 모델
 * @param {object} values 저장할 값 { name, sku } — undefined/null 은 건너뜀
 * @param {object} labels { name: 'Product name' }
 * @returns {null|object} 넘으면 400 응답 본문
 */
function findTooLong(Model, values, labels = {}) {
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    const max = maxLengthOf(Model, field);
    const length = charLength(value);
    if (max && length > max) return tooLongBody(field, labels[field] || field, max, length);
  }
  return null;
}

/** 미리 못 거른 칸이 DB 에서 걸렸을 때 — DB 오류 원문은 내보내지 않는다. 그 밖의 오류면 null. */
function tooLongFromDbError(error) {
  const db = error?.original || error?.parent;
  if (db?.code !== 'ER_DATA_TOO_LONG') return null;
  return tooLongBody(null, 'One of the fields', null, null);
}

module.exports = { findTooLong, tooLongFromDbError, maxLengthOf, cutChars, charLength };
