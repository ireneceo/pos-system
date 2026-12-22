import React from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';

/**
 * 매장 이름 없이 /mobile 로 들어왔을 때의 안내 — 주문 화면은 매장마다 주소가 달라(/mobile/:slug)
 * 매장 QR 로 들어와야 한다. MobileLayout 은 아래 메뉴가 매장 주소를 필요로 해서 쓰지 않는다.
 */
const NoStorePage: React.FC = () => {
  const { t } = useTranslation('common');
  return (
    <Page>
      <Brand>PurpleHere</Brand>
      <QrIcon viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3" />
        <path d="M7.5 7.5h3v3h-3zM13.5 7.5h3v3h-3zM7.5 13.5h3v3h-3zM13.5 13.5h3v3h-3z" />
      </QrIcon>
      <Title>{t('mobileNoStore.title')}</Title>
      <Body>{t('mobileNoStore.body')}</Body>
      <Hint>{t('mobileNoStore.hint')}</Hint>
    </Page>
  );
};

const Page = styled.main`
  min-height: 100vh;
  min-height: 100dvh;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 32px 24px;
  background: #FFFFFF;
  text-align: center;
`;
const Brand = styled.div`font-size: 15px; font-weight: 700; color: #635BFF; margin-bottom: 32px;`;
const QrIcon = styled.svg`
  width: 72px;
  height: 72px;
  margin-bottom: 24px;
  fill: none;
  stroke: #635BFF;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
`;
const Title = styled.h1`font-size: 22px; font-weight: 700; color: #0A2540; margin: 0 0 12px;`;
const Body = styled.p`font-size: 16px; line-height: 1.5; color: #1F2937; margin: 0 0 12px; max-width: 360px;`;
const Hint = styled.p`font-size: 14px; line-height: 1.5; color: #4B5563; margin: 0; max-width: 360px;`;

export default NoStorePage;
