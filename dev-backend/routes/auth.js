const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const authService = require('../services/authService');
const { successResponse, errorResponse } = require('../middleware/errorHandler');
const { validateLogin, validateRegister } = require('../middleware/validation');

// Per-route rate limits — global apiLimiter (1000/15min) is too loose for
// signup/forgot-password (spam vector). Tight per-IP windows here.
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1h
  max: 10,
  message: { success: false, message: 'Too many signup attempts. Try again later.' },
  standardHeaders: true,
  legacyHeaders: false
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15min
  max: 5,
  message: { success: false, code: 'TOO_MANY_REQUESTS', message: 'Too many reset emails requested from this network. Please wait 15 minutes, then use the most recent email.' },
  standardHeaders: true,
  legacyHeaders: false
});
// 새 비밀번호 저장은 따로 센다 — 예전엔 찾기 메일 요청과 한 통에 묶여, 메일을 몇 번 다시 받은 사람이
//   링크를 눌러 저장할 때 «너무 많음» 으로 막혔다(2026-11-02).
const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { success: false, code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Please wait 15 minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false
});

// 로그인 (validateLogin 미들웨어로 입력 검증)
router.post('/login', validateLogin, async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const result = await authService.login(email, password);
    successResponse(res, result, 'Login successful');
  } catch (error) {
    if (error.code === 'ACCOUNT_SUSPENDED') {
      return errorResponse(res, error.message, 403, 'ACCOUNT_SUSPENDED');
    }
    if (error.code === 'ACCOUNT_DEACTIVATED') {
      return errorResponse(res, error.message, 403, 'ACCOUNT_DEACTIVATED');
    }
    if (error.code === 'EMAIL_NOT_VERIFIED') {
      return res.status(403).json({
        success: false,
        error: { message: error.message, code: 'EMAIL_NOT_VERIFIED', email: error.email }
      });
    }
    if (error.message === 'Invalid email/username or password') {
      return errorResponse(res, error.message, 401, 'INVALID_CREDENTIALS');
    }
    next(error);
  }
});

// Quick demo / test login (no password — server resolves email by whitelist key).
// Used by LoginPage quick-login cards so passwords stay out of the bundle.
const demoLoginLimiter = rateLimit({
  windowMs: 60 * 1000, max: 30,
  message: { success: false, message: 'Too many demo-login attempts.' },
  standardHeaders: true, legacyHeaders: false
});

router.post('/demo-login', demoLoginLimiter, async (req, res, next) => {
  try {
    const { key } = req.body || {};
    if (typeof key !== 'string' || !key) {
      return errorResponse(res, 'key is required', 400, 'VALIDATION_ERROR');
    }
    const result = await authService.loginAsDemo(key);
    successResponse(res, result, 'Login successful');
  } catch (error) {
    if (error.code === 'INVALID_DEMO_KEY') {
      return errorResponse(res, error.message, 400, 'INVALID_DEMO_KEY');
    }
    if (error.code === 'DEMO_ACCOUNT_MISSING') {
      return errorResponse(res, error.message, 404, 'DEMO_ACCOUNT_MISSING');
    }
    if (error.code === 'NOT_DEMO_RESTAURANT') {
      // 실매장 소속 계정이 공개 카드로 들어오려 한 경우 — fail-closed.
      return errorResponse(res, error.message, 403, 'NOT_DEMO_RESTAURANT');
    }
    if (error.code === 'NOT_DEMO_ACCOUNT') {
      return errorResponse(res, error.message, 403, 'NOT_DEMO_ACCOUNT');
    }
    next(error);
  }
});

