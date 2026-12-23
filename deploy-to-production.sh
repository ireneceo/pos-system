#!/bin/bash
#
# Remote Production Deployment Script
# 개발서버(87.106.11.184)에서 운영서버(87.106.78.146)로 배포
#
# 사용법:
#   ./deploy-to-production.sh           # 대화형 모드
#   ./deploy-to-production.sh --auto    # 자동 모드
#   ./deploy-to-production.sh --dry-run # 미리 보기 — 깨끗한 사본·안전 게이트·나갈 범위만 보고 끝 (운영 변경 없음)
#

set -e

# 한 번에 배포 하나만 (2026-10-17) — 배포 두 개가 같은 사본 폴더(~/.cache/purplehere-deploy/deploy-clean)를
#   지우고 다시 만들며 동시에 빌드해 둘 다 실패했다(01:28·01:30·01:32 세 개가 겹침). 잠금은 프로세스가 끝나면 저절로 풀린다.
exec 9>/tmp/purplehere-deploy.lock
if ! flock -n 9; then
    echo "✗ 다른 운영 배포가 이미 돌고 있습니다 — 그 배포가 끝난 뒤 다시 실행하세요. (지금 도는 것: pgrep -af deploy-to-production)"
    exit 1
fi

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# Configuration
PROD_SERVER="irene@87.106.78.146"
LOCAL_DEV_BACKEND="/var/www/dev-backend"
LOCAL_DEV_FRONTEND="/var/www/dev-frontend"
# ── 깨끗한 사본에서 배포 (2026-10-11 Irene «진행중인 거 있으면 그건 빼고 배포» · Fable FABLE.md §7) ──
#   운영에 가는 것(백엔드 rsync · 프론트 빌드 · 마이그 파일 · 배포 기록)은 **마지막 커밋의 사본**에서만 나온다.
#   작업 폴더의 미커밋 = 다른 작업방의 진행 중 일 → 배포에 안 섞인다. 작업 폴더는 읽기만 하고 건드리지 않는다
#   (커밋·stash·checkout 없음). 사본 = scripts/make-clean-source.sh (git archive HEAD).
#   LOCAL_DEV_* 는 «살아 있는 개발 환경» 이 필요한 일(dev DB·dev 서버·dev 화면 검사)에만 쓴다.
CLEAN_ROOT="${DEPLOY_CLEAN_ROOT:-$HOME/.cache/purplehere-deploy/deploy-clean}"
SRC_BACKEND="$CLEAN_ROOT/dev-backend"
SRC_FRONTEND="$CLEAN_ROOT/dev-frontend"
# 운영 경로·백업 경로·복원 함수는 롤백 스크립트와 **같은 파일**에서 읽는다 (2026-09-27 R4 — 두 벌이 갈라졌던 사고).
DEPLOY_LAYOUT="/var/www/scripts/deploy-layout.sh"
# shellcheck source=/var/www/scripts/deploy-layout.sh
source "$DEPLOY_LAYOUT" || { echo "deploy-layout.sh 를 읽지 못함: $DEPLOY_LAYOUT"; exit 1; }
REMOTE_PROD_BACKEND="$PROD_BACKEND_DIR"
REMOTE_PROD_FRONTEND="$PROD_FRONTEND_DIR"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

# Flags
AUTO_MODE=false
SKIP_BUILD=false
SKIP_SAFETY=false                  # 인쇄/주문 안전 게이트. 기본 ON(막힘). 긴급 핫픽스 시에만 --skip-safety 로 우회
SYNC_CONTENT=true                  # default ON: 랜딩/블로그 콘텐츠는 코드와 함께 운영에 반영되어야 함
SYNC_CONTENT_SINCE="90d"           # 최근 90일 발행/수정분 sync (그 이상 과거 글은 사용자가 별도 --group=N 지정)
# 미리 보기 (2026-10-24 · ~/dev-server/DEPLOY_STRUCTURE.md 5절 ②) — 상황판 배포 버튼 시험용.
#   운영 접속은 읽기·연결 확인만(SSH 연결 · .env grep · 운영 칸 순서 검사(읽기 전용) · 스키마 export 를 stdout 으로).
#   덤프·백업·빌드·rsync·마이그·재시작은 하지 않는다 — 3단계(확인) 앞에서 끝난다. 묻는 창도 띄우지 않는다.
DRY_RUN=false
DRY_BLOCKERS=""

for arg in "$@"; do
    case $arg in
        --auto) AUTO_MODE=true ;;
        --dry-run) DRY_RUN=true ;;
        --skip-build) SKIP_BUILD=true ;;
        --skip-safety) SKIP_SAFETY=true ;;         # 인쇄/주문 안전 게이트 우회 (긴급 핫픽스 전용)
        --sync-content) SYNC_CONTENT=true ;;       # 명시적 ON (기본값과 동일, 이전 호환)
        --no-sync-content) SYNC_CONTENT=false ;;   # 콘텐츠 sync 끄기 (긴급 핫픽스용)
        --sync-content-since=*) SYNC_CONTENT_SINCE="${arg#*=}" ;;  # 예: --sync-content-since=30d
    esac
done

log() { echo -e "${BLUE}[$(date +%H:%M:%S)]${NC} $1"; }
success() { echo -e "${GREEN}[OK]${NC} $1"; }
error() { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }

echo ""
echo "============================================"
echo "  Production Deployment (Remote)"
echo "  From: 개발서버 (87.106.11.184)"
echo "  To:   운영서버 (87.106.78.146)"
[ "$DRY_RUN" = true ] && echo "  Mode: DRY-RUN — 미리 보기 (운영 변경 없음)"
echo "============================================"
echo ""

# ──────────────────────────────────────────
# 1. Pre-checks
# ──────────────────────────────────────────
log "Checking SSH connection to production server..."
if ! ssh -o ConnectTimeout=5 $PROD_SERVER "echo 'Connected'" > /dev/null 2>&1; then
    error "Cannot connect to production server"
fi
success "SSH connection OK"

# 개발용 «시험 계정으로 열기»(dev-login) 비밀값은 운영 .env 에 있으면 안 된다 (~/dev-server/kit/DEV-LOGIN.md).
# 라우트는 NODE_ENV=development 일 때만 등록되지만, 비밀값 자체가 운영에 있으면 막는다(이중 방어).
log "Checking production .env has no DEV_LOGIN_SECRET..."
DEV_LOGIN_IN_PROD=$(ssh $PROD_SERVER "grep -c '^[[:space:]]*DEV_LOGIN_SECRET' $REMOTE_PROD_BACKEND/.env 2>/dev/null; true" 2>/dev/null | head -1)
if ! [[ "$DEV_LOGIN_IN_PROD" =~ ^[0-9]+$ ]]; then
    error "운영 .env 의 DEV_LOGIN_SECRET 여부를 확인하지 못했습니다(응답: '${DEV_LOGIN_IN_PROD}') — 확인 못 하면 배포하지 않습니다."
fi
if [ "$DEV_LOGIN_IN_PROD" != "0" ]; then
    error "운영 .env 에 DEV_LOGIN_SECRET 이 있습니다 — 개발 전용 값입니다. 운영 .env 에서 지운 뒤 다시 배포하세요."
fi
success "No DEV_LOGIN_SECRET in production .env"

log "Checking local dev server health..."
if ! curl -s --max-time 3 http://localhost:3001/api/health | grep -q '"status":"ok"'; then
    error "Local dev server is not healthy"
fi
success "Local dev server is healthy"

# ──────────────────────────────────────────
# 1a. 깨끗한 사본 — 마지막 커밋 그대로 (작업 폴더의 미커밋은 이번 배포에서 빠진다)
# ──────────────────────────────────────────
if [ "$SKIP_BUILD" = true ]; then
    error "--skip-build 는 더 쓰지 않습니다 — 배포는 마지막 커밋의 사본을 새로 빌드해서 보냅니다(작업 폴더 build/ 에는 미커밋 변경이 섞일 수 있음)."
fi
log "Making clean source from last commit (미커밋 = 진행 중인 일 → 이번 배포에서 뺌)..."
CLEAN_OUT=$(bash /var/www/scripts/make-clean-source.sh "$CLEAN_ROOT" 2>&1) \
    || error "깨끗한 사본 만들기 실패 — 작업 폴더 그대로 배포하지 않는다: $(echo "$CLEAN_OUT" | tail -3)"
DEPLOY_COMMIT=$(echo "$CLEAN_OUT" | awk '/^COMMIT /{print $2}')
LEFT_OUT=$(echo "$CLEAN_OUT" | awk '/^LEFT_OUT /{print $2}')
[ -n "$DEPLOY_COMMIT" ] || error "깨끗한 사본의 커밋 번호를 읽지 못했다: $CLEAN_OUT"
# 마지막 커밋이 자동 저장이면 (Fable 게이트 C1, 2026-10-11) — cron auto-save(30분 쉬면 미커밋을 «wip: auto-save» 로 커밋)는
#   진행 중인 일을 커밋으로 만든다. 그대로 사본에 들어가 «진행 중인 건 빼고» 가 깨진다(10-11 아침 점검: 일부러 미룬 키오스크
#   변경이 자동 저장 커밋으로 섞였던 사례). --auto(정기 점검·자동 배포)는 멈추고, 수동은 목록을 보여 주고 확인을 받는다.
#   2026-10-11 뒤로 자동 저장은 HEAD 가 아니라 refs/autosave/<브랜치> 에 쌓인다(서버 방 5f4293d3a) — 그래서 «마지막 커밋»
#   제목만 보면 HEAD 아래 묻힌 예전 wip 커밋을 놓친다. **이번에 새로 나갈 범위(지난 배포 커밋..이번 커밋)** 전체를 본다.
#   지난 배포 커밋 = .claude/deploy-manifest.json 의 commit. 없으면(사본 배포 첫 회) 그 기록 시각 이후 커밋으로 본다.
LAST_DEPLOY_COMMIT=$(node -e "try{const m=require('/var/www/.claude/deploy-manifest.json');process.stdout.write(m.commit||'')}catch(e){}")
if [ -n "$LAST_DEPLOY_COMMIT" ]; then
    WIP_RANGE_ARGS="${LAST_DEPLOY_COMMIT}..${DEPLOY_COMMIT}"
else
    LAST_DEPLOY_AT=$(node -e "try{const m=require('/var/www/.claude/deploy-manifest.json');process.stdout.write(m.created_at||'')}catch(e){}")
    WIP_RANGE_ARGS="--since=${LAST_DEPLOY_AT:-7 days ago} ${DEPLOY_COMMIT}"
fi
# shellcheck disable=SC2086
WIP_COMMITS=$(git -C /var/www log --format='    %h %ad %s' --date=format:'%m-%d %H:%M' $WIP_RANGE_ARGS | grep 'wip: auto-save' || true)
if [ -n "$WIP_COMMITS" ]; then
    warn "이번에 나갈 범위에 자동 저장(wip) 커밋이 있습니다 — 진행 중인 일이 섞였을 수 있음:"
    echo "$WIP_COMMITS"
    if [ "$DRY_RUN" = true ]; then
        warn "[DRY-RUN] 실제 배포라면 --auto 는 여기서 멈추고, 수동은 포함 여부를 묻습니다."
        DRY_BLOCKERS="${DRY_BLOCKERS}\n  - 나갈 범위에 자동 저장(wip) 커밋 — --auto 배포는 여기서 멈춤"
    elif [ "$AUTO_MODE" = true ]; then
        error "자동 배포(--auto) 중단 — 나갈 범위에 자동 저장(wip) 커밋이 있습니다. 그 일을 한 방이 확인하고 «/개발완료» 로 정식 커밋한 뒤, 수동 /배포 로 확인하고 내보내세요."
    else
        read -p "자동 저장 커밋을 포함해 배포할까요? (y/N): " wip_confirm
        [[ "$wip_confirm" =~ ^[Yy]$ ]] || { echo "Cancelled."; exit 0; }
    fi
fi
success "배포 대상 = 커밋 ${DEPLOY_COMMIT:0:9} ($CLEAN_ROOT)"
if [ "${LEFT_OUT:-0}" -gt 0 ]; then
    warn "작업 폴더 미커밋·미추적 ${LEFT_OUT}개는 이번 배포에서 빠집니다 (진행 중인 일 — 커밋되면 다음 배포에 나감):"
    git -C /var/www status --porcelain -- dev-backend dev-frontend desktop-pos | head -20 | sed 's/^/    /'
fi

