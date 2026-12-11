/**
 * 안드로이드 앱 알림(FCM) — fable-design-20261211-android-fcm-push §6 V-1 · V-2
 *  V-1 메시지 모양·채널·유효시간·패키지 제한 (buildMessage 순수 함수)
 *  V-2 pushService 의 갈래와 오류 처리 (fcmSender.send 를 가짜로)
 *      200→sent · UNREGISTERED→expired_at · 400→만료 안 함 · 미설정→fcm_not_configured 이고 같은 사람의 웹 줄은 그대로 발송
 * Google 로 실제 발송하지 않는다.
 */
jest.mock('../server', () => ({}));
jest.mock('web-push', () => ({ setVapidDetails: jest.fn(), sendNotification: jest.fn() }));
jest.mock('../models/PushSubscription', () => ({ findAll: jest.fn() }));
jest.mock('../models/PushLog', () => ({ create: jest.fn() }));
jest.mock('../models/User', () => ({ findByPk: jest.fn() }));

const fcmSender = require('../services/fcmSender');

describe('V-1 fcmSender.buildMessage', () => {
  test('급한 카테고리 = ph_urgent · 600초 · 패키지 제한 · 문자열 data', () => {
    const m = fcmSender.buildMessage('tok123', { title: 'New order', body: '#12', category: 'order_new', url: '/restaurant/38/live-orders' }, 'com.purplehere.pos.mobile.dev');
    expect(m).toEqual({
      message: {
        token: 'tok123',
        notification: { title: 'New order', body: '#12' },
        data: { url: '/restaurant/38/live-orders', category: 'order_new' },
        android: {
          priority: 'HIGH',
          ttl: '600s',
          restricted_package_name: 'com.purplehere.pos.mobile.dev',
          notification: { channel_id: 'ph_urgent', tag: 'order_new' }
        }
      }
    });
  });

  test.each(['order_new', 'staff_call', 'kitchen_alert', 'order_status'])('%s → ph_urgent', (c) => {
    expect(fcmSender.buildMessage('t', { category: c }, 'p').message.android.notification.channel_id).toBe('ph_urgent');
  });

  test('그 밖 = ph_general · 24시간 · tag 우선 · url 기본 /', () => {
    const m = fcmSender.buildMessage('t', { title: 'x', body: 'y', category: 'po_received', tag: 'po-9' }, 'p');
    expect(m.message.android.ttl).toBe('86400s');
    expect(m.message.android.notification).toEqual({ channel_id: 'ph_general', tag: 'po-9' });
    expect(m.message.data).toEqual({ url: '/', category: 'po_received' });
  });

  test('data 값은 전부 문자열', () => {
    const m = fcmSender.buildMessage('t', { category: 'system', url: 5, title: null }, 'p');
    for (const v of Object.values(m.message.data)) expect(typeof v).toBe('string');
    expect(m.message.notification.title).toBe('');
  });

  test('설정 없으면 send 는 던지지 않고 fcm_not_configured', async () => {
    const save = { f: process.env.FCM_SERVICE_ACCOUNT_FILE, p: process.env.FCM_ANDROID_PACKAGE };
    delete process.env.FCM_SERVICE_ACCOUNT_FILE; delete process.env.FCM_ANDROID_PACKAGE;
    expect(fcmSender.isConfigured()).toBe(false);
    await expect(fcmSender.send('t', { category: 'system' })).resolves.toEqual(expect.objectContaining({ ok: false, code: 'fcm_not_configured', expired: false }));
    if (save.f !== undefined) process.env.FCM_SERVICE_ACCOUNT_FILE = save.f;
    if (save.p !== undefined) process.env.FCM_ANDROID_PACKAGE = save.p;
  });

  test('오류 코드 읽기: details.errorCode 우선', () => {
    expect(fcmSender._fcmErrorCode({ error: { status: 'NOT_FOUND', details: [{ '@type': 'x', errorCode: 'UNREGISTERED' }] } })).toBe('UNREGISTERED');
    expect(fcmSender._fcmErrorCode({ error: { status: 'INVALID_ARGUMENT' } })).toBe('INVALID_ARGUMENT');
  });
});

