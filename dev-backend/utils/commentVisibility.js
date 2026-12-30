/**
 * 내부 메모(is_internal)를 볼 수 있는 역할 — 단일 소스.
 * 댓글 목록(routes/comments.js)과 댓글을 함께 싣는 상세(공지·업무 매뉴얼)가 같이 쓴다.
 */
function canSeeInternal(viewerRole, commentAuthorRole) {
  // System Admin sees all internal notes
  if (viewerRole === 'System Admin') return true;

  // Same role can always see each other's internal notes
  if (viewerRole === commentAuthorRole) return true;

  // Role group mapping: General <-> Manager of same type
  const roleGroups = {
    'Brand General': ['Brand General', 'Brand Manager'],
    'Brand Manager': ['Brand General', 'Brand Manager'],
    'Foodcourt General': ['Foodcourt General', 'Foodcourt Manager'],
    'Foodcourt Manager': ['Foodcourt General', 'Foodcourt Manager'],
    'Restaurant Admin': ['Restaurant Admin', 'Staff'],
    'Staff': ['Restaurant Admin', 'Staff'],
    'Restaurant Owner': ['Restaurant Owner']
  };

  const group = roleGroups[viewerRole] || [viewerRole];
  return group.includes(commentAuthorRole);
}

const visibleComments = (user, comments) => comments.filter(c => !c.is_internal || canSeeInternal(user.role, c.author_role));

module.exports = { canSeeInternal, visibleComments };
