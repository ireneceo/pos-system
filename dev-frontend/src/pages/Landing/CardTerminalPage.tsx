import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LandingLayout } from '../../components/Landing';
import { Button } from '../../components/UI/Button';
import SEOHead, { generateFAQSchema, generatePageSchema } from '../../components/Common/SEOHead';
import CardTerminalRequestForm from '../../components/Common/CardTerminalRequestForm';

/**
 * GHL 카드단말기 — 안내와 신청이 한 화면 (설계 .claude/fable-design-20261227-ghl-apply-route.md §2)
 * 쓰지 않는 말: 인증 완료·공식 파트너·수수료 숫자·기간·무료 단말기 (근거가 생기기 전에는).
 * GHL 인증 시험을 통과하면 «확인 문장» 을 머리 아래에 넣는다(지금은 자리만).
 * 문구 = landing.json cardTerminalPage.* · 크롤러 본문(utils/seoLandingBody.js)과 같은 키(check-seo-pipeline 이 대조).
 */
const TITLE = 'GHL Card Terminal Integration for Restaurant POS';
const DESCRIPTION = 'The amount goes from the POS to the GHL card terminal by itself, and the sale is recorded only when the terminal approves. Request a terminal through PurpleHere.';
const PAGE_URL = 'https://purplehere.com/card-terminal';
const AUTO: Array<[string, string]> = [['auto1', '▭'], ['auto2', '≡'], ['auto3', '▦']];
const STEPS = ['step1', 'step2', 'step3'];
const NEEDS = ['need1', 'need2', 'need3'];
const FAQS = ['faq1', 'faq2', 'faq3', 'faq4'];

const CardTerminalPage: React.FC = () => {
  const { t } = useTranslation(['landing', 'common']);
  const navigate = useNavigate();
  const tp = (key: string) => t(`landing:cardTerminalPage.${key}`) as string;
  const [sent, setSent] = useState<{ email: string; uses: string } | null>(null);
  const requestRef = useRef<HTMLElement>(null);
  const goRequest = () => requestRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  useEffect(() => { if (sent) requestRef.current?.scrollIntoView({ block: 'start' }); }, [sent]);

  return (
    <LandingLayout>
      <SEOHead
        title="GHL Card Terminal Integration for Restaurant POS"
        description="The amount goes from the POS to the GHL card terminal by itself, and the sale is recorded only when the terminal approves. Request a terminal through PurpleHere."
        keywords="GHL card terminal, POS card terminal integration, restaurant card payment Malaysia"
        canonicalUrl="https://purplehere.com/card-terminal"
        jsonLd={[generatePageSchema('WebPage', TITLE, DESCRIPTION, PAGE_URL), generateFAQSchema(FAQS.map((k) => ({ question: tp(`${k}.q`), answer: tp(`${k}.a`) })))]}
      />
      <Page>
        <Hero>
          <HeroTitle>{tp('heroTitle')}</HeroTitle>
          <HeroSubtitle>{tp('heroSubtitle')}</HeroSubtitle>
          <HeroActions>
            <Button variant="secondary" size="large" onClick={goRequest}>{tp('request')}</Button>
            <Link to="/download">{tp('download')} &rarr;</Link>
          </HeroActions>
        </Hero>
        <Content>
          <Section>
            <SectionTitle>{tp('autoTitle')}</SectionTitle>
            <Cols>
              {AUTO.map(([key, glyph]) => (
                <div key={key}>
                  <Glyph aria-hidden="true">{glyph}</Glyph>
                  <ItemTitle>{tp(`${key}.title`)}</ItemTitle>
                  <Body>{tp(`${key}.body`)}</Body>
                </div>
              ))}
            </Cols>
          </Section>
          <Section>
            <SectionTitle>{tp('stepsTitle')}</SectionTitle>
            <ol>{STEPS.map((k) => <li key={k}>{tp(k)}</li>)}</ol>
          </Section>
          <Section>
            <SectionTitle>{tp('needTitle')}</SectionTitle>
            <ul>{NEEDS.map((k) => <li key={k}>{tp(k)}</li>)}</ul>
          </Section>
          <Section>
            <SectionTitle>{tp('faqTitle')}</SectionTitle>
            {FAQS.map((k) => (
              <Faq key={k}>
                <ItemTitle>{tp(`${k}.q`)}</ItemTitle>
                <Body>{tp(`${k}.a`)}</Body>
              </Faq>
            ))}
          </Section>
          <RequestBox id="request" ref={requestRef}>
            {sent ? (
              <div data-testid="card-terminal-request-sent" role="status">
                <SectionTitle>{t('common:cardTerminalRequest.received')}</SectionTitle>
                <Body>{t('common:cardTerminalRequest.copySent', { email: sent.email })} {t('common:cardTerminalRequest.whatNext')}</Body>
                <ol><li>{tp('step2')}</li><li>{tp('step3')}</li></ol>
                {sent.uses === 'no' && <Button variant="primary" onClick={() => navigate('/signup')}>{tp('startTrial')}</Button>}
              </div>
            ) : (
              <>
                <SectionTitle>{t('common:cardTerminalRequest.title')}</SectionTitle>
                <Body style={{ marginBottom: '20px' }}>{tp('replyTime')}</Body>
                <CardTerminalRequestForm mode="public" onSent={(s) => setSent({ email: s.email, uses: s.uses })} />
              </>
            )}
          </RequestBox>
        </Content>
      </Page>
    </LandingLayout>
  );
};

export default CardTerminalPage;

// 모양은 보안 화면(SecurityPage)과 같은 값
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
  max-width: 640px;
  margin: 10px auto 0;
  line-height: 1.5;
`;

const HeroActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px 24px;
  margin-top: 20px;

  a { color: white; font-weight: 600; font-size: 15px; }
`;

const Content = styled.div`
  max-width: 900px;
  margin: 0 auto;
  padding: 16px 20px 60px;

  ol, ul { margin: 0; padding-left: 22px; }
  li { font-size: 16px; line-height: 1.7; color: #4B5563; margin-bottom: 6px; }
`;

const Section = styled.section`
  padding: 24px 0;
  border-bottom: 1px solid #C7CED6;
`;

const SectionTitle = styled.h2`
  font-size: 20px;
  font-weight: 700;
  color: #0A2540;
  margin: 0 0 12px;
`;

const Cols = styled.div`
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px;

  @media (max-width: 720px) {
    grid-template-columns: 1fr;
    gap: 20px;
  }
`;

const Glyph = styled.div`
  font-size: 26px;
  line-height: 1;
  color: #635BFF;
  margin-bottom: 8px;
`;

const ItemTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 0 0 4px;
`;

const Body = styled.p`
  font-size: 15px;
  line-height: 1.6;
  color: #4B5563;
  margin: 0;
`;

const Faq = styled.div`
  & + & { margin-top: 18px; }
`;

const RequestBox = styled.section`
  scroll-margin-top: 90px;
  margin-top: 32px;
  background: white;
  border: 1px solid #C7CED6;
  border-radius: 12px;
  padding: 28px;

  @media (max-width: 640px) {
    padding: 20px 16px;
  }

  ol { margin: 8px 0 20px; }
`;
