'use strict';
/**
 * 매장 «오늘의 할 일» 표 5개 — 하루 일정표·줄·업무·할 일 표시 설정·미션 확인(2026-12-23) (docs/STORE_TASKS_DESIGN.md §7).
 * 표가 없을 때만 만든다(있으면 손대지 않음) — 멱등 · 데이터 넣기 0 · ENUM 0. registry `deploy`.
 * Usage: node scripts/migrate-store-tasks.js
 */
const db = require('../models');
const { sequelize } = require('../config/database');

(async () => {
  try {
    for (const M of [db.StoreDayPlan, db.StoreDayPlanRow, db.StoreTask, db.StoreTodoSetting, db.StoreTaskCheck]) {
      const name = M.getTableName();
      const [[t]] = await sequelize.query('SELECT COUNT(*) c FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', { replacements: [name] });
      if (!Number(t.c)) await M.sync();
      console.log(`- ${name} ${Number(t.c) ? 'exists' : 'created'}`);
    }
    console.log('✓ done');
  } catch (e) {
    console.log('ERROR', e.message);
    process.exit(1);
  }
  process.exit(0);
})();
