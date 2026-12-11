'use strict';
/**
 * 안드로이드 앱 알림(FCM) — push_subscriptions.transport 칸 (VARCHAR(16) NOT NULL DEFAULT 'webpush').
 * 설계 .claude/fable-design-20261211-android-fcm-push.md (D1).
 *
 * 값: 'webpush'(브라우저 웹 알림 · 지금까지의 모든 줄) · 'fcm'(안드로이드 앱 · endpoint = FCM 토큰).
 * ENUM 아님(늘어날 수 있음). 기존 줄은 기본값 'webpush' 로 채워짐 = 종전 동작.
 * 멱등: 칸이 있으면 건너뜀. registry `deploy` — 모델이 이 칸을 읽으므로 코드보다 먼저 적용돼야 한다.
 *
 * Usage: node scripts/migrate-push-subscription-transport.js
 */
const { sequelize } = require('../config/database');

(async () => {
  try {
    const [[t]] = await sequelize.query(
      `SELECT COUNT(*) c FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'push_subscriptions'`
    );
    if (!Number(t.c)) {
      console.log('- push_subscriptions table missing (skip — model sync will create it with transport)');
    } else {
      const [[col]] = await sequelize.query(
        `SELECT COUNT(*) c FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'push_subscriptions' AND COLUMN_NAME = 'transport'`
      );
      if (Number(col.c)) {
        console.log('- push_subscriptions.transport already exists (skip)');
      } else {
        await sequelize.query(
          "ALTER TABLE push_subscriptions ADD COLUMN transport VARCHAR(16) NOT NULL DEFAULT 'webpush' AFTER user_id"
        );
        console.log('- push_subscriptions.transport added');
      }
    }
    console.log('✓ done');
  } catch (e) {
    console.log('ERROR', e.message);
    process.exit(1);
  }
  process.exit(0);
})();
