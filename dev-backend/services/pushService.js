/**
 * Web Push Notification Service (v3.28+)
 *
 * Wraps web-push npm + PushSubscription/PushLog models.
 * Honors per-user notification_preferences (category on/off, shared with email) + push_muted_hours (OS push skip during quiet hours).
 * In-app socket.io emits remain unaffected by muted hours.
 *
 * Public API:
 *   sendPushToUser(userId, payload)       — single user, all active devices
 *   sendPushToRole(role, payload)         — broadcast to role
 *   sendPushToRestaurant(rid, payload)    — Restaurant Admin/Staff of given restaurant
 *   sendPushToBrand(bid, payload)         — Brand General owner
 *   sendPushToFoodcourt(fid, payload)     — Foodcourt General owner
 *   sendPushToSupplier(scid, payload)     — Supplier Admin
 *
 * Payload shape:
 *   { title, body, category, icon?, badge?, tag?, url?, data? }
 */
const webpush = require('web-push');
const { Op } = require('sequelize');
const PushSubscription = require('../models/PushSubscription');
const PushLog = require('../models/PushLog');
const User = require('../models/User');
const fcmSender = require('./fcmSender');

// Trusted push service hosts — endpoint validation guards against arbitrary URLs.
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',                // Chrome / Android
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com',                // Safari / iOS 16.4+
  'wns2-bn3p.notify.windows.com',      // Edge legacy (less common)
  'wns2-by3p.notify.windows.com',
  'wns2-pn1p.notify.windows.com'
];

let initialized = false;
function ensureInit() {
  if (initialized) return;
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    throw new Error('VAPID keys missing in env');
  }
  webpush.setVapidDetails(
    VAPID_SUBJECT || 'mailto:noreply@purplehere.com',
    VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY
  );
  initialized = true;
}

function isValidEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:') return false;
    return PUSH_SERVICE_HOSTS.some(host =>
      u.hostname === host || u.hostname.endsWith('.push.apple.com') || u.hostname.endsWith('.notify.windows.com')
    );
  } catch {
    return false;
  }
}

function isCategoryEnabled(user, category) {
  // 알림 규칙 단일 source of truth — `notification_preferences` (NotificationSettings UI 가 저장).
  // 사용자가 UI 에서 토글한 카테고리는 이메일 + 푸시 모두 동시 반영.
  // 카테고리 정의 (label/description/role visibility) 는 routes/notification-settings.js NOTIFICATION_CATEGORIES.
  // 기본 동작: 키가 없거나 undefined 면 ON (사용자가 명시적으로 OFF 한 적 없으면 보냄).
  const np = user.notification_preferences || {};
  return np[category] !== false;
}

function isMutedNow(user) {
  const cfg = user.push_muted_hours;
  if (!cfg || !cfg.enabled) return false;
  const start = Number(cfg.start);
  const end = Number(cfg.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  const tz = cfg.timezone || 'Asia/Kuala_Lumpur';
  const hourStr = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tz }).format(new Date());
  const hour = parseInt(hourStr, 10);
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  // wraps midnight, e.g. 22 → 8
  return hour >= start || hour < end;
}

/**
 * Emit in-app socket event in parallel to OS push.
 * Honors push_enabled and category gates, but NOT muted_hours — in-app toasters
 * are always allowed; muted_hours suppresses only OS-level push.
 */
function emitInApp(rooms, payload) {
  try {
    const server = require('../server');
    const io = server && server.io;
    if (!io) return;
    const ns = io.of('/notifications');
    const evt = { title: payload.title, body: payload.body, category: payload.category, url: payload.url, data: payload.data, entity: payload.entity };
    for (const room of rooms) ns.to(room).emit('notification', evt);
  } catch (e) {
    // server not yet ready or io not attached — non-fatal
  }
}

async function logPush({ user_id, subscription_id, category, title, body, status, error_code, error_message }) {
  try {
    await PushLog.create({
      user_id, subscription_id, category, title, body,
      status, error_code, error_message,
      sent_at: new Date()
    });
  } catch (e) {
    console.error('[PushLog] Failed to write log:', e.message);
  }
}

