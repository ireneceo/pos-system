#!/bin/bash
# 운영 읽기 전용 (쓰기 0) — 브랜드 13 «했어요» 뒤 확인 (2026-11-15 · 작업방 1a4facda)
F=oneoff-read-brand13-after-push-20261115.js
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F 2>&1 | grep -E '^[0-9] |ERR'; rm -f /tmp/$F"
