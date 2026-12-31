/**
 * 브랜드 매니저 메뉴 묶음 단계 — 화면이 «고칠 수 있나» 를 물을 때 (2026-12-15 · fable-design-20261214-brand-manager-read-write §4-2).
 *   canEdit(key): Brand Manager 만 실제 단계를 보고, 그 밖의 역할(BG·SA·매장)은 항상 true(이 훅이 막지 않는다).
 *   서버가 이미 쓰기를 막으므로 이 훅은 «친절»(버튼 숨기기·안내)용이다.
 */
import { useCallback } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { managerLevel, ManagerLevel } from '../utils/brandManagerPermissions';

export function useManagerAccess() {
  const { user } = useAuth();
  const isBM = user?.role === 'Brand Manager';
  const perms = (user?.permissions as string[] | undefined) || [];
  const levelOf = useCallback((key: string): ManagerLevel => (isBM ? managerLevel(perms, key) : 'edit'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isBM, perms.join(',')]);
  const canEdit = useCallback((key: string) => levelOf(key) === 'edit', [levelOf]);
  // 한 단추의 저장을 여러 묶음이 허락할 때(서버 managerRouteMap 의 배열과 같은 묶음) — 하나라도 수정까지면 true
  const canEditAny = useCallback((keys: string[]) => keys.some(k => levelOf(k) === 'edit'), [levelOf]);
  return { isBrandManager: isBM, levelOf, canEdit, canEditAny };
}
