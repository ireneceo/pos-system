#!/bin/bash
# 운영 매장 28 주소·지도 위치 넣기 (2026-11-15) — 인자: KL | BJ | DH (빈칸일 때만 씀)
F=oneoff-store28-address-20261115.js
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F $1; rm -f /tmp/$F"
