# PurpleHere 개발서버 설정 안내

> 2026-12-21 정리 amxwo1g419f-12 — 2025-11 판(Git 자동 푸시·이 서버 안에 운영 DB 만들기·PM2 한 서버 두 프로세스 계획)은 지금 구조와 달라 지웠다.
> 옛 판이 필요하면 `git show 6648b3cdd:SETUP.md`. 규칙의 단일 진실은 `/var/www/CLAUDE.md`, 운영 배포는 `DEPLOYMENT.md`.

## 1. 서버 두 대

| | 개발서버 (이 서버) | 운영서버 (원격) |
|---|---|---|
| 주소 | dev.purplehere.com | purplehere.com |
| 백엔드 | `/var/www/dev-backend` · PM2 `dev-backend` · `server.js` · 포트 3001 | `production-backend` · PM2 `production-backend` · 포트 3002 |
| 화면 | `/var/www/dev-frontend` 소스 → `dev-frontend-build/` (nginx 가 서빙) | `production-frontend` |

- 백엔드 시작 파일은 `server.js` 하나다(`app.js` 는 없앴다). 라우트·미들웨어·스케줄러 모두 `server.js`.
- 운영 폴더는 원격 서버에만 있다. 이 서버에서 운영 코드를 직접 고치지 않는다.

## 2. 개발서버에서 자주 쓰는 명령

```bash
# 화면 빌드 + 개발서버 반영 (메모리 자리표가 안에서 감쌈 · npm run build 직접 실행 금지)
cd /var/www/dev-frontend && npm run build:dev

# 백엔드 변경 반영
pm2 restart dev-backend

# DB 구조 변경 (모델 → 테이블)
cd /var/www/dev-backend && node sync-database.js && pm2 restart dev-backend

# 검증 묶음
cd /var/www/dev-backend && node scripts/verify-all.js
```

- `sync-database.js` 로 안 되는 변경(ENUM·seed 등)은 `dev-backend/scripts/migrate-*.js` 로 쓰고 `scripts/migrations.registry.json` 에 등록한다.

## 3. 정기 작업 (crontab · irene)

| 시각 | 하는 일 |
|---|---|
| 매일 04:00 | `scripts/backup-database.sh` — 개발 DB·올린 파일 백업 → `/var/backups/dev-db/daily/` (14일 보관 · 로그 `logs/dev-backup.log`) |
| 5분마다 | `.claude/hooks/auto-save.sh timer` — 작업 자동 저장 |

실제 목록은 `crontab -l` 이 진실이다.

## 4. 운영 배포·되돌리기

- 배포: `/var/www/deploy-to-production.sh` — Irene 의 `/배포` 지시(또는 상황판 배포 버튼)로만. 안전 검사가 실패하면 배포가 막힌다.
- 되돌리기: `/var/www/rollback-production.sh <백업 시각>`.
- 자세한 순서·백업 위치: `DEPLOYMENT.md`.
