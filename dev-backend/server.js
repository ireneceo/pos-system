// ============================================
// PM2 필수 체크 - PM2 없이 실행 시 즉시 종료
// 이 파일은 반드시 PM2를 통해서만 실행되어야 합니다.
// 직접 실행 방지로 포트 충돌 문제를 영구적으로 해결합니다.
// ============================================
if (process.env.pm_id === undefined) {
  console.error('✗ ERROR: This server must be run through PM2!');
  console.error('✗ Direct execution is not allowed to prevent port conflicts.');
  console.error('');
  console.error('📌 Correct usage:');
  console.error('   pm2 start ecosystem.config.js --only dev-backend');
  console.error('   pm2 restart dev-backend');
  console.error('');
  console.error('🚫 Exiting immediately...');
  process.exit(1);
}

// ============================================
// ROOT 실행 방지 - root로 실행 시 즉시 종료
// 개발서버는 irene 유저로만 실행되어야 합니다.
// root로 실행하면 PM2(irene)와 포트 충돌이 발생합니다.
// ============================================
if (process.getuid && process.getuid() === 0) {
  console.error('✗ ERROR: Do NOT run this server as root!');
  console.error('✗ Running as root causes port conflicts with PM2 (irene user).');
  console.error('');
  console.error('📌 Correct usage:');
  console.error('   pm2 start ecosystem.config.js --only dev-backend');
  console.error('   (PM2 runs as irene user)');
  console.error('');
  console.error('🚫 Exiting immediately...');
  process.exit(1);
}

// ============================================
// 실행 사용자 제한 - 허용된 OS 사용자만 실행 가능 (2026-06-01)
// 사고: lua 사용자(POS read-only 범위)가 자기 PM2 로 dev-backend 를 띄워 3001
// 포트를 선점 → irene 의 코드 변경이 반영 안 되고, lua 의 옛 코드가 운영처럼
// 동작. lua 는 랜딩/콘텐츠 전용이므로 dev-backend 를 실행할 이유가 없음.
// PM2 가드(pm_id)는 lua 가 자기 PM2 를 쓰면 통과하므로, 사용자명으로 직접 차단.
// 운영/CI 등 다른 환경은 ALLOW_BACKEND_USER 환경변수로 명시 허용.
// ============================================
try {
  const os = require('os');
  const runUser = (os.userInfo().username || '').toLowerCase();
  // 허용: irene(개발) + 운영 배포 사용자. 필요 시 ALLOW_BACKEND_USER 로 확장.
  const allowedUsers = ['irene', 'root-disabled-above'];
  const extra = (process.env.ALLOW_BACKEND_USER || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  const allowList = allowedUsers.concat(extra);
  if (runUser && !allowList.includes(runUser)) {
    console.error(`✗ ERROR: User "${runUser}" is not allowed to run dev-backend.`);
    console.error('✗ This backend must run as the development user (irene), not POS-read-only users (e.g. lua).');
    console.error('✗ Running as another user causes port 3001 conflicts and serves stale code.');
    console.error('📌 If this is an intended host/user, set ALLOW_BACKEND_USER=<username> in the environment.');
    console.error('🚫 Exiting immediately...');
    process.exit(1);
  }
} catch (e) {
  // os.userInfo 실패(드문 컨테이너 환경)면 가드 통과 — 다른 가드(root/pm2)가 1차 방어.
  console.warn('[startup] user-guard skipped:', e && e.message);
}

// 환경 설정 자동 로드 (가장 먼저 실행)
const loadEnvironmentConfig = require('./config/env-loader');
loadEnvironmentConfig();

// Sentry 미사용 결정 (2026-05-03) — PM2 logrotate + utils/logger.js 로 대체.
// 코드 잔존 시 SDK 가 require-in-the-middle 패치를 모든 라우트에 적용하므로 init 자체를 제거.

const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const app = express();
app.set('trust proxy', 1); // Nginx 프록시 신뢰 (Rate Limiter 가 손님 공인 IP 를 보게) — Cloudflare 는 2026-10 현재 미사용
const server = http.createServer(app);
const { syncDatabase } = require('./db');
const invoiceScheduler = require('./services/invoiceScheduler');
const subscriptionScheduler = require('./services/subscriptionScheduler');
const demoResetScheduler = require('./services/demoResetScheduler');
const dailyStatsScheduler = require('./services/dailyStatsScheduler');
const mallSalesScheduler = require('./services/mallSalesScheduler');
const invoiceOverdueScheduler = require('./services/invoiceOverdueScheduler');
const reservationScheduler = require('./services/reservationScheduler');
const recurringPoScheduler = require('./services/recurringPoScheduler');
const base64ImageSweep = require('./services/base64ImageSweep');
const { startSoaCron } = require('./services/soaScheduler');
const { errorHandler } = require('./middleware/errorHandler');
const { initSocketServer, getSocketAuthStats } = require('./services/socketService');

// PID 파일 관리 - PM2 사용 시 비활성화 (PM2가 프로세스 관리)
// PM2 환경에서는 PID 파일 관리가 불필요하고 권한 문제를 일으킬 수 있음
const isPM2 = process.env.pm_id !== undefined;
const PID_FILE = path.join(__dirname, '.server.pid');

if (!isPM2) {
  // PM2가 아닌 경우에만 PID 파일 관리
  const CURRENT_PID = process.pid;
  try {
    if (fs.existsSync(PID_FILE)) {
      const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf8'));
      try {
        process.kill(oldPid, 0);
        console.log(`Found existing process ${oldPid}, signaling shutdown...`);
        process.kill(oldPid, 'SIGTERM');
        setTimeout(() => {}, 1000);
      } catch (e) {
        // 프로세스가 이미 죽었으면 무시
      }
    }
    fs.writeFileSync(PID_FILE, CURRENT_PID.toString());
  } catch (error) {
    // 권한 문제 시 무시 (PM2가 관리하므로)
    if (error.code !== 'EACCES') {
      console.error('PID file management error:', error.message);
    }
  }

  process.on('exit', () => {
    try {
      if (fs.existsSync(PID_FILE)) {
        const savedPid = parseInt(fs.readFileSync(PID_FILE, 'utf8'));
        if (savedPid === CURRENT_PID) {
          fs.unlinkSync(PID_FILE);
        }
      }
    } catch (e) {}
  });
}

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  server.close(() => {
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('Received SIGINT, shutting down gracefully...');
  server.close(() => {
    process.exit(0);
  });
});

// 프로세스 크래시 가드 (2026-06-20 감사) — 미처리 Promise 거부는 Node 15+ 에서 기본 워커 종료.
// 요청 단위 거부로 매장 전체 백엔드가 죽으면 영업 마비 → 로깅만 하고 살린다(가용성 우선).
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled Promise Rejection:', reason);
});
// uncaughtException 은 프로세스 상태가 불확실 → 로깅 후 graceful 종료(PM2 가 재시작).
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception:', err);
  try { server.close(() => process.exit(1)); } catch { process.exit(1); }
  setTimeout(() => process.exit(1), 5000).unref();
});

