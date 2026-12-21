// 서버가 만드는 HTML 문서(발주서·정산서 인쇄 등)에 사람이 넣은 값을 실을 때 쓰는 이스케이프.
// 다른 회사(공급업체·구매자)가 넣은 이름·메모가 그대로 HTML 로 해석되지 않게 한다 — 보안 점검 amxwpssvd69-1.
function escapeHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 메모처럼 여러 줄 글: 이스케이프한 뒤 줄바꿈만 <br> 로.
function escapeHtmlMultiline(v) {
  return escapeHtml(v).replace(/\r?\n/g, '<br>');
}

// 인쇄 문서 응답용 보안 정책 — 문서 안 인쇄 스크립트(nonce) 하나만 돌게 한다(2중 방어).
function printDocCsp(nonce) {
  return `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`;
}

module.exports = { escapeHtml, escapeHtmlMultiline, printDocCsp };
