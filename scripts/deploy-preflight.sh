#!/bin/bash
# deploy-preflight.sh — 배포 미리 검사 (2026-12-27 Fable 설계 §3-2)
#
# 왜: 나갈 번들로 전체 화면을 열어 보는 검사가 배포 때 처음 돌아서, 거기서 걸리면 배포가 통째로 헛돌았다.
#   이제 배포 준비 단계에서 같은 검사를 미리 돌린다. 개발서버 화면·개발 백엔드는 건드리지 않는다.
# 하는 일: 마지막 커밋의 사본 → 빌드만 → 검사 묶음(자동인쇄 회귀 · health-check · 인스펙션 · 전체 화면 열기)
# 운영 접속 없음 · 배포 명령 아님. 끝 코드 0 = 전부 통과(기록: ~/.cache/purplehere-deploy/preflight-pass.json).
#   배포는 이 기록을 믿고 7·8 을 건너뛰지 않는다. 다시 쓰는 것은 «같은 번들 지문의 화면 열기» 하나뿐.
set -euo pipefail

ROOT="$HOME/.cache/purplehere-deploy"
COPY="$ROOT/preflight/deploy-clean"      # 배포 사본(…/purplehere-deploy/deploy-clean)과 다른 폴더 — 도는 배포를 지우지 않게
PASS="$ROOT/preflight-pass.json"
RESULT="$ROOT/preflight-result.json"
BUILD_LOG="$ROOT/preflight-build.log"
mkdir -p "$ROOT/preflight"

# 미리 검사 둘이 겹치면 사본을 서로 지운다 — 하나만.
exec 9>"$ROOT/preflight.lock"
flock -n 9 || { echo "✗ 다른 배포 미리 검사가 도는 중입니다 — 끝난 뒤 다시"; exit 1; }
rm -f "$PASS" "$RESULT"

echo "① 나갈 커밋 사본"
COMMIT=$(bash /var/www/scripts/make-clean-source.sh "$COPY" | sed -n 's/^COMMIT //p')
echo "   ${COMMIT:0:9}"

echo "② 사본에서 빌드 (개발 화면에 올리지 않음)"
# 빌드 속 자동인쇄 회귀는 작업 폴더 서버를 본다 — 여기서는 ③ 이 사본에 돌린다.
if ! (cd "$COPY/dev-frontend" && DEV_PUBLISH=0 SKIP_REGRESSION=1 npm run build:dev) > "$BUILD_LOG" 2>&1 9>&-; then
    tail -20 "$BUILD_LOG"; echo "✗ 빌드 실패 — $BUILD_LOG"; exit 1
fi
if grep -nE "heap out of memory|RpcIpcMessagePortClosedError|Ineffective mark-compacts" "$BUILD_LOG"; then
    echo "✗ 빌드 중 node 가 메모리 부족으로 죽음 — $BUILD_LOG"; exit 1
fi

echo "③ 검사 묶음"
(cd "$COPY/dev-backend" && node scripts/gate-stack.js run --mount "$COPY/dev-frontend/build" --result "$RESULT") 9>&-

node -e '
const fs = require("fs"); const [, commit, result, out] = process.argv;
fs.writeFileSync(out, JSON.stringify({ commit, ...JSON.parse(fs.readFileSync(result, "utf8")) }, null, 2));
' "$COMMIT" "$RESULT" "$PASS"
echo "✓ 배포 미리 검사 통과 — 커밋 ${COMMIT:0:9} · 기록 $PASS"
