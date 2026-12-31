/**
 * 브랜드 매니저 쓰기 게이트 — «보기만»·«끔» 메뉴 묶음의 쓰기를 서버가 막는다
 *   (2026-12-15 · .claude/fable-design-20261214-brand-manager-read-write.md §3).
 *
 *   자리: middleware/auth.js authenticateToken 의 «Brand Manager 일 때» 구간 끝 한 곳.
 *   대상: req.user.role === 'Brand Manager'(일반·연결 매니저 모두 같은 투영) 그리고 쓰기 메서드.
 *         그 밖(다른 역할·GET/HEAD/OPTIONS)은 한 줄도 타지 않는다 = 기존 경로 무변경.
 *   판정: utils/managerRouteMap.classify → 묶음이면 그중 하나라도 'edit' 일 때만 통과,
 *         self/read/pass 는 통과(기존 라우트 판정이 그대로 막는다), 표에 없으면 403(닫힘).
 *
 * @returns {null | {status:number, body:object}}  null = 통과
 */
const { classify } = require('../utils/managerRouteMap');
const { levelFor } = require('../utils/managerAccess');

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const VIEW_ONLY_BODY = Object.freeze({
  success: false,
  code: 'MANAGER_VIEW_ONLY',
  message: "You have view-only access to this menu. Ask the brand owner for edit access."
});

function managerWriteGate(req) {
  if (!req.user || req.user.role !== 'Brand Manager') return null;
  const method = String(req.method || '').toUpperCase();
  if (READ_METHODS.has(method)) return null;

  const urlPath = String(req.originalUrl || req.url || '').split('?')[0];
  const cls = classify(method, urlPath);

  if (!cls) {
    console.warn(`[managerWriteGate] unmapped write blocked: ${method} ${urlPath} user=${req.user.id}`);
    return { status: 403, body: VIEW_ONLY_BODY };
  }
  if (cls === 'self' || cls === 'read' || cls === 'pass') return null;

  const perms = Array.isArray(req.user.permissions) ? req.user.permissions : [];
  if (cls.some(key => levelFor(perms, key) === 'edit')) return null;
  return { status: 403, body: VIEW_ONLY_BODY };
}

module.exports = { managerWriteGate, VIEW_ONLY_BODY };