// ============================================
// 크롤러용 마케팅 HTML (2026-09-24 SEO C1 · routes/seo-html.js)
// nginx 가 마케팅 주소만 /seo-html<주소> 로 넘긴다. helmet·securityHeaders·API 제한 **앞**이어야 한다 —
// 백엔드 CSP·X-Frame-Options 가 붙으면 index.html 의 gtag·Google Fonts 가 막히고 정적 서빙과 헤더가 달라진다.
// ============================================
app.use('/seo-html', require('./routes/seo-html'));

// ============================================
// 보안 미들웨어 설정
// ============================================
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { clientIp } = require('./utils/clientIp');
// 한도는 손님 실주소로 센다 — Cloudflare 를 켜면 req.ip 가 Cloudflare 지점 주소가 돼 전 매장이 한 통을 나눠 쓴다(docs/OFFLINE_MODE_DESIGN.md §16-1-4).
//   지금(Cloudflare 미사용)은 clientIp(req) === req.ip 라 동작 변화 0. ipKeyGenerator 는 IPv6 를 /56 단위로 묶는다(라이브러리 권장).
const limiterKey = (req) => ipKeyGenerator(clientIp(req) || req.ip);
const { securityHeaders, sqlInjectionProtection } = require('./middleware/security');

// Helmet - HTTP 헤더 보안 (CSP는 프론트엔드에서 관리하므로 비활성화)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// 추가 보안 헤더 (XSS, Clickjacking, Referrer, Permissions-Policy, Cache-Control)
app.use(securityHeaders);

// SQL Injection 패턴 감지 (Sequelize ORM 위에 추가 방어층)
app.use(sqlInjectionProtection);

// 5xx 응답에서 내부 오류 문구(DB·코드·서버 경로)를 일반 문구로 바꾸고 원문은 로그로 (점검 amxwpssvd69-14 · utils/safeErrorBody.js)
app.use(require('./utils/safeErrorBody').safeErrorBodyMiddleware);

// Rate Limiting - API 요청 제한 (IP당 15분에 1000회)
// 2026-06-25 (Irene "429 로그인오류"): rate limit 은 IP당인데 매장 전 기기(POS1/2·KDS·손님폰)가
// 한 공인 IP(NAT)를 공유한다. 폴러(5초마다 × 여러 기기)+모바일주문+설정로드가 한 IP로 합산돼
// 1000/15min 을 넘겨 site-settings 등이 429 로 막혔다. 다기기 매장 현실에 맞게 상향(여전히 유한 →
// DoS 방어 유지). 인증된 요청은 더 관대해도 안전하지만 우선 한도만 올림.
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  keyGenerator: limiterKey,
  // 2026-10-30: 연결 확인 핑(/api/health)은 세지 않는다 — 한도가 차면 «연결 끊김» 으로 오판돼 보조기기가 잠겼다(docs/OFFLINE_MODE_DESIGN.md §16).
  skip: (req) => req.originalUrl.split('?')[0] === '/api/health',
  message: { success: false, error: 'Too many requests, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false
});
app.use('/api/', apiLimiter);

// 로그인 엔드포인트 더 엄격한 제한 (IP당 15분에 20회)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: limiterKey,
  message: { success: false, error: 'Too many login attempts, please try again later.' }
});
app.use('/api/auth/login', authLimiter);

// Anonymous mobile order endpoint — IP당 15분에 60회 (한 매장에서 손님들이 동시 주문해도 60건이면 충분).
// 익명 endpoint 이므로 brute-force / coupon validation 남용 / DoS 방어.
const mobileOrderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: limiterKey,
  message: { success: false, error: 'Too many orders, please try again later.' }
});
// 2026-10-09 사전점검 L1: 주문 추적 화면이 3초마다 부르는 GET /api/mobile/order/:id 까지 이 60회에 세어져,
//   손님 한 명이 3분 보면 같은 와이파이의 다른 손님 주문이 15분간 429 였다. 쓰기(POST)만 센다.
app.use('/api/mobile/order', (req, res, next) => (req.method === 'POST' ? mobileOrderLimiter(req, res, next) : next()));

// Staff PIN verification — a 4-digit PIN is far weaker than a password (10k combos),
// and /staff/verify-pin is unauthenticated + accepts restaurant_id in the body. The
// general apiLimiter (1000/15min) is far too loose to stop PIN brute-force, so throttle
// this endpoint hard (per IP). Required before exposing PIN as a primary login (P1-4).
// 2026-06-25 (Irene "429"): 15/15min 은 IP당이라 매장(NAT, 여러 직원 PIN 전환 + 재시도)에서 금방
// 초과돼 로그인이 막혔다. 50/15min 으로 — 정상 매장 사용엔 충분, 4자리 PIN brute-force(10k조합)는
// 여전히 비실용적으로 느림(≈42시간) + 매장이 즉시 알아챔. 보안/사용성 균형.
const pinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  keyGenerator: limiterKey,
  message: { success: false, error: { message: 'Too many PIN attempts, please try again later.', code: 'PIN_RATE_LIMITED' } }
});
app.use('/api/staff/verify-pin', pinLimiter);

// Payment Gateway Webhooks (v3.24+) — Stripe + PayPal 통합 라우터, signature + dedupe + 8 종 처리
// MUST be before express.json() for raw body signature verification
app.use('/api/webhooks', require('./routes/webhooks-payments'));


// Sprint 7: Carrier Webhook - MUST be before express.json() for HMAC raw body verification
app.use('/api/carrier-webhooks/:carrier_code',
  express.raw({ type: 'application/json', limit: '256kb' }));

