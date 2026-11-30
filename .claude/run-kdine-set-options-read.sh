#!/bin/bash
# 운영 읽기 전용 — 매장 28 세트 구성품 옵션 줄 확인 (2026-11-10 · 쓰기 없음)
F=oneoff-read-kdine-set-options-20261110.js
scp -q /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F 2>&1 | grep -v 'dotenv\|📊\|Host:\|Port:\|Database:\|User:\|Pool\|✓'; rm -f /tmp/$F"
