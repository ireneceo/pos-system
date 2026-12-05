/**
 * 공급업체가 읽는 날짜 «3 Nov 2026 (Tue)» — 서버가 만드는 발주 PDF 용.
 * 화면 쪽 같은 규칙: dev-frontend/src/utils/poShare.ts supplierDateText (두 곳 글자가 같아야 한다).
 *
 * Irene 2026-12-05 «Expected delivery 가 기계 원문(ISO·UTC)으로 나감 → 읽는 형식, 말레이시아 기준».
 * 날짜만 있는 값(«YYYY-MM-DD» · «YYYY-MM-DDT00:00:00.000Z» · 0시 UTC Date)은 그 달력 날짜 그대로,
 * 그 밖의 시각은 말레이시아 시간으로 바꿔 읽는다. 못 읽는 값은 원래 글자 그대로.
 */
const SUPPLIER_DATE_TZ = 'Asia/Kuala_Lumpur';

function supplierDateText(value, timeZone = SUPPLIER_DATE_TZ) {
  if (value == null || value === '') return '';
  let d;
  let tz = timeZone;
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z)?$/.exec(value.trim()) : null;
  if (m) {
    d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    tz = 'UTC';
  } else {
    d = value instanceof Date ? value : new Date(String(value));
  }
  if (Number.isNaN(d.getTime())) return String(value);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' }).formatToParts(d);
  const get = (k) => (parts.find((p) => p.type === k) || {}).value || '';
  return `${get('day')} ${get('month')} ${get('year')} (${get('weekday')})`;
}

module.exports = { SUPPLIER_DATE_TZ, supplierDateText };
