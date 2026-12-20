#!/usr/bin/env node
/**
 * Migration — users.removed_at 칸 추가 (2026-12-20 직원 «Remove» = 퇴사 처리)
 *
 * 배경: 직원 삭제(DELETE /api/users/:id)가 운영에서 500 «Column 'user_id' cannot be null».
 *       Fable 설계(.claude/fable-design-20261220-staff-remove.md): 행을 지우지 않고
 *       is_active=false + removed_at 을 찍어 출퇴근·급여·주문 기록을 보존한다.
 *       NULL 허용 · 더하기만 · 기존 행 영향 없음.
 *
 * Usage:
 *   node scripts/migrate-user-removed-at.js --dry-run
 *   node scripts/migrate-user-removed-at.js
 * 멱등성: 칸이 이미 있으면 skip.
 */

require('dotenv').config();
const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');

const DRY = process.argv.includes('--dry-run');
const log = (msg) => console.log(`[migrate-user-removed-at]${DRY ? ' [DRY]' : ''} ${msg}`);

async function run() {
  try {
    const rows = await sequelize.query(
      `SELECT COLUMN_NAME AS c FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'removed_at'`,
      { type: QueryTypes.SELECT }
    );
    if (rows.length) {
      log('skip — users.removed_at already present');
      process.exit(0);
    }
    const sql = `ALTER TABLE users ADD COLUMN removed_at DATETIME NULL DEFAULT NULL`;
    log(`적용 SQL: ${sql}`);
    if (DRY) { log('DRY-RUN — 적용 안 함'); process.exit(0); }
    await sequelize.query(sql);
    log('✓ done — users.removed_at 추가');
    process.exit(0);
  } catch (e) {
    console.error('[migrate-user-removed-at] ✗ failed:', e && e.message);
    process.exit(1);
  }
}
run();
