/**
 * 브랜드 매니저 «보기만» 안내 — 2026-12-15 · fable-design-20261214-brand-manager-read-write §4-2.
 *   ① 지금 화면의 메뉴 묶음이 «보기만» 이면 본문 맨 위 얇은 줄 하나.
 *   ② 쓰기가 403 MANAGER_VIEW_ONLY 로 돌아오면(utils/httpClient 가 'manager-view-only' 사건을 냄) 잠깐 뜨는 안내 1회.
 *   Brand Manager 가 아니면 아무것도 그리지 않는다(BG·SA·매장 화면 무변경).
 */
import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { useManagerAccess } from '../../hooks/useManagerAccess';
import { brandMenuKeyForPath } from '../../utils/brandManagerPermissions';

const Line = styled.div`
  padding: 8px 24px;
  background: #F1F4F8;
  border-bottom: 1px solid #C7CED6;
  color: #374151;
  font-size: 13px;
  @media (max-width: 768px) { padding: 8px 16px; }
`;

const Pop = styled.div`
  position: fixed;
  left: 50%;
  top: 16px;   /* 바닥 단추 줄·창의 저장 단추를 덮지 않게 위쪽 */
  transform: translateX(-50%);
  z-index: 10050;
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 10px 16px;
  border-radius: 8px;
  background: #0A2540;
  color: white;
  font-size: 13px;
  box-shadow: 0 6px 20px rgba(10, 37, 64, 0.25);
`;

const ManagerViewOnlyNotice: React.FC = () => {
  const { t } = useTranslation('common');
  const { user } = useAuth();
  const location = useLocation();
  const { levelOf } = useManagerAccess();
  const [pop, setPop] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isBM = user?.role === 'Brand Manager';

  useEffect(() => {
    if (!isBM) return undefined;
    const onBlocked = () => {
      setPop(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setPop(false), 4000);
    };
    window.addEventListener('manager-view-only', onBlocked);
    return () => {
      window.removeEventListener('manager-view-only', onBlocked);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [isBM]);

  if (!isBM) return null;
  const key = brandMenuKeyForPath(location.pathname);
  const viewOnly = !!key && levelOf(key) === 'view';

  return (
    <>
      {viewOnly && (
        <Line role="note" data-testid="manager-view-only-line">
          {t('common:managerAccess.viewOnlyLine', "View only — you can't make changes in this menu.")}
        </Line>
      )}
      {pop && (
        <Pop role="status" aria-live="polite" data-testid="manager-view-only-pop">
          {t('common:managerAccess.viewOnlyBlocked', 'You have view-only access to this menu. Ask the brand owner for edit access.')}
        </Pop>
      )}
    </>
  );
};

export default ManagerViewOnlyNotice;
