# design-assets — 화면에 안 실리는 그림 원본

- `features-dashboard/*.png` — 기능 소개 화면(/features) 그림의 PNG 원본. 화면은 `public/images/features/dashboard/*.webp` 만 쓴다.
- `hero-dashboard.png` — 첫 화면 큰 그림 원본. 화면은 `public/images/hero-dashboard.webp`.
- 새로 찍기: `node scripts/capture-features.js` (PNG 는 여기, webp 는 public 에 저장).
- public 밖이라 빌드·배포에 복사되지 않는다 (점검 amxwo1g419f-6 · 2026-12-21).