// ── 개발 전용: 상황판 «시험 계정으로 열기» (2026-10-11 · 규격 ~/dev-server/kit/DEV-LOGIN.md, Fable 검토 완료) ──
// 보고 링크 끝 [as=<역할키> store=<번호>] → 상황판이 90초·1회용 서명 코드를 만들어 /dev-login 화면으로 보낸다 → 여기서 검증.
// 등록 조건: NODE_ENV=development + DEV_LOGIN_SECRET(32자 이상). 운영은 라우트 자체가 없다(404).
// 역할키 → 시험 계정 이메일(코드 안 고정 맵, 코드에서 이메일을 받지 않는다). 표 = CLAUDE.md «🧪 시험 역할».
// 계정 확인·실매장 차단·토큰 발급은 데모 빠른 로그인과 같은 함수(loginAsTestAccount) = 보통 로그인과 같은 토큰.
const { DEV_LOGIN_ROLE_TO_EMAIL, DEV_LOGIN_SCOPE_KEYS } = require('../utils/devLoginAccounts');
// 범위 store=<번호>: 매장 고르기는 주소(next)에 들어 있어 서버 쪽 «전환» 은 없다 — 그 계정이 닿는 데모 매장인지 확인만 한다.
const { devLoginEnabled, verifyDevLoginCode } = require('../utils/devLoginVerify');
if (devLoginEnabled()) {
  // 데모 빠른 로그인(공개 카드)과 횟수 칸을 나눈다 — 검사·상황판 클릭이 공개 카드 몫을 잡아먹지 않게.
  const devLoginLimiter = rateLimit({
    windowMs: 60 * 1000, max: 60,
    message: { success: false, error: 'too_many' },
    standardHeaders: true, legacyHeaders: false
  });
  router.post('/dev-login', devLoginLimiter, async (req, res) => {
    const v = verifyDevLoginCode(req.body && req.body.code);
    if (!v.ok) return res.status(v.status).json({ success: false, error: v.error });
    const email = DEV_LOGIN_ROLE_TO_EMAIL[v.as];
    if (!email) return res.status(400).json({ success: false, error: 'unknown_role' });
    const scopeKeys = Object.keys(v.scope);
    if (scopeKeys.some((k) => !DEV_LOGIN_SCOPE_KEYS.includes(k)) || (v.scope.store && !/^\d{1,9}$/.test(v.scope.store))) {
      return res.status(403).json({ success: false, error: 'scope_not_allowed' });
    }
    let result;
    try {
      result = await authService.loginAsTestAccount(email, `dev-login:${v.as}`);
    } catch (error) {
      console.warn(`[dev-login] as=${v.as} 거부: ${error.code || error.message}`);
      return res.status(403).json({ success: false, error: 'not_test_account' });
    }
    if (v.scope.store) {
      const { sequelize } = require('../db');
      const { findReachableRestaurants } = require('../utils/demoReachableRestaurants');
      const reach = await findReachableRestaurants(sequelize, {
        id: result.user.id,
        restaurant_id: result.user.restaurant_id,
        brand_id: result.user.brand_id,
        foodcourt_id: result.user.foodcourt_id
      });
      const hit = reach.find((r) => String(r.id) === v.scope.store);
      if (!hit || !hit.is_demo) return res.status(403).json({ success: false, error: 'scope_not_allowed' });
    }
    return successResponse(res, { ...result, dev_login: { as: v.as, scope: v.scope, next: v.next } }, 'Login successful');
  });
}

// ⛔ 옛 회원가입 — 막음 (2026-09-24 보안). 로그인 없이 요청 본문의 role 을 그대로 저장해
//   누구나 System Admin 계정을 만들 수 있었다(개발 재현: 익명 가입 201 → 로그인 → SA 전용 API 200).
//   화면은 이 경로를 쓰지 않는다 — 가입은 /signup(역할 화이트리스트·이메일 인증·MX 검사).
//   계정을 만들지 않고 410 만 돌려준다. 되살리지 말 것.
router.post('/register', (req, res) => {
  res.status(410).json({ success: false, message: 'This endpoint has been removed. Use /api/auth/signup.' });
});

// 어디서 온 가입인지 한 줄 — 가입이 끝난 뒤에만 부르고, 실패해도 가입은 성공이다(설계 fable-design-20261228 §5)
async function recordSignupSource(subjectType, email, req) {
  try {
    const User = require('../models/User');
    const user = await User.findOne({ where: { email }, attributes: ['id', 'role'] });
    if (user) await require('../services/acquisition').record(subjectType, user.id, { src: req.body.src, req, role: user.role });
  } catch (e) {
    console.warn('[signup-source]', e.message);
  }
}

