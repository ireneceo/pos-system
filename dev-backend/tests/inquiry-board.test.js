// 상황판 «들어온 문의» 목록 판정·올리기 검사 — services/inquiryBoard.js (순수 함수)
const { buildItems, checkForPost } = require('../services/inquiryBoard');
const { loadSql } = require('../scripts/inquiry-board');

const NOW = Date.parse('2026-12-15T12:00:00Z');
const H = (h) => new Date(NOW - h * 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
const sup = (o) => ({ src: 'support', ref: 'SUPP-1', status: 'open', category: 'general', at: H(5), last: H(5), lastRole: '', staffAt: null, role: 'Restaurant Admin', store: 'Demo', auto: 0, head: '프린터가 주방에서 안 나와요 도와주세요', ...o });
const land = (o) => ({ src: 'landing', ref: 'landing#1', status: 'new', category: 'support', at: H(5), last: H(5), lastRole: '', staffAt: null, head: 'Hello I need help with the setup', ...o });
const one = (r) => buildItems([r], { now: NOW }).items[0];

describe('inquiryBoard.buildItems — 누가 기다리나', () => {
  test('고객 글 24시간 안 = 자동 처리 몫(Irene 필요 아님)', () => {
    const x = one(sup());
    expect(x.needsIrene).toBe(false);
    expect(x.verdict).toBe('확인 중');
    expect(x.title).toBe('');
  });
  test('고객이 하루 넘게 기다림 = Irene 필요', () => {
    expect(one(sup({ at: H(30), last: H(30) })).needsIrene).toBe(true);
  });
  test('우리가 마지막으로 답함 + 처리 중 = 개발 필요 · Irene 아님', () => {
    const x = one(sup({ status: 'in-progress', at: H(80), last: H(2), lastRole: 'System Admin', staffAt: H(2) }));
    expect(x.needsIrene).toBe(false);
    expect(x.verdict).toBe('개발 필요');
    expect(x.replied).toMatch(/^답함/);
  });
  test('닫힌 문의에 고객 새 글 = 다시 기다림', () => {
    const x = one(sup({ status: 'resolved', at: H(500), last: H(40), staffAt: H(100) }));
    expect(x.needsIrene).toBe(true);
    expect(x.basis).toMatch(/닫힌 문의/);
  });
  test('자동 오류 신고는 Irene 아님 · kind auto', () => {
    const x = one(sup({ auto: 1, at: H(300), last: H(300) }));
    expect(x.kind).toBe('auto');
    expect(x.needsIrene).toBe(false);
  });
  test('랜딩 영업 문의 회신 전 = 결정 필요 · Irene', () => {
    const x = one(land({ category: 'pricing' }));
    expect(x.verdict).toBe('결정 필요');
    expect(x.needsIrene).toBe(true);
    expect(x.who).not.toMatch(/@/);
  });
  test('랜딩 회신함 = 이미 해결 · Irene 아님', () => {
    const x = one(land({ status: 'in_progress', staffAt: H(1), lastRole: 'System Admin' }));
    expect(x.verdict).toBe('이미 해결');
    expect(x.needsIrene).toBe(false);
  });
  test('정렬: Irene 필요가 맨 위', () => {
    const { items } = buildItems([sup({ ref: 'A' }), sup({ ref: 'B', at: H(40), last: H(40) })], { now: NOW });
    expect(items.map((x) => x.ref)).toEqual(['B', 'A']);
  });
  test('who 에 역할 아닌 글자(메일 등)는 싣지 않음', () => {
    expect(one(sup({ role: 'a@b.com', store: '' })).who).toBe('로그인 사용자');
  });
});

describe('inquiryBoard.checkForPost — 올리기 전 검사', () => {
  const base = buildItems([sup({ at: H(30), last: H(30) })], { now: NOW }).items;
  const fill = (o) => [{ ...base[0], ...o }];
  test('정상 채움은 통과 · 기계 값 되돌림 · 내부 칸(_orig) 안 나감', () => {
    const r = checkForPost(fill({ title: '주방 프린터 출력 안 됨 신고', needsIrene: false, replied: '고침' }), base);
    expect(r.ok).toBe(true);
    expect(r.items[0].needsIrene).toBe(true);
    expect(r.items[0].replied).toBe(base[0].replied);
    expect(r.items[0]._orig).toBeUndefined();
  });
  test('빈 title 거절', () => { expect(checkForPost(fill({ title: '' }), base).ok).toBe(false); });
  test('고객 원문 그대로 title 거절', () => {
    const r = checkForPost(fill({ title: '프린터가 주방에서 안 나와요 도와주세요' }), base);
    expect(r.errors.join()).toMatch(/원문 그대로/);
  });
  test('메일 주소 무늬 거절', () => {
    expect(checkForPost(fill({ title: '요약', draft: '연락 owner@shop.com' }), base).errors.join()).toMatch(/메일 주소/);
  });
  test('판단 낱말 5종 밖 거절', () => {
    expect(checkForPost(fill({ title: '요약', verdict: '완료' }), base).ok).toBe(false);
  });
  test('줄 빠짐 거절', () => { expect(checkForPost([], base).ok).toBe(false); });
});

test('조회 파일은 읽기 한 문장', () => {
  const sql = loadSql();
  expect(sql).toMatch(/^SELECT/);
  expect(sql).not.toMatch(/;/);
  expect(sql).not.toMatch(/\b(email|customerName|customerEmail|phone)\b/i);
});
