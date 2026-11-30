#!/bin/bash
# 운영 매장 28 «K-DINE Noodles Pavilion» 만 브랜드 13 최종본으로 맞춤 — 인자 없으면 미리보기(쓰기 없음), «apply» 면 실제 쓰기
F=oneoff-store28-sync-final-menu-20261105.js
A=""; [ "$1" = "apply" ] && A="--apply"
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 120 node /tmp/$F $A; rm -f /tmp/$F"