describe('V-2 pushService 갈래·오류 처리', () => {
  let pushService, webpush, PushSubscription, PushLog, User, sendSpy;

  beforeEach(() => {
    jest.resetModules();
    process.env.VAPID_PUBLIC_KEY = 'pub'; process.env.VAPID_PRIVATE_KEY = 'priv';
    webpush = require('web-push');
    PushSubscription = require('../models/PushSubscription');
    PushLog = require('../models/PushLog');
    User = require('../models/User');
    const fcm = require('../services/fcmSender');
    sendSpy = jest.spyOn(fcm, 'send');
    pushService = require('../services/pushService');
    webpush.sendNotification.mockReset().mockResolvedValue({});
    PushLog.create.mockReset().mockResolvedValue({});
    User.findByPk.mockReset().mockResolvedValue({ id: 7, push_enabled: true, push_muted_hours: null, notification_preferences: {}, push_store_off: null });
  });

  function sub(id, transport, endpoint) {
    return { id, transport, endpoint, p256dh: 'k', auth: 'a', update: jest.fn().mockResolvedValue({}) };
  }
  const statuses = () => PushLog.create.mock.calls.map(c => c[0].status);

  test('fcm 200 → sent · 웹 줄은 web-push 로', async () => {
    const web = sub(1, 'webpush', 'https://fcm.googleapis.com/fcm/send/x');
    const app = sub(2, 'fcm', 'TOKEN_AAAAAAAAAAAAAAAAAAAA');
    PushSubscription.findAll.mockResolvedValue([web, app]);
    sendSpy.mockResolvedValue({ ok: true });
    const r = await pushService.sendPushToUser(7, { title: 't', body: 'b', category: 'system' });
    expect(r).toEqual({ sent: 2, failed: 0, skipped: 0 });
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith('TOKEN_AAAAAAAAAAAAAAAAAAAA', expect.objectContaining({ category: 'system' }));
    expect(statuses()).toEqual(['sent', 'sent']);
  });

  test('UNREGISTERED → 줄 만료 + expired_endpoint', async () => {
    const app = sub(2, 'fcm', 'TOKEN_AAAAAAAAAAAAAAAAAAAA');
    PushSubscription.findAll.mockResolvedValue([app]);
    sendSpy.mockResolvedValue({ ok: false, code: '404:UNREGISTERED', message: 'gone', expired: true });
    const r = await pushService.sendPushToUser(7, { category: 'system' });
    expect(r.failed).toBe(1);
    expect(app.update).toHaveBeenCalledWith({ expired_at: expect.any(Date) });
    expect(statuses()).toEqual(['expired_endpoint']);
  });

  test('400 INVALID_ARGUMENT → 만료 안 함 · failed', async () => {
    const app = sub(2, 'fcm', 'TOKEN_AAAAAAAAAAAAAAAAAAAA');
    PushSubscription.findAll.mockResolvedValue([app]);
    sendSpy.mockResolvedValue({ ok: false, code: '400:INVALID_ARGUMENT', message: 'bad', expired: false });
    await pushService.sendPushToUser(7, { category: 'system' });
    expect(app.update).not.toHaveBeenCalled();
    expect(statuses()).toEqual(['failed']);
  });

  test('미설정 → fcm_not_configured 로그 · 같은 사람의 웹 줄은 그대로 발송', async () => {
    const web = sub(1, 'webpush', 'https://fcm.googleapis.com/fcm/send/x');
    const app = sub(2, 'fcm', 'TOKEN_AAAAAAAAAAAAAAAAAAAA');
    PushSubscription.findAll.mockResolvedValue([app, web]);
    sendSpy.mockResolvedValue({ ok: false, code: 'fcm_not_configured', message: 'missing', expired: false });
    const r = await pushService.sendPushToUser(7, { category: 'system' });
    expect(r).toEqual({ sent: 1, failed: 1, skipped: 0 });
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    const logs = PushLog.create.mock.calls.map(c => c[0]);
    expect(logs[0]).toEqual(expect.objectContaining({ status: 'failed', error_code: 'fcm_not_configured' }));
    expect(logs[1]).toEqual(expect.objectContaining({ status: 'sent', subscription_id: 1 }));
  });

  test('transport 없는 옛 줄(undefined)은 웹 길로', async () => {
    const old = sub(3, undefined, 'https://fcm.googleapis.com/fcm/send/y');
    PushSubscription.findAll.mockResolvedValue([old]);
    await pushService.sendPushToUser(7, { category: 'system' });
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    expect(sendSpy).not.toHaveBeenCalled();
  });
});
