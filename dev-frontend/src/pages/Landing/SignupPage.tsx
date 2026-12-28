import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import styled, { keyframes, css } from 'styled-components';
import SEOHead from '../../components/Common/SEOHead';
import { LandingLayout } from '../../components/Landing';
import PhoneInput from '../../components/Common/PhoneInput';
import { useTranslation } from 'react-i18next';
import { getDashboardPath } from '../../utils/dashboardPath';
import { useAuth } from '../../contexts/AuthContext';
import { roleKey, track } from '../../utils/tracking';
import { touchPayload, clearTouch } from '../../utils/firstTouch';

// ─── Types ───────────────────────────────────────────────────────
interface Plan {
  id: number;
  name: string;
  display_name: string;
  base_price_monthly: number;
  base_price_annual: number;
  plan_target: string;
  features: string[];
  order_limit: number;
  menu_item_limit: number;
  staff_limit: number;
  restaurant_limit: number;
  manager_limit: number;
  included_modules: string[];
  currency_prices?: Record<string, { monthly: number; annual: number }>;
}

interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
  decimals: number;
}

type AccountRole = 'Restaurant Admin' | 'Brand General' | 'Foodcourt General' | 'Restaurant Owner' | 'Supplier Admin';

interface FormData {
  // Step 1
  role: AccountRole | '';
  // Step 2
  full_name: string;
  email: string;
  username: string;
  password: string;
  confirm_password: string;
  phone: string;
  // Step 3
  restaurant_name: string;
  restaurant_address: string;
  restaurant_phone: string;
  restaurant_email: string;
  brand_name: string;
  foodcourt_name: string;
  foodcourt_address: string;
  company_name: string;
  // Supplier-specific
  supplier_name: string;
  supplier_phone: string;
  supplier_website: string;
  plan_id: number | null;
  billing_cycle: 'monthly' | 'annual';
  // Referral
  referral_code: string;
}

interface InvitationPrefill {
  email: string;
  supplier_name: string;
  plan?: number | null;
  expires_at?: string;
}

// Country code → currency mapping for IP detection
const countryToCurrency: Record<string, string> = {
  'KR': 'KRW', 'MY': 'MYR', 'SG': 'SGD', 'JP': 'JPY', 'CN': 'CNY',
  'TW': 'TWD', 'TH': 'THB', 'VN': 'VND', 'PH': 'PHP', 'ID': 'IDR',
  'IN': 'INR', 'AU': 'AUD', 'GB': 'GBP', 'DE': 'EUR', 'FR': 'EUR',
  'IT': 'EUR', 'ES': 'EUR', 'NL': 'EUR', 'US': 'USD', 'CA': 'CAD',
  'AE': 'AED', 'SA': 'SAR',
};

// SVG line-style icons for role cards
const RestaurantIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 21h18" />
    <path d="M5 21V7l7-4 7 4v14" />
    <path d="M9 21v-4h6v4" />
    <path d="M9 10h1" />
    <path d="M14 10h1" />
    <path d="M9 14h1" />
    <path d="M14 14h1" />
  </svg>
);

const BrandIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z" />
    <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2" />
    <path d="M10 6h4" />
    <path d="M10 10h4" />
    <path d="M10 14h4" />
    <path d="M10 18h4" />
  </svg>
);

const FoodcourtIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 11l9-9 9 9" />
    <path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    <path d="M9 21v-6h6v6" />
    <circle cx="12" cy="14" r="1" />
  </svg>
);

const OwnerIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
    <circle cx="10" cy="7" r="4" />
    <path d="M19 8v6" />
    <path d="M22 11h-6" />
  </svg>
);

const SupplierIcon = () => (
  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10 17h4V5H2v12h3" />
    <path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h2" />
    <circle cx="7.5" cy="17.5" r="2.5" />
    <circle cx="17.5" cy="17.5" r="2.5" />
  </svg>
);

const ROLE_CONFIG: Record<AccountRole, {
  icon: React.FC;
  titleKey: string;
  subtitleKey: string;
  planTarget: string;
}> = {
  'Restaurant Admin': {
    icon: RestaurantIcon,
    titleKey: 'landing:signupPage.role.restaurant.title',
    subtitleKey: 'landing:signupPage.role.restaurant.subtitle',
    planTarget: 'restaurant'
  },
  'Brand General': {
    icon: BrandIcon,
    titleKey: 'landing:signupPage.role.brand.title',
    subtitleKey: 'landing:signupPage.role.brand.subtitle',
    planTarget: 'brand'
  },
  'Foodcourt General': {
    icon: FoodcourtIcon,
    titleKey: 'landing:signupPage.role.foodcourt.title',
    subtitleKey: 'landing:signupPage.role.foodcourt.subtitle',
    planTarget: 'foodcourt'
  },
  'Restaurant Owner': {
    icon: OwnerIcon,
    titleKey: 'landing:signupPage.role.owner.title',
    subtitleKey: 'landing:signupPage.role.owner.subtitle',
    planTarget: 'owner'
  },
  'Supplier Admin': {
    icon: SupplierIcon,
    titleKey: 'landing:signupPage.role.supplier.title',
    subtitleKey: 'landing:signupPage.role.supplier.subtitle',
    planTarget: 'supplier'
  }
};

const INITIAL_FORM: FormData = {
  role: '',
  full_name: '',
  email: '',
  username: '',
  password: '',
  confirm_password: '',
  phone: '',
  restaurant_name: '',
  restaurant_address: '',
  restaurant_phone: '',
  restaurant_email: '',
  brand_name: '',
  foodcourt_name: '',
  foodcourt_address: '',
  company_name: '',
  supplier_name: '',
  supplier_phone: '',
  supplier_website: '',
  plan_id: null,
  billing_cycle: 'monthly',
  referral_code: ''
};

// ─── Session Storage helpers ─────────────────────────────────────
const STORAGE_KEY = 'signup_draft';

const saveDraft = (form: FormData, step: number, currency: string) => {
  try {
    // Exclude passwords from storage
    const { password, confirm_password, ...safe } = form;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ form: safe, step, currency, ts: Date.now() }));
  } catch { /* quota exceeded – ignore */ }
};

const loadDraft = (): { form: Partial<FormData>; step: number; currency: string } | null => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    // Expire after 30 minutes
    if (Date.now() - data.ts > 30 * 60 * 1000) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return data;
  } catch { return null; }
};

const clearDraft = () => { sessionStorage.removeItem(STORAGE_KEY); };

// 아이디 자동 채움 — 이메일 앞부분을 서버 규칙(영숫자·밑줄 3~30자)에 맞춘다 (2026-12-23)
const usernameFromEmail = (email: string): string => {
  const base = (email.split('@')[0] || '').replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  if (!base) return '';
  return base.length >= 3 ? base : `user_${base}`;
};

const LAST_STEP = 3;

// 화면과 크롤러 HTML(config/seoPages.js)이 같은 제목·설명을 쓴다
const SignupSeo: React.FC = () => (
  <SEOHead
    title="Start Your 14-Day Free Trial"
    description="Create a PurpleHere account and use the POS right away. 14-day free trial of any paid plan, no credit card. Add your menu, take a test order and switch on QR ordering."
    keywords="POS free trial, restaurant POS sign up, cloud POS Malaysia"
    canonicalUrl="https://purplehere.com/signup"
  />
);