// Express 미들웨어 설정
// Increase payload size limit to support base64 image uploads
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// CORS 설정 - 환경별 허용 도메인
// 점검 amxwpssvd69-15: localhost 는 운영이 아닐 때만 · 안 쓰는 옛 도메인(orderhere.center — 주소가 안 풀림) 뺌
const allowedOrigins = [
  'https://dev.purplehere.com',
  'https://purplehere.com',
  ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:3001', 'http://localhost:3000'] : [])
];

// FRONTEND_URL 환경변수가 설정되어 있으면 추가 (Plesk 등)
if (process.env.FRONTEND_URL && !allowedOrigins.includes(process.env.FRONTEND_URL)) {
  allowedOrigins.push(process.env.FRONTEND_URL);
  console.log(`✓ CORS: FRONTEND_URL 추가 - ${process.env.FRONTEND_URL}`);
}

// Codespace 환경 감지 및 허용
if (process.env.CODESPACES === 'true' || process.env.CODESPACE_NAME) {
  allowedOrigins.push('https://*.github.dev');
  allowedOrigins.push('https://*.app.github.dev');
}

app.use((req, res, next) => {
  const origin = req.headers.origin;

  // 허용된 오리진 확인 (와일드카드 지원)
  const isAllowed = allowedOrigins.some(allowedOrigin => {
    if (allowedOrigin.includes('*')) {
      const pattern = allowedOrigin.replace('*', '.*');
      return new RegExp(pattern).test(origin);
    }
    return allowedOrigin === origin;
  });

  if (isAllowed || !origin) { // origin이 없는 경우 (서버간 통신) 허용
    res.header('Access-Control-Allow-Origin', origin || '*');
  }

  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
  res.header('Access-Control-Allow-Credentials', 'true');

  if (req.method === 'OPTIONS') {
    res.sendStatus(200);
  } else {
    next();
  }
});

// 라우터 연결
const indexRouter = require('./routes/index');
const authRouter = require('./routes/auth');
const menuRouter = require('./routes/menu');
const mobileRouter = require('./routes/mobile');
const invoicesRouter = require('./routes/invoices');
const rentBillingRouter = require('./routes/rent-billing');
const ordersRouter = require('./routes/orders');
const orderAuditRouter = require('./routes/order-audit');
const cashManagementRouter = require('./routes/cash-management');
const usersRouter = require('./routes/users');
const dashboardRouter = require('./routes/dashboard');
const categoriesRouter = require('./routes/categories');
const restaurantsRouter = require('./routes/restaurants');
const plansRouter = require('./routes/plans');
const adminAnalyticsRouter = require('./routes/admin-analytics');
const adminSettingsRouter = require('./routes/admin-settings');
const adminDeployRecordsRouter = require('./routes/admin-deploy-records');
const addressSuggestionsRouter = require('./routes/address-suggestions');
const schedulerRunsRouter = require('./routes/scheduler-runs');
const salesIntegrationsRouter = require('./routes/sales-integrations');
const adminPaymentSettingsRouter = require('./routes/admin-payment-settings');
const paymentsRouter = require('./routes/payments');
const supportTicketsRouter = require('./routes/support-tickets');
const operationTicketsRouter = require('./routes/operationTickets');
const customersRouter = require('./routes/customers');
const membershipRouter = require('./routes/membership');
const activityLogsRouter = require('./routes/activityLogs');
const optionGroupsRouter = require('./routes/optionGroups');
const staffRouter = require('./routes/staff');
const storeRouter = require('./routes/store');
const siteSettingsRouter = require('./routes/siteSettings');
const addonModulesRouter = require('./routes/addon-modules');
const notificationSettingsRouter = require('./routes/notification-settings');
const pushRouter = require('./routes/push');
const brandsRouter = require('./routes/brands');
const foodcourtsRouter = require('./routes/foodcourts');
const recipesRouter = require('./routes/recipes');
const ingredientsRouter = require('./routes/ingredients');
const recipeCategoriesRouter = require('./routes/recipe-categories');
const ingredientCategoriesRouter = require('./routes/ingredient-categories');
const currenciesRouter = require('./routes/currencies');
const brandProductsRouter = require('./routes/brand-products');
// Brand Menu System (v3.32+)
const brandMenusRouter = require('./routes/brand-menus');
const brandMenuCategoriesRouter = require('./routes/brand-menu-categories');
const brandMenuOptionGroupsRouter = require('./routes/brand-menu-option-groups');
const restaurantBrandMenusRouter = require('./routes/restaurant-brand-menus');
const suppliersRouter = require('./routes/suppliers');
const inventoryRouter = require('./routes/inventory-routes');
const brandInventoryRouter = require('./routes/brand-inventory');
// Sprint 1 — Supply Chain Design 1
const supplierRouter = require('./routes/supplier');
const supplierProductsRouter = require('./routes/supplier-products');
const supplierInventoryRouter = require('./routes/supplier-inventory');
const supplierCompaniesRouter = require('./routes/supplier-companies');
const adminSupplierInvitationsRouter = require('./routes/admin-supplier-invitations');
// Sprint 2 — Supply Chain Design 2 (Buyer-side directory + contracts)
const supplierDirectoryRouter = require('./routes/supplier-directory');
// Sprint 3 — Supply Chain Design 3 (Purchase orders + ingredient ↔ seller mapping)
const purchaseOrdersRouter = require('./routes/purchase-orders');
// 발주↔인보이스 원가 대조 (2026-09-08) — /purchase-orders/:id/reconcile + /cost-changes
const costReconciliationRouter = require('./routes/cost-reconciliation');
// 구매·원가 리포트 (2026-09-08 · P2) — 관측 전용, 원가 정책 아님
const purchaseCostReportRouter = require('./routes/purchase-cost-report');
// 발주 오너 승인 (2026-06-21) — 멀티매장 오너 scope. purchaseOrdersRouter "앞"에 마운트하여
// /purchase-orders/:id/approve|reject + /pending-approval 이 requireBuyerRole 을 건너뛰게 함.
const purchaseOrdersApprovalRouter = require('./routes/purchase-orders-approval');
// Phase 2 (2026-04-27) — Buyer-side seller picker
const buyerSellersRouter = require('./routes/buyer-sellers');
// Sprint 5 (2026-04-27) — Carrier catalog (delivery tracking)
const carriersRouter = require('./routes/carriers');
// Sprint 6 (2026-04-27) — PO returns / credit notes
const poReturnsRouter = require('./routes/po-returns');
// 2026-11-23 — 결제된 주문의 반품 환불 (판매자 «보냄» ↔ 구매자 «받았음/못 받았음»)
const poRefundsRouter = require('./routes/po-refunds');
// Sprint 7 (2026-04-28) — Carrier webhooks (HMAC + 2-stage processing)
const carrierWebhooksRouter = require('./routes/carrier-webhooks');
// Sprint 4 — Supply Chain Design 4 (Seller-side order management + buyer-side trade invoices)
const sellerOrdersRouter = require('./routes/seller-orders');
const purchaseInvoicesRouter = require('./routes/purchase-invoices');
// BG/FG → Restaurant trade billing — see docs/BG_FG_TRADE_BILLING.md
const entityBillingRouter = require('./routes/entity-billing');
const brandSoaRouter = require('./routes/brand-soa');
const brandRevenueRouter = require('./routes/brand-revenue');
const foodcourtSoaRouter = require('./routes/foodcourt-soa');
const ingredientSellerProductsRouter = require('./routes/ingredient-seller-products');
const foodcourtProductsRouter = require('./routes/foodcourt-products');
const foodcourtInventoryRouter = require('./routes/foodcourt-inventory');
const productRecipeRouter = require('./routes/product-recipe');
const productRecipesRouter = require('./routes/product-recipes');
const productIngredientsRouter = require('./routes/product-ingredients');
const stockLedgerRouter = require('./routes/stock-ledger');
const productRecipeCategoriesRouter = require('./routes/product-recipe-categories');
const productIngredientCategoriesRouter = require('./routes/product-ingredient-categories');
const generalStockCategoriesRouter = require('./routes/general-stock-categories');
const generalStockRouter = require('./routes/general-stock');
const couponsRouter = require('./routes/coupons');
const couponGroupsRouter = require('./routes/coupon-groups');
const uploadRouter = require('./routes/upload');
const publicRouter = require('./routes/public');
const contentsRouter = require('./routes/contents');
const subscriptionsRouter = require('./routes/subscriptions');
const ownerRouter = require('./routes/owner');
const systemLogsRouter = require('./routes/system-logs');
const adminReportsRouter = require('./routes/admin-reports');
const commentsRouter = require('./routes/comments');
const noticesRouter = require('./routes/notices');
const inboxRouter = require('./routes/inbox');
const workManualsRouter = require('./routes/work-manuals');
const badgeCountsRouter = require('./routes/badgeCounts');
const kitchenStationsRouter = require('./routes/kitchen-stations');
const autoprintDiagnosticRouter = require('./routes/autoprint-diagnostic');
const systemProductsRouter = require('./routes/system-products');
const systemProductCategoriesRouter = require('./routes/system-product-categories');
const systemProductOptionGroupsRouter = require('./routes/system-product-option-groups');
const hardwareQuotesRouter = require('./routes/hardware-quotes');
const tableQRRouter = require('./routes/table-qr');