/**
 * Send push to a single user across all active subscriptions.
 * Returns { sent, failed, skipped, reason? }.
 */
/**
 * opts.storeScope (매장 번호) — 매장 알림(새 주문·예약)일 때만 준다(sendPushToRestaurant).
 *   · 화면 카드는 `user:{id}@restaurant:{rid}` 룸 = 그 사람이 «지금 그 매장을 보는» 화면에만 뜬다.
 *   · 그 사람이 그 매장 기기 알림을 껐으면(push_store_off) OS 푸시만 건너뛴다(로그 store_off).
 *   안 주면 종전대로 `user:{id}` (어느 화면에서든) — 브랜드 재고 알림·시험 발송 등.
 *   설계 .claude/fable-design-20261113-notification-store-scope.md (N2).
 */
function isStoreMuted(user, rid) {
  const list = user.push_store_off;
  if (!Array.isArray(list) || !rid) return false;
  return list.map(Number).includes(Number(rid));
}

async function sendPushToUser(userId, payload, opts = {}) {
  if (!payload || !payload.category) throw new Error('payload.category is required');
  ensureInit();
  const storeScope = opts && opts.storeScope ? Number(opts.storeScope) : null;

  const user = await User.findByPk(userId, { attributes: ['id', 'push_enabled', 'push_muted_hours', 'notification_preferences', 'push_store_off'] });
  if (!user) return { sent: 0, failed: 0, skipped: 1, reason: 'no_user' };

  if (user.push_enabled === false) {
    await logPush({ user_id: userId, category: payload.category, title: payload.title, body: payload.body, status: 'category_off' });
    return { sent: 0, failed: 0, skipped: 1, reason: 'master_off' };
  }
  if (!isCategoryEnabled(user, payload.category)) {
    await logPush({ user_id: userId, category: payload.category, title: payload.title, body: payload.body, status: 'category_off' });
    return { sent: 0, failed: 0, skipped: 1, reason: 'category_off' };
  }

  // In-app socket fires regardless of muted_hours (only OS push is suppressed).
  emitInApp([storeScope ? `user:${userId}@restaurant:${storeScope}` : `user:${userId}`], payload);

  if (storeScope && isStoreMuted(user, storeScope)) {
    await logPush({ user_id: userId, category: payload.category, title: payload.title, body: payload.body, status: 'store_off' });
    return { sent: 0, failed: 0, skipped: 1, reason: 'store_off' };
  }

  if (isMutedNow(user)) {
    await logPush({ user_id: userId, category: payload.category, title: payload.title, body: payload.body, status: 'muted' });
    return { sent: 0, failed: 0, skipped: 1, reason: 'muted' };
  }

  const subs = await PushSubscription.findAll({
    where: { user_id: userId, expired_at: null, deleted_at: null }
  });
  if (subs.length === 0) {
    await logPush({ user_id: userId, category: payload.category, title: payload.title, body: payload.body, status: 'no_subscription' });
    return { sent: 0, failed: 0, skipped: 0, reason: 'no_subscription' };
  }

  let sent = 0, failed = 0;
  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    category: payload.category,
    icon: payload.icon || '/icons/icon-192.png',
    badge: payload.badge || '/icons/badge-72.png',
    tag: payload.tag || payload.category,
    url: payload.url || '/',
    data: payload.data || {}
  });

  for (const sub of subs) {
    // 안드로이드 앱 줄(transport='fcm' · endpoint = FCM 토큰) — 판정은 위에서 끝났고 보내는 길만 다르다(D3).
    if (sub.transport === 'fcm') {
      const r = await fcmSender.send(sub.endpoint, payload);
      if (r.ok) {
        sent++;
        await logPush({ user_id: userId, subscription_id: sub.id, category: payload.category, title: payload.title, body: payload.body, status: 'sent' });
      } else {
        failed++;
        if (r.expired) await sub.update({ expired_at: new Date() });
        await logPush({ user_id: userId, subscription_id: sub.id, category: payload.category, title: payload.title, body: payload.body, status: r.expired ? 'expired_endpoint' : 'failed', error_code: r.code ? String(r.code).slice(0, 50) : null, error_message: r.message });
      }
      continue;
    }
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body);
      sent++;
      await logPush({ user_id: userId, subscription_id: sub.id, category: payload.category, title: payload.title, body: payload.body, status: 'sent' });
    } catch (err) {
      failed++;
      const code = err.statusCode ? String(err.statusCode) : null;
      const msg = err.body || err.message;
      if (code === '410' || code === '404') {
        await sub.update({ expired_at: new Date() });
        await logPush({ user_id: userId, subscription_id: sub.id, category: payload.category, title: payload.title, body: payload.body, status: 'expired_endpoint', error_code: code, error_message: msg });
      } else {
        await logPush({ user_id: userId, subscription_id: sub.id, category: payload.category, title: payload.title, body: payload.body, status: 'failed', error_code: code, error_message: msg });
      }
    }
  }
  return { sent, failed, skipped: 0 };
}

