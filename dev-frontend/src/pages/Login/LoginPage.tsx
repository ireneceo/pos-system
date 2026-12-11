import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { getDashboardPath } from '../../utils/dashboardPath';
import styled from 'styled-components';
import { useAuth } from '../../contexts/AuthContext';
import { LanguageSelector } from '../../components/Common';
import StaffPinLogin from './StaffPinLogin';
import StaffLoginGuide from '../../components/Staff/StaffLoginGuide';
import { useTranslation } from 'react-i18next';
import { useRoleDisplayName } from '../../utils/roleDisplay';
import { useIsNativeShell } from '../../hooks/useNativeShell';

// Demo / Test accounts — passwords are NOT shipped in the bundle.
// Server resolves the email by `key` and issues a token via /api/auth/demo-login,
// guarded by the user's is_demo / is_test flag.
// Order: Restaurant Admin, Brand General, Foodcourt General, Multi-Restaurant Owner, Supplier Admin
const DEMO_ACCOUNTS = [
  {
    key: 'demo_restaurant_admin',
    role: 'Restaurant Admin',
    description: 'Full restaurant management — POS, kitchen, menu, reports, customers',
    color: '#0891B2'
  },
  {
    key: 'demo_brand_general',
    role: 'Brand General',
    description: 'Manage multiple brands and restaurants from a single dashboard',
    color: '#059669'
  },
  {
    key: 'demo_foodcourt_general',
    role: 'Foodcourt General',
    description: 'Operate a foodcourt — tenants, common products, contracts, invoicing',
    color: '#EA580C'
  },
  {
    key: 'demo_multi_owner',
    role: 'Restaurant Owner',
    description: 'Financial dashboard across multiple restaurants you own',
    color: '#7C3AED'
  },
  {
    key: 'demo_supplier_admin',
    role: 'Supplier Admin',
    description: 'B2B supplier portal — products, contracts, purchase orders, trade invoices',
    color: '#9333EA'
  }
];

// QA 계정 카드는 **운영 공개 로그인 페이지에 있을 이유가 없다.**
// 서버 가드가 실매장에 닿는 계정의 quick-login 을 거부하므로(services/authService.js),
// 운영에서는 이 카드 중 일부가 영구히 403 이 된다 — 영구히 죽는 버튼을 공개 페이지에 두지 않는다.
// 운영에는 데모 카드 5장만. 서버 가드는 운영에서도 이중 방어로 그대로 살아 있다.
const IS_DEV_HOST = typeof window !== 'undefined'
  && /^(localhost|127\.0\.0\.1|dev\.)/.test(window.location.hostname);

const TEST_ACCOUNTS = [
  {
    key: 'test_brand_general',
    role: 'Brand General',
    description: 'Brand General Manager (Multi-Brand Management)',
    color: '#DC2626'
  },
  {
    key: 'test_foodcourt_general',
    role: 'Foodcourt General',
    description: 'Foodcourt General Manager (Overall Foodcourt Management)',
    color: '#EA580C'
  },
  {
    key: 'test_restaurant_owner',
    role: 'Restaurant Owner',
    description: 'Multi-restaurant financial dashboard',
    color: '#7C3AED'
  },
  {
    key: 'test_restaurant_admin',
    role: 'Restaurant Admin',
    description: 'K-DINE Restaurant Admin (300+ orders for testing)',
    color: '#0891B2'
  },
  {
    key: 'test_staff',
    role: 'Staff',
    description: 'Test Restaurant Updated - Staff (INACTIVE)',
    color: '#65A30D'
  }
];

const Container = styled.div`
  min-height: 100vh;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 20px;
`;

const LanguageBar = styled.div`
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 10;

  @media (max-width: 480px) {
    top: 12px;
    right: 12px;
  }
`;

const LoginBox = styled.div`
  position: relative;
  background: white;
  border-radius: 20px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
  width: 100%;
  max-width: 1200px;
  display: flex;
  overflow: hidden;

  @media (max-width: 968px) {
    flex-direction: column;
    max-width: 500px;
  }
`;

const LeftSection = styled.div`
  flex: 1;
  padding: 60px;
  
  @media (max-width: 968px) {
    padding: 40px 30px;
  }
`;

