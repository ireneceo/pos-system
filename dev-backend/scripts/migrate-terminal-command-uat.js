#!/usr/bin/env node
/**
 * Migration — terminal_transactions.command 에 'preauth'·'completion'·'inquiry' 추가 (2026-12-27)
 * 설계: .claude/fable-design-20261227-ghl-uat.md §3-3 (GHL 인증 시험 7.1·7.2 · 조회 예비)
 *
 * ⛔ MODIFY ... ENUM(하드코딩 목록) 금지 — expandEnum 으로 내가 담당하는 값만 더한다.
 * 멱등: 이미 있으면 건너뜀. 행 데이터 무접촉. process.exit 필수.
 */
require('dotenv').config();
const { sequelize } = require('../config/database');
const { expandEnum } = require('./lib/enumExpand');

(async () => {
  try {
    const r = await expandEnum(sequelize, 'terminal_transactions', 'command', ['preauth', 'completion', 'inquiry']);
    if (r.added.length) console.log(`  ✓ terminal_transactions.command += ${r.added.join(', ')}`);
    else console.log('  · terminal_transactions.command 이미 최신 (건너뜀)');
    process.exit(0);
  } catch (e) {
    console.error('  ✗ migrate-terminal-command-uat 실패:', e.message);
    process.exit(1);
  }
})();