// Health check endpoint - PM2 모니터링 및 로드밸런서용 (가장 먼저)
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    pm2: {
      enabled: process.env.pm_id !== undefined,
      instance: process.env.pm_id || 'N/A'
    }
  });
});

// 정적 파일 서빙 (업로드된 이미지)
// 올린 파일은 문서로 열려도 아무것도 돌지 않게 막는다(PDF 는 브라우저 보기 창이 막히므로 빼고, 내용 종류 추측도 끔)
app.use('/uploads', (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!/\.pdf$/i.test(req.path)) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  }
  next();
}, express.static('/var/www/uploads'));

// 루트 라우터 연결 (가장 먼저)
app.use('/', indexRouter);

// API 라우터들
// IMPORTANT: coupons must be before /api mounted routers to prevent /:id matching
app.use('/api/coupons', couponsRouter);
app.use('/api/coupon-groups', couponGroupsRouter);
app.use('/api/upload', uploadRouter);
// GHL 카드단말기 신청 — 공개 길은 로그인 가드가 있는 라우터보다 앞에 (routes/card-terminal-requests.js)
app.use('/api/public/card-terminal-request', require('./routes/card-terminal-requests').publicRouter);
app.use('/api/restaurants', require('./routes/card-terminal-requests').storeRouter);
app.use('/api/public', publicRouter);
// 문의 자동 처리 — 전용 열쇠가 있을 때만 주소가 생긴다(없으면 404 · 2026-12-15 · .claude/fable-design-20261215-inquiry-reply-path.md)
if (String(process.env.INQUIRY_AUTOMATION_KEY || '').length >= 40) {
  app.use('/api/inquiry-automation', require('./routes/inquiry-automation'));
} else {
  // 열쇠가 없으면 주소가 없다 — 뒤쪽 라우터의 로그인 검사(401)로 새지 않게 여기서 404 로 끝낸다
  app.use('/api/inquiry-automation', (req, res) => res.status(404).json({ success: false, code: 'endpoint_absent', message: 'Not found' }));
}
app.use('/api/contents', contentsRouter);
// 방문 집계 — 공개 POST + System Admin 요약(가드는 라우트마다). 로그인 가드가 걸린 '/api' 묶음보다 앞에 둔다
app.use('/api/landing-visits', require('./routes/landing-visits'));
app.use('/api/auth', authRouter);
// QZ Tray request signing — public (no auth) so it works from any merchant POS device.
// The endpoints only return a generic certificate + sign arbitrary text; they expose
// no merchant data and the private key never leaves the server.
app.use('/api/qz-tray', require('./routes/qz-tray'));
app.use('/api/consolidated-print', require('./routes/consolidated-print'));  // Consolidated Order Ticket — independent print-state (additive; never touches existing auto-print path)
app.use('/api/referrals', require('./routes/referrals'));  // Referral System — mount EARLY (before /api fall-through routers) so public validate-code/track-click are not gated by another router's middleware

