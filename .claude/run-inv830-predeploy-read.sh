#!/bin/bash
# 운영 청구서 830 배포 전 대조 — 읽기 전용 (2026-11-29 · 쓰기 없음)
F=oneoff-read-inv830-predeploy-20261129.js
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F; rm -f /tmp/$F; echo '--- 요청 기록 11-28 11:44~11:59Z /api/invoices'; grep -h '2026-11-28T11:[45]' /var/www/logs/production/out__2026-11-29_00-00-00.log /var/www/logs/production/out.log 2>/dev/null | grep -i '/api/invoices' | head -40"
