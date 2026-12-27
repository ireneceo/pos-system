'use strict';
/**
 * 매장 «오늘의 할 일» 표 5개 — 하루 일정표·줄·업무·할 일 표시 설정·미션 확인(2026-12-23) (docs/STORE_TASKS_DESIGN.md §7).
 * 표가 없을 때만 만든다(있으면 손대지 않음) — 멱등 · 데이터 넣기 0 · ENUM 0. registry `deploy`.
 * 표 이름을 글자로 적는 까닭: 배포의 dev↔운영 스키마 대조가 이 파일에서 이름을 찾아 «만들 마이그가 있다» 를 판정한다(12-27 배포 차단).
 * Usage: node scripts/migrate-store-tasks.js
 */
const db = require('../models');
const { sequelize } = require('../config/database');

const TABLES = {
  store_day_plans: db.StoreDayPlan,
  store_day_plan_rows: db.StoreDayPlanRow,
  store_tasks: db.StoreTask,
  store_todo_settings: db.StoreTodoSetting,
  store_task_checks: db.StoreTaskCheck,
};

(async () => {
  try {
    for (const [name, M] of Object.entries(TABLES)) {
      if (M.getTableName() !== name) throw new Error(`표 이름이 모델과 다름: ${name} ≠ ${M.getTableName()}`);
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
