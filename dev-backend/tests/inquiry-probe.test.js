/**
 * inquiry-probe.js — 상황판 «끝까지 자동» 읽기 스크립트 계약 시험 (2026-12-15)
 * 운영 접속 없이: SQL 모양(고객 글을 고르지 않음 · 읽기만) + 행 → 계약 칸 변환.
 */
const { buildSql, toItems, parseLines } = require('../scripts/inquiry-probe');

describe('inquiry-probe SQL', () => {
  const sql = buildSql();

  test('읽기 문장만 — 쓰기 낱말 없음', () => {
    expect(sql.trim().startsWith('SELECT')).toBe(true);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|CREATE|TRUNCATE)\b/i);
    expect(sql).not.toContain(';');
  });

  test('고객 글·이름·메일을 결과 칸으로 고르지 않음(해시·LIKE 판정 안에서만 씀)', () => {
    // JSON_OBJECT 의 값 칸으로 나가는 것만 본다: 'key',<expr>
    const stripped = sql
      .replace(/SHA2\([^)]*\)/g, 'HASH')
      .replace(/TRIM\(t\.subject\) LIKE '\[auto\]%'/g, 'AUTOFLAG');
    for (const col of ['subject', 'description', 'content', 'customerName', 'customerEmail', 'restaurantName', 'message', 'ci.name', 'email', 'company_name', 'phone', 'reply_message', 'author_name']) {
      expect(stripped).not.toMatch(new RegExp(`\\b${col.replace('.', '\\.')}\\b`));
    }
  });

  test('마지막 글에서 내부 메모 뺌(답글 주소 expectLast 와 같은 기준)', () => {
    expect(sql).toMatch(/c\.is_internal=0 OR c\.is_internal IS NULL/);
  });

  test('열린 문의 + 랜딩 미처리 둘 다 읽음', () => {
    expect(sql).toMatch(/t\.status IN \('open','in-progress'\)/);
    expect(sql).toMatch(/ci\.status IN \('new','in_progress'\)/);
    expect(sql).toMatch(/CONCAT\('landing#',ci\.id\)/);
  });
});

describe('inquiry-probe toItems', () => {
  const rows = [
    { src: 'support', ref: 'SUPP-2026-1-1', status: 'open', at: '2026-12-10T01:00:00Z', last: '2026-12-11T02:00:00Z', lastRole: 'System Admin', who: 'aaaaaaaaaa', auto: 0 },
    { src: 'support', ref: 'SUPP-2026-2-2', status: 'in-progress', at: '2026-12-09T01:00:00Z', last: '2026-12-12T02:00:00Z', lastRole: 'Restaurant Admin', who: 'bbbbbbbbbb', auto: 0 },
    { src: 'support', ref: 'SUPP-2026-3-3', status: 'open', at: '2026-12-12T01:00:00Z', last: '2026-12-12T01:00:00Z', lastRole: '', who: 'cccccccccc', auto: 1 },
    { src: 'landing', ref: 'landing#7', status: 'new', at: '2026-12-01T00:00:00Z', last: '2026-12-01T00:00:00Z', lastRole: '', who: 'dddddddddd', auto: 0 },
  ];
  const items = toItems(rows);

  test('계약 칸 8개 · 접수 오래된 순', () => {
    expect(items.map(i => i.ref)).toEqual(['landing#7', 'SUPP-2026-2-2', 'SUPP-2026-1-1', 'SUPP-2026-3-3']);
    for (const i of items) expect(Object.keys(i).sort()).toEqual(['at', 'auto', 'kind', 'last', 'lastBy', 'ref', 'status', 'who']);
  });

  test('마지막 글 = System Admin → staff · 그 밖/글 없음 → customer', () => {
    const by = Object.fromEntries(items.map(i => [i.ref, i.lastBy]));
    expect(by['SUPP-2026-1-1']).toBe('staff');
    expect(by['SUPP-2026-2-2']).toBe('customer');
    expect(by['SUPP-2026-3-3']).toBe('customer');
    expect(by['landing#7']).toBe('customer');
  });

  test('자동 신고 = kind auto · auto true / 랜딩 = landing', () => {
    const a = items.find(i => i.ref === 'SUPP-2026-3-3');
    expect(a.kind).toBe('auto'); expect(a.auto).toBe(true);
    expect(items.find(i => i.ref === 'landing#7').kind).toBe('landing');
    expect(items.find(i => i.ref === 'SUPP-2026-1-1').auto).toBe(false);
  });

  test('parseLines: mysql --raw 출력 줄마다 JSON', () => {
    const out = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
    expect(parseLines(out)).toHaveLength(4);
  });
});
