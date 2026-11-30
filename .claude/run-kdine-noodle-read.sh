#!/bin/bash
# 운영 «K-DINE Noodle» 브랜드 메뉴 읽기 전용 출력 (2026-11-04 · 쓰기 없음)
F=oneoff-read-kdine-noodle-menu-20261104.js
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F; rm -f /tmp/$F"