// Self-signup (public endpoint)
router.post('/signup', signupLimiter, async (req, res, next) => {
  try {
    const { role, full_name, email, username, password, phone,
            restaurant_name, restaurant_address, restaurant_phone, restaurant_email,
            brand_name,
            foodcourt_name, foodcourt_address,
            company_name,
            supplier_name, invitation_token,
            plan_id, billing_cycle, currency,
            referral_code } = req.body;

    // Validate required fields
    if (!role || !full_name || !email || !username || !password || !plan_id) {
      return errorResponse(res, 'All required fields must be provided', 400, 'VALIDATION_ERROR');
    }

    // Validate allowed roles for self-signup
    const allowedRoles = ['Restaurant Admin', 'Brand General', 'Foodcourt General', 'Restaurant Owner', 'Supplier Admin'];
    if (!allowedRoles.includes(role)) {
      return errorResponse(res, 'Invalid account type', 400, 'VALIDATION_ERROR');
    }

    // Role-specific field validation
    if (role === 'Restaurant Admin' && !restaurant_name) {
      return errorResponse(res, 'Restaurant name is required', 400, 'VALIDATION_ERROR');
    }
    if (role === 'Brand General' && !brand_name) {
      return errorResponse(res, 'Brand name is required', 400, 'VALIDATION_ERROR');
    }
    if (role === 'Foodcourt General' && !foodcourt_name) {
      return errorResponse(res, 'Food court name is required', 400, 'VALIDATION_ERROR');
    }
    if (role === 'Supplier Admin' && !supplier_name) {
      return errorResponse(res, 'Supplier name is required', 400, 'VALIDATION_ERROR');
    }

    // Password strength validation
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!passwordRegex.test(password)) {
      return errorResponse(res, 'Password must be at least 8 characters with uppercase, lowercase, and number', 400, 'VALIDATION_ERROR');
    }

    // Username format validation
    const usernameRegex = /^[a-zA-Z0-9_]{3,30}$/;
    if (!usernameRegex.test(username)) {
      return errorResponse(res, 'Username must be 3-30 characters (letters, numbers, underscore only)', 400, 'VALIDATION_ERROR');
    }

    const result = await authService.signup({
      role, full_name, email, username, password, phone,
      restaurant_name, restaurant_address, restaurant_phone, restaurant_email,
      brand_name,
      foodcourt_name, foodcourt_address,
      company_name,
      supplier_name, invitation_token,
      plan_id, billing_cycle, currency,
      referral_code
    });

    await recordSignupSource('user', email, req);
    successResponse(res, result, 'Account created successfully', 201);
  } catch (error) {
    if (error.message.includes('already registered') || error.message.includes('already taken')) {
      return errorResponse(res, error.message, 409, 'DUPLICATE_ERROR');
    }
    if (error.message.includes('not available') || error.message.includes('Invalid account type')) {
      return errorResponse(res, error.message, 400, 'VALIDATION_ERROR');
    }
    if (error.message.includes('does not have a mail server') || error.message.includes('Invalid email format')) {
      return errorResponse(res, error.message, 400, 'INVALID_EMAIL_DOMAIN');
    }
    next(error);
  }
});

// Self-signup for Referral Partner (no plan, no entity, no trial)
router.post('/referral-signup', signupLimiter, async (req, res, next) => {
  try {
    const { full_name, email, username, password, phone, referral_code } = req.body;

    if (!full_name || !email || !username || !password) {
      return errorResponse(res, 'Full name, email, username and password are required', 400, 'VALIDATION_ERROR');
    }

    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!passwordRegex.test(password)) {
      return errorResponse(res, 'Password must be at least 8 characters with uppercase, lowercase, and number', 400, 'VALIDATION_ERROR');
    }

    const usernameRegex = /^[a-zA-Z0-9_]{3,30}$/;
    if (!usernameRegex.test(username)) {
      return errorResponse(res, 'Username must be 3-30 characters (letters, numbers, underscore only)', 400, 'VALIDATION_ERROR');
    }

    const result = await authService.signupReferralPartner({
      full_name, email, username, password, phone, referral_code
    });

    await recordSignupSource('referral_partner', email, req);
    successResponse(res, result, 'Referral Partner account created successfully', 201);
  } catch (error) {
    if (error.message.includes('already registered') || error.message.includes('already taken')) {
      return errorResponse(res, error.message, 409, 'DUPLICATE_ERROR');
    }
    if (error.message.includes('does not have a mail server') || error.message.includes('Invalid email format')) {
      return errorResponse(res, error.message, 400, 'INVALID_EMAIL_DOMAIN');
    }
    next(error);
  }
});

// Public: validate invitation token + return prefill data (Sprint 1 — Supplier Admin signup A flow)
router.get('/invitation/:token', async (req, res) => {
  try {
    const SupplierInvitation = require('../models/SupplierInvitation');
    const PlanTemplate = require('../models/PlanTemplate');
    const invitation = await SupplierInvitation.findOne({
      where: { token: req.params.token },
      include: [{ model: PlanTemplate, as: 'plan', attributes: ['id', 'name', 'display_name'] }]
    });
    if (!invitation) {
      return errorResponse(res, 'Invalid invitation', 404, 'INVITATION_NOT_FOUND');
    }
    if (invitation.status === 'used') {
      return errorResponse(res, 'Invitation already used', 400, 'INVITATION_USED');
    }
    if (invitation.status === 'revoked') {
      return errorResponse(res, 'Invitation revoked', 400, 'INVITATION_REVOKED');
    }
    if (invitation.expires_at < new Date()) {
      return errorResponse(res, 'Invitation expired', 400, 'INVITATION_EXPIRED');
    }
    successResponse(res, {
      email: invitation.email,
      supplier_name: invitation.supplier_name,
      plan: invitation.plan,
      expires_at: invitation.expires_at
    });
  } catch (e) {
    console.error('GET /auth/invitation/:token:', e);
    errorResponse(res, e.message, 500);
  }
});

