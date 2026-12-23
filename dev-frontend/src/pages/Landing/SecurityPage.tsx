import React from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LandingLayout } from '../../components/Landing';
import SEOHead, { generatePageSchema } from '../../components/Common/SEOHead';

/**
 * 보안과 데이터 (2026-12-23) — 코드·운영 문서로 확인되는 사실만 쓴다.
 * 인증서 취득·가동률 숫자·저장 데이터 암호화는 근거가 생기기 전에는 쓰지 않는다.
 * 문구 = landing.json securityPage.<항목> · 크롤러 본문(utils/seoLandingBody.js SECURITY_ITEMS)과 같은 목록(check-seo-pipeline 이 대조).
 */
const SECURITY_ITEMS = ['connection', 'passwords', 'roles', 'separation', 'payments', 'backups', 'ownership', 'report'];

const SecurityPage: React.FC = () => {
  const { t } = useTranslation('landing');
  return (
    <LandingLayout>
      <SEOHead
        title="Security & Data - How PurpleHere Protects Your Restaurant"
        description="How PurpleHere protects restaurant data: encrypted connections, hashed passwords, role-based access, store-level separation, daily backups and no stored card numbers."
        keywords="POS security, restaurant data protection, POS backup"
        canonicalUrl="https://purplehere.com/security"
        jsonLd={generatePageSchema('WebPage', 'Security & Data - How PurpleHere Protects Your Restaurant', 'How PurpleHere protects restaurant data: encrypted connections, hashed passwords, role-based access, store-level separation, daily backups and no stored card numbers.', 'https://purplehere.com/security')}
      />
      <Page>
        <Hero>
          <HeroTitle>{t('landing:securityPage.heroTitle')}</HeroTitle>
          <HeroSubtitle>{t('landing:securityPage.heroSubtitle')}</HeroSubtitle>
        </Hero>
        <Content>
          {SECURITY_ITEMS.map(key => (
            <Section key={key}>
              <SectionTitle>{t(`landing:securityPage.${key}.title`)}</SectionTitle>
              <Body>{t(`landing:securityPage.${key}.body`)}</Body>
            </Section>
          ))}
          <Links>
            <Link to="/privacy">{t('footer.privacyPolicy')}</Link>
            <Link to="/terms">{t('footer.termsOfService')}</Link>
            <Link to="/contact">{t('nav.contact')}</Link>
          </Links>
        </Content>
      </Page>
    </LandingLayout>
  );
};

export default SecurityPage;

// 모양은 회사 정보 화면(CompanyPage)과 같은 값
const Page = styled.div`
  background: #F9FAFB;
`;

const Hero = styled.section`
  text-align: center;
  padding: 40px 20px;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;

  @media (max-width: 768px) {
    padding: 32px 20px;
  }
`;

const HeroTitle = styled.h1`
  font-size: 36px;
  font-weight: 700;
  margin: 0;
  line-height: 1.2;

  @media (max-width: 768px) {
    font-size: 28px;
  }
`;

const HeroSubtitle = styled.p`
  font-size: 16px;
  opacity: 0.9;
  max-width: 600px;
  margin: 6px auto 0;
  line-height: 1.3;
`;

const Content = styled.div`
  max-width: 900px;
  margin: 0 auto;
  padding: 40px 20px 60px;
`;

const Section = styled.section`
  padding: 24px 0;
  border-bottom: 1px solid #C7CED6;
`;

const SectionTitle = styled.h2`
  font-size: 20px;
  font-weight: 700;
  color: #0A2540;
  margin: 0 0 8px;
`;

const Body = styled.p`
  font-size: 16px;
  line-height: 1.7;
  color: #4B5563;
  margin: 0;
`;

const Links = styled.nav`
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  margin-top: 24px;
  font-size: 15px;

  a { color: #635BFF; font-weight: 600; text-decoration: none; }
`;
