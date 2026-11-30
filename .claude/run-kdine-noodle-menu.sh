#!/bin/bash
# 운영 브랜드 13 «K-DINE Noodles» 최종 메뉴 맞추기 — 인자 없으면 미리보기(쓰기 없음), «apply» 면 실제 쓰기
F=oneoff-kdine-noodle-final-menu-20261105.js
A=""; [ "$1" = "apply" ] && A="--apply"
scp /var/www/.claude/$F irene@87.106.78.146:/tmp/ && ssh irene@87.106.78.146 "cd /var/www/production-backend && timeout 60 node /tmp/$F $A; rm -f /tmp/$F"