const RightSection = styled.div`
  flex: 1;
  background: #F1F4F8;
  padding: 60px;
  border-left: 1px solid #C7CED6;
  
  @media (max-width: 968px) {
    padding: 40px 30px;
    border-left: none;
    border-top: 1px solid #C7CED6;
  }
`;


const LogoImage = styled.img`
  max-width: 200px;
  max-height: 80px;
  object-fit: contain;
  object-position: left center;
  margin-bottom: 24px;
  display: block;
`;



const Form = styled.form`
  display: flex;
  flex-direction: column;
  gap: 20px;
`;

const InputGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;

const Label = styled.label`
  font-size: 14px;
  font-weight: 600;
  color: #1F2937;
`;

const Input = styled.input`
  padding: 14px 16px;
  border: 1px solid #C7CED6;
  border-radius: 10px;
  font-size: 16px;
  transition: all 0.2s;
  width: 100%;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: #635BFF;
    box-shadow: 0 0 0 3px rgba(99, 91, 255, 0.1);
  }
`;

const PasswordWrapper = styled.div`
  position: relative;
  display: flex;
  align-items: center;
`;

const PasswordToggle = styled.button`
  position: absolute;
  right: 14px;
  background: none;
  border: none;
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #6B7280;
  transition: color 0.2s;

  &:hover {
    color: #1F2937;
  }

  svg {
    width: 20px;
    height: 20px;
  }
`;

const Button = styled.button`
  padding: 14px 24px;
  background: #635BFF;
  color: white;
  border: none;
  border-radius: 10px;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  margin-top: 10px;
  
  &:hover {
    background: #5A51E6;
    transform: translateY(-2px);
    box-shadow: 0 10px 20px rgba(99, 91, 255, 0.3);
  }
  
  &:active {
    transform: translateY(0);
  }
`;

const ErrorMessage = styled.div`
  background: #FEF2F2;
  color: #DC2626;
  padding: 12px 16px;
  border-radius: 8px;
  font-size: 14px;
  border: 1px solid #FEE2E2;
`;

const TestAccountsTitle = styled.h3`
  font-size: 20px;
  font-weight: 700;
  color: #0A2540;
  margin-bottom: 20px;
`;

const TestAccountCard = styled.div<{ color: string }>`
  background: white;
  border: 2px solid #C7CED6;
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
  cursor: pointer;
  transition: all 0.2s;
  position: relative;
  overflow: hidden;
  
  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    width: 4px;
    height: 100%;
    background: ${props => props.color};
  }
  
  &:hover {
    border-color: ${props => props.color};
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
    transform: translateX(4px);
  }
`;

const AccountRole = styled.div<{ color: string }>`
  font-size: 14px;
  font-weight: 700;
  color: ${props => props.color};
  margin-bottom: 4px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
`;

const AccountDescription = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 8px;
`;

const Divider = styled.div`
  width: 100%;
  height: 1px;
  background: #C7CED6;
  margin: 30px 0;
`;

const QuickLoginHint = styled.div`
  background: #EFF6FF;
  border: 1px solid #DBEAFE;
  border-radius: 8px;
  padding: 12px 16px;
  font-size: 13px;
  color: #1E40AF;
  margin-bottom: 20px;

  strong {
    font-weight: 600;
  }
`;

const DemoAccountsSection = styled.div`
  margin-bottom: 30px;
`;

const DemoTitle = styled.h3`
  font-size: 18px;
  font-weight: 700;
  color: #059669;
  margin-bottom: 16px;
  display: flex;
  align-items: center;
  gap: 8px;

  &::before {
    content: '🎯';
    font-size: 20px;
  }
`;

const DemoCard = styled.div<{ color: string }>`
  background: white;
  border: 2px solid ${props => props.color};
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 12px;
  cursor: pointer;
  transition: all 0.2s;
  position: relative;
  overflow: hidden;

  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    width: 4px;
    height: 100%;
    background: ${props => props.color};
  }

  &:hover {
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.15);
    transform: translateY(-2px);
  }
`;

const TestAccountsToggle = styled.button`
  background: transparent;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  padding: 10px 16px;
  width: 100%;
  font-size: 13px;
  font-weight: 500;
  color: #4B5563;
  cursor: pointer;
  transition: all 0.2s;
  margin: 20px 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;

  &:hover {
    border-color: #6B7280;
    background: #F9FAFB;
  }

  span {
    font-size: 10px;
    background: #F1F4F8;
    padding: 2px 8px;
    border-radius: 4px;
    color: #4B5563;
  }