// ─── Component ───────────────────────────────────────────────────
const SignupPage: React.FC = () => {
  const { t, i18n } = useTranslation('landing');
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user, logout, login, contexts, pendingInvitations, updateLanguage } = useAuth();

  const goToMyDashboard = useCallback(() => {
    if (!user) return;
    const role = user.role;
    if (role === 'Restaurant Admin' && user.restaurantId) {
      navigate(`/restaurant/${user.restaurantId}/dashboard`);
    } else if (role === 'Brand General') navigate('/pos/brand/general/dashboard');
    else if (role === 'Foodcourt General') navigate('/pos/foodcourt/general/dashboard');
    else if (role === 'Restaurant Owner') navigate('/pos/owner/dashboard');
    else if (role === 'Supplier Admin' || role === 'Supplier Staff') navigate('/pos/supplier/dashboard');
    else if (role === 'Referral Partner') navigate('/referral/dashboard');
    else if (role === 'System Admin') navigate('/pos/admin/dashboard');
    else navigate('/pos');
  }, [user, navigate]);
  // Restore draft on mount
  const draft = loadDraft();
  const [step, setStep] = useState(Math.min(draft?.step || 1, LAST_STEP));
  const [form, setForm] = useState<FormData>({ ...INITIAL_FORM, ...draft?.form });
  const [plans, setPlans] = useState<Plan[]>([]);
  const [currencies, setCurrencies] = useState<CurrencyInfo[]>([]);
  const [selectedCurrency, setSelectedCurrency] = useState(draft?.currency || 'USD');
  const [error, setError] = useState('');
  const [signupComplete, setSignupComplete] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // 가입 직후 로그인해 대시보드로 넘어가는 중 — «이미 로그인됨» 화면이 끼어들지 않게 한다
  const [entering, setEntering] = useState(false);
  const signupLangRef = useRef<string>('');
  // 손으로 아이디를 고친 뒤에는 이메일을 바꿔도 따라가지 않는다
  const usernameTouchedRef = useRef(!!draft?.form.username && draft.form.username !== usernameFromEmail(draft.form.email || ''));

  // ─── Referral state ─────────────────────────────────────────
  const [refCodeStatus, setRefCodeStatus] = useState<'idle' | 'checking' | 'valid' | 'invalid'>('idle');
  const [referrerInitial, setReferrerInitial] = useState<string>('');
  const [refFromUrl, setRefFromUrl] = useState<string>('');

  // ─── Supplier invitation state ──────────────────────────────
  const [invitationToken, setInvitationToken] = useState<string | null>(null);
  const [invitationPrefill, setInvitationPrefill] = useState<InvitationPrefill | null>(null);
  const [invitationStatus, setInvitationStatus] = useState<'none' | 'loading' | 'valid' | 'invalid'>('none');
  const [invitationError, setInvitationError] = useState<string>('');

  // Detect & validate invitation token from ?invitation=<token>
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const token = params.get('invitation');
    if (!token) return;

    setInvitationToken(token);
    setInvitationStatus('loading');

    (async () => {
      try {
        const res = await fetch(`/api/auth/invitation/${encodeURIComponent(token)}`);
        const result = await res.json();
        if (!res.ok || result?.success === false) {
          setInvitationStatus('invalid');
          setInvitationError(result?.message || t('landing:signupPage.invitationInvalidOrExpired'));
          return;
        }
        const data: InvitationPrefill = result.data || result;
        setInvitationPrefill(data);
        setInvitationStatus('valid');
        // Pre-fill: role + email + supplier_name + plan
        setForm(prev => ({
          ...prev,
          role: 'Supplier Admin',
          email: data.email || prev.email,
          supplier_name: data.supplier_name || prev.supplier_name,
          plan_id: data.plan != null ? Number(data.plan) : prev.plan_id
        }));
        // Auto-skip Step 1 (role already chosen via invitation)
        setStep(prev => (prev === 1 ? 2 : prev));
      } catch (e: any) {
        setInvitationStatus('invalid');
        setInvitationError(e?.message || t('landing:signupPage.invitationVerifyFailed'));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // IP-based currency detection
  const detectCurrencyFromIP = async (): Promise<string> => {
    try {
      const res = await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(3000) });
      if (!res.ok) throw new Error('IP API failed');
      const data = await res.json();
      const cc = data.country_code?.toUpperCase();
  return (cc && countryToCurrency[cc]) || 'USD';
    } catch {
      try {
        const locale = navigator.language || 'en-US';
        const region = locale.split('-')[1]?.toUpperCase() || '';
        return countryToCurrency[region] || 'USD';
      } catch { return 'USD'; }
    }
  };

  // ─── Referral code handling ─────────────────────────────────
  // 1. Pick up ?ref=PURPLE-XXXX on first mount, prefill the form, and remember it
  //    for the persistent banner. We only set this once so user edits to the field
  //    don't get clobbered by the URL param on every render.
  useEffect(() => {
    const ref = (searchParams.get('ref') || '').trim().toUpperCase();
    if (ref && /^PURPLE-[A-Z2-9]{4}$/.test(ref)) {
      setRefFromUrl(ref);
      setForm(prev => (prev.referral_code ? prev : { ...prev, referral_code: ref }));
      // best-effort click tracking — backend de-dupes by (code, ip, 24h)
      fetch('/api/referrals/track-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referral_code: ref, source: 'signup' })
      }).catch(() => { /* swallow — tracking is optional */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Validate the code on every change with 500ms debounce. Empty value resets
  //    to idle. Invalid format short-circuits without hitting the API.
  useEffect(() => {
    const code = (form.referral_code || '').trim().toUpperCase();
    if (!code) {
      setRefCodeStatus('idle');
      setReferrerInitial('');
      return;
    }
    if (!/^PURPLE-[A-Z2-9]{4}$/.test(code)) {
      setRefCodeStatus('invalid');
      setReferrerInitial('');
      return;
    }
    setRefCodeStatus('checking');
    const handle = setTimeout(async () => {
      try {
        const res = await fetch(`/api/referrals/validate-code?code=${encodeURIComponent(code)}`);
        const body = await res.json().catch(() => ({}));
        if (body?.data?.valid) {
          setRefCodeStatus('valid');
          setReferrerInitial(body.data.referrer_initial || '');
        } else {
          setRefCodeStatus('invalid');
          setReferrerInitial('');
        }
      } catch {
        setRefCodeStatus('invalid');
      }
    }, 500);
    return () => clearTimeout(handle);
  }, [form.referral_code]);

  // Pre-fill from PricingPage navigation state
  useEffect(() => {
    const state = location.state as any;
    if (state?.plan_target) {
      const roleMap: Record<string, AccountRole> = {
        restaurant: 'Restaurant Admin',
        brand: 'Brand General',
        foodcourt: 'Foodcourt General',
        owner: 'Restaurant Owner',
        supplier: 'Supplier Admin'
      };
      if (roleMap[state.plan_target]) {
        setForm(prev => ({ ...prev, role: roleMap[state.plan_target] }));
        setStep(2); // Skip step 1 if role is pre-selected
      }
    }
  }, [location.state]);

  // Load plans + currencies
  useEffect(() => {
    const loadPlans = async () => {
      try {
        const res = await fetch('/api/public/plans');
        if (res.ok) {
          const data = await res.json();
          const planList = Array.isArray(data) ? data : data.data || [];
          setPlans(planList.filter((p: Plan) => p.plan_target));
        }
      } catch (e) {
        console.error('Failed to load plans:', e);
      }
    };

    const loadCurrencies = async () => {
      try {
        const res = await fetch('/api/currencies/supported');
        if (res.ok) {
          const data = await res.json();
          const loaded = data.data || [];
          setCurrencies(loaded);

          // Only auto-detect if no draft currency was restored
          if (!draft?.currency) {
            const detected = await detectCurrencyFromIP();
            const isSupported = loaded.some((c: CurrencyInfo) => c.code === detected);
            if (isSupported) {
              setSelectedCurrency(detected);
            } else if (loaded.length > 0) {
              setSelectedCurrency(loaded[0].code);
            }
          }
        }
      } catch {
        const fallback = [
          { code: 'USD', symbol: '$', name: 'US Dollar', decimals: 2 },
          { code: 'MYR', symbol: 'RM', name: 'Malaysian Ringgit', decimals: 2 },
          { code: 'KRW', symbol: '₩', name: 'Korean Won', decimals: 0 }
        ];
        setCurrencies(fallback);
      }
    };

    loadPlans();
    loadCurrencies();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pre-select plan from PricingPage
  useEffect(() => {
    const state = location.state as any;
    if (state?.plan_id && plans.length > 0) {
      setForm(prev => ({ ...prev, plan_id: parseInt(state.plan_id) }));
    }
  }, [location.state, plans]);

  // 요금제를 미리 골라 둔다 — 계정 종류에 맞는 요금제가 아직 없으면 추천(요금 페이지의 «인기» 와 같은 규칙).
  // 초대장이 정한 비공개 요금제(목록에 없음)는 건드리지 않는다.
  useEffect(() => {
    if (!form.role || plans.length === 0) return;
    const target = ROLE_CONFIG[form.role as AccountRole]?.planTarget;
    const candidates = plans.filter(p => p.plan_target === target);
    const recommended = candidates.find(p => p.name.toLowerCase().includes('professional'))
      || candidates.find(p => p.name !== 'buyer_free');
    if (!recommended) return;
    setForm(prev => {
      const current = plans.find(p => p.id === prev.plan_id);
      if (prev.plan_id && (!current || current.plan_target === target)) return prev;
      return { ...prev, plan_id: recommended.id };
    });
  }, [form.role, plans]);

  useEffect(() => {
    if (usernameTouchedRef.current) return;
    setForm(prev => {
      const next = usernameFromEmail(prev.email);
      return prev.username === next ? prev : { ...prev, username: next };
    });
  }, [form.email]);

  // 로그인 화면(LoginPage)과 같은 이동 규칙
  useEffect(() => {
    if (!entering || !user) return;
    // 로그인은 계정의 기본 언어(en)로 화면을 바꾼다 — 가입하며 보던 언어를 계정에 저장해 이어 준다
    const lang = signupLangRef.current;
    if (lang && lang !== (user.preferred_language || 'en')) updateLanguage(lang).catch(() => {});
    const path = contexts.length >= 2 || pendingInvitations > 0
      ? '/pos/select-context'
      : getDashboardPath(user.role, { restaurantId: user.restaurantId });
    navigate(path, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entering, user]);

  const filteredPlans = plans.filter(p => {
    if (!form.role) return false;
    return p.plan_target === ROLE_CONFIG[form.role as AccountRole]?.planTarget;
  });

  const selectedPlan = plans.find(p => p.id === form.plan_id);

  // ─── Validation ──────────────────────────────────────────────
  const validateStep2 = (): boolean => {
    const errors: Record<string, string> = {};

    if (!form.full_name.trim()) errors.full_name = t('landing:signupPage.errFullNameRequired');
    if (!form.email.trim()) errors.email = t('landing:signupPage.errEmailRequired');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.email = t('landing:signupPage.errEmailInvalid');

    if (!form.username.trim()) errors.username = t('landing:signupPage.errUsernameRequired');
    else if (!/^[a-zA-Z0-9_]{3,30}$/.test(form.username)) errors.username = t('landing:signupPage.errUsernameFormat');

    if (!form.password) errors.password = t('landing:signupPage.errPasswordRequired');
    else if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(form.password))
      errors.password = t('landing:signupPage.errPasswordFormat');

    if (form.password !== form.confirm_password) errors.confirm_password = t('landing:signupPage.passwordsDontMatch');

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const validateStep3 = (): boolean => {
    const errors: Record<string, string> = {};
    const role = form.role as AccountRole;

    if (role === 'Restaurant Admin' && !form.restaurant_name.trim()) {
      errors.restaurant_name = t('landing:signupPage.errRestaurantNameRequired');
    }
    if (role === 'Brand General' && !form.brand_name.trim()) {
      errors.brand_name = t('landing:signupPage.errBrandNameRequired');
    }
    if (role === 'Foodcourt General' && !form.foodcourt_name.trim()) {
      errors.foodcourt_name = t('landing:signupPage.errFoodcourtNameRequired');
    }
    if (role === 'Supplier Admin' && !form.supplier_name.trim()) {
      errors.supplier_name = t('landing:signupPage.errSupplierNameRequired');
    }
    if (!form.plan_id) {
      errors.plan_id = t('landing:signupPage.errPlanRequired');
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  // 현재 스텝에서 빠진 필수 필드 목록 (UI 안내 + 버튼 dim용)
  const getMissingFields = (): { name: string; label: string }[] => {
    if (step === 1) {
      return form.role ? [] : [{ name: 'role', label: t('landing:signupPage.accountType') }];
    }
    if (step === 2) {
      const missing: { name: string; label: string }[] = [];
      if (!form.full_name.trim()) missing.push({ name: 'full_name', label: t('landing:signupPage.fullName') });
      if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
        missing.push({ name: 'email', label: t('landing:signupPage.email') });
      }
      if (!form.username.trim() || !/^[a-zA-Z0-9_]{3,30}$/.test(form.username)) {
        missing.push({ name: 'username', label: t('landing:signupPage.username') });
      }
      if (!form.password || !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(form.password)) {
        missing.push({ name: 'password', label: t('landing:signupPage.password') });
      }
      if (!form.confirm_password || form.password !== form.confirm_password) {
        missing.push({ name: 'confirm_password', label: t('landing:signupPage.confirmPassword') });
      }
      return missing;
    }
    if (step === 3) {
      const missing: { name: string; label: string }[] = [];
      const role = form.role as string;
      if (role === 'Restaurant Admin' && !form.restaurant_name.trim()) {
        missing.push({ name: 'restaurant_name', label: t('landing:signupPage.restaurant') });
      }
      if (role === 'Brand General' && !form.brand_name.trim()) {
        missing.push({ name: 'brand_name', label: t('landing:signupPage.brand') });
      }
      if (role === 'Foodcourt General' && !form.foodcourt_name.trim()) {
        missing.push({ name: 'foodcourt_name', label: t('landing:signupPage.foodCourt') });
      }
      if (role === 'Supplier Admin' && !form.supplier_name.trim()) {
        missing.push({ name: 'supplier_name', label: t('landing:signupPage.supplier') });
      }
      if (!form.plan_id) {
        missing.push({ name: 'plan_id', label: t('landing:signupPage.plan') });
      }
      return missing;
    }
    return [];
  };

  // 비밀번호 실시간 체크리스트 (Step 2 시각 피드백)
  const pwReqs = {
    length: form.password.length >= 8,
    upper: /[A-Z]/.test(form.password),
    lower: /[a-z]/.test(form.password),
    digit: /\d/.test(form.password),
  };
  const pwScore = Object.values(pwReqs).filter(Boolean).length; // 0..4
  const pwMatch = !!form.password && form.password === form.confirm_password;
  const pwMismatch = !!form.confirm_password && form.password !== form.confirm_password;

  const isStepComplete = (): boolean => getMissingFields().length === 0;

  // 각 스텝 미충족 트리거 시 사용자를 가장 친절하게 안내
  const focusFirstMissing = (missing: { name: string; label: string }[]) => {
    if (missing.length === 0) return;
    const first = missing[0].name;
    if (first === 'role') {
      const grid = document.getElementById('signup-role-grid');
      if (grid) {
        grid.classList.remove('signup-pulse');
        void grid.offsetWidth; // reflow 강제 → 애니메이션 재시작
        grid.classList.add('signup-pulse');
        grid.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    if (first === 'plan_id') {
      const planEl = document.getElementById('signup-plan-grid');
      if (planEl) {
        planEl.classList.remove('signup-pulse');
        void planEl.offsetWidth;
        planEl.classList.add('signup-pulse');
        planEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      return;
    }
    const el = document.getElementById(`signup-field-${first}`) as HTMLInputElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => el.focus({ preventScroll: true }), 350);
    }
  };

  // ─── Navigation ──────────────────────────────────────────────
  const handleNext = () => {
    setError('');
    const missing = getMissingFields();
    if (missing.length > 0) {
      // 미충족 필드 inline error 표시 (기존 validateStepN 활용)
      if (step === 2) validateStep2();
      if (step === 3) validateStep3();
      if (step === 1) {
        setError(t('landing:signupPage.pleaseSelectAccountType'));
      }
      focusFirstMissing(missing);
      return;
    }
    setStep(prev => prev + 1);
  };

  const handleBack = () => {
    setError('');
    setFieldErrors({});
    setStep(prev => prev - 1);
  };

  // Auto-save draft on changes
  useEffect(() => {
    if (entering || signupComplete) return;
    saveDraft(form, step, selectedCurrency);
  }, [form, step, selectedCurrency, entering, signupComplete]);

  const updateField = (field: keyof FormData, value: any) => {
    if (field === 'username') usernameTouchedRef.current = value !== '';
    setForm(prev => ({ ...prev, [field]: value }));
    if (fieldErrors[field]) {
      setFieldErrors(prev => { const next = { ...prev }; delete next[field]; return next; });
    }
  };

  // ─── Submit ──────────────────────────────────────────────────
  const handleSubmit = async () => {
    const missing = getMissingFields();
    if (missing.length > 0) {
      validateStep3();
      focusFirstMissing(missing);
      return;
    }
    setIsSubmitting(true);
    setError('');

    try {
      const postSignup = (username: string) => fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role: form.role,
          full_name: form.full_name,
          email: form.email,
          username,
          password: form.password,
          phone: form.phone || undefined,
          restaurant_name: form.restaurant_name || undefined,
          restaurant_address: form.restaurant_address || undefined,
          restaurant_phone: form.restaurant_phone || undefined,
          restaurant_email: form.restaurant_email || undefined,
          brand_name: form.brand_name || undefined,
          foodcourt_name: form.foodcourt_name || undefined,
          foodcourt_address: form.foodcourt_address || undefined,
          company_name: form.company_name || undefined,
          supplier_name: form.supplier_name || undefined,
          supplier_phone: form.supplier_phone || undefined,
          supplier_website: form.supplier_website || undefined,
          plan_id: form.plan_id,
          billing_cycle: form.billing_cycle,
          currency: selectedCurrency,
          invitation_token: invitationToken || undefined,
          referral_code: form.referral_code?.trim() || undefined,
          src: touchPayload()
        })
      });

      let res = await postSignup(form.username);
      let result = await res.json();
      const errorText = () => result.error?.message || result.message || '';
      // 자동으로 채운 아이디(info·admin 등)가 이미 있으면 숫자를 붙여 한 번 더 — 손님이 고른 아이디면 그대로 알린다
      if (!res.ok && /username/i.test(errorText())) {
        if (usernameTouchedRef.current) {
          setStep(2);
        } else {
          const retry = `${form.username.slice(0, 25)}_${Math.floor(1000 + Math.random() * 9000)}`;
          res = await postSignup(retry);
          result = await res.json();
        }
      }

      if (!res.ok) {
        throw new Error(errorText() || t('landing:signupPage.signupFailed'));
      }

      clearDraft();
      clearTouch();
      track('sign_up', {
        method: 'email',
        account_type: roleKey(form.role),
        plan_id: form.plan_id,
        billing_cycle: form.billing_cycle,
        currency: selectedCurrency,
        has_referral: !!form.referral_code?.trim(),
      });

      // 가입하면 바로 들어간다 (2026-12-23 Fable 설계 A1) — 기존 로그인을 그대로 부른다. 메일 인증은 로그인을 막지 않는다
      // (2026-06-01 Irene). 어떤 이유로든 로그인이 안 되면 «메일 확인» 안내 화면으로.
      signupLangRef.current = (i18n.language || '').slice(0, 2);
      setEntering(true);
      let loggedIn = false;
      try {
        loggedIn = await login(form.email, form.password);
      } catch (e) {
        console.error('Auto login after signup failed:', e);
      }
      if (!loggedIn) {
        setVerificationEmail(result.data?.email || form.email);
        setSignupComplete(true);
        setEntering(false);
      }
    } catch (err: any) {
      setError(err.message || t('landing:signupPage.somethingWentWrong'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const getCurrencyInfo = (code: string): CurrencyInfo => {
    return currencies.find(c => c.code === code) || { code, symbol: code, name: code, decimals: 2 };
  };

  const getPlanPrice = (plan: Plan, type: 'monthly' | 'annual'): number => {
    if (plan.currency_prices && plan.currency_prices[selectedCurrency]) {
      return plan.currency_prices[selectedCurrency][type];
    }
    return 0;
  };

  const isFreePlan = selectedPlan?.name === 'buyer_free';
  const currencyInfo = getCurrencyInfo(selectedCurrency);

  const formatPrice = (price: number) => {
    const num = Number(price) || 0;
    if (num === 0) return t('landing:signupPage.free');
    if (currencyInfo.decimals === 0) {
      return `${currencyInfo.symbol} ${Math.round(num).toLocaleString()}`;
    }
    return `${currencyInfo.symbol} ${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const formatLimit = (limit: number) => {
    const num = Number(limit) || 0;
    return num === -1 ? t('landing:signupPage.unlimited') : num.toLocaleString();
  };

  // ─── Render Steps ────────────────────────────────────────────
  const renderStep1 = () => (
    <StepContent>
      <StepTitle>{t('landing:signupPage.chooseYourAccountType')}</StepTitle>
      <StepDescription>{t('landing:signupPage.selectTheTypeThatBestDescribesYourBusiness')}</StepDescription>
      <RoleGrid id="signup-role-grid">
        {(Object.entries(ROLE_CONFIG) as [AccountRole, typeof ROLE_CONFIG[AccountRole]][]).map(([role, config]) => (
          <RoleCard
            key={role}
            selected={form.role === role}
            onClick={() => updateField('role', role)}
          >
            <RoleIcon><config.icon /></RoleIcon>
            <RoleTitle>{t(config.titleKey)}</RoleTitle>
            <RoleSubtitle>{t(config.subtitleKey)}</RoleSubtitle>
            {form.role === role && <SelectedCheck>✓</SelectedCheck>}
          </RoleCard>
        ))}
      </RoleGrid>
    </StepContent>
  );

  const renderStep2 = () => (
    <StepContent>
      <StepTitle>{t('landing:signupPage.accountInformation')}</StepTitle>
      <StepDescription>{t('landing:signupPage.createYourLoginCredentials')}</StepDescription>
      {invitationStatus !== 'valid' && form.role && (
        <AccountTypeLine>
          <span>{t('landing:signupPage.signingUpAs')} <strong>{t(ROLE_CONFIG[form.role as AccountRole].titleKey)}</strong></span>
          <a href="#account-type" onClick={e => { e.preventDefault(); setError(''); setFieldErrors({}); setStep(1); }}>
            {t('landing:signupPage.changeAccountType')}
          </a>
        </AccountTypeLine>
      )}
      <FormGrid>
        <FormGroup>
          <FormLabel required>{t('landing:signupPage.fullName')}</FormLabel>
          <FormInput
            id="signup-field-full_name"
            type="text"
            value={form.full_name}
            onChange={e => updateField('full_name', e.target.value)}
            onBlur={() => { if (!form.full_name.trim()) setFieldErrors(p => ({ ...p, full_name: t('landing:signupPage.errFullNameRequired') })); }}
            placeholder={t('landing:signupPage.phFullName')}
            hasError={!!fieldErrors.full_name}
          />
          {fieldErrors.full_name && <FieldError>{fieldErrors.full_name}</FieldError>}
        </FormGroup>

        <FormGroup>
          <FormLabel required>{t('landing:signupPage.email')}</FormLabel>
          <FormInput
            id="signup-field-email"
            type="email"
            value={form.email}
            onChange={e => updateField('email', e.target.value)}
            onBlur={() => {
              if (!form.email.trim()) setFieldErrors(p => ({ ...p, email: t('landing:signupPage.errEmailRequired') }));
              else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) setFieldErrors(p => ({ ...p, email: t('landing:signupPage.errEmailInvalid') }));
            }}
            placeholder="you@example.com"
            hasError={!!fieldErrors.email}
          />
          {fieldErrors.email && <FieldError>{fieldErrors.email}</FieldError>}
        </FormGroup>

        <FormGroup>
          <FormLabel required>{t('landing:signupPage.username')}</FormLabel>
          <FormInput
            id="signup-field-username"
            type="text"
            value={form.username}
            onChange={e => updateField('username', e.target.value)}
            onBlur={() => {
              if (!form.username.trim()) setFieldErrors(p => ({ ...p, username: t('landing:signupPage.errUsernameRequired') }));
              else if (!/^[a-zA-Z0-9_]{3,30}$/.test(form.username)) setFieldErrors(p => ({ ...p, username: t('landing:signupPage.errUsernameFormat') }));
            }}
            placeholder={t('landing:signupPage.phUsername')}
            hasError={!!fieldErrors.username}
          />
          {fieldErrors.username
            ? <FieldError>{fieldErrors.username}</FieldError>
            : <RefHelpText>{t('landing:signupPage.usernameHint')}</RefHelpText>}
        </FormGroup>

        <FormGroup>
          <FormLabel>{t('landing:signupPage.phone')}</FormLabel>
          <PhoneInput
            value={form.phone}
            onChange={(value) => updateField('phone', value)}
          />
        </FormGroup>

        <FormGroup>
          <FormLabel required>{t('landing:signupPage.password')}</FormLabel>
          <PasswordWrapper>
            <FormInput
              id="signup-field-password"
              type={showPassword ? 'text' : 'password'}
              value={form.password}
              onChange={e => updateField('password', e.target.value)}
              placeholder={t('landing:signupPage.phPassword')}
              hasError={!!fieldErrors.password}
            />
            <PasswordToggle onClick={() => setShowPassword(!showPassword)}>
              {showPassword ? t('landing:signupPage.hide') : t('landing:signupPage.show')}
            </PasswordToggle>
          </PasswordWrapper>
          {form.password && (
            <PwMeterWrap>
              <PwMeterBars>
                {[0, 1, 2, 3].map(i => (
                  <PwMeterBar key={i} $filled={pwScore > i} $score={pwScore} />
                ))}
              </PwMeterBars>
              <PwReqList>
                <PwReqItem $met={pwReqs.length}>{t('landing:signupPage.passwordReqLength')}</PwReqItem>
                <PwReqItem $met={pwReqs.upper}>{t('landing:signupPage.passwordReqUpper')}</PwReqItem>
                <PwReqItem $met={pwReqs.lower}>{t('landing:signupPage.passwordReqLower')}</PwReqItem>
                <PwReqItem $met={pwReqs.digit}>{t('landing:signupPage.passwordReqDigit')}</PwReqItem>
              </PwReqList>
            </PwMeterWrap>
          )}
          {fieldErrors.password && <FieldError>{fieldErrors.password}</FieldError>}
        </FormGroup>

        <FormGroup>
          <FormLabel required>{t('landing:signupPage.confirmPassword')}</FormLabel>
          <FormInput
            id="signup-field-confirm_password"
            type={showPassword ? 'text' : 'password'}
            value={form.confirm_password}
            onChange={e => updateField('confirm_password', e.target.value)}
            placeholder={t('landing:signupPage.phConfirmPassword')}
            hasError={!!fieldErrors.confirm_password || pwMismatch}
          />
          {form.confirm_password && (
            <MatchIndicator $match={pwMatch}>
              {pwMatch ? t('landing:signupPage.passwordsMatch') : t('landing:signupPage.passwordsDontMatch')}
            </MatchIndicator>
          )}
          {fieldErrors.confirm_password && <FieldError>{fieldErrors.confirm_password}</FieldError>}
        </FormGroup>

        {!refFromUrl && (
          <FormGroup fullWidth>
            <FormLabel>
              {t('landing:signupPage.referralCodeOptional')}
              <RefStatusHint $state={refCodeStatus}>
                {refCodeStatus === 'checking' && '…'}
                {refCodeStatus === 'valid' && `✓ ${t('landing:signupPage.refValid')}${referrerInitial ? ` — ${referrerInitial}` : ''}`}
                {refCodeStatus === 'invalid' && `✗ ${t('landing:signupPage.refInvalid')}`}
              </RefStatusHint>
            </FormLabel>
            <FormInput
              type="text"
              value={form.referral_code}
              onChange={e => updateField('referral_code', e.target.value.toUpperCase())}
              placeholder="PURPLE-XXXX"
              hasError={refCodeStatus === 'invalid'}
              autoComplete="off"
            />
            {refCodeStatus === 'valid' ? (
              <RefDiscountNote>{t('landing:signupPage.referralCodeValidNote', '20% off your first month!')}</RefDiscountNote>
            ) : (
              <RefHelpText>{t('landing:signupPage.referralCodeHint', 'Have a referral code? Get 20% off your first month.')}</RefHelpText>
            )}
          </FormGroup>
        )}
      </FormGrid>
    </StepContent>
  );

  const renderStep3 = () => {
    const role = form.role as AccountRole;
    return (
      <StepContent>
        <StepTitle>{t('landing:signupPage.businessDetails')}</StepTitle>
        <StepDescription>{t(`landing:signupPage.setUpRole.${ROLE_CONFIG[role]?.planTarget || 'business'}`)}</StepDescription>

        {/* Role-specific fields */}
        {role === 'Restaurant Admin' && (
          <FormGrid>
            <FormGroup fullWidth>
              <FormLabel required>{t('landing:signupPage.restaurantName')}</FormLabel>
              <FormInput
                id="signup-field-restaurant_name"
                type="text"
                value={form.restaurant_name}
                onChange={e => updateField('restaurant_name', e.target.value)}
                placeholder={t('landing:signupPage.phRestaurantName')}
                hasError={!!fieldErrors.restaurant_name}
              />
              {fieldErrors.restaurant_name && <FieldError>{fieldErrors.restaurant_name}</FieldError>}
            </FormGroup>
            <FormGroup fullWidth>
              <FormLabel>{t('landing:signupPage.address')}</FormLabel>
              <FormInput
                type="text"
                value={form.restaurant_address}
                onChange={e => updateField('restaurant_address', e.target.value)}
                placeholder={t('landing:signupPage.phRestaurantAddress')}
              />
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('landing:signupPage.restaurantPhone')}</FormLabel>
              <FormInput
                type="tel"
                value={form.restaurant_phone}
                onChange={e => updateField('restaurant_phone', e.target.value)}
                placeholder={t('landing:signupPage.phRestaurantPhone')}
              />
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('landing:signupPage.restaurantEmail')}</FormLabel>
              <FormInput
                type="email"
                value={form.restaurant_email}
                onChange={e => updateField('restaurant_email', e.target.value)}
                placeholder={t('landing:signupPage.phRestaurantEmail')}
              />
            </FormGroup>
          </FormGrid>
        )}

        {role === 'Brand General' && (
          <FormGrid>
            <FormGroup fullWidth>
              <FormLabel required>{t('landing:signupPage.brandName')}</FormLabel>
              <FormInput
                id="signup-field-brand_name"
                type="text"
                value={form.brand_name}
                onChange={e => updateField('brand_name', e.target.value)}
                placeholder={t('landing:signupPage.phBrandName')}
                hasError={!!fieldErrors.brand_name}
              />
              {fieldErrors.brand_name && <FieldError>{fieldErrors.brand_name}</FieldError>}
            </FormGroup>
          </FormGrid>
        )}

        {role === 'Foodcourt General' && (
          <FormGrid>
            <FormGroup fullWidth>
              <FormLabel required>{t('landing:signupPage.foodcourtName')}</FormLabel>
              <FormInput
                id="signup-field-foodcourt_name"
                type="text"
                value={form.foodcourt_name}
                onChange={e => updateField('foodcourt_name', e.target.value)}
                placeholder={t('landing:signupPage.phFoodcourtName')}
                hasError={!!fieldErrors.foodcourt_name}
              />
              {fieldErrors.foodcourt_name && <FieldError>{fieldErrors.foodcourt_name}</FieldError>}
            </FormGroup>
            <FormGroup fullWidth>
              <FormLabel>{t('landing:signupPage.address')}</FormLabel>
              <FormInput
                type="text"
                value={form.foodcourt_address}
                onChange={e => updateField('foodcourt_address', e.target.value)}
                placeholder={t('landing:signupPage.phFoodcourtAddress')}
              />
            </FormGroup>
          </FormGrid>
        )}

        {role === 'Restaurant Owner' && (
          <FormGrid>
            <FormGroup fullWidth>
              <FormLabel>{t('landing:signupPage.companyName')}</FormLabel>
              <FormInput
                type="text"
                value={form.company_name}
                onChange={e => updateField('company_name', e.target.value)}
                placeholder={t('landing:signupPage.phCompanyName')}
              />
            </FormGroup>
          </FormGrid>
        )}

        {role === 'Supplier Admin' && (
          <FormGrid>
            <FormGroup fullWidth>
              <FormLabel required>{t('landing:signupPage.supplierCompanyName')}</FormLabel>
              <FormInput
                id="signup-field-supplier_name"
                type="text"
                value={form.supplier_name}
                onChange={e => updateField('supplier_name', e.target.value)}
                placeholder={t('landing:signupPage.phSupplierName')}
                hasError={!!fieldErrors.supplier_name}
                disabled={invitationStatus === 'valid' && !!invitationPrefill?.supplier_name}
              />
              {fieldErrors.supplier_name && <FieldError>{fieldErrors.supplier_name}</FieldError>}
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('landing:signupPage.supplierPhone')}</FormLabel>
              <FormInput
                type="tel"
                value={form.supplier_phone}
                onChange={e => updateField('supplier_phone', e.target.value)}
                placeholder={t('landing:signupPage.phSupplierPhone')}
              />
            </FormGroup>
            <FormGroup>
              <FormLabel>{t('landing:signupPage.supplierWebsite')}</FormLabel>
              <FormInput
                type="url"
                value={form.supplier_website}
                onChange={e => updateField('supplier_website', e.target.value)}
                placeholder={t('landing:signupPage.phSupplierWebsite')}
              />
            </FormGroup>
          </FormGrid>
        )}

        {/* Info notice for non-restaurant roles */}
        {role !== 'Restaurant Admin' && role !== 'Supplier Admin' && (
          <InfoNotice>
            {role === 'Restaurant Owner'
              ? t('landing:signupPage.ownerInfoNotice')
              : t('landing:signupPage.groupInfoNotice')}
          </InfoNotice>
        )}

        {role === 'Supplier Admin' && (
          <InfoNotice>
            {t('landing:signupPage.supplierInfoNotice')}
          </InfoNotice>
        )}

        {role === 'Restaurant Admin' && (
          <InfoNotice>
            {t('landing:signupPage.yourRestaurantCanBeLinkedToABrandOrFoodC')}
          </InfoNotice>
        )}

        {/* Plan Selection */}
        <PlanSectionTitle>{t('landing:signupPage.selectAPlan')}<RequiredStar>*</RequiredStar></PlanSectionTitle>
        {/* 무료(발주 전용)를 고른 사람에게 «7일 체험» 은 맞지 않는다 — 그 카드를 고르면 문구를 바꾼다
            (2026-09-12 · 무료 발주 등급). 값이 0 인 요금제가 하나라도 있으면 그 사실을 먼저 알린다. */}
        {filteredPlans.some(p => p.name === 'buyer_free') && (
          <PlanTrialHint>
            {t('landing:signupPage.freeOrderingHint', 'Only ordering from suppliers? Pick the free plan — no card, no time limit.')}
          </PlanTrialHint>
        )}
        {form.plan_id !== filteredPlans.find(p => p.name === 'buyer_free')?.id && (
          <PlanTrialHint>{t('landing:signupPage.allPlansIncludeA7dayFreeTrialNoPaymentRequired')} {t('landing:signupPage.changePlanAnytime')}</PlanTrialHint>
        )}
        {!form.plan_id && (
          <PlanHint>{t('landing:signupPage.choosePlanHint')}</PlanHint>
        )}
        {fieldErrors.plan_id && <FieldError style={{ marginBottom: 12 }}>{fieldErrors.plan_id}</FieldError>}

        {/* Currency + Billing toggle row */}
        <PlanControlsRow>
          <BillingToggle>
            <BillingOption active={form.billing_cycle === 'monthly'} onClick={() => updateField('billing_cycle', 'monthly')}>
              {t('landing:signupPage.monthly')}
            </BillingOption>
            <BillingOption active={form.billing_cycle === 'annual'} onClick={() => updateField('billing_cycle', 'annual')}>
              {t('landing:signupPage.annual')}
            </BillingOption>
          </BillingToggle>

          {currencies.length > 0 && (
            <CurrencySelect
              value={selectedCurrency}
              onChange={(e) => setSelectedCurrency(e.target.value)}
            >
              {currencies.map(c => (
                <option key={c.code} value={c.code}>
                  {c.symbol} {c.code}
                </option>
              ))}
            </CurrencySelect>
          )}
        </PlanControlsRow>

        <PlanGrid id="signup-plan-grid">
          {filteredPlans.map(plan => {
            const monthlyPrice = getPlanPrice(plan, 'monthly');
            const annualPrice = getPlanPrice(plan, 'annual');
            const price = form.billing_cycle === 'annual' ? annualPrice : monthlyPrice;
            const annualSavings = monthlyPrice > 0 ? Math.round(((monthlyPrice * 12 - annualPrice) / (monthlyPrice * 12)) * 100) : 0;
            return (
              <PlanCard
                key={plan.id}
                selected={form.plan_id === plan.id}
                onClick={() => updateField('plan_id', plan.id)}
              >
                <PlanName>{plan.display_name || plan.name}</PlanName>
                <PlanPriceDisplay>
                  {formatPrice(price)}
                  <PlanPeriod>{form.billing_cycle === 'annual' ? t('landing:signupPage.perYear') : t('landing:signupPage.perMonth')}</PlanPeriod>
                </PlanPriceDisplay>
                {form.billing_cycle === 'annual' && annualSavings > 0 && (
                  <SaveBadge>{t('landing:signupPage.savePercent', { percent: annualSavings })}</SaveBadge>
                )}
                {form.billing_cycle === 'monthly' && annualPrice > 0 && annualSavings > 0 && (
                  <AnnualHint>{t('landing:signupPage.annualHint', { price: formatPrice(annualPrice), percent: annualSavings })}</AnnualHint>
                )}
                <PlanFeatures>
                  {/* 발주 전용(무료)은 «직원·주문·메뉴 수»가 뜻이 없다 — 이 등급이 실제로 하는 일을 보여 준다
                      (2026-09-12 · docs/BUYER_FREE_TIER_DESIGN.md §5-1 «하는 일로 고르게 한다») */}
                  {plan.plan_target === 'restaurant' && plan.name === 'buyer_free' && (
                    <>
                      <PlanFeature>{t('landing:signupPage.freeOrderingFeature1', 'Order from suppliers and brands')}</PlanFeature>
                      <PlanFeature>{t('landing:signupPage.freeOrderingFeature2', 'Receive goods and keep purchase invoices')}</PlanFeature>
                      <PlanFeature>{t('landing:signupPage.freeOrderingFeature3', 'No order limit — upgrade anytime for stock and recipe costing')}</PlanFeature>
                    </>
                  )}
                  {plan.plan_target === 'restaurant' && plan.name !== 'buyer_free' && (
                    <>
                      <PlanFeature>{t('landing:signupPage.limitStaff', { value: formatLimit(plan.staff_limit) })}</PlanFeature>
                      <PlanFeature>{t('landing:signupPage.limitOrders', { value: formatLimit(plan.order_limit) })}</PlanFeature>
                      <PlanFeature>{t('landing:signupPage.limitMenuItems', { value: formatLimit(plan.menu_item_limit) })}</PlanFeature>
                    </>
                  )}
                  {(plan.plan_target === 'brand' || plan.plan_target === 'foodcourt') && (
                    <>
                      <PlanFeature>{t('landing:signupPage.limitRestaurants', { value: formatLimit(plan.restaurant_limit) })}</PlanFeature>
                      <PlanFeature>{t('landing:signupPage.limitManagers', { value: formatLimit(plan.manager_limit) })}</PlanFeature>
                    </>
                  )}
                  {plan.plan_target === 'owner' && (
                    <PlanFeature>{t('landing:signupPage.limitRestaurants', { value: formatLimit(plan.restaurant_limit) })}</PlanFeature>
                  )}
                  {plan.plan_target === 'supplier' && (
                    <PlanFeature>{t('landing:signupPage.limitManagers', { value: formatLimit(plan.manager_limit) })}</PlanFeature>
                  )}
                </PlanFeatures>
                {form.plan_id === plan.id && <PlanSelected>{t('landing:signupPage.selected')}</PlanSelected>}
              </PlanCard>
            );
          })}
        </PlanGrid>

        {selectedPlan && (
          <TrialBadge>
            <strong>{selectedPlan.display_name || selectedPlan.name}</strong>
            {!isFreePlan && ` · ${formatPrice(getPlanPrice(selectedPlan, form.billing_cycle))}${form.billing_cycle === 'annual' ? t('landing:signupPage.perYear') : t('landing:signupPage.perMonth')}`}
            {' — '}
            {isFreePlan ? t('landing:signupPage.freePlanSummary') : t('landing:signupPage.trialIncludedNoPayment')}
          </TrialBadge>
        )}
      </StepContent>
    );
  };

  // ─── Main Render ─────────────────────────────────────────────
  if (entering) {
    return (
      <LandingLayout>
        <SignupSeo />
        <ContentSection>
          <SignupCard role="status" aria-live="polite" style={{ textAlign: 'center', maxWidth: 520 }}>
            <StepTitle>{t('landing:signupPage.enteringTitle')}</StepTitle>
            <StepDescription>{t('landing:signupPage.enteringBody')}</StepDescription>
          </SignupCard>
        </ContentSection>
      </LandingLayout>
    );
  }

  // 가입은 됐는데 바로 로그인이 안 됐을 때 → 이메일 인증 안내
  if (signupComplete) {
    return (
      <LandingLayout>
        <div style={{ maxWidth: '500px', margin: '80px auto', padding: '48px 32px', textAlign: 'center', background: '#fff', borderRadius: '12px', boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>✉</div>
          <h2 style={{ color: '#1F2937', margin: '0 0 12px', fontSize: '24px' }}>{t('landing:signupPage.checkYourEmail')}</h2>
          <p style={{ color: '#4B5563', fontSize: '15px', lineHeight: '1.6', margin: '0 0 24px' }}>
            {t('landing:signupPage.weveSentAVerificationLinkTo')}<br />
            <strong style={{ color: '#1F2937' }}>{verificationEmail}</strong>
          </p>
          <p style={{ color: '#6B7280', fontSize: '13px', lineHeight: '1.6', margin: '0 0 32px' }}>
            {t('landing:signupPage.pleaseClickTheLinkInTheEmailToVerifyYour')}<br />
            {t('landing:signupPage.theLinkExpiresIn24Hours')}
          </p>
          <button
            onClick={() => navigate('/pos')}
            style={{
              padding: '12px 32px', fontSize: '15px', fontWeight: 600,
              border: 'none', borderRadius: '8px', background: '#635BFF', color: '#fff', cursor: 'pointer'
            }}
          >
            {t('landing:signupPage.goToLogin')}
          </button>
          <p style={{ color: '#6B7280', fontSize: '12px', marginTop: '16px' }}>
            {t('landing:signupPage.didntReceiveTheEmailCheckYourSpamFolder')}
          </p>
        </div>
      </LandingLayout>
    );
  }

  // Block already-authenticated users from creating a duplicate account that would
  // silently override their session. Offer dashboard or explicit sign-out instead.
  if (user) {
    return (
      <LandingLayout>
        <SignupSeo />
        <ContentSection>
          <SignupCard style={{ textAlign: 'center', maxWidth: 520 }}>
            <h2 style={{ fontSize: 22, color: '#0A2540', margin: '8px 0 12px' }}>
              {t('landing:signupPage.alreadySignedIn')}
            </h2>
            <p style={{ color: '#525F7F', fontSize: 15, lineHeight: 1.6, marginBottom: 8 }}>
              {t('landing:signupPage.loggedInAs')} <strong>{user.name}</strong> ({user.role}).
            </p>
            <p style={{ color: '#4B5563', fontSize: 14, marginBottom: 24 }}>
              {t('landing:signupPage.signOutFirst')}
            </p>
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
              <NextButton type="button" onClick={goToMyDashboard}>
                {t('landing:signupPage.goToMyDashboard')}
              </NextButton>
              <button
                type="button"
                onClick={() => { logout(); }}
                style={{
                  padding: '12px 32px', border: '1px solid #C7CED6', borderRadius: 8,
                  background: '#FFF', color: '#0A2540', fontSize: 14, fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                {t('landing:signupPage.signOutAndCreate')}
              </button>
            </div>
          </SignupCard>
        </ContentSection>
      </LandingLayout>
    );
  }

  return (
    <LandingLayout>
      <SignupSeo />

      <HeroSection>
        <HeroTitle>{t('landing:signupPage.createYourAccount')}</HeroTitle>
        <HeroSubtitle>{t('landing:signupPage.startYour7dayFreeTrialToday')}</HeroSubtitle>
      </HeroSection>

      {refFromUrl && refCodeStatus !== 'invalid' && (
        <ReferralBanner>
          <span>
            <strong>{t('landing:signupPage.referredTitle')}</strong> {t('landing:signupPage.referredBody')}
            {referrerInitial && <> {t('landing:signupPage.referredBy')} <strong>{referrerInitial}</strong>.</>}
          </span>
          <span style={{ fontFamily: 'SFMono-Regular, Menlo, monospace', fontWeight: 700, letterSpacing: 0.5 }}>
            {refFromUrl}
          </span>
        </ReferralBanner>
      )}

      <ContentSection>
        <SignupCard>
          {/* Supplier invitation banner */}
          {invitationStatus === 'loading' && (
            <InvitationBanner variant="loading">
              {t('landing:signupPage.invitationVerifying')}
            </InvitationBanner>
          )}
          {invitationStatus === 'valid' && invitationPrefill && (
            <InvitationBanner variant="valid">
              <InvitationBannerTitle>{t('landing:signupPage.invitationBannerTitle')}</InvitationBannerTitle>
              <InvitationBannerBody>
                {t('landing:signupPage.invitationBannerBody')}{' '}
                <strong>{invitationPrefill.email}</strong>
              </InvitationBannerBody>
            </InvitationBanner>
          )}
          {invitationStatus === 'invalid' && (
            <InvitationBanner variant="invalid">
              <InvitationBannerTitle>{t('landing:signupPage.invitationInvalidTitle')}</InvitationBannerTitle>
              <InvitationBannerBody>{invitationError || t('landing:signupPage.invitationInvalidBody')}</InvitationBannerBody>
            </InvitationBanner>
          )}

          {/* Progress bar */}
          <ProgressBar>
            {[1, 2, 3].map(s => (
              <ProgressStep key={s} active={step >= s} current={step === s}>
                <ProgressDot active={step >= s} current={step === s}>{step > s ? '✓' : s}</ProgressDot>
                <ProgressLabel active={step >= s}>
                  {s === 1 ? t('landing:signupPage.stepType') : s === 2 ? t('landing:signupPage.stepAccount') : t('landing:signupPage.stepBusiness')}
                </ProgressLabel>
              </ProgressStep>
            ))}
            <ProgressLine>
              <ProgressFill style={{ width: `${((step - 1) / (LAST_STEP - 1)) * 100}%` }} />
            </ProgressLine>
          </ProgressBar>

          {/* Error */}
          {error && <ErrorMessage>{error}</ErrorMessage>}

          {/* Steps */}
          {step === 1 && renderStep1()}
          {step === 2 && renderStep2()}
          {step === 3 && renderStep3()}

          {/* Navigation */}
          <ButtonRow>
            {step > 1 && (
              <BackButton onClick={handleBack} disabled={isSubmitting}>{t('landing:signupPage.back')}</BackButton>
            )}
            <ButtonSpacer />
            <ButtonAndHint>
              {step < LAST_STEP ? (
                <NextButton onClick={handleNext} $dim={!isStepComplete()}>
                  {t('landing:signupPage.continue')}
                </NextButton>
              ) : (
                <SubmitButton onClick={handleSubmit} disabled={isSubmitting}>
                  {isSubmitting
                    ? t('landing:signupPage.creatingAccount')
                    : isFreePlan ? t('landing:signupPage.createFreeAccount') : t('landing:signupPage.startFreeTrialCta')}
                </SubmitButton>
              )}
              {(() => {
                const missing = getMissingFields();
                if (missing.length === 0) {
                  return step < LAST_STEP ? (
                    <HintRow $ready={true}>
                      <HintCheck />{t('landing:signupPage.readyToContinue')}
                    </HintRow>
                  ) : null;
                }
                return (
                  <HintRow $ready={false}>
                    <HintLead>{t('landing:signupPage.stillNeeded')}:</HintLead>
                    {missing.map(m => (
                      <HintChip key={m.name}>{m.label}</HintChip>
                    ))}
                  </HintRow>
                );
              })()}
            </ButtonAndHint>
          </ButtonRow>

          <LoginLink>
            {t('landing:signupPage.alreadyHaveAnAccount')}<Link to="/pos">{t('landing:signupPage.signIn')}</Link>
          </LoginLink>
        </SignupCard>
      </ContentSection>
    </LandingLayout>
  );
};

// ─── Styled Components ─────────────────────────────────────────

const HeroSection = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  min-height: 160px;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  color: white;
  text-align: center;

  @media (max-width: 768px) {
    padding: 32px 20px;
    min-height: 140px;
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

const ContentSection = styled.div`
  max-width: 720px;
  margin: 0 auto;
  padding: 40px 20px 60px;
`;

const ReferralBanner = styled.div`
  max-width: 720px;
  margin: 0 auto 16px;
  background: #635BFF;
  color: white;
  padding: 14px 20px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  box-shadow: 0 4px 12px rgba(99, 91, 255, 0.25);
  font-size: 14px;
  line-height: 1.5;

  strong {
    font-weight: 700;
  }

  @media (max-width: 600px) {
    margin: 0 16px 12px;
    flex-direction: column;
    align-items: flex-start;
    padding: 12px 16px;
    font-size: 13px;
  }
`;

const RefStatusHint = styled.span<{ $state: 'idle' | 'checking' | 'valid' | 'invalid' }>`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  margin-left: 8px;
  color: ${p => ({
    idle: 'transparent',
    checking: '#4B5563',
    valid: '#059669',
    invalid: '#DC2626'
  })[p.$state]};
`;

const RefDiscountNote = styled.div`
  font-size: 12px;
  color: #635BFF;
  font-weight: 500;
  margin-top: 4px;
`;

const RefHelpText = styled.div`
  font-size: 12px;
  color: #4B5563;
  margin-top: 4px;
`;

const SignupCard = styled.div`
  background: white;
  border-radius: 16px;
  padding: 40px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.06);
  border: 1px solid #C7CED6;

  @media (max-width: 768px) {
    padding: 24px;
  }
`;

// ─── Progress Bar ──────────────────────────────────────────────

const ProgressBar = styled.div`
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  margin-bottom: 36px;
  position: relative;
  padding: 0 20px;
`;

const ProgressStep = styled.div<{ active: boolean; current: boolean }>`
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  z-index: 1;
`;

const ProgressDot = styled.div<{ active: boolean; current: boolean }>`
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  transition: all 0.3s;
  background: ${({ active, current }) => current ? '#635BFF' : active ? '#635BFF' : '#C7CED6'};
  color: ${({ active }) => active ? 'white' : '#4B5563'};
`;

const ProgressLabel = styled.div<{ active: boolean }>`
  font-size: 12px;
  font-weight: 500;
  color: ${({ active }) => active ? '#0A2540' : '#4B5563'};
`;

const ProgressLine = styled.div`
  position: absolute;
  top: 18px;
  left: 50px;
  right: 50px;
  height: 3px;
  background: #C7CED6;
  z-index: 0;
`;

const ProgressFill = styled.div`
  height: 100%;
  background: #635BFF;
  transition: width 0.3s;
  border-radius: 2px;
`;

// ─── Step Content ──────────────────────────────────────────────

const StepContent = styled.div`
  margin-bottom: 32px;
`;

const StepTitle = styled.h2`
  font-size: 22px;
  font-weight: 700;
  color: #0A2540;
  margin: 0 0 4px;
`;

const StepDescription = styled.p`
  font-size: 14px;
  color: #4B5563;
  margin: 0 0 24px;
`;

// ─── Pulse animation for misclick guidance (declared early — used by RoleGrid/PlanGrid) ───

const pulseKeyframes = keyframes`
  0%   { box-shadow: 0 0 0 0 rgba(99, 91, 255, 0.45); }
  50%  { box-shadow: 0 0 0 8px rgba(99, 91, 255, 0.10); }
  100% { box-shadow: 0 0 0 0 rgba(99, 91, 255, 0); }
`;

const pulseStyle = css`
  &.signup-pulse {
    animation: ${pulseKeyframes} 1.1s ease-out 1;
    border-radius: 12px;
  }
`;

// ─── Step 1: Role Cards ────────────────────────────────────────

const RoleGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  padding: 4px;
  ${pulseStyle}

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
`;

const RoleCard = styled.div<{ selected: boolean }>`
  position: relative;
  padding: 24px;
  border-radius: 12px;
  border: 2px solid ${({ selected }) => selected ? '#635BFF' : '#C7CED6'};
  background: ${({ selected }) => selected ? '#F8F7FF' : 'white'};
  cursor: pointer;
  transition: all 0.2s;
  text-align: center;

  &:hover {
    border-color: ${({ selected }) => selected ? '#635BFF' : '#64748B'};
    transform: translateY(-2px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  }
`;

const RoleIcon = styled.div`
  margin-bottom: 12px;
  color: #635BFF;
  display: flex;
  justify-content: center;
`;

const RoleTitle = styled.div`
  font-size: 18px;
  font-weight: 700;
  color: #0A2540;
  margin-bottom: 6px;
`;

const RoleSubtitle = styled.div`
  font-size: 13px;
  color: #4B5563;
  line-height: 1.4;
`;

const SelectedCheck = styled.div`
  position: absolute;
  top: 12px;
  right: 12px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #635BFF;
  color: white;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
`;

// ─── Form Elements ─────────────────────────────────────────────

const FormGrid = styled.div`
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
`;

const FormGroup = styled.div<{ fullWidth?: boolean }>`
  grid-column: ${({ fullWidth }) => fullWidth ? '1 / -1' : 'auto'};
`;

// 필수 표시 — 공용 규칙과 같은 모양(UI_DESIGN_GUIDE §4.3-1). 이 화면은 로그인 전이라
// 공용 폼 부품을 쓰지 않지만, **표시 규칙은 한 가지**여야 해서 같은 방식(required 속성)으로 맞춘다.
const FormLabel = styled.label<{ required?: boolean }>`
  display: block;
  font-size: 13px;
  font-weight: 500;
  color: #4B5563;
  margin-bottom: 6px;

  ${props => props.required && `
    &::after {
      content: ' *';
      color: #EF4444;
      font-weight: 600;
    }
  `}
`;

const FormInput = styled.input<{ hasError?: boolean }>`
  width: 100%;
  padding: 10px 14px;
  border: 1px solid ${({ hasError }) => hasError ? '#DC2626' : '#C7CED6'};
  border-radius: 8px;
  font-size: 14px;
  color: #0A2540;
  transition: all 0.2s;
  background: white;
  box-sizing: border-box;

  &:focus {
    outline: none;
    border-color: ${({ hasError }) => hasError ? '#DC2626' : '#635BFF'};
    box-shadow: 0 0 0 3px ${({ hasError }) => hasError ? 'rgba(220, 38, 38, 0.1)' : 'rgba(99, 91, 255, 0.1)'};
  }

  &::placeholder {
    color: #6B7280;
  }
`;

const PasswordWrapper = styled.div`
  position: relative;
`;

const PasswordToggle = styled.button`
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  color: #4B5563;
  font-size: 13px;
  cursor: pointer;
  padding: 4px 8px;

  &:hover {
    color: #635BFF;
  }
`;

const FieldError = styled.div`
  font-size: 12px;
  color: #DC2626;
  margin-top: 4px;
`;

// ─── Required indicator (red asterisk) ────────────────────────

const RequiredStar = styled.span`
  color: #DC2626;
  margin-left: 2px;
  font-weight: 700;
`;

// ─── Password strength + checklist ────────────────────────────

const PwMeterWrap = styled.div`
  margin-top: 8px;
`;

const PwMeterBars = styled.div`
  display: flex;
  gap: 4px;
  margin-bottom: 6px;
`;

const PwMeterBar = styled.div<{ $filled: boolean; $score: number }>`
  flex: 1;
  height: 4px;
  border-radius: 2px;
  background: ${({ $filled, $score }) => {
    if (!$filled) return '#C7CED6';
    if ($score <= 1) return '#DC2626';
    if ($score === 2) return '#F59E0B';
    if ($score === 3) return '#10B981';
    return '#059669';
  }};
  transition: background 0.2s;
`;

const PwReqList = styled.ul`
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px 12px;
`;

const PwReqItem = styled.li<{ $met: boolean }>`
  font-size: 11.5px;
  color: ${({ $met }) => ($met ? '#059669' : '#6B7280')};
  display: flex;
  align-items: center;
  gap: 4px;
  &::before {
    content: ${({ $met }) => ($met ? '"✓"' : '"○"')};
    font-weight: 700;
    font-size: 11px;
  }
`;

// ─── Confirm password match indicator ─────────────────────────

const MatchIndicator = styled.div<{ $match: boolean }>`
  font-size: 12px;
  margin-top: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  color: ${({ $match }) => ($match ? '#059669' : '#DC2626')};
  &::before {
    content: ${({ $match }) => ($match ? '"✓"' : '"✗"')};
    font-weight: 700;
  }
`;

// ─── Missing fields hint (button row) ─────────────────────────

const HintRow = styled.div<{ $ready: boolean }>`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: ${({ $ready }) => ($ready ? '#059669' : '#4B5563')};
  flex-wrap: wrap;
  line-height: 1.5;
`;

const HintLead = styled.span`
  font-weight: 600;
`;

const HintChip = styled.span`
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  background: #FEF3C7;
  color: #92400E;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
`;

const HintCheck = styled.span`
  font-weight: 700;
  &::before { content: "✓"; }
`;

// ─── Plan section hint arrow ──────────────────────────────────

const PlanHint = styled.div`
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: #4B5563;
  margin: 6px 0 12px;
  &::after {
    content: "↓";
    font-weight: 700;
    color: #635BFF;
  }
`;

// ─── Info Notice ───────────────────────────────────────────────

const InfoNotice = styled.div`
  padding: 14px 18px;
  background: #F0F4FF;
  border: 1px solid #C7D2FE;
  border-radius: 8px;
  font-size: 13px;
  color: #4338CA;
  line-height: 1.5;
  margin: 16px 0;
`;

// ─── Step 3: Plan Selection ────────────────────────────────────

const PlanSectionTitle = styled.h3`
  font-size: 16px;
  font-weight: 600;
  color: #0A2540;
  margin: 24px 0 4px;
`;

const PlanTrialHint = styled.p`
  font-size: 13px;
  color: #4B5563;
  margin: 0 0 16px;
`;

const PlanControlsRow = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
`;

const CurrencySelect = styled.select`
  padding: 8px 12px;
  font-size: 13px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: white;
  cursor: pointer;
  color: #0A2540;

  &:focus {
    outline: none;
    border-color: #635BFF;
  }
`;

const BillingToggle = styled.div`
  display: flex;
  gap: 0;
  background: #F1F4F8;
  border-radius: 8px;
  padding: 3px;
  width: fit-content;
`;

const BillingOption = styled.button<{ active: boolean }>`
  padding: 8px 20px;
  border: none;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  gap: 6px;
  background: ${({ active }) => active ? 'white' : 'transparent'};
  color: ${({ active }) => active ? '#0A2540' : '#4B5563'};
  box-shadow: ${({ active }) => active ? '0 1px 3px rgba(0,0,0,0.1)' : 'none'};
`;

const SaveBadge = styled.span`
  display: inline-block;
  font-size: 11px;
  background: #ECFDF5;
  color: #059669;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 600;
  margin-bottom: 6px;
`;

const PlanGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  padding: 4px;
  ${pulseStyle}
`;

const PlanCard = styled.div<{ selected: boolean }>`
  padding: 20px;
  border-radius: 12px;
  border: 2px solid ${({ selected }) => selected ? '#635BFF' : '#C7CED6'};
  background: ${({ selected }) => selected ? '#F8F7FF' : 'white'};
  cursor: pointer;
  transition: all 0.2s;
  text-align: center;

  &:hover {
    border-color: ${({ selected }) => selected ? '#635BFF' : '#64748B'};
  }
`;

const PlanName = styled.div`
  font-size: 16px;
  font-weight: 700;
  color: #0A2540;
  margin-bottom: 8px;
`;

const PlanPriceDisplay = styled.div`
  font-size: 24px;
  font-weight: 700;
  color: #635BFF;
  margin-bottom: 4px;
`;

const PlanPeriod = styled.span`
  font-size: 13px;
  font-weight: 400;
  color: #4B5563;
`;

const AnnualHint = styled.div`
  font-size: 11px;
  color: #059669;
  font-weight: 500;
  margin-bottom: 8px;
`;

const PlanFeatures = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
`;

const PlanFeature = styled.div`
  font-size: 12px;
  color: #4B5563;
`;

const PlanSelected = styled.div`
  margin-top: 10px;
  font-size: 12px;
  font-weight: 600;
  color: #635BFF;
`;

// ─── Account type line · trial summary ─────────────────────────

const AccountTypeLine = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: -8px 0 20px;
  font-size: 14px;
  color: #4B5563;

  a { color: #635BFF; font-weight: 600; }
`;

const TrialBadge = styled.div`
  margin-top: 20px;
  padding: 14px 20px;
  background: linear-gradient(135deg, #667eea15 0%, #764ba215 100%);
  border: 1px solid #C7D2FE;
  border-radius: 10px;
  text-align: center;
  font-size: 14px;
  font-weight: 600;
  color: #4338CA;
`;

// ─── Buttons & Error ───────────────────────────────────────────

const ErrorMessage = styled.div`
  padding: 12px 16px;
  background: #FEF2F2;
  border: 1px solid #FCA5A5;
  border-radius: 8px;
  color: #DC2626;
  font-size: 14px;
  margin-bottom: 20px;
`;

const InvitationBanner = styled.div<{ variant: 'loading' | 'valid' | 'invalid' }>`
  padding: 14px 18px;
  border-radius: 10px;
  font-size: 14px;
  margin-bottom: 20px;
  line-height: 1.5;
  background: ${({ variant }) =>
    variant === 'valid' ? 'linear-gradient(135deg, #ECFDF5 0%, #D1FAE5 100%)' :
    variant === 'invalid' ? '#FEF2F2' :
    '#F1F4F8'};
  border: 1px solid ${({ variant }) =>
    variant === 'valid' ? '#A7F3D0' :
    variant === 'invalid' ? '#FCA5A5' :
    '#C7CED6'};
  color: ${({ variant }) =>
    variant === 'valid' ? '#065F46' :
    variant === 'invalid' ? '#991B1B' :
    '#1F2937'};
`;

const InvitationBannerTitle = styled.div`
  font-weight: 700;
  font-size: 14px;
  margin-bottom: 4px;
`;

const InvitationBannerBody = styled.div`
  font-size: 13px;
`;

const ButtonRow = styled.div`
  display: flex;
  align-items: center;
  gap: 12px;
  /* 폰: 가입·계속 단추를 위에 한 줄 폭으로, 뒤로는 아래로(말레이어 문구가 나란히는 안 들어감) */
  @media (max-width: 640px) {
    flex-direction: column-reverse;
    align-items: stretch;
  }
`;

const ButtonAndHint = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  flex: 0 0 auto;
  @media (max-width: 640px) {
    flex: 1;
    align-items: stretch;
    > button { width: 100%; }
  }
`;

const ButtonSpacer = styled.div`
  flex: 1;
  @media (max-width: 640px) { display: none; }
`;

const BackButton = styled.button`
  padding: 12px 24px;
  border: 1px solid #C7CED6;
  border-radius: 8px;
  background: white;
  color: #4B5563;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.2s;

  &:hover:not(:disabled) {
    background: #F1F4F8;
    border-color: #64748B;
  }
  &:disabled { opacity: 0.5; cursor: not-allowed; }
`;

const NextButton = styled.button<{ $dim?: boolean }>`
  padding: 12px 32px;
  border: none;
  border-radius: 8px;
  background: ${({ $dim }) => ($dim ? '#A29DF7' : '#635BFF')};
  color: white;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    background: ${({ $dim }) => ($dim ? '#8E88EE' : '#5A51E6')};
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(99, 91, 255, 0.3);
  }
`;

const SubmitButton = styled.button`
  padding: 14px 32px;
  @media (max-width: 640px) { padding: 14px 12px; }
  border: none;
  border-radius: 8px;
  background: #635BFF;
  color: white;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;

  &:hover:not(:disabled) {
    background: #5A51E6;
    transform: translateY(-1px);
    box-shadow: 0 4px 12px rgba(99, 91, 255, 0.3);
  }
  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
    transform: none;
  }
`;

const LoginLink = styled.div`
  text-align: center;
  margin-top: 20px;
  font-size: 14px;
  color: #4B5563;

  a {
    color: #635BFF;
    text-decoration: none;
    font-weight: 500;
    &:hover { text-decoration: underline; }
  }
`;

export default SignupPage;