// Reservations (v3.29) — staff first (more specific path-level guards), then public.
// Both mount under /api/reservations; express routes by definition order within each.
app.use('/api/reservations', require('./routes/reservations-staff'));
app.use('/api/reservations', require('./routes/reservations-public'));
app.use('/api/menu', menuRouter);
app.use('/api/mobile', mobileRouter);
app.use('/api/invoices', invoicesRouter);
app.use('/api/rent', rentBillingRouter);
// 인쇄 자가진단(S2 폴러 생존) — 자동인쇄 담당 기기가 pending-print 를 5초마다 친다.
// 그 200 응답을 관측만 해(요청을 막거나 바꾸지 않음) "폴링 중" 물증을 남긴다. orders-crud
// (🔒 인쇄 보호파일) 한 줄도 안 건드림. res.on('finish')로 성공 응답만 기록.
// (docs/PRINT_SELF_DIAGNOSE_DESIGN.md §2-1)
const pollerObserver = require('./utils/pollerObserver');
app.use((req, res, next) => {
  if (req.method === 'GET') {
    const m = req.path.match(/^\/api\/orders\/restaurant\/(\d+)\/pending-print\b/);
    if (m) res.on('finish', () => { if (res.statusCode === 200) pollerObserver.record(m[1]); });
  }
  next();
});
// 인쇄 지킴이(2026-11-13): 앱의 «인쇄 실패» 보고(POST /api/orders/print-debug · ok:false)를 print_events 에도 한 줄.
// 위 pollerObserver 와 같은 «관측만» — 🔒 orders-crud 무접촉 · 요청·응답 무변경 (middleware/printTraceTee.js)
app.use(require('./middleware/printTraceTee').printTraceTee);
// 키오스크 기기(등록된 매장 태블릿) — 헤더 X-Kiosk-Token 이 있으면 req.kioskDevice 를 싣고, 주문 생성은 출처를 서버가 'kiosk' 로 정한다.
// 🔒 orders-crud 밖에서 정확한 경로로 주입(Fable 판정 .claude/fable-verdict-20261007-kiosk-payment-split.md D6).
const { authenticateKioskDevice, stampKioskOrderSource } = require('./middleware/kioskDevice');
app.use('/api/orders', authenticateKioskDevice, stampKioskOrderSource);
app.use('/api/terminal', authenticateKioskDevice);
app.use('/api/kiosk-devices', require('./routes/kiosk-devices'));
// 점검 amxwpssvd69-11: 주문 만들기 성공 응답에 손님 «주문 열쇠»(view_key)를 더한다 — 손님 영수증 조회용.
// 🔒 orders-crud 무접촉 · 요청 무변경 (utils/orderViewKey.js)
app.use('/api/orders', require('./utils/orderViewKey').attachOrderViewKey);
app.use('/api/orders', ordersRouter);
// 카드단말기 ECR 연동(GHL) — 거래 기록·응답 해석은 서버, 단말기 운반은 계산대 앱 브릿지 (.claude/fable-design-20261001-ghl-ecr.md)
app.use('/api/terminal', require('./routes/terminal-payments'));
app.use('/api/order-audit', orderAuditRouter);
app.use('/api/cash', cashManagementRouter);
app.use('/api/users', usersRouter);
// 역할 추가 요청 (멀티 로그인 v1.3) — 라우트마다 authenticateToken 명시(router.use 가드 없음)
app.use('/api/context-requests', require('./routes/context-requests'));
app.use('/api/dashboard', dashboardRouter);
app.use('/api/categories', categoriesRouter);
// External QR ↔ Coupon mapping — must mount BEFORE restaurantsRouter (inventory-core uses
// router.use(authenticateToken) which would otherwise gate all /api/restaurants/* requests)
// 직원 출퇴근·휴가·휴일 — 가드는 파일 안(정확한 경로 마운트, 다른 /api/restaurants 라우터보다 먼저) · .claude/fable-design-20261016-staff-attendance.md
app.use('/api/restaurants/:restaurantId/attendance', require('./routes/attendance'));
// 매장 «오늘의 할 일»(일정표·팀 업무) — 가드는 파일 안 · docs/STORE_TASKS_DESIGN.md §8
app.use('/api/restaurants/:restaurantId/tasks', require('./routes/store-tasks'));
// 급여 관리(출퇴근·휴가와 한 몸) — 가드는 파일 안(정확한 경로 마운트, 다른 /api/restaurants 라우터보다 먼저) · .claude/fable-design-20261205-payroll.md
app.use('/api/restaurants/:restaurantId/payroll', require('./routes/payroll-me'), require('./routes/payroll-docs'), require('./routes/payroll'));
// 수익성 분석(매장 1개 · 오너/브랜드 비교) — 가드는 파일 안(정확한 경로 마운트) · .claude/fable-design-20261029-brand-profitability.md
const profitabilityRoutes = require('./routes/profitability');
app.use('/api/restaurants/:restaurantId/profitability', profitabilityRoutes.store);
app.use('/api/profitability', profitabilityRoutes.scope);
app.use('/api/restaurants', require('./routes/external-qrs').router);
// #11c 크로스셀 RA 추천 — restaurantsRouter 보다 먼저(구체 경로 우선, fall-through 회피)
app.use('/api/restaurants', require('./routes/recommendations'));
app.use('/api/restaurants', restaurantsRouter);
app.use('/api/restaurant', restaurantsRouter); // Support singular form for backward compatibility
app.use('/api/plans', plansRouter);
app.use('/api/addon-modules', addonModulesRouter);
app.use('/api/admin-analytics', adminAnalyticsRouter);
app.use('/api/admin-reports', adminReportsRouter);
app.use('/api/admin/settings', adminSettingsRouter);
app.use('/api/admin/deploy-records', adminDeployRecordsRouter);
app.use('/api/address', addressSuggestionsRouter);
app.use('/api/admin/payment-settings', adminPaymentSettingsRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/support-tickets', supportTicketsRouter);
app.use('/api/customers', customersRouter);
app.use('/api/membership', membershipRouter);
app.use('/api/operation-tickets', operationTicketsRouter);
app.use('/api/activity-logs', activityLogsRouter);
app.use('/api/option-groups', optionGroupsRouter);
app.use('/api/staff', staffRouter);
app.use('/api/store', storeRouter);
app.use('/api/site-settings', siteSettingsRouter);
app.use('/api/notification-settings', notificationSettingsRouter);
app.use('/api/push', pushRouter);
app.use('/api', brandProductsRouter);  // Brand products routes (must be before /api/brands to handle /api/brands/:id/product-categories)
// Brand Menu System (v3.32+)
app.use('/api/brand-menus', brandMenusRouter);
app.use('/api/brand-menu-categories', brandMenuCategoriesRouter);
app.use('/api/brand-menu-option-groups', brandMenuOptionGroupsRouter);
app.use('/api/restaurant/:restaurantId/brand-menus', restaurantBrandMenusRouter);
// 브랜드 재고 설정 한 창(막기 여부·아침 알림·«곧 부족» 기본) — 가드는 파일 안 · 정확한 경로 마운트 · .claude/fable-design-20261103-stock-foresight-phase2.md §4
app.use('/api/brands/:brandId/stock-settings', require('./routes/brand-stock-settings'));
app.use('/api/brands', brandsRouter);
app.use('/api/foodcourts', foodcourtsRouter);
app.use('/api', recipesRouter);
app.use('/api', ingredientsRouter);
app.use('/api', recipeCategoriesRouter);
app.use('/api', ingredientCategoriesRouter);
app.use('/api', suppliersRouter);
app.use('/api/currencies', currenciesRouter);
app.use('/api/restaurants', inventoryRouter);
// 기간 원가 · 폐기 리포트 (2026-10-08 · 재고 장부 금액 기반)
app.use('/api/restaurants', require('./routes/cost-report'));
app.use('/api', brandInventoryRouter);
// Sprint 1 — Supply Chain Design 1
app.use('/api/supplier', supplierRouter);
app.use('/api', supplierProductsRouter);  // exposes /api/supplier-products + /api/supplier-product-categories + /api/supplier-product-option-groups
app.use('/api/supplier-inventory', supplierInventoryRouter);  // routes are relative (/, /summary, /receive, etc.)
app.use('/api/supplier-companies', supplierCompaniesRouter);
app.use('/api/admin/supplier-invitations', adminSupplierInvitationsRouter);
// Sprint 4 — seller routes FIRST (avoid buyer-role middleware blocking)
app.use('/api/seller-orders', sellerOrdersRouter);  // routes are relative inside the router
// Sprint 2 — Supply Chain Design 2
app.use('/api', supplierDirectoryRouter);  // exposes /api/supplier-directory + /api/supplier-contracts
// Sprint 3 — Supply Chain Design 3
// 발주 오너 승인 라우터를 먼저 마운트(승인/반려/대기큐가 requireBuyerRole 일괄가드를 건너뛰도록)
// 증빙 자료 모으기(영수증·인보이스 기간별 목록·파일 — 읽기 전용) 2026-12-06 · 가드는 파일 안(경로 붙인 router.use)
app.use('/api', require('./routes/evidence-export'));
app.use('/api', purchaseOrdersApprovalRouter);  // /api/purchase-orders/{pending-approval,:id/approve,:id/reject}
app.use('/api', purchaseOrdersRouter);  // exposes /api/purchase-orders/*
app.use('/api', costReconciliationRouter);  // /api/purchase-orders/:id/reconcile + /api/cost-changes
app.use('/api', purchaseCostReportRouter);  // /api/purchase-cost-report
// Phase 2 (2026-04-27) — Buyer-side seller picker
app.use('/api', buyerSellersRouter);  // exposes /api/buyer-sellers
// Sprint 5 (2026-04-27) — Carriers
app.use('/api', carriersRouter);  // exposes /api/carriers + /api/admin/carriers/*
// Sprint 6 (2026-04-27) — PO Returns
app.use('/api', poReturnsRouter);  // exposes /api/purchase-orders/:id/returns + /api/seller-orders/:id/returns/*
app.use('/api', poRefundsRouter);  // exposes /api/purchase-orders/:id/refunds/* + /api/seller-orders/:id/refunds/*
app.use('/api', carrierWebhooksRouter);  // Sprint 7: /api/carrier-webhooks/:carrier_code + /api/admin/carrier-webhook-events/*
// Sprint 4 — buyer-side
app.use('/api', purchaseInvoicesRouter);  // exposes /api/purchase-invoices/*
// BG/FG → Restaurant trade billing endpoints (must be on /api root for full path control)
app.use('/api', entityBillingRouter);     // /api/{brand|foodcourt}/restaurants/:id/billing-terms
app.use('/api', brandSoaRouter);          // /api/brand/soa/*
app.use('/api', brandRevenueRouter);      // /api/brand/revenue-report
app.use('/api', foodcourtSoaRouter);      // /api/foodcourt/soa/*
app.use('/api', ingredientSellerProductsRouter);  // exposes /api/ingredients/:id/seller-sources, /api/ingredient-seller-products/:id, /api/seller-catalog
app.use('/api', foodcourtProductsRouter);  // exposes /api/foodcourt-products + /api/foodcourt-product-categories + /api/foodcourt-product-option-groups
app.use('/api', foodcourtInventoryRouter);  // exposes /api/foodcourts/:foodcourtId/inventory/*
app.use('/api', productRecipeRouter);
app.use('/api/product-recipes', productRecipesRouter);
// 본사 창고 실사 (2026-10-08) — /:id 보다 먼저 잡혀야 하므로 재고아이템 라우터 앞에 둔다
app.use('/api/product-ingredients/stock-takes', require('./routes/brand-stock-takes'));
app.use('/api/product-ingredients', productIngredientsRouter);
app.use('/api', stockLedgerRouter);  // /api/{brands|restaurants}/:id/stock-ledger/* · /catalog-link/*
app.use('/api/product-recipe-categories', productRecipeCategoriesRouter);
app.use('/api', generalStockCategoriesRouter);
app.use('/api', generalStockRouter);  // Company-wide general stock routes for Brand General
app.use('/api/product-ingredient-categories', productIngredientCategoriesRouter);
app.use('/api/subscriptions', subscriptionsRouter);  // Subscriptions (dashboard)
app.use('/api/owner', require('./routes/owner-tasks'));  // 여러 매장 주인의 할 일 — 가드는 라우트마다 · docs/STORE_TASKS_DESIGN.md §6-6
app.use('/api/owner', ownerRouter);  // Restaurant Owner routes
app.use('/api/manager', require('./routes/manager-sales'));  // Manager (Brand/Foodcourt) real sales aggregation
app.use('/api/comments', commentsRouter);  // Polymorphic comments (notices, tickets)
app.use('/api/notices', noticesRouter);  // Notices (공지) system
app.use('/api/inbox', inboxRouter);  // Unified inbox (Notice + Tickets)
app.use('/api/admin/scheduler-runs', schedulerRunsRouter);  // Scheduler monitoring
app.use('/api/sales-integrations', salesIntegrationsRouter);  // 입점몰 매출보고 API 연동 설정
app.use('/api/work-manuals', workManualsRouter);  // Work Manuals (업무매뉴얼) system
app.use('/api/badge-counts', badgeCountsRouter);  // Sidebar badge counts
app.use('/api/todos', require('./routes/todos'));  // «할 일» 모아 보기 (.claude/fable-design-20261209-all-todos.md)
app.use('/api/kitchen-stations', kitchenStationsRouter);  // Kitchen station management
app.use('/api/diagnostic/autoprint', autoprintDiagnosticRouter);  // Auto-print preview + self-test
app.use('/api/print-events', require('./routes/print-events'));  // Print Visibility & Diagnostics (additive; never touches existing print path)
app.use('/api/print-diagnostics', require('./routes/print-diagnostics'));  // Print Self-Diagnose & Remote Support (read-only; 인쇄 보호파일 무접촉)
app.use('/api/system-products', systemProductsRouter);  // System products (hardware)
app.use('/api/system-product-categories', systemProductCategoriesRouter);  // System product categories
app.use('/api/system-product-option-groups', systemProductOptionGroupsRouter);  // System product option groups
app.use('/api/hardware-quotes', hardwareQuotesRouter);  // Hardware quote management
app.use('/api/restaurants', tableQRRouter);  // Table QR session management
const importRouter = require('./routes/import');
app.use('/api/import', importRouter);  // CSV data import (migration)

const aiServingRouter = require('./routes/ai-serving');
app.use('/api/ai-serving', aiServingRouter);  // Track B: AI camera serving (recognize/ready-items/reference-photos)

const contractsRouter = require('./routes/contracts');
app.use('/api/contracts', contractsRouter);  // Franchise & Tenancy contract management
const foodcourtUnitsRouter = require('./routes/foodcourt-units');
app.use('/api/foodcourts', foodcourtUnitsRouter);  // Foodcourt unit management
const foodcourtBranchesRouter = require('./routes/foodcourt-branches');
app.use('/api', foodcourtBranchesRouter);  // Foodcourt branches — mounts /foodcourts/:id/branches + /foodcourt-branches/:id
const foodcourtFloorPlansRouter = require('./routes/foodcourt-floor-plans');
app.use('/api', foodcourtFloorPlansRouter);  // Floor plans — /foodcourt-branches/:id/floor-plans + /foodcourt-floor-plans/:id + /foodcourt-units/:id/plan-position

// GitHub Webhook for Auto-Deployment (보안: System Admin 인증 필요)
const { exec } = require('child_process');
const { authenticateToken, requireRole } = require('./middleware/auth');
app.use('/api/system-logs', authenticateToken, requireRole('System Admin'), systemLogsRouter);
// 기기 오프라인 판정 기록 — 복구 때 기기가 «왜·언제» 를 올린다(docs/OFFLINE_MODE_DESIGN.md §16). 읽기는 위 system-logs(System Admin).
const offlineEventsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: limiterKey,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many reports' }
});
app.use('/api/offline-events', offlineEventsLimiter, authenticateToken, require('./routes/offline-events'));
// 소켓 인증 모니터 통계 (Phase B 강제 전환 안전 판단용 — withToken vs withoutToken 비율 + 토큰없는 클라 출처). 2026-06-16
app.get('/api/socket-auth-monitor', authenticateToken, requireRole('System Admin'), (req, res) => {
  res.json({ success: true, data: getSocketAuthStats() });
});
app.post('/api/deploy', authenticateToken, requireRole('System Admin'), (req, res) => {
  console.log('Deployment request received from:', req.user?.email);

  const deployScript = process.env.DEPLOY_SCRIPT || '/var/www/vhosts/orderhere.wor-pro.com/deploy.sh';

  exec(deployScript, (error, stdout, stderr) => {
    if (error) {
      console.error('Deployment failed:', error.message);
      return res.status(500).json({
        success: false,
        error: error.message,
        stderr: stderr
      });
    }

    console.log('Deployment completed successfully');
    console.log(stdout);

    res.json({
      success: true,
      message: 'Deployment completed successfully',
      output: stdout
    });
  });
});