// 현재 사용자 정보 조회 (JWT 토큰 확인)
router.get('/me', async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
      return errorResponse(res, 'No token provided', 401, 'NOT_AUTHENTICATED');
    }

    const jwt = require('jsonwebtoken');
    const User = require('../models/User');

    if (!process.env.JWT_SECRET) {
      return errorResponse(res, 'Server configuration error', 500, 'CONFIG_ERROR');
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findByPk(decoded.userId);

    if (!user) {
      return errorResponse(res, 'User not found', 401, 'USER_NOT_FOUND');
    }
    // 비활성·퇴사 계정의 살아 있던 세션 — middleware/auth.js authenticateToken 과 같은 규칙(2026-12-20 staff-remove §2-2)
    if (user.is_active === false || user.is_active === 0) {
      return errorResponse(res, 'Account is deactivated', 401, 'ACCOUNT_DEACTIVATED');
    }

    // permissions 파싱 (JSON string → array)
    let permissions = [];
    if (user.permissions) {
      try {
        permissions = typeof user.permissions === 'string'
          ? JSON.parse(user.permissions)
          : user.permissions;
      } catch (e) {
        permissions = [];
      }
    }

    // 컨텍스트 투영 — middleware/auth.js 의 공유 헬퍼와 **같은 규칙**(중복 구현 금지, 설계 §4.3).
    // ctx claim 이 없으면 아래 effective 는 원값 그대로라 기존 응답과 바이트 동일하다.
    let effective = {
      id: user.id,
      role: user.role,
      restaurant_id: user.restaurant_id,
      brand_id: user.brand_id,
      foodcourt_id: user.foodcourt_id,
      branch_id: user.branch_id,
      manager_id: user.manager_id,
      permissions
    };
    if (decoded.ctx) {
      const { projectContext, markContextFallback } = require('../middleware/auth');
      const projection = await projectContext(effective, decoded.ctx);
      // 회수된 모자의 PIN 세션은 본래 계정으로 내려가지 않는다(middleware/auth 와 같은 규칙 · 2026-11-13 Fable 판정)
      if (projection.fallback && decoded.amr === 'pin') {
        return errorResponse(res, 'Session expired', 401, 'PIN_CONTEXT_REVOKED');
      }
      effective = projection.user;
      if (projection.fallback) markContextFallback(res);
    }

    // Resolve supplier_company_id for supplier roles (Admin via owner_id reverse FK)
    let supplierCompanyId = user.supplier_company_id || null;
    if (!supplierCompanyId && effective.role === 'Supplier Admin') {
      const SupplierCompany = require('../models/SupplierCompany');
      const sc = await SupplierCompany.findOne({ where: { owner_id: user.id }, attributes: ['id'] });
      if (sc) supplierCompanyId = sc.id;
    }

    // Resolve restaurant.status for RA/Staff so the frontend can pin suspended
    // accounts to the invoice page (rather than blocking login outright).
    // Demo / test restaurants are reported but flagged so the frontend can
    // exclude them from the invoice-page pin.
    let restaurantStatus = null;
    let restaurantName = null;
    let restaurantIsDemo = false;
    let restaurantIsTest = false;
    if (effective.restaurant_id) {
      const Restaurant = require('../models/Restaurant');
      const r = await Restaurant.findByPk(effective.restaurant_id, {
        attributes: ['status', 'name', 'is_demo', 'is_test']
      });
      if (r) {
        restaurantStatus = r.status;
        restaurantName = r.name;
        restaurantIsDemo = !!r.is_demo;
        restaurantIsTest = !!r.is_test;
      }
    }

    const userData = {
      id: user.id,
      email: user.email,
      username: user.username,
      role: effective.role,
      restaurant_id: effective.restaurant_id,
      manager_id: effective.manager_id,
      brand_id: effective.brand_id,
      foodcourt_id: effective.foodcourt_id,
      supplier_company_id: supplierCompanyId,
      subscription_status: user.subscription_status || null,
      plan_type: user.plan_type || null,
      plan_amount: user.plan_amount || null,
      billing_cycle: user.billing_cycle || null,
      subscription_start: user.subscription_start || null,
      subscription_end: user.subscription_end || null,
      restaurantStatus,
      restaurantName,
      restaurantIsDemo,
      restaurantIsTest,
      is_demo: !!user.is_demo,
      is_test: !!user.is_test,
      email_verified: !!user.email_verified,   // 프론트 미인증 안내 배너용
      preferred_language: user.preferred_language || 'en',
      permissions: effective.permissions
    };

    successResponse(res, userData, 'User information retrieved');
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return errorResponse(res, 'Invalid or expired token', 401, 'INVALID_TOKEN');
    }
    next(error);
  }
});

