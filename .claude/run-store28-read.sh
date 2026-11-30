#!/bin/bash
# 운영 매장 28 «K-DINE Noodles Pavilion» 메뉴 읽기 전용 (2026-11-05 · 쓰기 없음)
F=oneoff-read-store28-menu-20261105.js
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F; rm -f /tmp/$F"