// Global error handler (must be last middleware)
app.use(errorHandler);

// 데이터베이스 동기화 및 서버 시작
const PORT = process.env.PORT || 3000;

async function startServer() {
  // sequelize.sync() 가 매 실행마다 중복 unique 인덱스를 누적해 64-key 한도를
  // 터뜨리는 결함이 있어, 기본적으로 startup sync 를 끄고 인덱스 정리만 수행한다.
  // 스키마 변경이 필요하면 `node sync-database.js --alter` 를 명시적으로 실행.
  const RUN_STARTUP_SYNC = process.env.STARTUP_DB_SYNC === 'true';
  if (RUN_STARTUP_SYNC) {
    try {
      await Promise.race([
        syncDatabase(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Database sync timeout after 10s')), 10000))
      ]);
      console.log('✓ Database synchronized successfully');
    } catch (error) {
      console.error('⚠️  Database sync failed, but continuing to start server:', error.message);
    }
  } else {
    // sync 는 건너뛰되, 누적된 중복 인덱스만 정리.
    try {
      const { sequelize: seq } = require('./config/database');
      const [rows] = await seq.query(`
        SELECT TABLE_NAME, INDEX_NAME, NON_UNIQUE,
               GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME <> 'PRIMARY'
        GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE
      `);
      const groups = new Map();
      for (const r of rows) {
        const key = `${r.TABLE_NAME}::${r.cols}::${r.NON_UNIQUE}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
      }
      const dropsByTable = {};
      for (const indexes of groups.values()) {
        if (indexes.length <= 1) continue;
        indexes.sort((a, b) => {
          const aN = /_\d+$/.test(a.INDEX_NAME);
          const bN = /_\d+$/.test(b.INDEX_NAME);
          if (aN !== bN) return aN ? 1 : -1;
          return a.INDEX_NAME.length - b.INDEX_NAME.length;
        });
        const [, ...dupes] = indexes;
        for (const d of dupes) {
          if (!dropsByTable[d.TABLE_NAME]) dropsByTable[d.TABLE_NAME] = [];
          dropsByTable[d.TABLE_NAME].push(d.INDEX_NAME);
        }
      }
      if (Object.keys(dropsByTable).length > 0) {
        await seq.query('SET FOREIGN_KEY_CHECKS = 0');
        let total = 0;
        for (const [table, indexes] of Object.entries(dropsByTable)) {
          const clauses = indexes.map(i => `DROP INDEX \`${i}\``).join(', ');
          try { await seq.query(`ALTER TABLE \`${table}\` ${clauses}`); total += indexes.length; } catch (_) {}
        }
        await seq.query('SET FOREIGN_KEY_CHECKS = 1');
        if (total > 0) console.log(`✓ 중복 인덱스 ${total}개 자동 정리`);
      }
    } catch (e) {
      console.warn('⚠️ 중복 인덱스 정리 스킵:', e.message);
    }
  }

  try {
    // Initialize Socket.IO
    const io = initSocketServer(server);
    console.log('✓ Socket.IO initialized');

    // Make io available globally for routes
    app.set('io', io);
    module.exports.io = io;

    // 새 주문 푸시(order_new) — Order afterCreate 훅 1회 등록.
    // 🔒 인쇄 보호파일(orders-crud.js)을 건드리지 않으려고 라우트가 아니라 모델에 건다.
    //    트랜잭션이면 afterCommit 에서만 발화하고, await 하지 않으며, 오류를 삼킨다
    //    — 알림이 주문 생성 경로를 절대 방해하지 않는다. 상세=services/orderNotificationService.js
    try {
      const { installOrderHooks } = require('./services/orderNotificationService');
      const Order = require('./models/Order');
      console.log(installOrderHooks(Order) ? '✓ Order 알림 훅 등록(order_new)' : '· Order 알림 훅 이미 등록됨');
    } catch (e) {
      console.warn('⚠️ Order 알림 훅 등록 실패(주문 처리에는 영향 없음):', e.message);
    }

    // 정기 작업은 주인 프로세스 1개에서만 — 여러 프로세스면 청구서·SOA·발주가 두 번 생긴다(utils/schedulerOwner).
    const { isSchedulerOwner } = require('./utils/schedulerOwner');
    const SCHEDULER_OWNER = isSchedulerOwner();
    if (SCHEDULER_OWNER) {
      console.log(`✓ 스케줄러 주인: instance ${process.env.NODE_APP_INSTANCE ?? '-'} (SCHEDULER_OWNER=${process.env.SCHEDULER_OWNER ?? '-'})`);
      // Start invoice scheduler
      invoiceScheduler.start();

      // Start subscription scheduler (Trial/Unpaid/Suspended transitions)
      subscriptionScheduler.start();

      // Start demo data reset scheduler (daily at midnight, site timezone)
      demoResetScheduler.start();

      // Start monthly SOA scheduler (Sprint 4) — runs at 00:30 on the 1st of each month
      startSoaCron();

      // Start daily stats aggregation scheduler — runs daily at 00:30 SGT (UTC+8)
      dailyStatsScheduler.start();

      // Start mall sales reporting scheduler — daily 02:00 MYT, uploads 24 hourly
      // records per restaurant (last 7 days upsert) to the mall's POS sales API.
      mallSalesScheduler.start();

      // Start invoice overdue scheduler — runs daily at 02:30 UTC, transitions
      // non-subscription invoices past due_date to 'overdue' status.
      invoiceOverdueScheduler.start();

      // Start reservation scheduler — runs hourly (24h/2h reminders + no_show auto)
      reservationScheduler.start();

      // Start standing-order (정기 발주) scheduler — hourly, buyer-local 07:00 (2026-10-22 recurring-po)
      recurringPoScheduler.start(io);
      require('./services/brandStockAlertScheduler').start(io);   // 아침 재고 알림(브랜드) — 2026-11-03 phase2 §5-4

      // Start PO auto-receive scheduler — hourly, delivered + 72h → received (2026-10-30 po-auto-complete)
      require('./services/poAutoReceiveScheduler').start(io);

      // 인쇄 지킴이 — 매시 7분, 전 매장 인쇄 문제 규칙 6개 점검 → print_watch_findings (2026-11-13 Fable 설계)
      require('./services/printWatchScheduler').start();

      // 매장 확인 줄 — 매시 12분, 오늘 줄 만들기 · 지난 날 못 한 줄 «안 함» 닫기 (docs/STORE_TASKS_DESIGN.md)
      require('./services/storeTaskScheduler').start();

      // Start base64 image sweep — weekly Sunday 04:00 UTC, detects inline base64
      // images in DB columns and alerts System Admins (v3.30 perf incident guard).
      base64ImageSweep.start();
    } else {
      console.log(`· 스케줄러 안 켬 — 이 프로세스는 주인이 아님 (NODE_APP_INSTANCE=${process.env.NODE_APP_INSTANCE ?? '-'}, SCHEDULER_OWNER=${process.env.SCHEDULER_OWNER ?? '-'})`);
    }

    // 포트 충돌 체크 - PM2 환경에서는 더 유연하게 처리
    // 개발은 127.0.0.1 로만 듣는다(nginx 만 들어오게 — 상황판 개발 사이트 로그인 관문 우회 차단).
    // 운영은 기존대로 모든 주소. LISTEN_HOST 로 바꿀 수 있음.
    const LISTEN_HOST = process.env.LISTEN_HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
    server.listen(PORT, LISTEN_HOST, () => {
      console.log(`✓ Server is running on port ${PORT}`);
      console.log(`✓ Server bound to ${LISTEN_HOST}:${PORT}`);
      if (SCHEDULER_OWNER) {
        console.log('✓ Invoice scheduler is running');
        console.log('✓ Subscription scheduler is running');
      }
      console.log('✓ Socket.IO is running on all namespaces');
      console.log(`✓ Health check: http://localhost:${PORT}/api/health`);
    });

    // Handle port conflicts gracefully
    server.on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`⚠️  Port ${PORT} is already in use.`);
        console.error('✗ Another process is using this port. Please check with: lsof -i :' + PORT);
        // Don't auto-restart to avoid infinite loop - manual intervention needed
        process.exit(1);
      } else {
        console.error('✗ Server error:', error);
        process.exit(1);
      }
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
