import React, { useEffect, useState } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import LandingHeader from './LandingHeader';
import LandingFooter from './LandingFooter';
import { useIsNativeShell } from '../../hooks/useNativeShell';

const LayoutContainer = styled.div<{ $ready: boolean }>`
  /* 번역 파일이 오기 전에는 가려 둔다 — 처음 온 손님에게 «homePage.heroTitle» 같은 키가 그대로 보였다(2026-12-23 실측 0.3~4.5초) */
  visibility: ${p => (p.$ready ? 'visible' : 'hidden')};
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: #F9FAFB;
`;

const MainContent = styled.main`
  flex: 1;
  padding-top: 68px; /* Header height */
`;

interface LandingLayoutProps {
  children: React.ReactNode;
  /** 계산대 앱 안에서는 사이트 메뉴·바닥글(가입 버튼·홈 링크)을 빼고 본문만 — 로그인 화면에서 이어지는 페이지용.
   *  Play 정책: 앱 안에서 가입 길이 열리면 앱 안 계정 삭제가 의무(2026-10-12 Play 등록 설계 D6) */
  bareInApp?: boolean;
}

const LandingLayout: React.FC<LandingLayoutProps> = ({ children, bareInApp }) => {
  const inApp = useIsNativeShell();
  const { ready: translated } = useTranslation('landing');
  // 번역 요청이 실패하면 재시도로 10초 넘게 걸린다 — 3초가 지나면 번역이 안 왔어도 보인다
  const [waitedEnough, setWaitedEnough] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setWaitedEnough(true), 3000);
    return () => clearTimeout(id);
  }, []);
  const ready = translated || waitedEnough;
  if (bareInApp && inApp) {
    return (
      <LayoutContainer $ready={ready}>
        <main style={{ flex: 1 }}>{children}</main>
      </LayoutContainer>
    );
  }
  return (
    <LayoutContainer $ready={ready}>
      <LandingHeader />
      <MainContent>
        {children}
      </MainContent>
      <LandingFooter />
    </LayoutContainer>
  );
};

export default LandingLayout;