# 미리 보기: 나갈 범위 — 게이트가 중간에 막아도 보이게 게이트 앞에서 찍는다.
if [ "$DRY_RUN" = true ]; then
    echo ""
    log "[DRY-RUN] 나갈 범위"
    if [ -n "$LAST_DEPLOY_COMMIT" ]; then
        echo "  지난 배포 커밋 ${LAST_DEPLOY_COMMIT:0:9} → 이번 ${DEPLOY_COMMIT:0:9}"
    else
        echo "  지난 배포 커밋 기록 없음 — ${LAST_DEPLOY_AT:-7 days ago} 이후 커밋으로 봄 → 이번 ${DEPLOY_COMMIT:0:9}"
    fi
    # shellcheck disable=SC2086
    SCOPE_COMMITS=$(git -C /var/www log --format='    %h %ad %s' --date=format:'%m-%d %H:%M' $WIP_RANGE_ARGS 2>/dev/null || true)
    echo "  커밋 $(echo -n "$SCOPE_COMMITS" | grep -c '^' || true)개:"
    [ -n "$SCOPE_COMMITS" ] && echo "$SCOPE_COMMITS" | head -40
    if [ -n "$LAST_DEPLOY_COMMIT" ]; then
        for AREA in dev-backend dev-frontend desktop-pos; do
            N=$(git -C /var/www diff --name-only "${LAST_DEPLOY_COMMIT}..${DEPLOY_COMMIT}" -- "$AREA" 2>/dev/null | grep -c . || true)
            echo "  바뀐 파일 ${AREA}: ${N}개"
        done
    fi
    MIG_LIST=$(cd $SRC_BACKEND && node scripts/check-migration-registry.js --list-deploy 2>/dev/null || true)
    echo "  운영에서 돌 배포 마이그(매 배포 재실행·멱등): $(echo -n "$MIG_LIST" | grep -c '[^[:space:]]' || true)개"
    REC_FILES=$(ls -1 $SRC_BACKEND/releases/*.json 2>/dev/null | xargs -r -n1 basename | tr '\n' ' ')
    echo "  배포 기록: ${REC_FILES:-(없음 — 게이트 10 이 막음)}"
    SW_NEW=$(grep -oP "SW_VERSION\s*=\s*'\K[^']+" $SRC_FRONTEND/public/sw.js 2>/dev/null | head -1)
    SW_PROD=$(curl -s --max-time 5 https://purplehere.com/sw.js 2>/dev/null | grep -oP "SW_VERSION\s*=\s*'\K[^']+" | head -1)
    echo "  화면 버전(SW): 이번 ${SW_NEW:-?} · 운영 지금 ${SW_PROD:-확인 못 함}"
    [ -n "$SW_NEW" ] && [ "$SW_NEW" = "$SW_PROD" ] && warn "[DRY-RUN] 화면 버전이 운영과 같습니다 — 프론트가 바뀌었으면 손님 화면이 옛 번들을 쓸 수 있음(게이트 10 이 기록과 대조)"
    echo ""
fi

# ──────────────────────────────────────────
# 1b. SAFETY GATE — 인쇄/주문 생명선 회귀 + 보호 파일 무결성 (운영 도달 전 마지막 자동 검사)
# ──────────────────────────────────────────
# 매장 인쇄는 영업 생명선 (CLAUDE.md 최우선). 다른 기능을 개발하다 인쇄/주문 코드를
# 실수로 건드렸으면 여기서 배포가 막힌다. 운영을 건드리기 전(backup/build 전)이라 fail-fast.
# 긴급 핫픽스로 우회가 필요하면 --skip-safety (의식적 선택, 기본은 막힘).
if [ "$SKIP_SAFETY" = true ]; then
    warn "⚠️  안전 게이트 건너뜀 (--skip-safety) — 긴급 핫픽스 모드. 인쇄/주문 회귀 미검증 상태로 배포함."
else
    # 파일·마이그 검사(1·2·3·3b·4·4b·4c·4d·4e·5·9·10)는 **운영에 갈 사본**을 본다 — 보내는 것을 검사한다.
    # 6 hydration 은 git 이 필요해 작업 폴더에서 «지난 배포..이번 배포 커밋» 범위로 본다.
    # 살아 있는 dev 서버·dev 데이터 상태를 보는 검사(7 health-check · 8 인스펙션)는 작업 폴더에서 돈다.
    cd $SRC_BACKEND

    log "Safety gate (1/10): 🔒 인쇄/주문 보호 파일 무결성..."
    if ! node scripts/check-print-guard.js --quiet; then
        error "🔒 인쇄/주문 보호 파일이 변경됨. 의도한 인쇄 변경이고 실프린터 확인까지 끝났으면
       'cd dev-backend && node scripts/check-print-guard.js --bless' 후 재배포.
       인쇄 작업이 아니었다면 변경을 되돌릴 것. (긴급 우회: --skip-safety)"
    fi
    success "보호 파일 무결성 OK (생명선 안전)"

    log "Safety gate (2/10): 🧾 인쇄 데이터 필드 계약 (세트 구성품 누락 방지)..."
    if ! node scripts/check-print-field-contract.js; then
        error "인쇄 항목 변환에서 세트 구성품 필드(set_components) 누락 — 빌/주방에 'SET' 만 찍히는 회귀. 해당 mapItem 수정 후 재배포. (긴급 우회: --skip-safety)"
    fi
    success "인쇄 필드 계약 OK (세트 구성품 전 경로 통과)"

    log "Safety gate (3/10): 🎨 디자인 단일 기준(RA=표준) — 신규 위반 차단..."
    if ! node scripts/check-design-guard.js --summary; then
        error "🎨 신규 디자인 위반 — 공용 컴포넌트(DataTable/Button/StatCard/Modal) 미사용·장식 이모지·일반 danger 에 #FF6B6B 등 CLAUDE.md '🎨 디자인 단일 기준' 위반. 공용/RA 기준으로 고칠 것. 정식 변경이면 'node scripts/check-design-guard.js --bless'. (긴급 우회: --skip-safety)"
    fi
    success "디자인 단일 기준 OK (신규 위반 0)"

    log "Safety gate (3b/10): 🈯 소스 하드코딩 — 화면 문구가 번역을 안 타는 것 차단..."
    if ! node scripts/check-i18n-hardcoded.js; then
        error "🈯 소스에 박힌 화면 문구 — 그 문구는 언어를 바꿔도 안 바뀝니다. t('네임스페이스:키') 로 옮기고 4개 언어 파일에 키를 넣으세요. 번역 대상이 아닌 데이터면 그 줄에 '/* i18n-ok: 이유 */'. 정식 정리 후면 'node scripts/check-i18n-hardcoded.js --bless'. (긴급 우회: --skip-safety)"
    fi
    success "소스 하드코딩 OK (신규 0)"

    log "Safety gate (4/10): 🛡️ 라우트 가드 (IDOR — 신규 무방비 literal /restaurant/:param 차단, 마운트프리픽스 라우터는 배럴가드+health-check 담당)..."
    if ! node scripts/check-route-guard.js --summary; then
        error "🛡️ 신규 무방비 라우트 — /restaurant/:param 에 checkRestaurantAccess 또는 인라인 매장검사(req.user.restaurant_id≠param→403) 누락 = 타매장 데이터 유출(IDOR) 위험. 소유권 검사 추가 후 재배포. 정식/예외면 'node scripts/check-route-guard.js --bless'. (긴급 우회: --skip-safety)"
    fi
    success "라우트 가드 OK (무방비 /restaurant/:param 신규 0)"

    log "Safety gate (4b/10): 🗄️ 마이그레이션 레지스트리 (배포목록 누락 = 스키마 드리프트 차단)..."
    if ! node scripts/check-migration-registry.js; then
        error "🗄️ 미분류/유령 마이그레이션 — 새 migrate-*.js 를 만들고 목록 등록을 잊으면 운영 DB 스키마가 안 맞는다. scripts/migrations.registry.json 의 deploy(멱등·매배포) 또는 manual(일회성, 이유명시) 에 추가 후 재배포. (긴급 우회: --skip-safety)"
    fi
    success "마이그레이션 레지스트리 OK (전 마이그 분류됨 — 드리프트 안전)"

    log "Safety gate (4d/10): 📎 사본에 없는 파일을 부르는 코드 (커밋된 코드가 미커밋 파일에 기대는 것 차단)..."
    if ! node scripts/check-relative-requires.js; then
        error "📎 커밋된 백엔드 코드가 사본에 없는 파일을 require 합니다 — 그 파일이 아직 커밋 안 된 진행 중 일이면 운영 백엔드가 기동 중 죽습니다. 그 파일까지 커밋되면 재배포. (긴급 우회: --skip-safety)"
    fi
    success "require 대상 전부 사본에 있음"

    # 사본 백엔드는 운영 pm2 재시작 전까지 한 번도 실행되지 않는다(health-check 는 작업 폴더 dev 서버를 때린다).
    #   자동 저장이 편집 도중 상태를 커밋했을 수 있으니 최소한 문법은 전수 확인한다(≈800파일 · 25초). Fable 게이트 C3.
    log "Safety gate (4e/10): 🧾 사본 백엔드 문법 전수 (node --check)..."
    SYNTAX_FAIL=$(find . \( -name node_modules -o -name tests -o -name logs -o -name backups -o -name uploads -o -name tmp \) -prune \
        -o -type f -name '*.js' -print0 | xargs -0 -n1 -P4 sh -c 'node --check "$0" >/dev/null 2>&1 || echo "$0"')
    if [ -n "$SYNTAX_FAIL" ]; then
        error "🧾 커밋된 백엔드 코드에 문법 오류 — 운영 백엔드가 기동 중 죽습니다:
$SYNTAX_FAIL
       (자동 저장 커밋이 편집 도중 상태를 담았을 수 있음. 고쳐서 커밋한 뒤 재배포. 긴급 우회: --skip-safety)"
    fi
    success "사본 백엔드 문법 OK"

    # 4c. 배포 마이그를 **dev DB 에서 실제로 돌려 본다** — 정적 검사(4b)는 실행이 아니다.
    #   2026-09-05: `migrate-backfill-unit-cost.js` 가 collation 충돌로 매번 즉사하고 있었는데
    #   deploy 목록에 등록돼 있었고 레지스트리 검사를 통과했다. 한 번도 실행된 적이 없어서다.
    #   ⚠ 배포는 `--all-migrations` 전수(76개 ≈ 25초). 캐시는 개발 루프(verify-all) 전용이다.
    #   사본에서 돈다 = **커밋된 레지스트리·마이그**를 dev DB 로 실행(사본의 .env 는 개발 DB 접속 — make-clean-source.sh).
    log "Safety gate (4c/10): 🧪 배포 마이그 실전 실행 (dev DB · 전수)..."
    if ! node scripts/check-deploy-ready.js --migrations-only --all-migrations; then
        error "🧪 배포 마이그가 dev 에서 죽습니다 — 운영에서도 같은 자리에서 죽습니다. 위 출력의 스크립트를 직접 돌려 고친 뒤 재배포. (긴급 우회: --skip-safety)"
    fi
    success "배포 마이그 실전 실행 통과"

    # 4f. 배포 마이그를 **운영 칸 기준**으로 순서 검사 — 4c 는 이미 칸이 있는 dev DB 라 순서 결함을 못 본다.
    #   2026-10-17: 옛 마이그가 있는 표에 model.sync() → 새 색인(initiator) 을, 그 칸을 더하는 마이그보다 먼저
    #   만들려다 운영에서 죽음 → 자동 원복. 운영 information_schema 만 읽는다(읽기 전용 prod-query).
    log "Safety gate (4f/10): 🧭 배포 마이그 운영 순서 (운영에 없는 칸을 쓰는 색인 sync 순서)..."
    if ! node scripts/check-migration-prod-order.js; then
        error "🧭 배포 마이그 순서 결함 — 운영에서 «Key column … doesn't exist» 로 죽습니다. 위 출력대로 레지스트리 순서 또는 «표 없을 때만 sync» 로 고쳐 커밋 후 재배포. (긴급 우회: --skip-safety)"
    fi
    success "배포 마이그 운영 순서 OK"

    log "Safety gate (5/10): 🕐 타임존 가드 (신규 위반 0 — 매장 타임존 규칙)..."
    if ! node scripts/timezone-check.js; then
        error "🕐 신규 타임존 위반 — 브라우저 로컬시간 사용. getTodayBounds/formatDateTime 로 교체 후 재배포. 정식이면 'node scripts/timezone-check.js --bless'. (긴급 우회: --skip-safety)"
    fi
    success "타임존 가드 OK (신규 위반 0)"

    log "Safety gate (6/10): 💧 state hydration 안전 (legacy 캐시 crash 방지)..."
    # hydration 검사는 git 으로 «바뀐 줄» 을 찾는다(/var/www 고정) — 사본엔 .git 이 없다. 그래서 작업 폴더에서
    #   **배포 델타 = 지난 배포 커밋..이번 배포 커밋** 범위로 돌린다(미커밋은 운영에 안 가므로 안 본다). Fable 게이트 C2.
    #   지난 배포 커밋 = 1a 에서 읽은 LAST_DEPLOY_COMMIT (사본 배포 첫 회엔 없음 → 경고 후 통과).
    if [ -z "$LAST_DEPLOY_COMMIT" ]; then
        warn "지난 배포 커밋 기록 없음(사본 배포 첫 회) — hydration 검사 건너뜀. 이번 배포부터 기록됨."
        HYDRATION_CMD="true"
    else
        HYDRATION_CMD="node scripts/state-hydration-check.js --range ${LAST_DEPLOY_COMMIT}..${DEPLOY_COMMIT}"
    fi
    if ! (cd $LOCAL_DEV_FRONTEND && $HYDRATION_CMD); then
        error "💧 hydration warning — 새 state field 의 defensive merge/accessor 누락 = legacy 사용자 runtime crash. /검증 0단계 가이드 참조. (긴급 우회: --skip-safety)"
    fi
    cd $LOCAL_DEV_BACKEND
    success "state hydration 안전 OK (warning 0)"

    log "Safety gate (7/10): 회귀 테스트 (health-check 전체 — 인쇄 계약 + 보안 + API)..."
    if ! node scripts/health-check.js --quiet; then
        error "회귀 테스트 실패 — 인쇄/주문/보안 등 기능 회귀 감지. 위 실패 항목 수정 후 재배포. (긴급 우회: --skip-safety)"
    fi
    success "회귀 테스트 통과 — 인쇄/주문 계약 + 전체 기능 정상"

    log "Safety gate (8/10): 인스펙션 하니스 (공급망·플랜모듈·주문돈무결성 구조 불변식)..."
    if ! node scripts/inspection/run.js; then
        error "🔎 신규 구조 위반 — 공급망(자기참조/고아/미러/카테고리)·플랜모듈(buyer 게이트)·주문돈무결성(금액재구성/멱등중복/고아결제/결제합) 불변식 위반 감지. scripts/inspection 참조. 정식/의도된 부채면 'node scripts/inspection/run.js --bless'. (긴급 우회: --skip-safety)"
    fi
    success "인스펙션 하니스 통과 — 구조 불변식 신규 위반 0"

    log "Safety gate (9/10): 🖨️ 인쇄 라우트 가드 (자동인쇄 디스패치 전 루트: 방식×프린터×native/web 실제 실행)..."
    cd $SRC_FRONTEND
    if ! node scripts/print-route-guard/run.js --quiet; then
        error "🖨️ 인쇄 라우트 회귀 — 자동인쇄 디스패치(utils/billPrint.js)가 어떤 방식/프린터 조합에서 잘못된 트랜스포트로 가거나 유령출력/누락 발생. 위 실패 루트 수정 후 재배포. 정식 라우팅 변경이면 scripts/print-route-guard/cases.js 기대값도 함께 갱신. (긴급 우회: --skip-safety)"
    fi
    success "인쇄 라우트 가드 통과 — 전 자동인쇄 루트 정상 (종이만 실기기 확인 남음)"
    cd $SRC_BACKEND

    log "Safety gate (10/10): 📋 배포 기록 (releases/*.json 7칸 — 없거나 비면 배포 차단)..."
    if ! node scripts/check-deploy-record.js; then
        error "📋 배포 기록이 없거나 필수 칸이 비었습니다. dev-backend/releases/<날짜>-<태그>.json 에
       작업중·완료·이슈·앞으로 할 것·**변경 후 바뀌는 현상**·**추가로 체크할 영역**·검증 내역을
       채우고 재배포. (긴급 우회: --skip-safety)"
    fi
    success "배포 기록 OK"

    # 1c. 배포 델타 분류 (정보성, fail 아님) — 이번 배포가 민감영역(인쇄/돈/보안/마이그레이션)에
    # 닿는지 자동 분류해 표시. Fable 게이트 대상이면 여기서 눈으로 확인된다.
    # (작업 폴더 기준이라 미커밋도 섞여 보인다 — 정보용. 실제로 나가는 것은 위 커밋 사본.)
    log "Classifying deploy delta (sensitive areas — Fable gate check)..."
    (cd $LOCAL_DEV_BACKEND && node scripts/check-sensitive-diff.js) || true
fi

# ──────────────────────────────────────────
# 2. Pre-deploy: DB Schema Comparison (dev vs prod)
# ──────────────────────────────────────────
log "Comparing DB schemas (dev vs prod)..."

# Export dev DB schema
#
# ⚠ 2026-07-13 — 예전엔 `2>/dev/null` 로 stderr 를 버렸다. compare-schema.js 는 export 실패 시
#   `exit 2` 로 죽는데, 그 사유가 사라진 채 `set -e` 가 스크립트를 **아무 말 없이 종료**시켰다
#   (실제로 반품 배포 1차 시도가 안전게이트 9/9 통과 후 여기서 조용히 죽었다).
#   fail-closed 는 맞지만 **fail-silent 는 안 된다** — 왜 안 됐는지 모르면 다음 사람이
#   `--skip-safety` 로 우회한다. 이제 ①stderr 를 보여주고 ②일시적 DB 경합은 재시도하고
#   ③그래도 실패하면 **원인을 찍고** 죽는다.
cd $LOCAL_DEV_BACKEND
rm -f /tmp/deploy_dev_schema.json

export_dev_schema() {
    local attempt=$1
    local err
    if err=$(node compare-schema.js --export --out /tmp/deploy_dev_schema.json 2>&1 >/dev/null); then
        [ -s /tmp/deploy_dev_schema.json ] && return 0
        err="산출물이 비었거나 생성되지 않음 (/tmp/deploy_dev_schema.json)"
    fi
    echo -e "  ${YELLOW}[시도 ${attempt}] dev 스키마 export 실패:${NC} ${err}" >&2
    return 1
}

SCHEMA_EXPORT_OK=false
for attempt in 1 2 3; do
    if export_dev_schema $attempt; then SCHEMA_EXPORT_OK=true; break; fi
    [ $attempt -lt 3 ] && sleep 3
done
if [ "$SCHEMA_EXPORT_OK" != true ]; then
    error "🗄️ dev 스키마 export 3회 실패 — 위 사유 참조. 스키마 대조 없이 배포하면 코드/스키마 드리프트를 못 잡는다. (DB 접속·풀 상태 확인 후 재시도)"
fi

DEV_TABLES=$(node -e "console.log(Object.keys(JSON.parse(require('fs').readFileSync('/tmp/deploy_dev_schema.json','utf-8'))).length)" 2>/dev/null) ||     error "🗄️ dev 스키마 파일을 읽지 못했다 (/tmp/deploy_dev_schema.json 손상)"

# Export prod DB schema via SSH (실패해도 배포는 계속 — 아래 if 가 없으면 경고만)
rm -f /tmp/deploy_prod_schema.json
if [ "$DRY_RUN" = true ]; then
    # 미리 보기는 운영에 파일도 남기지 않는다 — 스키마를 ssh 출력으로 받아 이 기계에만 쓴다.
    #   --out 없이(stdout)는 process.exit 가 파이프를 다 비우기 전에 끝나 JSON 이 잘린다(실측 10-24) →
    #   --out /dev/fd/3(동기 쓰기)을 ssh 출력에 잇고, 완료 안내 줄(console.log)은 버린다.
    PROD_EXPORT_ERR=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node compare-schema.js --export --out /dev/fd/3 3>&1 1>/dev/null 2>&2" 2>&1 >/tmp/deploy_prod_schema.json) || true
else
    PROD_EXPORT_ERR=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node compare-schema.js --export --out /tmp/deploy_prod_schema.json 2>&1 >/dev/null" 2>&1) || true
    scp -q $PROD_SERVER:/tmp/deploy_prod_schema.json /tmp/deploy_prod_schema.json 2>/dev/null || true
fi
[ -n "$PROD_EXPORT_ERR" ] && echo -e "  ${YELLOW}운영 스키마 export 경고:${NC} $(echo "$PROD_EXPORT_ERR" | tail -1)"

if [ -f /tmp/deploy_prod_schema.json ] && [ -s /tmp/deploy_prod_schema.json ]; then
    PROD_TABLES=$(node -e "console.log(Object.keys(JSON.parse(require('fs').readFileSync('/tmp/deploy_prod_schema.json','utf-8'))).length)")

    echo -e "  ${CYAN}Dev: ${DEV_TABLES} tables | Prod: ${PROD_TABLES} tables${NC}"

    # Compare schemas
    SCHEMA_DIFF=$(cd $LOCAL_DEV_BACKEND && node compare-schema.js --compare /tmp/deploy_dev_schema.json /tmp/deploy_prod_schema.json 2>/dev/null) || true

    if echo "$SCHEMA_DIFF" | grep -q "Schemas are identical"; then
        success "DB schemas are identical — no migration needed"
    else
        warn "DB schema differences detected:"
        echo ""
        echo "$SCHEMA_DIFF" | grep -E "^(🆕|⚠️|🔄|🗑️|   |───|Total)" | head -40
        echo ""

        # ⚠ 2026-07-12 수정 — 예전 주석("sync-database.js 가 알아서 적용")은 **거짓**이었다.
        # 배포는 sync-database.js 를 --alter 없이 부른다(안전모드 = 모델 로드만, 스키마 무변경).
        # 즉 신규 테이블/컬럼은 배포로 절대 생성되지 않는다 → 경고만 보고 진행하면 운영에 코드는
        # 새 것, 스키마는 옛 것이 된다(실제로 menu_reference_photos·recognition_logs 가 며칠간
        # 없는 채로 있었다). 스키마 변경의 유일한 경로 = scripts/migrate-*.js + registry 등록.
        # → 운영을 건드리기 전(백업·빌드·rsync 이전)에 fail-closed 로 막는다.
        # 신규 테이블/컬럼이 diff 에 뜨는 것 자체는 정상이다 — 이 시점은 마이그 실행 **전**이라
        # 등록된 마이그가 만들어 줄 테이블도 여기선 "없음"으로 보인다. 따라서 **레지스트리 마이그가
        # 그 이름을 실제로 다루는지 대조**해서, 커버되면 통과·커버 안 되면 차단한다(fail-closed).
        # (2026-07-12 Fable 지적: 무조건 차단하면 합법 배포까지 막고 --skip-safety 남용을 부른다.)
        MISSING_NAMES=$(echo "$SCHEMA_DIFF" | grep -E "^   \+ " | sed -E 's/^   \+ ([A-Za-z0-9_.]+).*/\1/' | sort -u)
        if [ -n "$MISSING_NAMES" ]; then
            UNCOVERED=""
            DEV_ONLY=""
            for NAME in $MISSING_NAMES; do
                BARE=${NAME##*.}   # table.column 형태면 컬럼명만
                # 2026-10-23 (Irene «권고대로» A) — dev DB 는 미커밋 작업(다른 방)이 만든 표·칸도 갖고 있다.
                # 배포는 커밋된 사본만 내보내므로, 사본 코드가 그 이름을 전혀 안 쓰면 운영에 없어도 무해 → 제외(경고만).
                # 표 = 사본 앱 코드(scripts·tests·node_modules 제외) 어디에도 이름이 없을 때 / 칸 = 그 표의 사본 모델에 칸 이름이 없을 때.
                if [ "$NAME" = "$BARE" ]; then
                    REF_IN="$SRC_BACKEND"
                else
                    REF_IN=$(grep -ls -- "tableName: *['\"]${NAME%%.*}['\"]" $SRC_BACKEND/models/*.js 2>/dev/null | head -1)
                    [ -z "$REF_IN" ] && REF_IN="$SRC_BACKEND"
                fi
                if ! grep -rqsw --include='*.js' --exclude-dir=node_modules --exclude-dir=scripts --exclude-dir=tests -- "$BARE" $REF_IN 2>/dev/null; then
                    DEV_ONLY="$DEV_ONLY $NAME"
                    continue
                fi
                if ! grep -rqs -- "$BARE" $SRC_BACKEND/scripts/migrate-*.js $SRC_BACKEND/scripts/sprint*-migration.js 2>/dev/null; then
                    UNCOVERED="$UNCOVERED $NAME"
                fi
            done
            [ -n "$DEV_ONLY" ] && warn "dev DB 에만 있고 이번 사본 코드는 안 쓰는 스키마(미커밋 작업 것) — 이번 배포와 무관해 제외:${DEV_ONLY}"
            if [ -n "$UNCOVERED" ]; then
                if [ "$SKIP_SAFETY" = true ]; then
                    warn "마이그가 없는 스키마 드리프트(${UNCOVERED} ) — --skip-safety 로 진행 (의식적 선택)."
                else
                    error "🗄️ 운영에 없고 **마이그레이션도 없는** 스키마 항목:${UNCOVERED} — 배포는 스키마를 만들지 않는다(sync-database 는 --alter 없이 돈다). 멱등 마이그(scripts/migrate-*.js)를 작성하고 scripts/migrations.registry.json 의 deploy 에 등록한 뒤 재배포. (긴급 우회: --skip-safety)"
                fi
            else
                success "스키마 차이는 등록된 마이그레이션이 커버함 — 배포 중 생성됨"
            fi
        fi

        if [ "$AUTO_MODE" = false ] && [ "$DRY_RUN" = false ]; then
            warn "위 차이는 registry 마이그레이션으로만 적용된다."
            read -p "Continue with deployment? (y/N): " schema_confirm
            if [[ ! "$schema_confirm" =~ ^[Yy]$ ]]; then
                echo "Cancelled."
                exit 0
            fi
        fi
    fi
else
    warn "Could not export prod schema (compare-schema.js may not exist on prod yet). Will sync after deploy."
fi

# ──────────────────────────────────────────
# 미리 보기는 여기서 끝 — 아래(덤프·백업·빌드·rsync·마이그·재시작)는 운영을 바꾼다.
# ──────────────────────────────────────────
if [ "$DRY_RUN" = true ]; then
    echo ""
    echo "============================================"
    if [ -n "$DRY_BLOCKERS" ]; then
        echo -e "${YELLOW}  DRY-RUN 끝 — 게이트는 통과했지만 실제 배포를 막을 것이 있음:${NC}"
        echo -e "$DRY_BLOCKERS"
        echo "  운영 변경 0 (덤프·백업·빌드·보내기·마이그·재시작 안 함)"
        echo "============================================"
        exit 1
    fi
    if [ "$SKIP_SAFETY" = true ]; then
        echo -e "${YELLOW}  DRY-RUN 끝 — 안전 게이트 건너뜀(--skip-safety) · 깨끗한 사본·스키마 대조만 통과 (커밋 ${DEPLOY_COMMIT:0:9})${NC}"
    else
        echo -e "${GREEN}  DRY-RUN 끝 — 깨끗한 사본·안전 게이트·스키마 대조 통과 (커밋 ${DEPLOY_COMMIT:0:9})${NC}"
    fi
    echo "  운영 변경 0 (덤프·백업·빌드·보내기·마이그·재시작 안 함)"
    echo "  남은 것(실제 배포 때만 확인됨): 빌드·실브라우저 전 화면 검사·운영 마이그·스모크"
    echo "============================================"
    exit 0
fi

# ──────────────────────────────────────────
# 3. Confirmation
# ──────────────────────────────────────────
if [ "$AUTO_MODE" = false ]; then
    echo ""
    warn "이 작업은 운영서버에 배포합니다."
    read -p "계속하시겠습니까? (y/N): " confirm
    if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
        echo "Cancelled."
        exit 0
    fi
fi

# ──────────────────────────────────────────
# 3b. DB 덤프 — **운영에 무엇이든 쓰기 전에** 되돌릴 지점을 만든다
# ──────────────────────────────────────────
# ⚠ 2026-09-05 실측: 이 단계가 **없었다.** 아래 4단계 "백업"은 코드(rsync)뿐이고 DB 는 손대지
#   않는다. DB 백업은 cron 하루 1회(03:00, /var/www/scripts/backup-database.sh) 가 전부라,
#   19:32 에 배포하면 되돌릴 지점이 16.5시간 전이었다 — 그 사이 주문·결제가 전부 사라진다.
#   이번 배포는 데이터를 바꾼다(K-소스 병합 9쌍·레시피 39줄 이동·원가 216건 채움·가격 77건).
#   마이그레이션은 자기 트랜잭션 안은 되돌리지만, 배포 후 라우트에서 도는 가격 전파는
#   "정상 동작"이라 롤백 대상이 아니다 — 그게 틀렸을 때 되돌릴 방법은 이 덤프뿐이다.
#
# 자리: 코드 rsync·백업보다 **앞**. 코드가 먼저 올라간 뒤 여기서 멈추면 디스크는 새 코드·
#   프로세스는 옛 코드인 반쪽 상태가 남고, 누가 pm2 를 재시작하면 마이그 없이 새 코드가 뜬다.
#
# 복구: gunzip -c <덤프경로> | mysql -u <DB_USER> -p<DB_PASSWORD> <DB_NAME>
# 빌드 메모리 게이트를 **운영에 손대기 전에** 기다린다 (2026-10-17 · Irene «이거 반복 안하게 조치 안돼?»).
#   예전엔 덤프·백업을 다 만든 뒤 빌드 단계에서 게이트에 막혀 실패했다(다른 솔루션 빌드·검사가 4GB+ 쓰던 중).
#   공용 규칙: 메모리 게이트가 막으면 **기다린다**(우회·강제 종료 금지). 최대 60분, 30초마다 다시 본다.
MEMGATE_WAIT_MAX=${MEMGATE_WAIT_MAX:-3600}
memgate_wait() {   # $1 = 어디서(로그용) · 두 번 부른다: 운영 덤프 전 + 빌드 직전(그 사이 다른 빌드가 시작될 수 있음 — Fable 10-17 남은 위험 1)
    local waited=0
    until bash /var/www/scripts/heavy-task-gate.sh build >/tmp/memgate.log 2>&1; do
        if [ "$waited" -ge "$MEMGATE_WAIT_MAX" ]; then
            cat /tmp/memgate.log
            error "빌드 메모리 게이트가 ${MEMGATE_WAIT_MAX}초 동안 계속 막음($1) — 다른 무거운 작업이 끝난 뒤 재배포."
        fi
        if [ "$waited" -eq 0 ]; then warn "빌드 메모리 게이트가 막는 중($1) — 기다립니다(최대 $((MEMGATE_WAIT_MAX/60))분):"; sed 's/^/    /' /tmp/memgate.log; fi
        sleep 30; waited=$((waited+30))
    done
    if [ "$waited" -gt 0 ]; then success "빌드 메모리 게이트 풀림 ($1 · ${waited}초 기다림)"; fi
}
memgate_wait "운영 덤프 전 — 운영 아직 무변경"

log "Creating pre-deploy DB dump (rollback point)..."
PREDEPLOY_DIR="$PROD_PREDEPLOY_DIR"
DUMP_FILE="$(predeploy_dump_of "$TIMESTAMP")"

# 자격증명·mysqldump 옵션은 기존 backup-database.sh 와 **같은 것**을 쓴다(두 벌 만들지 않는다).
DUMP_ERR=$(ssh $PROD_SERVER "
  set -e
  set -o pipefail   # mysqldump | gzip — pipefail 없으면 종료코드가 gzip 것이라 덤프 실패가 가려진다
  source <(grep -E '^DB_' /var/www/production-backend/.env | sed 's/^/export /')
  mkdir -p ${PREDEPLOY_DIR}
  LAST=\$(ls -t /var/backups/orderhere/daily/db_*.sql.gz 2>/dev/null | head -1)
  LASTSZ=\$( [ -n \"\$LAST\" ] && stat -c%s \"\$LAST\" || echo 0 )
  FREE=\$(df -B1 --output=avail ${PREDEPLOY_DIR} | tail -1)
  if [ \"\$LASTSZ\" -gt 0 ] && [ \"\$FREE\" -lt \$((LASTSZ * 3)) ]; then
    echo \"디스크 여유 부족: 남은 \$FREE B, 직전 덤프의 3배 필요(\$((LASTSZ*3)) B)\"; exit 1
  fi
  mysqldump -u \$DB_USER -p\$DB_PASSWORD --single-transaction --quick --lock-tables=false \
    --routines --triggers --no-tablespaces \$DB_NAME | gzip > ${DUMP_FILE}
  gzip -t ${DUMP_FILE} || { echo '덤프 파일이 깨졌습니다 (gzip -t 실패)'; exit 1; }
  SZ=\$(stat -c%s ${DUMP_FILE})
  if [ \"\$LASTSZ\" -gt 0 ] && [ \"\$SZ\" -lt \$((LASTSZ / 2)) ]; then
    echo \"덤프가 비정상적으로 작습니다: \$SZ B (직전 daily \$LASTSZ B 의 50% 미만)\"; exit 1
  fi
  echo \"OK \$SZ\"
  # 보존: 최근 10개만 (디스크 채우기 방지). daily 는 건드리지 않는다.
  ls -t ${PREDEPLOY_DIR}/db_*.sql.gz 2>/dev/null | tail -n +11 | xargs -r rm -f
" 2>&1) || error "🗄️ 배포 전 DB 덤프 실패 — 되돌릴 지점 없이 배포하지 않는다. 사유: ${DUMP_ERR}"
DUMP_SIZE=$(echo "$DUMP_ERR" | awk '/^OK /{print $2}')
success "DB 덤프 완료: ${DUMP_FILE} ($(( ${DUMP_SIZE:-0} / 1024 / 1024 )) MB) — 복구: gunzip -c <파일> | mysql -u <user> -p <db>"

# ──────────────────────────────────────────
# 4. Create backup on production server
# ──────────────────────────────────────────
# ⚠ 2026-07-13 — 예전엔 백업 cp 가 `2>/dev/null || true` 라 **실패해도 조용히 넘어가고**
#   그래도 "Backup created" 를 찍었다. 백업 없이 배포되면 **롤백이 불가능**하다.
#   이제 실패 사유를 보여주고, 백업이 실제로 만들어졌는지 **검증한 뒤에만** 진행한다.
log "Creating backup on production server..."
BK_DIR="$(backup_dir_of "$TIMESTAMP")"
BK_BACKEND="$(backup_backend_of "$TIMESTAMP")"
BK_FRONTEND="$(backup_frontend_of "$TIMESTAMP")"
ssh $PROD_SERVER "mkdir -p ${BK_DIR}" \
    || error "백업 디렉토리 생성 실패 (${BK_DIR}) — 운영 디스크·권한 확인"

# node_modules(143MB·1.4만 파일) 제외 — 재설치로 복원되므로 백업 불필요. cp -r 로 통째
# 복사하면 이 파일무더기 때문에 백업 하나가 10분+ 걸려 배포가 30분이 됐다(2026-07-16 회귀
# 수리). rsync --exclude 로 코드만 백업 → 수 초. 롤백 핵심(서버코드·package.json)은 그대로.
BK_ERR=$(ssh $PROD_SERVER "mkdir -p ${BK_BACKEND} && rsync -a --exclude=node_modules --exclude=.git $REMOTE_PROD_BACKEND/ ${BK_BACKEND}/" 2>&1) \
    || error "백엔드 백업 실패: ${BK_ERR} — 백업 없이 배포하면 롤백할 수 없다"

# 프론트 빌드 백업은 운영에 build 가 아직 없을 수 있어 경고만 (백엔드 백업이 롤백의 핵심)
FBK_ERR=$(ssh $PROD_SERVER "cp -r $REMOTE_PROD_FRONTEND/build ${BK_FRONTEND}" 2>&1) \
    || warn "프론트 빌드 백업 실패: $(echo "$FBK_ERR" | tail -1)"

# 실제로 만들어졌는지 확인 — "성공 메시지"만 찍고 넘어가지 않는다
BK_FILES=$(ssh $PROD_SERVER "find ${BK_BACKEND} -maxdepth 1 -type f 2>/dev/null | wc -l" 2>/dev/null || echo 0)
if [ "${BK_FILES:-0}" -lt 1 ]; then
    error "백업이 비어 있다 (${BK_BACKEND}) — 롤백 불가 상태로는 배포하지 않는다"
fi
success "Backup created: ${BK_DIR} (백엔드 루트 파일 ${BK_FILES}개 확인)"

# 롤백 도구를 운영에 맞춰 둔다 (2026-09-27 R4) — 코드를 건드리기 **전**에.
#   운영 rollback-production.sh 는 개발 사본과 달랐고(1월판) 이 백업 구조를 몰라 전 단계를 skip 했다.
#   배포마다 같은 두 파일(롤백 스크립트 + 경로 단일 소스)을 보내 두면 «이번 백업을 되돌리는 도구» 가 늘 짝이 맞는다.
TOOLS_ERR=$(rsync -a /var/www/rollback-production.sh $PROD_SERVER:/var/www/rollback-production.sh 2>&1 \
    && rsync -a "$DEPLOY_LAYOUT" $PROD_SERVER:/var/www/scripts/deploy-layout.sh 2>&1) \
    || error "롤백 도구 복사 실패 — 되돌릴 도구가 이 백업과 맞지 않는 상태로 배포하지 않는다: ${TOOLS_ERR}"
success "롤백 도구 동기화: /var/www/rollback-production.sh + /var/www/scripts/deploy-layout.sh"

# ──────────────────────────────────────────
# 4-1. 옛 백업 정리 (보관 기간) — **디스크가 차면 백업도 배포도 못 한다**
# ──────────────────────────────────────────
# 왜 (2026-09-07 실측): 배포마다 백업 1개(≈1.0GB)를 만들면서 **지우는 코드가 없었다.**
#   운영에 210개가 쌓여 /var/www/backups 가 **134G** — 디스크 169G/232G(73%) 의 대부분이다.
#   하루 3배포면 3GB/일이라 남은 64G 로 약 3주 뒤 가득 찬다. 주간 보안 리포트가 권한
#   `journalctl --vacuum` 은 364MB 라 원인과 무관했다.
#
# 2026-09-24 30일 → **7일**: 규칙은 정상이었고 «지울 게 없었을» 뿐이다. 9월 한 달에 121번 배포해
#   30일 이내 백업만 120G 였다(전체 147개·148G · 디스크 81%). 하루 3~6배포인 곳에서 30일치를
#   통째로 들고 있을 이유가 없고, 롤백은 사실상 직전 것을 쓴다. 최신 N개 보존은 그대로라
#   배포가 뜸해도 롤백 대상은 남는다. 되돌리려면 이 값만 30 으로.
# 보관 규칙: **최근 ${BACKUP_KEEP_DAYS}일** 은 무조건 남기고, 그보다 오래됐어도
#   **최신 ${BACKUP_KEEP_MIN}개** 는 남긴다(배포가 뜸한 기간에 롤백 대상이 사라지지 않게).
# 방금 만든 백업은 정의상 최신이라 절대 지워지지 않는다.
# 실패해도 배포를 막지 않는다 — 정리는 부수 작업이고, 백업 생성은 위에서 이미 검증됐다.
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-7}"
BACKUP_KEEP_MIN="${BACKUP_KEEP_MIN:-10}"
PRUNE_OUT=$(ssh $PROD_SERVER "
  cd /var/www/backups 2>/dev/null || exit 0
  # ⛔ **배포 백업 형식(YYYYmmdd_HHMMSS)만** 손댄다. 같은 폴더에 claude-history ·
  #    data-migrations · dev-daily · PRErestore_* 처럼 사람이 만든 것이 섞여 있다(실측 12개·707MB).
  #    이름만 보고 정렬하면 그것들이 '최신'으로 뽑혀 진짜 최신 백업이 보호를 잃는다
  #    (2026-09-07 시뮬레이션에서 실제로 그렇게 나와 잡았다).
  LIST=\$(ls -1d */ 2>/dev/null | tr -d '/' | grep -E '^[0-9]{8}_[0-9]{6}$' | sort -r)
  # KEEP 는 **공백 한 줄**이어야 한다. head 결과는 줄바꿈 구분이라 아래 case 의
  #   " $d " 패턴이 첫/끝 항목 말고는 하나도 안 맞았다 = 최신 N개 보호가 사실상 없었다
  #   (2026-09-07 상위 검증 지적. 시뮬레이션으로 재현하고 고쳤다.)
  KEEP=\$(echo \"\$LIST\" | head -${BACKUP_KEEP_MIN} | tr '\\n' ' ')
  FREED=0; N=0
  for d in \$LIST; do
    case \" \$KEEP \" in *\" \$d \"*) continue;; esac
    DAY=\$(echo \"\$d\" | cut -c1-8)
    EPOCH=\$(date -d \"\$DAY\" +%s 2>/dev/null) || continue
    AGE=\$(( ( \$(date +%s) - \$EPOCH ) / 86400 ))
    if [ \"\$AGE\" -gt ${BACKUP_KEEP_DAYS} ]; then
      SZ=\$(du -sm \"\$d\" 2>/dev/null | cut -f1); FREED=\$((FREED+SZ)); N=\$((N+1))
      rm -rf \"\$d\"
    fi
  done
  echo \"\$N \$FREED\"
" 2>&1) || PRUNE_OUT=""
PRUNE_N=$(echo "$PRUNE_OUT" | tail -1 | awk '{print $1}')
PRUNE_MB=$(echo "$PRUNE_OUT" | tail -1 | awk '{print $2}')
if [ -n "${PRUNE_N:-}" ] && [ "${PRUNE_N:-0}" -gt 0 ] 2>/dev/null; then
    success "옛 백업 ${PRUNE_N}개 정리 (${PRUNE_MB}MB 확보 · ${BACKUP_KEEP_DAYS}일 초과분, 최신 ${BACKUP_KEEP_MIN}개는 보존)"
else
    log "옛 백업 정리: 지울 것 없음 (${BACKUP_KEEP_DAYS}일 이내 또는 최신 ${BACKUP_KEEP_MIN}개)"
fi

# 디스크가 이미 빠듯하면 다음 배포가 백업에서 죽는다 — 미리 알린다(차단은 아님).
DISK_PCT=$(ssh $PROD_SERVER "df --output=pcent / | tail -1 | tr -dc '0-9'" 2>/dev/null || echo 0)
if [ "${DISK_PCT:-0}" -ge 85 ] 2>/dev/null; then
    warn "운영 디스크 ${DISK_PCT}% — 백업 보관일수를 줄이거나(BACKUP_KEEP_DAYS) 다른 큰 폴더를 확인하세요"
fi

# ──────────────────────────────────────────
# 5. Build frontend locally
# ──────────────────────────────────────────
# 사본의 deploy-dev.sh 는 자기 폴더(SCRIPT_DIR) 기준이라 **사본에서 빌드**하고, 그 결과를 dev nginx 폴더에도
# 올린다 → 아래 mount sweep 이 «운영에 갈 바로 그 번들» 을 검사한다. 그 대신 배포 뒤 개발서버 화면은
# 커밋된 상태로 보인다 — 진행 중인 방은 이어서 일할 때 자기 build:dev 로 다시 올리면 된다.
memgate_wait "빌드 직전"
log "Building frontend from clean source (commit ${DEPLOY_COMMIT:0:9})..."
cd $SRC_FRONTEND
npm run build:dev > /tmp/build.log 2>&1 || {
    error "Frontend build failed. Check /tmp/build.log"
}
# 빌드 안의 node 가 메모리로 죽어도 react-scripts 는 «Compiled with warnings» 로 exit 0 을 낼 수 있다
#   (2026-10-23 실측: 타입 검사기 SIGABRT 뒤 번들이 그대로 나옴). 그런 빌드는 «통과» 가 아니다.
if grep -qE "heap out of memory|RpcIpcMessagePortClosedError|Ineffective mark-compacts" /tmp/build.log; then
    grep -nE "heap out of memory|RpcIpcMessagePortClosedError|Ineffective mark-compacts" /tmp/build.log | head -5
    error "빌드 중 node 가 메모리 부족으로 죽음(위 줄) — exit 0 이어도 실패로 본다. 다른 무거운 작업이 끝난 뒤 재배포. Check /tmp/build.log"
fi
success "Frontend built successfully (clean source)"

# ──────────────────────────────────────────
# 5b. POST-BUILD SAFETY GATE — 실브라우저 mount sweep (fail-closed)
# build 통과 ≠ runtime 안전 (v3.37 TDZ 크래시 교훈 — CLAUDE.md CRITICAL).
# 방금 dev 에 배포된 번들(build:dev = dev nginx 서빙)을 Playwright 로 실제 mount 해
# 운영 critical 페이지 크래시/console.error/ErrorBoundary 를 잡는다. (~5분)
# ──────────────────────────────────────────
if [ "$SKIP_SAFETY" = true ]; then
    warn "⚠️  mount sweep 건너뜀 (--skip-safety)"
else
    # 2026-09-06: verify-all 이 **서빙 중인 번들 지문**으로 sweep 결과를 캐시한다. 방금 빌드한
    #   번들이 직전 통과와 바이트 동일하면 즉시 통과로 재사용된다(sweep 은 번들만 보므로 안전).
    #   번들이 한 바이트라도 다르면 무조건 11분 전수를 돈다. 강제 전수는 `--no-sweep-cache`.
    log "Post-build gate: 실브라우저 mount sweep (RA+BG 전 페이지 크래시 0)..."
    cd $LOCAL_DEV_BACKEND
    if ! node scripts/verify-all.js --only mount; then
        error "실브라우저 mount 실패 — 운영 critical 페이지 크래시/console.error 감지 (build 는 통과했어도 runtime 사고). 수정 후 재배포. (긴급 우회: --skip-safety)"
    fi
    success "mount sweep 통과 — 실브라우저 크래시 0"
fi

# ──────────────────────────────────────────
# 6. Sync backend to production
# ──────────────────────────────────────────
log "Syncing backend to production server..."
# ⚠ `logs/` 통째 제외 (2026-09-06). `--exclude '*.log'` 만으로는 부족했다 — 운영이 스스로
#   남기는 **감사 로그가 .json** 이라(예: converge-unit-model-*.json) `--delete` 가 그걸
#   지웠다. 로그는 각 서버의 런타임 산출물이지 배포물이 아니다. 개발기의
#   `logs/deploy-<ts>/` 도 운영에 갈 이유가 없다.
# `_tmp_*`·`tmp/` 제외 (2026-09-27 R5) — 개발 중 임시 스크립트(`_tmp_uname.js` 가 운영에 복사된 적 있음)와
#   개발기 `tmp/`(2025-11 빈 파일, 코드 참조 0)는 배포물이 아니다.
# ── 자동 원복 (2026-09-27 R4) ─────────────────────────────
#   여기부터 pm2 재시작 성공까지는 **운영 디스크가 새 코드**다. 이 구간에서 어디서든 멈추면(set -e·error·Ctrl+C)
#   디스크는 새 코드 · 프로세스는 옛 코드인 반쪽 상태가 남고, 다음 재시작 때 검증 안 된 조합이 뜬다.
#   → 이 구간에서 실패로 끝나면 **이번 백업으로 코드(백엔드·프론트)를 되돌리고** 실패로 끝낸다.
#   DB 는 되돌리지 않는다(마이그는 expand-only·자기 트랜잭션 · 데이터 복원은 사람 판단) — 덤프 경로를 알린다.
# 운영에만 있어야 하는 «git 이 추적하지 않는» 파일 보호 (2026-10-11 깨끗한 사본 전환):
#   예전엔 작업 폴더를 통째로 보내 무시 파일(config/qz-cert/private-key.pem = QZ 인쇄 서명 키 · backups/ ·
#   옛 *.sql 등)도 같이 갔다. 사본엔 그것들이 없으므로 그대로 --delete 하면 **운영에서 지워진다**(키가 지워지면
#   인쇄 서명이 깨진다). → 작업 폴더의 무시 파일 목록을 rsync 제외로 넘겨 운영 사본을 그대로 둔다(보내지도 지우지도 않음).
PROTECT_LIST=$(mktemp)
git -C "$LOCAL_DEV_BACKEND" ls-files --others --ignored --exclude-standard --directory 2>/dev/null \
    | sed 's#^#/#' > "$PROTECT_LIST" \
    || error "무시 파일 목록을 만들지 못했다 — 운영의 키·설정 파일을 지울 수 있어 배포하지 않는다"
grep -qx '/config/qz-cert/private-key.pem' "$PROTECT_LIST" \
    || error "보호 목록에 QZ 서명 키(config/qz-cert/private-key.pem)가 없다 — 목록 생성이 이상하다. 배포 중단."
log "운영 보호(무시 파일) $(wc -l < "$PROTECT_LIST")개 — 보내지도 지우지도 않음"

DEPLOY_CODE_TOUCHED=false
auto_restore_on_exit() {
    local rc=$?
    if [ $rc -ne 0 ] && [ "$DEPLOY_CODE_TOUCHED" = true ]; then
        DEPLOY_CODE_TOUCHED=false
        trap - EXIT
        echo -e "${RED}[AUTO-RESTORE]${NC} 코드 복사 뒤 배포가 실패했다(exit $rc) — 백업 ${TIMESTAMP} 으로 코드 원복"
        # 복원 함수는 이 개발기의 deploy-layout.sh 를 표준입력으로 보내 실행한다 — 운영에 파일이 없어도 같은 규칙.
        if { cat "$DEPLOY_LAYOUT"; echo "restore_code_from_backup '${TIMESTAMP}' && pm2 restart production-backend"; } \
            | ssh $PROD_SERVER "bash -s"; then
            echo -e "${YELLOW}[AUTO-RESTORE]${NC} 코드 원복 완료 · 백엔드 재시작. DB 는 그대로 — 필요하면 덤프: $(predeploy_dump_of "$TIMESTAMP")"
        else
            echo -e "${RED}[AUTO-RESTORE]${NC} 자동 원복 실패 — 수동: ssh $PROD_SERVER 'sudo /var/www/rollback-production.sh ${TIMESTAMP}'"
        fi
        exit $rc
    fi
}
trap auto_restore_on_exit EXIT
DEPLOY_CODE_TOUCHED=true

BACKEND_RSYNC_LOG=$(rsync -avz --delete \
    --exclude 'node_modules' \
    --exclude '.env' \
    --exclude 'uploads' \
    --exclude 'logs/' \
    --exclude '*.log' \
    --exclude '_tmp_*' \
    --exclude 'tmp/' \
    --exclude-from="$PROTECT_LIST" \
    $SRC_BACKEND/ $PROD_SERVER:$REMOTE_PROD_BACKEND/ 2>&1)
BACKEND_RSYNC_EXIT=$?
if [ $BACKEND_RSYNC_EXIT -ne 0 ]; then
    error "Backend rsync failed (exit code: $BACKEND_RSYNC_EXIT)"
fi
BACKEND_FILE_COUNT=$(echo "$BACKEND_RSYNC_LOG" | grep -cE '^\S' 2>/dev/null || echo 0)
success "Backend synced ($BACKEND_FILE_COUNT files transferred)"

# ──────────────────────────────────────────
# 6b. Verify critical backend files on production
# ──────────────────────────────────────────
log "Verifying critical backend files on production..."
VERIFY_FAIL=0

# Compare file sizes of key backend files
for CHECK_FILE in "server.js" "routes/invoices.js" "models/Invoice.js" "services/invoiceScheduler.js"; do
    LOCAL_SIZE=$(stat -c%s "$SRC_BACKEND/$CHECK_FILE" 2>/dev/null || echo "0")
    REMOTE_SIZE=$(ssh $PROD_SERVER "stat -c%s $REMOTE_PROD_BACKEND/$CHECK_FILE" 2>/dev/null || echo "0")
    if [ "$LOCAL_SIZE" != "$REMOTE_SIZE" ]; then
        warn "  Size mismatch: $CHECK_FILE (dev: $LOCAL_SIZE, prod: $REMOTE_SIZE)"
        VERIFY_FAIL=$((VERIFY_FAIL + 1))
    fi
done

if [ $VERIFY_FAIL -eq 0 ]; then
    success "Critical backend files verified"
else
    warn "$VERIFY_FAIL file(s) have size mismatches — may need manual check"
fi

# ──────────────────────────────────────────
# 7. Sync frontend build to production
# ──────────────────────────────────────────
log "Syncing frontend build to production server..."
# NOTE: --delete would wipe build/desktop/ (the Windows installer .exe lives in
# dev-frontend-build/desktop/, NOT in the fresh npm build). Exclude it here and
# sync it separately below so the native app installer is never removed/regressed.
# ⚠ rsync 직전 산출물 검사 (2026-07-12 사고 후 추가 — fail-closed)
# 사고: 배포가 도는 동안 다른 창에서 build:dev 를 돌렸다. react-scripts 는 시작 시 build/ 를
# 비우는데 그 빌드가 타입에러로 실패 → index.html 이 사라진 상태에서 이 rsync(--delete)가
# 그 빈 폴더를 운영에 밀어넣었다 → 운영 전 페이지 404. 빌드 성공(5단계)과 rsync(7단계) 사이에
# 산출물이 바뀔 수 있으므로 **보내기 직전에** 다시 확인한다.
if [ ! -f "$SRC_FRONTEND/build/index.html" ]; then
    error "빌드 산출물에 index.html 이 없다 — 배포 중 다른 빌드가 build/ 를 비웠을 수 있음. 운영에 빈 폴더를 rsync 하면 전 페이지 404. 빌드 재실행 후 재배포."
fi
if [ ! -d "$SRC_FRONTEND/build/static/js" ] || [ -z "$(ls -A $SRC_FRONTEND/build/static/js 2>/dev/null)" ]; then
    error "빌드 산출물에 JS 번들이 없다 — 깨진 빌드를 운영에 보낼 뻔했다. 빌드 재실행 후 재배포."
fi
success "빌드 산출물 검사 통과 (index.html + JS 번들 존재)"

FRONTEND_RSYNC_LOG=$(rsync -avz --delete --exclude 'desktop' \
    $SRC_FRONTEND/build/ $PROD_SERVER:$REMOTE_PROD_FRONTEND/build/ 2>&1)
FRONTEND_RSYNC_EXIT=$?
if [ $FRONTEND_RSYNC_EXIT -ne 0 ]; then
    error "Frontend rsync failed (exit code: $FRONTEND_RSYNC_EXIT)"
fi
FRONTEND_FILE_COUNT=$(echo "$FRONTEND_RSYNC_LOG" | grep -cE '^\S' 2>/dev/null || echo 0)
success "Frontend synced ($FRONTEND_FILE_COUNT files transferred)"

# 7a. Sync desktop app installer (Windows .exe) — served at /desktop/*.
# Source is the nginx-served dev build dir (dev-frontend-build/desktop/), which
# holds the wine-built PurplePOS-Setup.exe + blockmap + latest.yml (auto-updater).
# No --delete: additive, keeps prior versions for electron-updater rollback.
DESKTOP_SRC="/var/www/dev-frontend-build/desktop"
if [ -d "$DESKTOP_SRC" ]; then
    log "Syncing desktop app installer to production..."
    DESKTOP_RSYNC_LOG=$(rsync -avz \
        "$DESKTOP_SRC/" "$PROD_SERVER:$REMOTE_PROD_FRONTEND/build/desktop/" 2>&1)
    if [ $? -ne 0 ]; then
        warn "Desktop installer rsync failed — Windows app download may be stale"
    else
        DESKTOP_FILE_COUNT=$(echo "$DESKTOP_RSYNC_LOG" | grep -cE '^\S' 2>/dev/null || echo 0)
        success "Desktop installer synced ($DESKTOP_FILE_COUNT files)"
    fi
else
    log "No desktop installer dir ($DESKTOP_SRC) — skipping"
fi

# ──────────────────────────────────────────
# 7b. Verify frontend build hash matches
# ──────────────────────────────────────────
log "Verifying frontend build integrity..."
LOCAL_MAIN_JS=$(ls -1 $SRC_FRONTEND/build/static/js/main.*.js 2>/dev/null | head -1)
if [ -n "$LOCAL_MAIN_JS" ]; then
    LOCAL_MAIN_NAME=$(basename "$LOCAL_MAIN_JS")
    REMOTE_EXISTS=$(ssh $PROD_SERVER "ls $REMOTE_PROD_FRONTEND/build/static/js/$LOCAL_MAIN_NAME 2>/dev/null && echo 'YES' || echo 'NO'")
    if echo "$REMOTE_EXISTS" | grep -q "YES"; then
        success "Frontend main.js hash match: $LOCAL_MAIN_NAME"
    else
        warn "Frontend main.js not found on production! Expected: $LOCAL_MAIN_NAME"
        warn "  Prod JS files:"
        ssh $PROD_SERVER "ls $REMOTE_PROD_FRONTEND/build/static/js/main.*.js 2>/dev/null" || echo "  (none found)"
    fi
fi

# ──────────────────────────────────────────
# 8. Install dependencies on production
# ──────────────────────────────────────────
log "Installing dependencies on production server..."
ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && npm install --production --silent"
success "Dependencies installed"

# ──────────────────────────────────────────
# 9. Sync database schema (ALTER TABLE for new/changed columns)
# ──────────────────────────────────────────
log "Syncing database schema on production server..."
SYNC_OUTPUT=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node sync-database.js 2>&1") || true
SYNC_EXIT=$?

# Show sync results
if echo "$SYNC_OUTPUT" | grep -q "models synchronized successfully"; then
    SYNCED=$(echo "$SYNC_OUTPUT" | grep -oP '\d+ models synchronized' | head -1)
    success "Database schema synced ($SYNCED)"
fi

if echo "$SYNC_OUTPUT" | grep -q "⚠️"; then
    warn "Some models had sync issues:"
    echo "$SYNC_OUTPUT" | grep "⚠️" | head -10
fi

if echo "$SYNC_OUTPUT" | grep -q "✗ Unable to sync"; then
    warn "Database sync failed! Check manually:"
    echo "$SYNC_OUTPUT" | grep "✗"
fi

# 9a. Run data migration (if exists)
# ──────────────────────────────────────────
MIGRATE_FILE="migrate-2026-03-18.js"
if ssh $PROD_SERVER "test -f $REMOTE_PROD_BACKEND/$MIGRATE_FILE"; then
    log "Running data migration ($MIGRATE_FILE)..."
    MIGRATE_OUTPUT=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node $MIGRATE_FILE 2>&1") || true
    if echo "$MIGRATE_OUTPUT" | grep -q "Migration 완료"; then
        success "Data migration completed"
    else
        warn "Migration output:"
        echo "$MIGRATE_OUTPUT" | head -15
    fi
fi

# ──────────────────────────────────────────
# 9a-2. Run deploy-time migrations (idempotent)
#
# 목록의 단일 소스 = scripts/migrations.registry.json 의 `deploy` 배열 (순서 = FK 의존성).
# 예전엔 여기 하드코딩돼 있어, 새 migrate-*.js 를 만들고 목록 추가를 잊으면 운영 스키마 드리프트가
# 났다([[reference_deploy_schema_drift]]). 이제 check-migration-registry.js 가 미분류 마이그를
# 배포 전(안전 게이트)에 fail-closed 로 잡고, 실행 목록은 레지스트리에서 읽는다.
#
# sync-database.js 는 model→table 컬럼 ALTER 만 한다. 이 스크립트들은 그 밖의 것을 처리:
#   - seed 행 INSERT (예: Sprint5 carrier 5개) · ENUM 값 ALTER (예: Sprint6 'delivered')
# 전부 멱등(재실행 안전). manual(일회성/의도적 제외) 은 레지스트리 `manual` 에 이유와 함께 분리.
#   예) migrate-staff-payment-void-perms.js = 재실행 시 직원 결제·취소 권한 재부여 문제로 제외.
# ──────────────────────────────────────────
cd $SRC_BACKEND   # 실행 목록 = 커밋된 레지스트리 (운영에 보낸 파일과 같은 것)
DEPLOY_MIGRATIONS=$(node scripts/check-migration-registry.js --list-deploy)
if [ $? -ne 0 ] || [ -z "$DEPLOY_MIGRATIONS" ]; then
    error "마이그레이션 레지스트리 검사 실패 — 미분류/유령 마이그가 있어 배포 목록을 확정할 수 없음. 'node scripts/check-migration-registry.js' 로 확인 후 registry.json 정리. (안전 게이트에서 이미 걸렸어야 함)"
fi
# ⚠ 루프 안의 ssh 는 반드시 `ssh -n` (2026-07-12 사고 후 수정).
# 근본: `while read` 가 stdin 으로 목록을 읽는데, 루프 첫 바퀴의 ssh 가 그 stdin 을 통째로
# 삼켜버려 **항상 첫 마이그 1개만 실행되고 나머지 41개는 조용히 건너뛰었다**. 2026-07-11
# 임대료 배포에서 migrate-rent-category.js 가 "실행 안 됨"으로 보였던 것이 바로 이것이다
# (레지스트리 등록은 정상이었다). -n = ssh 가 stdin 을 /dev/null 로 읽게 함.
# 마이그 출력은 **성공·실패 무관** 파일로 남긴다 (2026-09-06 Fable 절단면).
#   그동안 성공 출력은 변수에 담긴 채 버려져, `[demo-unverified] 대상 N건` 같은 실행 결과가
#   배포 로그 어디에도 없었다.
MIG_LOG_DIR="$LOCAL_DEV_BACKEND/logs/deploy-${TIMESTAMP}"
mkdir -p "$MIG_LOG_DIR"

MIG_RAN=0
while IFS= read -r MIG_NAME; do
    [ -z "$MIG_NAME" ] && continue
    SPRINT_MIG="scripts/$MIG_NAME"
    if ssh -n $PROD_SERVER "test -f $REMOTE_PROD_BACKEND/$SPRINT_MIG"; then
        log "Running $MIG_NAME..."
        # 종료코드로 성공/실패를 판정한다. 예전엔 출력 문자열 grep(휴리스틱)만 봐서, 마이그가
        # exit 1 로 죽어도 warn 으로 흘러갔다(2026-07-12 Fable 지적). 실패면 배포를 세운다.
        # ⛔ `set -e`(:11) 아래에서 `VAR=$(cmd)` 는 cmd 의 종료코드를 그대로 가지므로,
        #   마이그가 exit≠0 이면 **이 줄에서 스크립트가 아무 말 없이 끝난다** — 바로 아래
        #   실패 출력 블록에 닿지도 못한다. 2026-09-06 배포가 두 번 연속 그렇게 침묵으로
        #   죽었다(사유는 운영에서 마이그를 직접 돌려서야 알았다). `|| SPRINT_EXIT=$?` 형태는
        #   `set -e` 면제 문맥이라 실패해도 계속 진행해 사유를 찍을 수 있다.
        #   fail-closed 는 유지, fail-silent 만 없앤다 ([[reference_deploy_gate_fail_loud]]).
        SPRINT_EXIT=0
        SPRINT_OUTPUT=$(ssh -n $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node $SPRINT_MIG 2>&1") || SPRINT_EXIT=$?
        printf '%s\n' "$SPRINT_OUTPUT" > "$MIG_LOG_DIR/${MIG_NAME}.log"
        if [ $SPRINT_EXIT -ne 0 ]; then
            # ⚠ 2026-09-05: 여기서 로그가 끊겨 **왜 죽었는지 배포 로그만 보고는 알 수 없었다.**
            #   `error` 가 즉시 종료하는데 그 앞의 echo 가 파이프(`| tail`)라 버퍼에 남아 사라졌다.
            #   실패 사유는 배포 로그에 반드시 남아야 한다 — fail-closed 는 맞되 fail-silent 금지
            #   ([[reference_deploy_gate_fail_loud]]). 파이프를 없애고 직접 찍는다.
            echo ""
            echo "─── $MIG_NAME 실패 출력 (마지막 25줄) ───"
            printf '%s\n' "$SPRINT_OUTPUT" | tail -25
            echo "───────────────────────────────────────"
            error "🗄️ 마이그레이션 실패: $MIG_NAME (exit $SPRINT_EXIT) — 운영 스키마가 어중간해질 수 있다. 원인 수정 후 재배포."
        fi
        # 성공 출력도 남긴다 — 마이그가 실제로 무엇을 했는지(건수)가 배포 로그에 보여야 한다.
        printf '%s\n' "$SPRINT_OUTPUT" | grep -v '^\[dotenv' | tail -3 | sed 's/^/    | /'
        success "$MIG_NAME completed"
    else
        warn "$MIG_NAME not found on prod — copying from dev..."
        # scp 도 ssh 계열이라 stdin 을 삼킨다 → 루프 목록이 사라진다. </dev/null 로 차단. (2026-07-12)
        scp -q "$SRC_BACKEND/$SPRINT_MIG" "$PROD_SERVER:$REMOTE_PROD_BACKEND/$SPRINT_MIG" < /dev/null \
            || error "🗄️ 마이그레이션 전송 실패: $MIG_NAME — 운영에 파일이 없는 채로 넘어가면 스키마가 안 맞는다."
        # 2026-08-28: 여기 `|| true` 가 있었다. **새 마이그의 첫 실행만 fail-open** 이었던 것 —
        #   파일이 이미 운영에 있는 위 if 분기는 exit code 로 fail-closed 인데, 정작 처음 태우는
        #   이 분기가 실패를 삼켰다. 실제 피해: purchase_orders.status ENUM 의 'pending_approval' 이
        #   마이그·레지스트리 등록이 다 정상인데도 운영에 안 들어가 있었고, 배포는 조용히 통과했다.
        #   fail-closed 는 맞되 fail-silent 는 금지 — [[reference_deploy_gate_fail_loud]].
        # ⛔ `set -e`(:11) 아래에서 `VAR=$(cmd)` 는 cmd 의 종료코드를 그대로 가지므로,
        #   마이그가 exit≠0 이면 **이 줄에서 스크립트가 아무 말 없이 끝난다** — 바로 아래
        #   실패 출력 블록에 닿지도 못한다. 2026-09-06 배포가 두 번 연속 그렇게 침묵으로
        #   죽었다(사유는 운영에서 마이그를 직접 돌려서야 알았다). `|| SPRINT_EXIT=$?` 형태는
        #   `set -e` 면제 문맥이라 실패해도 계속 진행해 사유를 찍을 수 있다.
        #   fail-closed 는 유지, fail-silent 만 없앤다 ([[reference_deploy_gate_fail_loud]]).
        SPRINT_EXIT=0
        SPRINT_OUTPUT=$(ssh -n $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node $SPRINT_MIG 2>&1") || SPRINT_EXIT=$?
        printf '%s\n' "$SPRINT_OUTPUT" > "$MIG_LOG_DIR/${MIG_NAME}.log"
        echo "$SPRINT_OUTPUT" | tail -10
        if [ $SPRINT_EXIT -ne 0 ]; then
            error "🗄️ 마이그레이션 실패(최초 실행): $MIG_NAME (exit $SPRINT_EXIT) — 원인 수정 후 재배포."
        fi
        success "$MIG_NAME completed (first run)"
    fi
    MIG_RAN=$((MIG_RAN + 1))
done <<< "$DEPLOY_MIGRATIONS"

# 실행 수 == 레지스트리 수 인지 대조 (fail-closed). 조용한 누락을 다시는 놓치지 않는다.
MIG_EXPECTED=$(echo "$DEPLOY_MIGRATIONS" | grep -c '[^[:space:]]')
if [ "$MIG_RAN" -ne "$MIG_EXPECTED" ]; then
    error "마이그레이션 실행 수 불일치: 레지스트리 ${MIG_EXPECTED}개 중 ${MIG_RAN}개만 실행됨 — 조용한 누락(과거 원인: 루프 안 ssh 가 stdin 을 삼킴). 배포 중단."
fi
success "배포 마이그레이션 ${MIG_RAN}/${MIG_EXPECTED} 실행 완료"

# ──────────────────────────────────────────
# 9b. Sync seed data (addon_modules, plan_templates 등 시스템 설정 데이터)
# ──────────────────────────────────────────
log "Syncing seed data (system config tables)..."

# Export seed data from dev DB
cd $LOCAL_DEV_BACKEND
SEED_EXPORT=$(node sync-seed-data.js --export --out /tmp/deploy_seed_data.json 2>&1) || true

if [ -f /tmp/deploy_seed_data.json ]; then
    # Copy to production
    scp -q /tmp/deploy_seed_data.json $PROD_SERVER:/tmp/deploy_seed_data.json

    # Import on production
    SEED_IMPORT=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node sync-seed-data.js --import --in /tmp/deploy_seed_data.json 2>&1") || true

    if echo "$SEED_IMPORT" | grep -q "Seed data sync complete"; then
        SEED_SUMMARY=$(echo "$SEED_IMPORT" | grep "📊" | head -1)
        success "Seed data synced — $SEED_SUMMARY"
    else
        warn "Seed data sync had issues:"
        echo "$SEED_IMPORT" | head -10
    fi

    # Cleanup
    rm -f /tmp/deploy_seed_data.json
    ssh $PROD_SERVER "rm -f /tmp/deploy_seed_data.json" 2>/dev/null || true
else
    warn "Could not export seed data (non-critical)"
fi

# Mark demo accounts (is_demo flag)
log "Marking demo accounts on production..."
DEMO_MARK=$(ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node scripts/mark-demo-accounts.js 2>&1") || true
if echo "$DEMO_MARK" | grep -q "Demo marking complete"; then
    success "Demo accounts marked"
else
    warn "Demo marking had issues:"
    echo "$DEMO_MARK" | head -5
fi

# ──────────────────────────────────────────
# 10. Post-sync: Verify schema parity
# ──────────────────────────────────────────
log "Verifying schema parity after sync..."
ssh $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node compare-schema.js --export --out /tmp/deploy_prod_schema_after.json 2>/dev/null" 2>/dev/null || true
scp -q $PROD_SERVER:/tmp/deploy_prod_schema_after.json /tmp/deploy_prod_schema_after.json 2>/dev/null || true

if [ -f /tmp/deploy_prod_schema_after.json ] && [ -s /tmp/deploy_prod_schema_after.json ]; then
    POST_DIFF=$(cd $LOCAL_DEV_BACKEND && node compare-schema.js --compare /tmp/deploy_dev_schema.json /tmp/deploy_prod_schema_after.json 2>/dev/null) || true

    if echo "$POST_DIFF" | grep -q "Schemas are identical"; then
        success "Post-sync: schemas are now identical"
    else
        # Count remaining new tables and new columns (critical)
        # (2026-07-12: `grep -c ... || echo 0` 은 미매치 시 grep 이 이미 "0" 을 찍고 exit 1 →
        #  `|| echo 0` 이 0 을 하나 더 붙여 "0\n0" → `[ -gt ]` 가 "integer expression expected" 로
        #  터졌다. grep -c 는 항상 숫자를 찍으므로 `|| true` 로 종료코드만 삼킨다.)
        NEW_TABLES=$(echo "$POST_DIFF" | grep -c "^   + " 2>/dev/null || true)
        TYPE_CHANGES=$(echo "$POST_DIFF" | grep -c "^   ⚡" 2>/dev/null || true)
        NEW_TABLES=${NEW_TABLES:-0}
        TYPE_CHANGES=${TYPE_CHANGES:-0}

        if echo "$POST_DIFF" | grep -qE "^🆕 New (tables|columns)"; then
            warn "Post-sync: some new tables/columns still missing on prod!"
            echo "$POST_DIFF" | grep -E "^(🆕|   \+)" | head -10
        fi

        if [ "$TYPE_CHANGES" -gt 0 ]; then
            # 타입 차이 대부분(datetime↔timestamp 등)은 무해하다. 그러나 **dev ENUM 에 있는 값이
            # prod ENUM 에 없는 것**은 무해하지 않다 — 그 값을 쓰는 코드가 운영에서 즉시 터진다.
            #
            # 2026-08-30: 이 자리가 정확히 그 갭을 감지하고도 "usually harmless" 로 넘겨,
            # purchase_orders.status 의 'pending_approval' 이 **3번의 배포에서 연속으로** 빠진 채
            # 통과했다. 근본은 sprint6 의 ENUM 목록 하드코딩이었지만(수정됨), 게이트가 물러서
            # 아무도 몰랐다. 값 소실만 골라 차단한다 — 나머지 타입 차이는 지금처럼 정보로만 남긴다.
            ENUM_LOSS=$(cd $LOCAL_DEV_BACKEND && node scripts/check-enum-parity.js                 /tmp/deploy_dev_schema.json /tmp/deploy_prod_schema_after.json 2>&1) || ENUM_LOSS_EXIT=$?
            if [ "${ENUM_LOSS_EXIT:-0}" -ne 0 ]; then
                echo "$ENUM_LOSS"
                if [ "$SKIP_SAFETY" = true ]; then
                    warn "ENUM 값 소실 — --skip-safety 로 진행 (의식적 선택)."
                else
                    error "🗄️ 운영 ENUM 에 dev 값이 빠져 있다(위 목록) — 그 값을 쓰는 코드가 운영에서 터진다. 해당 ENUM 을 다루는 마이그가 expand-only(scripts/lib/enumExpand.js)인지 확인하고 재배포. (긴급 우회: --skip-safety)"
                fi
            else
                echo -e "  ${CYAN}${TYPE_CHANGES} type differences remain (ENUM 값 소실 0 — datetime↔timestamp 등)${NC}"
            fi
        fi
    fi
else
    warn "Could not verify post-sync schema (non-critical)"
fi

# ──────────────────────────────────────────
# 11. Restart production backend
# ──────────────────────────────────────────
log "Restarting production backend..."
ssh $PROD_SERVER "pm2 restart production-backend"
DEPLOY_CODE_TOUCHED=false   # 새 코드가 떴다 — 이후 실패(헬스·스모크)는 자동 원복 대상이 아니다(사람이 판단)
success "Backend restarted"

# ──────────────────────────────────────────
# 12. Wait and verify health
# ──────────────────────────────────────────
log "Waiting for server to start..."
sleep 3

log "Verifying production server health..."
HEALTH_RESP=$(ssh $PROD_SERVER "curl -s --max-time 5 http://localhost:3002/api/health" 2>/dev/null) || HEALTH_RESP=""
if echo "$HEALTH_RESP" | grep -q '"status":"ok"'; then
    # Extract uptime to verify it's a fresh restart (should be < 30 seconds)
    UPTIME=$(echo "$HEALTH_RESP" | grep -oP '"uptime":\K[0-9.]+' | head -1)
    if [ -n "$UPTIME" ]; then
        UPTIME_INT=${UPTIME%%.*}
        if [ "$UPTIME_INT" -lt 30 ]; then
            success "Production server is healthy (uptime: ${UPTIME_INT}s — fresh restart confirmed)"
        else
            warn "Production server is healthy but uptime is ${UPTIME_INT}s — PM2 may not have restarted properly!"
        fi
    else
        success "Production server is healthy!"
    fi
else
    warn "Health check failed. Please verify manually."
fi

# ──────────────────────────────────────────
# 배포 기록 적재 — 회차별 개발 현황을 운영 DB(deploy_records)에 남긴다.
# 재시작·헬스 확인 **뒤**에 한다(백엔드가 살아 있어야 모델이 붙는다).
# 실패는 fail-loud: 코드는 이미 나갔으므로 롤백이 아니라 크게 알리고 수동 재적재를 안내한다.
# ssh -n / < /dev/null — 루프 안 ssh 가 stdin 을 삼키는 함정 회피(마이그 경로와 같은 패턴).
# ──────────────────────────────────────────
if [ "$SKIP_SAFETY" = true ]; then
    warn "배포 기록 적재 건너뜀 (--skip-safety)"
else
    REC_FILE=$(ls "$SRC_BACKEND"/releases/*.json 2>/dev/null | head -1)   # 커밋된 배포 기록 (게이트 10 이 본 것)
    if [ -z "$REC_FILE" ]; then
        warn "배포 기록 파일이 없습니다 — 적재 건너뜀 (게이트를 통과했다면 이 경로는 나올 수 없습니다)"
    else
        REC_NAME=$(basename "$REC_FILE")
        log "Loading deploy record: $REC_NAME"
        ssh -n $PROD_SERVER "mkdir -p $REMOTE_PROD_BACKEND/releases" < /dev/null
        scp -q "$REC_FILE" "$PROD_SERVER:$REMOTE_PROD_BACKEND/releases/$REC_NAME" < /dev/null
        if ssh -n $PROD_SERVER "cd $REMOTE_PROD_BACKEND && node scripts/load-deploy-record.js releases/$REC_NAME"; then
            # 보관함 이동은 작업 폴더에서 한다(사본은 다음 배포 때 새로 만든다). 작업 폴더 파일에 진행 중 수정이
            # 있어도 그대로 옮긴다 — 내용은 건드리지 않는다.
            if [ -f "$LOCAL_DEV_BACKEND/releases/$REC_NAME" ]; then
                mkdir -p "$LOCAL_DEV_BACKEND/releases/archive"
                mv "$LOCAL_DEV_BACKEND/releases/$REC_NAME" "$LOCAL_DEV_BACKEND/releases/archive/$REC_NAME"
            fi
            success "배포 기록 적재 완료 — archive/$REC_NAME 로 이동"
            # 이 이동은 **배포 방의 산출물**이라 커밋해야 한다 — 안 하면 HEAD 에 옛 기록이 남아 다음 배포 게이트 10 이
            #   옛 기록으로 통과한다(Fable 게이트 C4). 경로 지정 커밋만(남의 미커밋 파일은 안 건드림 · git add -A 금지).
            RECORD_PATHS="dev-backend/releases/$REC_NAME dev-backend/releases/archive/$REC_NAME .claude/deploy-manifest.json"
        else
            # fail-loud — 코드는 이미 나갔으니 롤백이 아니라 **성공으로 읽히지 않게** 한다.
            # 자동화는 exit 코드만 본다(오늘 배포 스크립트의 `Cancelled.` → exit 0 과 같은 함정).
            RECORD_LOAD_FAILED=true
            warn "[FAIL] 배포 기록이 적재되지 않았습니다 (코드는 이미 배포됨 — 롤백 아님)"
            warn "  수동 재적재: ssh $PROD_SERVER \"cd $REMOTE_PROD_BACKEND && node scripts/load-deploy-record.js releases/$REC_NAME\""
        fi
    fi
fi

# ──────────────────────────────────────────
# 13. Reload nginx (with cache clear)
# ──────────────────────────────────────────
log "Reloading nginx..."
ssh $PROD_SERVER "sudo systemctl reload nginx"
# Clear nginx proxy cache if it exists
ssh $PROD_SERVER "if [ -d /var/cache/nginx ]; then sudo rm -rf /var/cache/nginx/* 2>/dev/null; echo 'Nginx cache cleared'; fi" 2>/dev/null || true
success "Nginx reloaded"

# ──────────────────────────────────────────
# 14. Smoke Test — 핵심 기능 검증
# ──────────────────────────────────────────
log "Running smoke tests on production server..."
echo ""

SMOKE_PASS=0
SMOKE_FAIL=0
SMOKE_TOTAL=0

smoke_test() {
    local label="$1"
    local cmd="$2"
    local expect="$3"
    SMOKE_TOTAL=$((SMOKE_TOTAL + 1))

    RESULT=$(ssh $PROD_SERVER "$cmd" 2>/dev/null) || RESULT=""
    if echo "$RESULT" | grep -q "$expect"; then
        echo -e "  ${GREEN}✓${NC} $label"
        SMOKE_PASS=$((SMOKE_PASS + 1))
    else
        echo -e "  ${RED}✗${NC} $label"
        SMOKE_FAIL=$((SMOKE_FAIL + 1))
    fi
}

# --- 14a. Server & Login ---
smoke_test "Health check" \
    "curl -s --max-time 5 http://localhost:3002/api/health" \
    '"status":"ok"'

# Smoke 로그인 — 로그인 페이지의 "Test Accounts" 와 동일한 demo-login(키 기반, 비번 하드코딩 X).
# 과거 직접로그인(admin@pos-system.com)은 그 계정 삭제(이메일폭주 정리, 2026-06-01)로 항상 실패하던 것 →
# demo-login 키 방식으로 교체(2026-06-04). restaurant_id 도 응답에서 추출해 하위 smoke 에 사용.
#
# 🔒 2026-07-31 — 키를 test_restaurant_admin → **demo_restaurant_admin** 으로 교체.
#   test_restaurant_admin = admin@kdine.com → **restaurant_id 5 = The Fire Korean Restaurant = 실고객 매장**.
#   즉 배포할 때마다 실매장에 RM1 주문을 만들고 취소해 왔고, 그 취소분이 **취소표 재발행(needs_print=1)** 으로
#   그 매장 인쇄 큐에 남았다(2026-07-26·07-27·07-31 배포분이 실제로 남아 있었다).
#   그 매장이 autoPrint 를 켜는 순간 **유령 취소표가 주방에서 나온다.** 스모크는 실매장을 건드리면 안 된다.
#   demo_restaurant_admin = demo-restaurant@purplehere.com → restaurant_id 13(Seoul Garden BBQ, is_demo=1).
SMOKE_LOGIN=$(ssh $PROD_SERVER "curl -s --max-time 5 -X POST http://localhost:3002/api/auth/demo-login \
    -H 'Content-Type: application/json' \
    -d '{\"key\":\"demo_restaurant_admin\"}'" 2>/dev/null)
ADMIN_TOKEN=$(echo "$SMOKE_LOGIN" | grep -o '"token":"[^"]*"' | head -1 | cut -d'"' -f4)
SMOKE_RID=$(echo "$SMOKE_LOGIN" | grep -o '"restaurant_id":[0-9]*' | head -1 | cut -d':' -f2)
[ -z "$SMOKE_RID" ] && SMOKE_RID=13

if [ -n "$ADMIN_TOKEN" ] && [ "$ADMIN_TOKEN" != "null" ]; then
    echo -e "  ${GREEN}✓${NC} Test admin login (demo-login key)"
    SMOKE_PASS=$((SMOKE_PASS + 1))
else
    echo -e "  ${RED}✗${NC} Admin login"
    SMOKE_FAIL=$((SMOKE_FAIL + 1))
    ADMIN_TOKEN=""
fi
SMOKE_TOTAL=$((SMOKE_TOTAL + 1))

# --- 14b. POS 핵심 흐름: 메뉴 → 주문 → 빌 ---
if [ -n "$ADMIN_TOKEN" ]; then
    smoke_test "GET menu" \
        "curl -s --max-time 5 http://localhost:3002/api/menu?restaurantId=$SMOKE_RID \
            -H 'Authorization: Bearer $ADMIN_TOKEN'" \
        '"success"'

    # 🔒 실매장 보호 가드 (2026-07-31, fail-loud) — 주문을 만드는 스모크는 **데모 매장에서만** 돈다.
    #   키가 바뀌거나 데모 계정이 다른 매장에 붙는 사고가 나도, 실매장에 주문·인쇄큐 잔재를 남기지 않는다.
    #   판정은 추측이 아니라 서버가 준 is_demo 로 한다.
    SMOKE_IS_DEMO=$(ssh $PROD_SERVER "curl -s --max-time 5 http://localhost:3002/api/restaurants/$SMOKE_RID \
        -H 'Authorization: Bearer $ADMIN_TOKEN'" 2>/dev/null | grep -o '"is_demo":true' | head -1)

    if [ -z "$SMOKE_IS_DEMO" ]; then
        echo -e "  ${RED}✗${NC} 주문 스모크 중단 — restaurant_id=$SMOKE_RID 는 데모 매장이 아니다 (실매장에 주문/인쇄큐 잔재 금지)"
        SMOKE_FAIL=$((SMOKE_FAIL + 1))
        SMOKE_TOTAL=$((SMOKE_TOTAL + 1))
        ADMIN_TOKEN_ORDER=""
    else
        ADMIN_TOKEN_ORDER="$ADMIN_TOKEN"
    fi
fi

if [ -n "$ADMIN_TOKEN_ORDER" ]; then
    SMOKE_TOTAL=$((SMOKE_TOTAL + 1))
    ORDER_RESPONSE=$(ssh $PROD_SERVER "curl -s --max-time 10 -X POST http://localhost:3002/api/orders \
        -H 'Content-Type: application/json' \
        -H 'Authorization: Bearer $ADMIN_TOKEN' \
        -d '{\"restaurant_id\":$SMOKE_RID,\"order_type\":\"dine_in\",\"table_number\":\"SMOKE99\",\"customer_name\":\"__SMOKE__\",\"skipAutoMerge\":true,\"order_items\":[{\"name\":\"Smoke Test Item\",\"price\":1.00,\"quantity\":1}]}'" 2>/dev/null) || ORDER_RESPONSE=""

    SMOKE_ORDER_ID=$(echo "$ORDER_RESPONSE" | grep -o '"id":[0-9]*' | head -1 | cut -d':' -f2)

    if [ -n "$SMOKE_ORDER_ID" ] && echo "$ORDER_RESPONSE" | grep -q '"success":true'; then
        echo -e "  ${GREEN}✓${NC} POST order (#$SMOKE_ORDER_ID)"
        SMOKE_PASS=$((SMOKE_PASS + 1))

        smoke_test "GET bill data" \
            "curl -s --max-time 5 http://localhost:3002/api/orders/$SMOKE_ORDER_ID \
                -H 'Authorization: Bearer $ADMIN_TOKEN'" \
            '"order_items"'

        # Cleanup — 취소
        ssh $PROD_SERVER "curl -s --max-time 5 -X PATCH http://localhost:3002/api/orders/$SMOKE_ORDER_ID/status \
            -H 'Content-Type: application/json' \
            -H 'Authorization: Bearer $ADMIN_TOKEN' \
            -d '{\"status\":\"cancelled\"}'" > /dev/null 2>&1 || true

        # 🔒 Cleanup — 인쇄 큐 잔재 제거 (2026-07-31).
        #   주문 취소는 설계상 **취소 안내표 재발행**(needs_print=1)을 남긴다. 사람이 낸 취소면 맞는 동작이지만,
        #   스모크가 만든 합성 주문의 취소표는 아무도 받을 필요가 없다. 안 치우면 배포마다 큐에 쌓이고,
        #   그 매장이 autoPrint 를 켜는 순간 유령 취소표가 주방에서 나온다.
        #   정식 경로 print-dismiss("이 주문은 자동인쇄 대상 아님") 사용 — 인쇄 로직 무변경.
        ssh $PROD_SERVER "curl -s --max-time 5 -X PATCH http://localhost:3002/api/orders/$SMOKE_ORDER_ID/print-dismiss \
            -H 'Content-Type: application/json' \
            -H 'Authorization: Bearer $ADMIN_TOKEN' -d '{}'" > /dev/null 2>&1 || true

        # Cleanup — 주문 이력에서도 내린다 (2026-07-31).
        #   취소만 하면 주문 이력·대시보드 **취소 집계**에 합성 RM1 이 영구히 남는다
        #   (2026-06-04~07-31 사이 실매장 The Fire 에 165건 누적 → 그 매장 6~7월 취소통계가 165 vs 실제 1 이었다).
        #   ⛔ 주의: 여기서 API 취소 경로를 또 타면 **취소 안내표가 재발행**되고 그 재발행은 is_deleted 를
        #   무시하고 살아남는다. 그래서 순서가 중요하다 — 위에서 print-dismiss 로 큐를 비운 **뒤에** 삭제한다.
        ssh $PROD_SERVER "curl -s --max-time 5 -X DELETE http://localhost:3002/api/orders/$SMOKE_ORDER_ID \
            -H 'Content-Type: application/json' \
            -H 'Authorization: Bearer $ADMIN_TOKEN'" > /dev/null 2>&1 || true

        # 치웠는지 **검증**한다 (fire-and-forget 금지 — 잔재가 남으면 배포가 알려야 한다)
        SMOKE_TOTAL=$((SMOKE_TOTAL + 1))
        SMOKE_RESIDUE=$(ssh $PROD_SERVER "curl -s --max-time 5 http://localhost:3002/api/orders/restaurant/$SMOKE_RID/pending-print \
            -H 'Authorization: Bearer $ADMIN_TOKEN'" 2>/dev/null | grep -o "\"id\":$SMOKE_ORDER_ID," | head -1)
        if [ -z "$SMOKE_RESIDUE" ]; then
            echo -e "  ${GREEN}✓${NC} Smoke 인쇄 큐 잔재 0 (print-dismiss 확인)"
            SMOKE_PASS=$((SMOKE_PASS + 1))
        else
            echo -e "  ${RED}✗${NC} Smoke 주문이 인쇄 큐에 남았다 (#$SMOKE_ORDER_ID) — 매장 주방에 유령 취소표가 갈 수 있다"
            SMOKE_FAIL=$((SMOKE_FAIL + 1))
        fi
    else
        echo -e "  ${RED}✗${NC} POST order"
        SMOKE_FAIL=$((SMOKE_FAIL + 1))
    fi
fi

# --- 14c. API Endpoints ---
if [ -n "$ADMIN_TOKEN" ]; then
    # 매장(Restaurant Admin) 토큰 스코프 검증. 과거 GET invoices([] 빈배열 → '"id"' 못찾아
    # false fail) / GET admin/payment-settings(System Admin 전용 → RA 403) 는 제거하고, 매장
    # 토큰으로 항상 유효한 항목으로 교체(2026-06-04). 운영 인증/POS 흐름은 위 menu→order→bill 로 검증.
    smoke_test "GET restaurants (accessible)" \
        "curl -s --max-time 5 http://localhost:3002/api/restaurants \
            -H 'Authorization: Bearer $ADMIN_TOKEN'" \
        '"id"'

    smoke_test "GET pending-print" \
        "curl -s --max-time 5 http://localhost:3002/api/orders/restaurant/$SMOKE_RID/pending-print \
            -H 'Authorization: Bearer $ADMIN_TOKEN'" \
        '"success"'
fi

# --- 14d. Frontend ---
smoke_test "Frontend" \
    "curl -s --max-time 5 -o /dev/null -w '%{http_code}' https://purplehere.com/" \
    "200"

# --- 14e. Frontend JS bundle check ---
SMOKE_TOTAL=$((SMOKE_TOTAL + 1))
PROD_MAIN_JS=$(ssh $PROD_SERVER "ls -1 $REMOTE_PROD_FRONTEND/build/static/js/main.*.js 2>/dev/null | head -1" 2>/dev/null)
if [ -n "$PROD_MAIN_JS" ]; then
    PROD_JS_NAME=$(basename "$PROD_MAIN_JS")
    # Verify the JS is accessible via HTTPS
    JS_HTTP=$(ssh $PROD_SERVER "curl -s --max-time 5 -o /dev/null -w '%{http_code}' https://purplehere.com/static/js/$PROD_JS_NAME" 2>/dev/null)
    if [ "$JS_HTTP" = "200" ]; then
        echo -e "  ${GREEN}✓${NC} Frontend JS bundle accessible ($PROD_JS_NAME)"
        SMOKE_PASS=$((SMOKE_PASS + 1))
    else
        echo -e "  ${RED}✗${NC} Frontend JS bundle NOT accessible ($PROD_JS_NAME → HTTP $JS_HTTP)"
        SMOKE_FAIL=$((SMOKE_FAIL + 1))
    fi
else
    echo -e "  ${RED}✗${NC} Frontend JS bundle not found on production"
    SMOKE_FAIL=$((SMOKE_FAIL + 1))
fi

# --- Summary ---
echo ""
if [ $SMOKE_FAIL -eq 0 ]; then
    success "Smoke tests: ${SMOKE_PASS}/${SMOKE_TOTAL} passed — all OK"
else
    warn "Smoke tests: ${SMOKE_PASS}/${SMOKE_TOTAL} passed, ${SMOKE_FAIL} FAILED"
fi

# ──────────────────────────────────────────
# Content sync (FAQ, Blog → production DB)
# 랜딩 페이지 콘텐츠(블로그·FAQ)는 코드와 함께 운영 DB에도 반영되어야 한다.
# scripts/sync-contents-to-prod.js 가 다국어/persona/funnel/video/social 모든 컬럼을 처리.
# ──────────────────────────────────────────
if [ "$SYNC_CONTENT" = true ]; then
    log "Syncing landing content (Blog + FAQ) to production DB — since=${SYNC_CONTENT_SINCE}..."
    cd $LOCAL_DEV_BACKEND
    if node scripts/sync-contents-to-prod.js --since=${SYNC_CONTENT_SINCE} 2>&1 | tee /tmp/content_sync_log.txt; then
        SYNC_LINES=$(grep -cE "(updated|inserted)" /tmp/content_sync_log.txt 2>/dev/null || echo "0")
        success "Content synced to production (${SYNC_LINES} rows)"
    else
        warn "Content sync failed — check /tmp/content_sync_log.txt and rerun: node scripts/sync-contents-to-prod.js --since=${SYNC_CONTENT_SINCE}"
    fi
    rm -f /tmp/content_sync_log.txt
else
    log "Skipping content sync (--no-sync-content set)"
fi

# ──────────────────────────────────────────
# Deploy snapshot — 배포된 소스 지문 기록 (.claude/deploy-manifest.json)
# 이후 세션에서 "운영 대비 무엇이 바뀌었나"를 check-sensitive-diff.js 가 기계로 판정하는 앵커.
# ──────────────────────────────────────────
log "Recording deploy manifest snapshot..."
(cd $LOCAL_DEV_BACKEND && node scripts/deploy-manifest.js --snapshot --root="$CLEAN_ROOT" --commit="$DEPLOY_COMMIT") || warn "deploy manifest snapshot 실패 (비치명 — 다음 배포 때 재기록)"

# ──────────────────────────────────────────
# Cleanup temp files
# ──────────────────────────────────────────
rm -f /tmp/deploy_dev_schema.json /tmp/deploy_prod_schema.json /tmp/deploy_prod_schema_after.json "$PROTECT_LIST"

echo ""
echo "============================================"
echo "  Deployment Complete!"
echo "  Commit: ${DEPLOY_COMMIT:0:9} (미커밋 ${LEFT_OUT:-0}개는 빠짐)"
echo "  Backup: ${BK_DIR}"
echo "  Smoke:  ${SMOKE_PASS}/${SMOKE_TOTAL} passed"
echo "  Time: $(date)"
echo "============================================"
echo ""
if [ -n "${RECORD_PATHS:-}" ]; then
    warn "배포 방 산출물(배포 기록 보관함 이동 + 배포 지문)을 이 경로만 지정해 커밋하세요 (경로 없는 git add -A·git add . 금지 — 남의 미커밋이 섞임):"
    echo "  git -C /var/www add -A -- $RECORD_PATHS && git -C /var/www commit -m 'chore: 배포 기록 보관 (${DEPLOY_COMMIT:0:9})' -- $RECORD_PATHS"
fi

# IndexNow — 이미 공개된 sitemap 주소를 Bing 계열 색인에 알린다(2026-12-23 Irene «권고대로» · docs/SEO_OPERATIONS.md §5-3).
# 배포는 끝난 뒤다: 스모크가 다 통과했을 때만 보내고, 실패해도 배포 결과를 바꾸지 않는다.
if [ "${SMOKE_FAIL:-1}" -eq 0 ]; then
    (cd $LOCAL_DEV_BACKEND && timeout 60 node scripts/indexnow-ping.js --send) || warn "IndexNow 알림 실패 (비치명 — 다시: cd dev-backend && node scripts/indexnow-ping.js --send)"
fi

# 배포 기록 적재 실패는 마지막에 다시 알리고 **exit 1** 로 끝낸다 — 위 요약만 보고
# 성공으로 넘기지 않기 위해서다(코드 배포 자체는 이미 끝났다).
if [ "${RECORD_LOAD_FAILED:-false}" = true ]; then
    error "배포는 됐으나 개발이슈 기록이 적재되지 않았습니다 — 위 수동 재적재 명령을 실행하십시오."
fi
