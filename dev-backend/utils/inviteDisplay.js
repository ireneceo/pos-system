/**
 * 초대를 보낸 사람(주인)에게 «초대받은 사람» 을 어떻게 보여 줄지 — 한 곳.
 * (2026-12-12 Fable 게이트 · .claude/fable-gate-20261212-existing-id-manager.md)
 *
 * 브랜드 매니저 초대는 아이디만 알아도 보낼 수 있다. 그래서 수락 전(그리고 거절 알림)에는
 * 상대의 이메일 전체를 주인에게 주지 않는다 — 이름이 있으면 이름, 없으면 가린 이메일.
 * 매장 직원 초대는 주인이 이메일을 직접 쳐서 보내는 것이라 종전대로 이메일 그대로.
 */

// 앞 2글자(짧으면 덜) + ••• + @ + 도메인 첫 글자 + ••• + 마지막 .xxx
function maskEmail(e) {
  if (!e || typeof e !== 'string' || !e.includes('@')) return null;
  const at = e.lastIndexOf('@');
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot > 0 ? domain.slice(dot) : '';
  const head = local.slice(0, Math.min(2, Math.max(0, local.length - 1))); // 앞부분 전체는 절대 싣지 않는다
  return `${head}•••@${domain.slice(0, 1)}•••${tld}`;
}

// 수락·거절 알림에 넣는 이름. 브랜드 초대는 이름이 없을 때 이메일을 가려서.
function inviteeNameForInviter(invitee, entityType) {
  if (!invitee) return null;
  const name = typeof invitee.full_name === 'string' ? invitee.full_name.trim() : '';
  if (name) return name;
  const email = invitee.email || null;
  return entityType === 'brand' ? maskEmail(email) : email;
}

module.exports = { maskEmail, inviteeNameForInviter };
