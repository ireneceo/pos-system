/**
 * GHL 인증 시험 행 → 양식(엑셀) 칸 값 (Fable 설계 .claude/fable-design-20261227-ghl-uat.md §5).
 * 입력 = terminal_transactions 의 `uat#<번호> ` 행. 규칙: 같은 케이스를 여러 번 했으면 마지막 것 · BUSY(H4xx) 는 건너뜀 ·
 * 결과 칸은 단말기가 준 실제 상태코드(Pass/Fail 을 지어 쓰지 않는다) · 안 한 케이스는 넣지 않는다(빈 칸).
 */
const ecr = require('./ghlEcr');

const MAIN = Object.freeze({
  '1.1': 'sale', '1.2': 'void', '2.1': 'sale', '2.2': 'void', '3.1': 'sale', '3.2': 'void', '4.1': 'sale', '4.2': 'void',
  '5.1': 'sale', '5.2': 'query', '5.3': 'sale', '5.4': 'query', '5.5': 'void', '6.1': 'sale', '7.1': 'preauth', '7.2': 'completion',
  '8.1': 'sale', '8.2': 'sale', '8.3': 'void', '8.4': 'sale', '8.5': 'reprint', '9.1': 'settlement',
});
/** 양식의 기대 코드(빈 칸 케이스와 8.5 «E6 = 명령 번호» 는 대조하지 않는다). */
const EXPECTED = Object.freeze({ '6.1': 'C1', '8.1': 'C1', '8.2': 'C7', '8.3': null, '8.4': null, '8.5': null, '9.1': null });
const NAME = { sale: 'Sale', void: 'Void', check_status: 'Check Status', inquiry: 'Inquiry', preauth: 'Auth', completion: 'Completion', reprint: 'Reprint', settlement: 'Settlement' };

const caseOf = (r) => (/^uat#(\d\.\d) /.exec(`${r.device_label || ''} `) || [])[1] || null;
const isBusy = (r) => /^H4\d\d$/.test(r.status_code || '');
const matches = (r, main) => (main === 'query' ? ['check_status', 'inquiry'].includes(r.command) : r.command === main);
const last = (a) => a[a.length - 1];

function originalCode(r) {
  if (r.command !== 'check_status' || !r.response_hex) return null;
  try { return ecr.readResult(ecr.pickResultFrame(r.response_hex).frame).original_response_code || null; } catch { return null; }
}
function resultOf(r) {
  const orig = originalCode(r);
  if (orig && orig !== r.status_code) return `${r.status_code} (original ${orig})`;
  return r.status_code || (r.status === 'timeout' ? 'Timeout' : r.status_message || r.status);
}
function productOf(r) {
  if (!r) return '-';
  if (r.ewallet_type === 'duitnow' || ecr.requestProduct(r.request_hex) === 'duitnow') return 'DuitNow QR';
  return r.card_brand || (r.ewallet_type ? r.ewallet_type.toUpperCase() : '-');
}
const uniqJoin = (a) => [...new Set(a)].join(' / ');

function buildReport(rows) {
  const list = rows.map((r) => ({ ...r, id: Number(r.id), parent_id: r.parent_id == null ? null : Number(r.parent_id), tc: caseOf(r) }))
    .filter((r) => r.tc).sort((a, b) => a.id - b.id);
  const byId = new Map(list.map((r) => [r.id, r]));
  const cases = {}; const missing = []; const different = []; const repeated = [];
  for (const [tc, main] of Object.entries(MAIN)) {
    const tries = list.filter((r) => r.tc === tc && matches(r, main) && !isBusy(r));
    if (!tries.length) { missing.push(tc); continue; }
    // 5.5 는 두 거래(5.1·5.3)를 취소한다 — 부모마다 마지막 것 하나씩
    const picked = tc === '5.5' ? [...new Map(tries.map((r) => [r.parent_id, r])).values()].slice(-2) : [last(tries)];
    if (tries.length > picked.length) repeated.push(`${tc} (${tries.length})`);
    if (tc === '5.5' && picked.length < 2) different.push('5.5: only one transaction voided (needs 5.1 and 5.3)');
    const base = (r) => byId.get(r.parent_id) || null;
    const val = (r, k) => r[k] || (base(r) && base(r)[k]) || '-';
    const result = uniqJoin(picked.map(resultOf));
    const want = EXPECTED[tc] === undefined ? '00' : EXPECTED[tc];
    if (want && result !== want) different.push(`${tc}: expected ${want}, got ${result}`);

    const frames = [];
    for (const r of picked) {
      // 8.5 는 «끊긴 판매 → Reprint» 가 한 묶음이라 판매 프레임도 같이 싣는다
      if (r.command === 'reprint' && base(r)) frames.push(base(r));
      frames.push(r);
      if (r.command === 'sale') frames.push(...list.filter((x) => x.parent_id === r.id && x.tc === tc && ['check_status', 'inquiry', 'reprint'].includes(x.command)));
    }
    const seen = {}; const many = frames.length > 1;
    const line = (r, hex, n) => (many ? `${NAME[r.command] || r.command}${n ? ` ${n}` : ''}: ${hex}` : hex);
    const numbered = frames.map((r) => {
      const total = frames.filter((x) => x.command === r.command).length;
      seen[r.command] = (seen[r.command] || 0) + 1;
      return { r, n: total > 1 ? seen[r.command] : 0 };
    });
    cases[tc] = {
      result, product: uniqJoin(picked.map((r) => (r.command === 'settlement' ? '-' : productOf(base(r) || r)))),
      terminal_invoice: uniqJoin(picked.map((r) => val(r, 'terminal_invoice_no'))),
      ecr_invoice: uniqJoin(picked.map((r) => val(r, 'ecr_invoice_no'))),
      txn_ref: uniqJoin(picked.map((r) => val(r, 'txn_ref'))),
      request: numbered.map(({ r, n }) => line(r, r.request_hex || '-', n)),
      response: numbered.map(({ r, n }) => line(r, r.response_hex || '(no response received by POS)', n)),
    };
  }
  const pick = (k) => uniqJoin(list.map((r) => r[k]).filter(Boolean));
  return { cases, missing, different, repeated, tid: pick('terminal_id'), mid: pick('merchant_id'),
    first: list.length ? list[0].created_at : null, last: list.length ? last(list).created_at : null };
}

module.exports = { buildReport, MAIN };