// Forgot password - send reset email
router.post('/forgot-password', forgotPasswordLimiter, async (req, res, next) => {
  try {
    const { email } = req.body;
    if (!email) {
      return errorResponse(res, 'Email is required', 400, 'VALIDATION_ERROR');
    }

    const crypto = require('crypto');
    const bcrypt = require('bcrypt');
    const User = require('../models/User');
    const { sendPlatformEmail } = require('../utils/emailService');
    const { passwordResetEmail } = require('../utils/emailTemplates');

    // 메일 또는 아이디 — 로그인은 둘 다 받는데 찾기는 메일만 받아, 아이디를 넣으면 조용히 아무것도 안 갔다(2026-11-02).
    //   메일은 항상 계정에 등록된 주소로만 간다. 응답은 어느 경우든 같은 문구(계정 존재를 드러내지 않음).
    const ident = String(email).toLowerCase().trim();
    const { Op: OpF } = require('sequelize');
    const user = await User.findOne({
      where: { [OpF.or]: [{ email: ident }, { username: ident }] }
    });

    // Always return success (don't reveal if email exists)
    if (!user) {
      return successResponse(res, null, 'If an account with that email exists, a password reset link has been sent.');
    }

    // Don't allow reset for demo accounts
    if (user.is_demo || !user.email) {
      return successResponse(res, null, 'If an account with that email exists, a password reset link has been sent.');
    }

    // Generate token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = await bcrypt.hash(rawToken, 10);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await user.update({
      reset_token: hashedToken,
      reset_token_expires: expiresAt
    });

    // Build reset URL
    // 운영 .env 에 FRONTEND_URL 이 없다 — 예전엔 개발 주소로 떨어져 운영 리셋 링크가 개발서버로 갔다(2026-11-01 aidan).
    const baseUrl = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? 'https://purplehere.com' : 'https://dev.purplehere.com');
    const resetUrl = `${baseUrl}/reset-password?token=${rawToken}&email=${encodeURIComponent(user.email)}`;

    const emailData = passwordResetEmail({
      fullName: user.full_name,
      resetUrl,
      expiresInMinutes: 60
    });

    // Send email (non-blocking)
    sendPlatformEmail({
      to: user.email,
      subject: emailData.subject,
      html: emailData.html,
      text: emailData.text,
      // 본인 주소로만 가는 메일(인증메일과 같은 부류) — 미인증 새 계정도 비번을 되찾을 수 있어야 한다.
      // 없으면 email_verified=false 라서 조용히 버려졌다(2026-09-24 재현).
      allowUnverified: true,
      // 본인이 방금 주소를 쳐서 요청한 메일 — 시험 표시(is_test) 계정이어도 보낸다(emailService.screenRecipients 주석).
      selfRequested: true
    }).catch(err => {
      console.error('[ForgotPassword] Email send failed:', err.message);
    });

    successResponse(res, null, 'If an account with that email exists, a password reset link has been sent.');
  } catch (error) {
    next(error);
  }
});

// Reset password with token
router.post('/reset-password', resetPasswordLimiter, async (req, res, next) => {
  try {
    const { email, token, password } = req.body;
    if (!email || !token || !password) {
      return errorResponse(res, 'All fields are required', 400, 'VALIDATION_ERROR');
    }

    // Password strength
    const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/;
    if (!passwordRegex.test(password)) {
      return errorResponse(res, 'Password must be at least 8 characters with uppercase, lowercase, and number', 400, 'VALIDATION_ERROR');
    }

    const bcrypt = require('bcrypt');
    const { Op } = require('sequelize');
    const User = require('../models/User');

    // 실패는 이유를 알려 준다(2026-11-02 Irene «비번 잘못 넣거나 그러면 무조건 실패이유를 안내해야지»):
    //   이미 썼거나 없음 / 1시간 지남 / 더 새 메일로 바뀜. (계정이 없을 때와 이미 쓴 링크는 같은 문구)
    void Op;
    const user = await User.findOne({ where: { email: String(email).toLowerCase().trim() } });

    if (!user || !user.reset_token) {
      return errorResponse(res, 'This reset link has already been used or is no longer valid. Please request a new link.', 400, 'RESET_LINK_USED');
    }

    // Verify token against hash
    const isValid = await bcrypt.compare(String(token), user.reset_token);
    if (!isValid) {
      return errorResponse(res, 'This reset link was replaced by a newer one. Open the most recent password reset email, or request a new link.', 400, 'RESET_LINK_REPLACED');
    }
    if (!user.reset_token_expires || new Date(user.reset_token_expires).getTime() <= Date.now()) {
      return errorResponse(res, 'This reset link has expired (links work for 1 hour). Please request a new link.', 400, 'RESET_LINK_EXPIRED');
    }

    // Update password and clear token
    const hashedPassword = await bcrypt.hash(password, 10);
    await user.update({
      password: hashedPassword,
      reset_token: null,
      reset_token_expires: null
    });

    successResponse(res, null, 'Password has been reset successfully. You can now log in.');
  } catch (error) {
    next(error);
  }
});