async function sendPushToRole(role, payload) {
  const users = await User.findAll({ where: { role, push_enabled: true }, attributes: ['id'] });
  let sent = 0, failed = 0;
  for (const u of users) {
    const r = await sendPushToUser(u.id, payload);
    sent += r.sent; failed += r.failed;
  }
  return { sent, failed, recipients: users.length };
}

// 매장 알림 받는 사람 = 그 매장 소속 RA·Staff ∪ 그 매장 RA·Staff 모자(연결 계정) · 켜진 계정 · push_enabled.
// 2026-11-13 전엔 소속만 봐서 연결 관리자(예: K-DINE IPC 계정이 Noodles 를 맡음)는 그 매장 알림을 못 받고,
// 원래 매장 알림이 다른 매장 화면에 떴다. 설계 .claude/fable-design-20261113-notification-store-scope.md
async function sendPushToRestaurant(restaurantId, payload) {
  const rid = Number(restaurantId);
  const { listRestaurantPeopleIds } = require('./userContexts');
  const ids = await listRestaurantPeopleIds(rid);
  const users = ids.length
    ? await User.findAll({ where: { id: { [Op.in]: ids }, push_enabled: true }, attributes: ['id'] })
    : [];
  let sent = 0, failed = 0;
  for (const u of users) {
    const r = await sendPushToUser(u.id, payload, { storeScope: rid });
    sent += r.sent; failed += r.failed;
  }
  return { sent, failed, recipients: users.length };
}

async function sendPushToBrand(brandId, payload) {
  const Brand = require('../models/Brand');
  const brand = await Brand.findByPk(brandId);
  if (!brand || !brand.owner_id) return { sent: 0, failed: 0, recipients: 0 };
  return sendPushToUser(brand.owner_id, payload);
}

async function sendPushToFoodcourt(foodcourtId, payload) {
  const Foodcourt = require('../models/Foodcourt');
  const fc = await Foodcourt.findByPk(foodcourtId);
  if (!fc || !fc.owner_id) return { sent: 0, failed: 0, recipients: 0 };
  return sendPushToUser(fc.owner_id, payload);
}

async function sendPushToSupplier(supplierCompanyId, payload) {
  const SupplierCompany = require('../models/SupplierCompany');
  const sc = await SupplierCompany.findByPk(supplierCompanyId);
  if (!sc || !sc.owner_id) return { sent: 0, failed: 0, recipients: 0 };
  return sendPushToUser(sc.owner_id, payload);
}

module.exports = {
  sendPushToUser,
  sendPushToRole,
  sendPushToRestaurant,
  sendPushToBrand,
  sendPushToFoodcourt,
  sendPushToSupplier,
  isValidEndpoint,
  isCategoryEnabled,
  isMutedNow,
  PUSH_SERVICE_HOSTS
};
