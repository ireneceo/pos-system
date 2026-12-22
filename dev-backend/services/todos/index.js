/**
 * services/todos/index.js — «할 일» 모으기 (설계 .claude/fable-design-20261209-all-todos.md §6).
 *
 * collectTodos(user, { preview }) → { total, urgent, kinds:[…], failed:[kind…], available:[kind…], computed_at }
 *   - 범위는 토큰의 사용자(req.user)에서만 푼다. 주소·쿼리 값은 받지 않는다.
 *   - 한 번에 3종류씩만 돌린다(개발 DB 연결 50 천장 · 운영 자원 제약).
 *   - 한 종류가 실패하면 그 종류만 failed 에 담고 나머지는 정상 — 조용한 0 금지(화면이 «불러오지 못함» 표시).
 *   - 무거운 종류(heavy: 발주 제안·급여 확인)는 사용자·매장별 결과를 60초 보관한다.
 *   - 새로 저장하는 것은 없다. 일을 끝내면(주문 확인·발주 보냄·청구서 냄) 다음 계산에서 저절로 빠진다.
 */
const { KINDS, GROUPS } = require('./kinds');

const CONCURRENCY = 3;
const HEAVY_TTL_MS = 60 * 1000;
const heavyCache = new Map();   // key → { at, value }

function cacheKey(kind, user) {
  return [kind, user.id, user.role, user.restaurant_id || '', user.brand_id || '', user.foodcourt_id || ''].join('|');
}

async function runLimited(tasks, limit) {
  const out = new Array(tasks.length);
  let i = 0;
  async function worker() {
    while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

function kindsFor(user) {
  return KINDS.filter(k => k.roles.includes(user.role));
}

/** 설정을 못 읽어도 «할 일» 은 살아 있게 — 기록하고 기본값으로 숨긴다(빈 집합으로 열어 주지 않는다). */
async function hiddenFor(user) {
  const S = require('../storeTasks/settings');
  try { return await S.hiddenKindsFor(user); } catch (e) {
    console.error('[todos] hidden settings failed:', e.message);
    return S.hiddenByDefault(user);
  }
}

async function collectTodos(user, { preview = true, only = null, includeHidden = false } = {}) {
  const ctx = { user };
  // 매장이 «할 일» 에서 숨긴 종류(설정 · 2026-12-22) — 숨기기만 하고 권한은 넓히지 않는다
  const hidden = includeHidden ? new Set() : await hiddenFor(user);
  const list = kindsFor(user).filter(k => !hidden.has(k.kind) && (!only || only.includes(k.kind))).filter(k => { try { return k.applies(ctx); } catch (e) { return false; } });

  const results = await runLimited(list.map(k => async () => {
    try {
      const g = await k.guard(ctx);
      if (!g) return { kind: k.kind, skip: true };
      let value;
      if (k.heavy) {
        const key = cacheKey(k.kind, user);
        const hit = heavyCache.get(key);
        if (hit && Date.now() - hit.at < HEAVY_TTL_MS) value = hit.value;
        else {
          value = await k.run(ctx, g, { preview: true });   // 보관 값은 미리보기까지 담아 둔다
          heavyCache.set(key, { at: Date.now(), value });
        }
      } else {
        value = await k.run(ctx, g, { preview });
      }
      if (!value) return { kind: k.kind, skip: true };
      return { kind: k.kind, group: k.group, ...value };
    } catch (e) {
      console.error(`[todos] ${k.kind} failed:`, e.message);
      return { kind: k.kind, group: k.group, failed: true };
    }
  }), CONCURRENCY);

  const kinds = [];
  const failed = [];
  const available = [];
  for (const r of results) {
    if (r.skip) continue;
    available.push(r.kind);
    if (r.failed) { failed.push(r.kind); continue; }
    const row = {
      kind: r.kind, group: r.group, count: Number(r.count) || 0, urgent: Number(r.urgent) || 0,
      link: r.link || null, ...(r.extra ? { extra: r.extra } : {}),
    };
    if (preview) row.preview = (r.items || []).slice(0, 5);
    kinds.push(row);
  }
  const total = kinds.reduce((s, k) => s + k.count, 0);
  const urgent = kinds.reduce((s, k) => s + Math.min(k.urgent, k.count), 0);
  return { total, urgent, kinds, failed, available, groups: GROUPS, computed_at: new Date().toISOString() };
}

/** 시험용 — 무거운 종류 보관 값 비우기 */
function clearTodoCache() { heavyCache.clear(); }

module.exports = { collectTodos, clearTodoCache, kindsFor };