// 로그아웃
router.post('/logout', async (req, res, next) => {
  try {
    // 세션이 없는 경우에도 정상 처리
    if (!req.session) {
      res.clearCookie('connect.sid');
      return successResponse(res, null, 'Logout successful');
    }

    req.session.destroy((err) => {
      if (err) {
        console.error('Session destroy error:', err);
        // 에러가 발생해도 쿠키는 삭제하고 성공 응답
        res.clearCookie('connect.sid');
        return successResponse(res, null, 'Logout successful');
      }
      res.clearCookie('connect.sid');
      successResponse(res, null, 'Logout successful');
    });
  } catch (error) {
    // 예외 발생 시에도 쿠키 삭제 후 성공 응답
    res.clearCookie('connect.sid');
    successResponse(res, null, 'Logout successful');
  }
});

// ============================================
// Email Verification
// ============================================

const { verifyMxRecord, generateVerificationToken, verifyToken, getVerificationUrl } = require('../utils/emailValidator');
const { emailVerificationEmail } = require('../utils/notificationTemplates');
const { sendPlatformEmail } = require('../utils/emailService');
const User = require('../models/User');

/**
 * 이메일 인증 링크 클릭 시
 * GET /api/auth/verify-email?token=...&email=...
 */
router.get('/verify-email', async (req, res) => {
  try {
    const { token, email } = req.query;
    if (!token || !email) {
      return errorResponse(res, 'Token and email are required', 400);
    }

    const user = await User.findOne({ where: { email: decodeURIComponent(email) } });
    if (!user) {
      return errorResponse(res, 'User not found', 404);
    }

    if (user.email_verified) {
      return successResponse(res, { already_verified: true }, 'Email already verified');
    }

    if (!user.email_verification_token || !user.email_verification_expires) {
      return errorResponse(res, 'No verification token found. Please request a new one.', 400);
    }

    if (new Date() > new Date(user.email_verification_expires)) {
      return errorResponse(res, 'Verification link has expired. Please request a new one.', 400);
    }

    const isValid = await verifyToken(decodeURIComponent(token), user.email_verification_token);
    if (!isValid) {
      return errorResponse(res, 'Invalid verification token', 400);
    }

    await user.update({
      email_verified: true,
      email_verification_token: null,
      email_verification_expires: null
    });

    successResponse(res, { verified: true }, 'Email verified successfully');
  } catch (error) {
    console.error('[AUTH] Email verification error:', error.message);
    errorResponse(res, 'Verification failed', 500);
  }
});

/**
 * 인증 이메일 재발송
 * POST /api/auth/resend-verification
 */
router.post('/resend-verification', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return errorResponse(res, 'Email is required', 400);
    }

    const user = await User.findOne({ where: { email } });
    if (!user) {
      // 보안: 유저 존재 여부 노출하지 않음
      return successResponse(res, null, 'If an account exists with this email, a verification link has been sent.');
    }

    if (user.email_verified) {
      return successResponse(res, { already_verified: true }, 'Email is already verified');
    }

    // 쿨다운: 마지막 토큰 생성 후 1분 이내면 거부
    if (user.email_verification_expires) {
      const tokenCreatedAt = new Date(user.email_verification_expires).getTime() - 24 * 60 * 60 * 1000;
      if (Date.now() - tokenCreatedAt < 60 * 1000) {
        return errorResponse(res, 'Please wait 1 minute before requesting another verification email', 429);
      }
    }

    const { rawToken, hashedToken, expires } = await generateVerificationToken();
    await user.update({
      email_verification_token: hashedToken,
      email_verification_expires: expires
    });

    const verificationUrl = getVerificationUrl(rawToken, user.email);
    const emailContent = emailVerificationEmail(user.full_name || user.username, verificationUrl);

    try {
      await sendPlatformEmail({
        to: user.email,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
        allowUnverified: true   // 재인증 메일도 미인증 주소(본인)에 도달해야 함
      });
    } catch (emailError) {
      console.error('[AUTH] Failed to send verification email:', emailError.message);
    }

    successResponse(res, null, 'If an account exists with this email, a verification link has been sent.');
  } catch (error) {
    console.error('[AUTH] Resend verification error:', error.message);
    errorResponse(res, 'Failed to resend verification email', 500);
  }
});

// ────────────────────────────────────────────────────────────────────────────
// 멀티 컨텍스트 로그인 — 목록 조회 / 전환.
// docs/MULTI_CONTEXT_LOGIN_DESIGN.md §4.2.
//
// 전환 = **새 JWT 발급**(PIN 캐셔 전환과 동일 방식, routes/staff.js:34). 신원(userId)은 그대로
// 두고 모자만 바꾼다. 응답 shape 도 PIN 과 같아 프론트 switchUser 를 그대로 재사용한다.
// ────────────────────────────────────────────────────────────────────────────
const { authenticateToken } = require('../middleware/auth');
const userContexts = require('../services/userContexts');

