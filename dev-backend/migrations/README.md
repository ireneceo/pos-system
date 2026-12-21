# ⚠ 이 폴더는 실행되지 않는다 (옛 기록 — 2025-01~2026-02)

- 여기 11개 파일은 sequelize-cli 형식 옛 마이그레이션이다. `.sequelizerc`·`sequelize-cli`·`db:migrate` 가 없어 **어떤 배포·명령도 이 폴더를 실행하지 않는다.** 내용은 이미 모델(`models/`)과 DB 에 반영돼 있다.
- **새 마이그레이션을 여기에 넣지 않는다.** 새 마이그레이션 = `scripts/migrate-*.js`(멱등) + `scripts/migrations.registry.json` 에 분류(`deploy`/`manual`). 검사: `node scripts/check-migration-registry.js`.
- 이력 근거로 남겨 둔 것이라 지우지 않았다(정리 점검 amxwo1g419f-13 · 2026-12-21).
