#!/bin/bash
# 문의 답글 길 운영 열쇠 놓기 (2026-12-15 · 설계 .claude/fable-design-20261215-inquiry-reply-path.md §3-5·§8)
# ⚠ 운영 .env 쓰기 + 운영 백엔드 재시작 — Irene 가 방 입력칸에 `! bash dev-backend/scripts/inquiry-key-install.sh` 로 실행.
#    코드(routes/inquiry-automation.js)가 운영에 나간 뒤에만 의미가 있다.
# 하는 일:
#   1) 무작위 64자 열쇠를 만든다
#   2) 같은 값을 운영 .env 의 INQUIRY_AUTOMATION_KEY 로(이미 있으면 안 바꾸고 멈춤) + INQUIRY_AUTOMATION_ALLOW_IPS=개발서버 주소
#      값은 표준입력으로 넘겨 명령 글자에 안 보이게 · 운영 .env 사본을 남김
#   3) «넣음» 이 오면 재시작 결과와 상관없이 먼저 개발 .env 의 INQUIRY_AUTOMATION_PROD_KEY 에 적는다(열쇠가 어디에도 안 남는 일 방지)
#   4) 운영 백엔드 pm2 restart --update-env — 결과를 따로 알림
# 비상 차단: 운영 .env 에서 INQUIRY_AUTOMATION_KEY 줄을 지우고 재시작하면 주소가 사라진다(404).
set -uo pipefail
DEV_ENV=/var/www/dev-backend/.env
PROD_HOST=irene@87.106.78.146
PROD_DIR=/var/www/production-backend
ALLOW_IP=87.106.11.184
OUT=$(mktemp)

if grep -q '^INQUIRY_AUTOMATION_PROD_KEY=' "$DEV_ENV"; then
  echo "개발 .env 에 INQUIRY_AUTOMATION_PROD_KEY 가 이미 있음 — 새로 만들지 않음. 바꾸려면 그 줄을 먼저 지우세요."
  exit 1
fi
KEY=$(node -e "console.log(require('crypto').randomBytes(48).toString('base64url').slice(0,64))")

printf '%s\n' "$KEY" | ssh -o BatchMode=yes "$PROD_HOST" "cd $PROD_DIR || exit 9; read -r K;
  if grep -q '^INQUIRY_AUTOMATION_KEY=' .env; then echo 'EXISTS'; exit 0; fi
  B=.env.bak-inquiry-key-\$(date +%Y%m%d%H%M%S); cp .env \$B && chmod 600 \$B || { echo 'BACKUP_FAILED'; exit 0; }
  printf '\nINQUIRY_AUTOMATION_KEY=%s\nINQUIRY_AUTOMATION_ALLOW_IPS=$ALLOW_IP\n' \"\$K\" >> .env && echo 'INSERTED' || { echo 'INSERT_FAILED'; exit 0; }
  if pm2 restart production-backend --update-env >/dev/null 2>&1; then echo 'RESTARTED'; else echo 'RESTART_FAILED'; fi" > "$OUT" 2>&1
cat "$OUT"

if grep -q INSERTED "$OUT"; then
  printf 'INQUIRY_AUTOMATION_PROD_KEY=%s\n' "$KEY" >> "$DEV_ENV"
  echo "✓ 운영 .env 에 열쇠 넣음 · 개발 .env 에 같은 값 기록"
  if grep -q RESTARTED "$OUT"; then
    echo "✓ 운영 백엔드 다시 띄움 — 확인: cd /var/www/dev-backend && node scripts/inquiry-act.js --ping"
  else
    echo "✗ 운영 백엔드 재시작 실패 — 열쇠는 양쪽에 있음. 운영에서 pm2 restart production-backend --update-env 만 다시 하면 됨"
    rm -f "$OUT"; exit 2
  fi
elif grep -q EXISTS "$OUT"; then
  echo "운영 .env 에 이미 INQUIRY_AUTOMATION_KEY 가 있음 — 바꾸지 않음(개발 쪽 값과 맞는지는 --ping 으로 확인)."
  rm -f "$OUT"; exit 1
else
  echo "✗ 운영 .env 에 넣지 못함(접속·사본·쓰기 실패) — 개발 .env 에도 적지 않음"
  rm -f "$OUT"; exit 1
fi
rm -f "$OUT"