// 고를 수 있는 컨텍스트 목록 = [파생 기본 컨텍스트] + 부여된 모자들.
//
// ⚠ req.user 는 **투영본**일 수 있다(모자를 쓴 상태에서 호출하면 role/스칼라가 덮여 있다).
// 목록은 언제나 **네이티브 기준**이어야 본래 정체로 돌아올 수 있으므로, DB 원행을 다시 읽는다.
router.get('/contexts', authenticateToken, async (req, res, next) => {
  try {
    const User = require('../models/User');
    const native = await User.findByPk(req.user.id);
    if (!native) {
      return errorResponse(res, 'User not found', 401, 'USER_NOT_FOUND');
    }
    const contexts = await userContexts.listContexts(native, { groupBrandHats: true });
    // v1.4 받은 초대 수 — 화면이 다시 읽을 때(신호·새로고침) 같이 갱신된다.
    const pending_invitations = await authService.countPendingInvitations(native.id);
    successResponse(res, { contexts, pending_invitations }, 'Contexts retrieved');
  } catch (error) {
    next(error);
  }
});

// 내 매장 PIN 정하기(연결 매장) — 2026-11-13 Fable 설계 hat-admin-pin §2.4-2.
// 대상 = 지금 토큰의 모자 행 하나(주소·본문으로 행을 고르지 않음 → IDOR 여지 없음) · 비밀번호 세션만 · 4자리 숫자 또는 null(지우기).
// 본인 경로. 2026-12-11 부터 그 매장 관리자·시스템 관리자도 «새로 정하기» 가능(routes/users.js · 지우기는 본인만).
router.put('/context-pin', authenticateToken, async (req, res, next) => {
  try {
    if (req.authMethod === 'pin') {
      return errorResponse(res, 'Sign in with email or username to change your PIN', 403, 'PIN_SESSION');
    }
    if (!req.contextProjected || !req.user.restaurant_id) {
      return errorResponse(res, 'Switch to the linked store first', 400, 'NOT_IN_LINKED_STORE');
    }
    // 이번 범위는 연결 «관리자» 본인만(연결 직원 PIN 은 2단계 — 설계 §2.7)
    if (req.user.role !== 'Restaurant Admin') {
      return errorResponse(res, 'Only a linked restaurant admin can set a PIN here', 403, 'NOT_LINKED_ADMIN');
    }
    const raw = req.body ? req.body.pin_code : undefined;
    const pin = raw === null || raw === '' ? null : String(raw);
    if (pin !== null && !/^\d{4}$/.test(pin)) {
      return errorResponse(res, 'PIN must be 4 digits', 400, 'VALIDATION_ERROR');
    }
    const { UserContext } = require('../models');
    const row = await UserContext.findOne({ where: {
      user_id: req.user.id, entity_type: 'restaurant', entity_id: req.user.restaurant_id, role: req.user.role,
    } });
    if (!row) return errorResponse(res, 'Linked store not found', 404, 'CONTEXT_NOT_FOUND');
    // 쓰기는 storePin.setHatPin 한 곳(겹침 검사·저장·기록 한 트랜잭션) — 2026-12-11 설계 admin-sets-hat-pin §2.4.
    // 매장 관리자·시스템 관리자가 «새로 정하기» 하는 경로는 routes/users.js PUT /:id/contexts/:contextId/pin.
    const result = await require('../utils/storePin').setHatPin({
      contextRow: { id: row.id, user_id: row.user_id, entity_id: row.entity_id, role: row.role },
      pin, actor: req.user, by: 'self', req,
      targetName: req.user.full_name || req.user.username || req.user.email || null,
    });
    if (!result.ok && result.code === 'PIN_IN_USE') return errorResponse(res, 'PIN already used in this restaurant', 400, 'PIN_IN_USE');
    if (!result.ok) return errorResponse(res, 'Linked store not found', 404, 'CONTEXT_NOT_FOUND');
    return successResponse(res, { has_pin: pin !== null }, pin === null ? 'PIN removed' : 'PIN saved');
  } catch (error) {
    next(error);
  }
});