`;

const TestAccountsSection = styled.div<{ show: boolean }>`
  max-height: ${props => props.show ? '2000px' : '0'};
  overflow: hidden;
  transition: max-height 0.3s ease-in-out;
  opacity: ${props => props.show ? '1' : '0'};
  transition: opacity 0.3s ease-in-out, max-height 0.3s ease-in-out;
`;

const BottomLinks = styled.div`
  text-align: center;
  margin-bottom: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  font-size: 14px;
  color: #4B5563;

  a {
    color: #635BFF;
    text-decoration: none;
    font-weight: 500;
    &:hover { text-decoration: underline; }
  }
`;

const HomeLink = styled(Link)`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #6B7280 !important;
  font-size: 13px;
  font-weight: 400 !important;

  &:hover {
    color: #4B5563 !important;
    text-decoration: none !important;
  }

  svg {
    flex-shrink: 0;
  }
`;

const LoginPage: React.FC = () => {
  const { t } = useTranslation('auth');
  const inNativeShell = useIsNativeShell();
  const displayRole = useRoleDisplayName();
  const navigate = useNavigate();
  const location = useLocation();
  const { login, loginAsDemo, user, isAuthenticated, isLoading: authLoading, contexts, pendingInvitations } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [emailNotVerified, setEmailNotVerified] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState('');
  const [resendingVerification, setResendingVerification] = useState(false);
  const [resendMessage, setResendMessage] = useState('');
  const brandLogo = '/uploads/logos/brand-logo.png';
  const [showPassword, setShowPassword] = useState(false);
  const [showTestAccounts, setShowTestAccounts] = useState(false);
  // 이미 매장에 묶인 기기(pos_device_restaurant 가 localStorage 에 있음 — 로그아웃해도 유지)면
  // 로그인 화면을 직원 PIN 패드로 먼저 연다. 관리자 이메일 폼은 "Use email sign-in"(매니저 로그인)
  // 한 탭으로 접근. 처음 한 번 관리자 로그인으로 기기를 묶고 나면, 로그아웃 후에도 직원이 관리자
  // 폼을 거치지 않고 PIN 만으로 들어가게 한다. (2026-06-23 Irene) 보안: 새 통로 아님(PIN 은
  // 원래 한 탭이면 노출), 기본 상태가 저권한이 되어 오히려 안전. /verify-pin 은 pinLimiter 로 보호.
  const [pinMode, setPinMode] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('pos_device_restaurant');
      if (raw) {
        const d = JSON.parse(raw);
        return !!(d && d.id);
      }
    } catch { /* localStorage 불가/파싱실패 → 기본 이메일 폼 */ }
    return false;
  });

  // Redirect if already logged in
  useEffect(() => {
    if (!authLoading && isAuthenticated && user) {
      // Check if there's a redirect path from location state
      const fromLoc = (location.state as any)?.from;
      const from = fromLoc?.pathname;
      // 주소 뒤 조건(?…)도 되살린다 — 알림 버튼 /go?ctx=…&to=… 가 로그인 뒤 조건 없이 열리던 것(2026-10-22)
      const fromSearch = typeof fromLoc?.search === 'string' && fromLoc.search.startsWith('?') ? fromLoc.search : '';
      // 주소 끝 #… 도 되살린다 — 화면 안 특정 칸으로 바로 내리는 링크(예: 출퇴근 설정 #store-network, 2026-10-27)
      const fromHash = typeof fromLoc?.hash === 'string' && /^#[\w-]{1,64}$/.test(fromLoc.hash) ? fromLoc.hash : '';

      const fullScreenPages = ['/pos-terminal', '/kitchen', '/display', '/checkout-display'];
      const isFullScreen = from && fullScreenPages.some(p => from.includes(p));
      const isValidPath = from && from.startsWith('/') && !from.startsWith('//') && !from.includes('javascript:') // eslint-disable-line no-script-url -- security validation;
      if (isValidPath && from !== '/pos' && !isFullScreen) {
        // Redirect to the originally requested page
        navigate(from + fromSearch + fromHash, { replace: true });
      } else if (contexts.length >= 2 || pendingInvitations > 0) {
        // 고를 수 있는 자격이 2개 이상일 때만 선택 화면으로 보낸다.
        // 부여받은 모자가 없으면 목록은 [기본 정체] 1개뿐이라 여기 걸리지 않는다 = 기존 동작 그대로.
        // (docs/MULTI_CONTEXT_LOGIN_DESIGN.md §6.1) · v1.4: 받은 초대가 있으면 1개여도 선택 화면(수락하는 자리).
        navigate('/pos/select-context', { replace: true });
      } else {
        // 역할별 대시보드 — 규칙은 utils/dashboardPath 단일 소스(전환·팔로우와 공유).
        navigate(getDashboardPath(user.role, { restaurantId: user.restaurantId }), { replace: true });
      }
    }
  }, [authLoading, isAuthenticated, user, navigate, location, contexts, pendingInvitations]);

  const handleQuickLogin = async (account: typeof DEMO_ACCOUNTS[0] | typeof TEST_ACCOUNTS[0]) => {
    setError('');
    setEmailNotVerified(false);
    setResendMessage('');
    setIsLoading(true);
    try {
      const loginSuccess = await loginAsDemo(account.key);
      if (!loginSuccess) {
        setError('Demo login failed. The account may not be provisioned.');
      }
      // Navigation is handled by the useEffect that watches isAuthenticated
    } catch (error: any) {
      console.error('Quick login error:', error);
      setError(error?.message || 'Login failed. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setEmailNotVerified(false);
    setResendMessage('');
    setIsLoading(true);

    try {
      // Attempt login through real database
      const loginSuccess = await login(email, password);

      if (loginSuccess) {
        // User state is already set by AuthContext from server response
        // The useEffect above will handle navigation automatically
      } else {
        setError('Invalid email/username or password');
      }
    } catch (error: any) {
      console.error('Login error:', error);
      if (error?.code === 'EMAIL_NOT_VERIFIED') {
        setEmailNotVerified(true);
        setUnverifiedEmail(error.email || email);
      } else {
        setError(error?.message || 'Login failed. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Container>
      <LoginBox>
        <LanguageBar>
          <LanguageSelector variant="globe" />
        </LanguageBar>
        <LeftSection>
          {brandLogo && (
            <LogoImage src={brandLogo} alt="Brand Logo" />
          )}

          {pinMode && <StaffPinLogin onBack={() => setPinMode(false)} />}
          {!pinMode && (
          <Form onSubmit={handleSubmit}>
            <InputGroup>
              <Label>{t('auth:loginPage.emailOrUsername')}</Label>
              <Input
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email or username"
                required
              />
            </InputGroup>
            
            <InputGroup>
              <Label>{t('auth:loginPage.password')}</Label>
              <PasswordWrapper>
                <Input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  required
                />
                <PasswordToggle type="button" onClick={() => setShowPassword(!showPassword)} tabIndex={-1}>
                  {showPassword ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                      <circle cx="12" cy="12" r="3"/>
                    </svg>
                  )}
                </PasswordToggle>
              </PasswordWrapper>
            </InputGroup>
            
            {error && <ErrorMessage>{error}</ErrorMessage>}

            {emailNotVerified && (
              <div style={{ padding: '14px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', marginBottom: '16px' }}>
                <p style={{ margin: '0 0 8px', fontSize: '14px', color: '#92400E', fontWeight: 500 }}>
                  Please verify your email address
                </p>
                <p style={{ margin: '0 0 12px', fontSize: '13px', color: '#92400E' }}>
                  Check your inbox ({unverifiedEmail}) for the verification link.
                </p>
                {resendMessage && (
                  <p style={{ margin: '0 0 8px', fontSize: '13px', color: resendMessage.includes('sent') ? '#059669' : '#DC2626' }}>
                    {resendMessage}
                  </p>
                )}
                <button
                  type="button"
                  disabled={resendingVerification}
                  onClick={async () => {
                    setResendingVerification(true);
                    setResendMessage('');
                    try {
                      const response = await fetch('/api/auth/resend-verification', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: unverifiedEmail })
                      });
                      const data = await response.json();
                      if (response.ok) {
                        setResendMessage('Verification email sent. Please check your inbox.');
                      } else {
                        setResendMessage(data?.error?.message || data?.message || 'Failed to send. Please try again.');
                      }
                    } catch {
                      setResendMessage('Failed to send. Please try again.');
                    }
                    setResendingVerification(false);
                  }}
                  style={{
                    padding: '8px 16px', fontSize: '13px', fontWeight: 500,
                    border: '1px solid #D97706', borderRadius: '6px',
                    background: '#FEF3C7', color: '#92400E', cursor: 'pointer'
                  }}
                >
                  {resendingVerification ? 'Sending...' : 'Resend Verification Email'}
                </button>
              </div>
            )}

            <Button type="submit" disabled={isLoading}>
              {isLoading ? 'Signing in...' : 'Sign In'}
            </Button>
          </Form>
          )}

          {!pinMode && (
            <button
              type="button"
              onClick={() => setPinMode(true)}
              style={{ width: '100%', height: 44, marginTop: 10, borderRadius: 10, border: '1px solid #E6EBF1', background: '#fff', color: '#635BFF', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
            >
              {t('auth:staffPin.staffEntry', { defaultValue: 'Staff sign-in with PIN' })}
            </button>
          )}

          {/* 직원 로그인 안내 — 계정은 매장 관리자가 만든다 · PIN/아이디 두 길 (2026-12-06 Irene) */}
          <StaffLoginGuide variant="login" />

          <Divider />

          <BottomLinks>
            <Link to="/forgot-password" className="forgot-link">{t('auth:loginPage.forgotYourPassword')}</Link>
            {/* 계산대 앱(안드로이드·윈도우) 안에서는 가입 길을 두지 않는다 — 가입은 브라우저에서.
                Play 정책: 앱 안에서 계정을 만들 수 있으면 앱 안 계정 삭제가 의무(2026-10-12 Play 등록 설계 D6) */}
            {!inNativeShell && (
              <>
                <span>{t('auth:loginPage.dontHaveAnAccount')}<Link to="/signup">{t('auth:loginPage.signUp')}</Link></span>
                <HomeLink to="/">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M15 18l-6-6 6-6" />
                  </svg>
                  Back to Home
                </HomeLink>
              </>
            )}
          </BottomLinks>
        </LeftSection>
        
        <RightSection>
          <TestAccountsTitle>{t('auth:loginPage.availableAccounts')}</TestAccountsTitle>

          <QuickLoginHint>
            <strong>Quick Login:</strong> Click any account card below to sign in instantly
          </QuickLoginHint>

          <DemoAccountsSection>
            <DemoTitle>{t('auth:loginPage.demoAccounts')}</DemoTitle>
            {DEMO_ACCOUNTS.map((account) => (
              <DemoCard
                key={account.key}
                color={account.color}
                onClick={() => handleQuickLogin(account)}
              >
                <AccountRole color={account.color}>
                  {displayRole(account.role)}
                </AccountRole>
                <AccountDescription>
                  {account.description}
                </AccountDescription>
              </DemoCard>
            ))}
          </DemoAccountsSection>

          {IS_DEV_HOST && (
          <TestAccountsToggle onClick={() => setShowTestAccounts(!showTestAccounts)}>
            {showTestAccounts ? '▲' : '▼'} <span>{t('auth:loginPage.test')}</span> Test Accounts
          </TestAccountsToggle>
          )}

          {IS_DEV_HOST && (
          <TestAccountsSection show={showTestAccounts}>
            {TEST_ACCOUNTS.map((account) => (
              <TestAccountCard
                key={account.key}
                color={account.color}
                onClick={() => handleQuickLogin(account)}
              >
                <AccountRole color={account.color}>
                  {displayRole(account.role)}
                </AccountRole>
                <AccountDescription>
                  {account.description}
                </AccountDescription>
              </TestAccountCard>
            ))}
          </TestAccountsSection>
          )}

          <Divider />

          <div style={{ fontSize: '12px', color: '#6B7280' }}>
            <p><strong>Note:</strong> Using real database authentication.</p>
            <p>Demo accounts are reset daily at midnight (GMT+8).</p>
          </div>
        </RightSection>
      </LoginBox>
    </Container>
  );
};

export default LoginPage;