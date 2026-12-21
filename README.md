# Purple POS System

구독 기반 Multi-tenant restaurant management and POS system with mobile ordering capabilities.

---

## 🚀 빠른 시작

### 개발 시작하기 (Claude Code 명령어)

```bash
/dev-start          # 개발 환경 전체 컨텍스트 로드
/개발시작            # 한국어 명령어 (간단 버전)
/progress           # 현재 개발 진행 현황만 빠르게 확인
```

### 📋 개발 진행 현황 확인 (중요!)

**가장 먼저 읽어야 할 문서:**
```
/var/www/DEVELOPMENT_PLAN.md
```

이 문서에서 확인 가능:
- ✅ 완료된 작업 히스토리
- 🚧 진행 중인 작업
- 📅 예정된 작업
- 🗄️ 데이터베이스 스키마
- 🏗️ 시스템 구조
- 📁 주요 파일 목록

---

## 🏗️ Project Structure

```
/var/www/
├── dev-frontend/          # React TypeScript frontend
├── dev-backend/           # Node.js Express backend
├── dev-frontend-build/    # nginx 가 서빙하는 개발 빌드 (npm run build:dev 결과)
├── docs/                  # 설계·운영 문서
├── scripts/               # 백업·배포 보조 스크립트
└── backups/               # 백업 (not in git)
```

운영 서버는 원격(production-backend · production-frontend)에 따로 있다.

## 🚀 Tech Stack

### Frontend
- React 18 with TypeScript
- Styled Components
- React Router v6
- Context API for state management

### Backend
- Node.js with Express
- Sequelize ORM
- MySQL Database
- PM2 for process management

## 📋 Prerequisites

- Node.js 18+
- MySQL 8.0+
- PM2 (for production)

## 🔧 Setup

### 1. Clone Repository

```bash
git clone <repository-url>
cd /var/www
```

### 2. Backend Setup

```bash
cd dev-backend
npm install

# Copy and configure environment
cp .env.example .env
# Edit .env with your database credentials

# Start backend (entry = server.js)
pm2 start ecosystem.config.js   # PM2 이름 dev-backend · port 3001
# 변경 반영: pm2 restart dev-backend
```

### 3. Frontend Setup

```bash
cd dev-frontend
npm install

# 빌드 + 개발서버 반영 (npm run build 직접 실행 금지)
npm run build:dev
```

## 🗄️ Database

### Schema

```bash
cd dev-backend && node sync-database.js   # 모델 → 테이블
```

### Migrations

`sync-database.js` 로 안 되는 변경은 `dev-backend/scripts/migrate-*.js` (멱등) + `dev-backend/scripts/migrations.registry.json` 등록. 배포가 레지스트리를 읽어 실행한다.

## 📦 Deployment

### Development Server

Frontend: https://dev.purplehere.com/
Backend API: https://dev.purplehere.com/api

### Production Deployment

운영 배포는 `/var/www/deploy-to-production.sh` 하나로 한다(Irene `/배포` 지시로만 · 안전 검사 실패 시 막힘). 되돌리기는 `rollback-production.sh`. 자세한 순서는 [Deployment Guide](DEPLOYMENT.md).

## 🔐 Environment Variables

### Backend (.env)
```
DB_HOST=localhost
DB_PORT=3306
DB_NAME=your_db_name
DB_USER=your_user
DB_PASSWORD=your_password
PORT=3001
```

### Frontend (.env)
```
REACT_APP_API_URL=/api
```

## 🔄 Backup & Restore

See [Server Backup Guide](docs/SERVER_BACKUP_GUIDE.md) for detailed backup procedures.

Quick backup:
```bash
./scripts/backup-database.sh
```

## 📚 Documentation

- [Deployment Guide](DEPLOYMENT.md)
- [Schema Migration Guide](docs/SCHEMA-MIGRATION-GUIDE.md)
- [Backup Procedures](docs/SERVER_BACKUP_GUIDE.md)

## 🛠️ Development

### Type Definitions

Centralized types are in `/dev-frontend/src/types/`:
- Import types: `import { User, Order } from '@/types'`
- See [Type Guide](dev-frontend/src/types/README.md)

### Constants

Shared constants in `/dev-frontend/src/constants/`:
- Import: `import { ORDER_STATUS, PAYMENT_METHODS } from '@/constants'`

## 📝 Git Workflow

```bash
# Create feature branch
git checkout -b feature/your-feature-name

# Make changes and commit
git add .
git commit -m "Description of changes"

# Push to repository
git push origin feature/your-feature-name
```

## 🐛 Troubleshooting

### Backend won't start
- Check MySQL is running: `systemctl status mysql`
- Verify .env database credentials
- Check PM2 logs: `pm2 logs dev-backend`

### Frontend build errors
- `node_modules/.cache` 는 지우지 않는다(빌드가 5분 넘게 느려짐)
- Check TypeScript errors: `npm run typecheck`

## 📞 Support

For issues and questions, check the documentation or contact the development team.

## 📄 License

Proprietary - All rights reserved