// 컨텍스트 전환 — `{ target: 'default' }` 또는 `{ entity_type, entity_id, role }`.
router.post('/switch-context', authenticateToken, async (req, res, next) => {
  try {
    const jwt = require('jsonwebtoken');
    const User = require('../models/User');

    if (!process.env.JWT_SECRET) {
      return errorResponse(res, 'Server configuration error', 500, 'CONFIG_ERROR');
    }

    // 네이티브 원행 재확인 — 투영본이 아니라 실제 신원으로 판정한다.
    const user = await User.findByPk(req.user.id);
    if (!user) {
      return errorResponse(res, 'User not found', 401, 'USER_NOT_FOUND');
    }
    // 비활성 계정은 전환도 불가([[reference_user_deactivation]]).
    if (user.is_active === false) {
      return errorResponse(res, 'Account is deactivated', 403, 'ACCOUNT_DEACTIVATED');
    }
    // PIN 으로 들어온 세션은 다른 자격(본래 계정·다른 모자)으로 못 넘어간다 — 4자리 PIN 이 계정 전체 열쇠가 되지 않게
    // (2026-11-13 Fable 설계 hat-admin-pin §2.4-1). 매장을 바꾸려면 이메일·아이디로 로그인.
    if (req.authMethod === 'pin') {
      return errorResponse(res, 'Sign in with email or username to switch stores', 403, 'PIN_SESSION');
    }

    const expiresIn = process.env.JWT_EXPIRES_IN || '24h';
    const baseClaims = {
      userId: user.id,
      email: user.email,
      username: user.username,
      branch_id: user.branch_id,
      manager_id: user.manager_id
    };

    // ── 1) 본래 정체로 복귀 = ctx claim 없는 **일반 토큰** 재발급 (로그인 토큰과 동일 shape).
    if (req.body && req.body.target === 'default') {
      const token = jwt.sign({
        ...baseClaims,
        role: user.role,
        brand_id: user.brand_id,
        foodcourt_id: user.foodcourt_id,
        restaurant_id: user.restaurant_id
      }, process.env.JWT_SECRET, { expiresIn });

      return successResponse(res, {
        token,
        user: {
          id: user.id,
          email: user.email,
          username: user.username,
          role: user.role,
          restaurant_id: user.restaurant_id,
          brand_id: user.brand_id,
          foodcourt_id: user.foodcourt_id,
          manager_id: user.manager_id,
          // 본래 계정의 메뉴 권한 — /me·로그인과 같은 값. 빠지면 브랜드·푸드코트 매니저·Staff 가
          // «본래 계정» 카드를 고른 직후 사이드바가 Settings 하나만 남는다(새로고침해야 보임 · 2026-11-01 aidan).
          permissions: userContexts.parsePermissions(user.permissions) || []
        },
        context: userContexts.deriveDefaultContext(user)
      }, 'Switched to default context');
    }

    // ── 2) 부여된 모자로 전환.
    const { entity_type, entity_id, role } = req.body || {};
    const resolved = await userContexts.getGrantedContextForSwitch(user.id, { entity_type, entity_id, role });
    if (!resolved.ok) {
      const status = resolved.reason === 'CONTEXT_NOT_GRANTED' ? 403 : 400;
      return errorResponse(res, 'Context not available', status, resolved.reason);
    }

    // 표준 claim 에 **투영값**을 싣고(기존 판정처가 그대로 읽는다) ctx 마커를 덧붙인다.
    // ctx 는 "어느 모자인가"의 표시일 뿐, 권한은 매 요청 서버가 user_contexts 로 재검증한다.
    const isOwnerHat = resolved.entity_type === 'owner';
    const isBrandHat = resolved.entity_type === 'brand';   // 브랜드 관리자 모자(2026-10-04)
    const token = jwt.sign({
      ...baseClaims,
      role: resolved.role,
      restaurant_id: (isOwnerHat || isBrandHat) ? null : resolved.entity_id,
      brand_id: isBrandHat ? resolved.entity_id : null,
      foodcourt_id: null,
      ctx: { v: 1, t: resolved.entity_type, id: resolved.entity_id, r: resolved.role }
    }, process.env.JWT_SECRET, { expiresIn });

    await userContexts.touchContextUsage(resolved.id);

    return successResponse(res, {
      token,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: resolved.role,
        restaurant_id: (isOwnerHat || isBrandHat) ? null : resolved.entity_id,
        brand_id: isBrandHat ? resolved.entity_id : null,
        foodcourt_id: null,
        manager_id: null,
        // 투영(middleware/auth.js projectContext)과 같은 함수 — 브랜드 매니저·Staff 모자는 그 행의 permissions
        permissions: userContexts.hatPermissions(resolved.entity_type, resolved.role, resolved.permissions)
      },
      // suspended 매장이어도 전환은 막지 않는다(설계 §4.2) — 프론트가 인보이스 pin 으로 처리.
      restaurantStatus: resolved.status,
      restaurantName: resolved.name,
      context: {
        kind: 'granted', entity_type: resolved.entity_type, entity_id: resolved.entity_id, role: resolved.role,
        // 브랜드 매니저 모자 = 회사 매니저 카드(2026-12-14) — 제목은 선택 화면과 같은 회사 이름
        label: isBrandHat ? ((await userContexts.brandCompanyLabel(resolved.entity_id)) || resolved.name) : resolved.name
      }
    }, 'Context switched');
  } catch (error) {
    next(error);
  }
});

module.exports = router;