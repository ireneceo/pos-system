# 주문 알림음 체계 (Order Notification Sounds)

> 작성 2026-06-05 · Irene 지시. 화면별 주문 알림음을 체계적으로 분리/구조화.

## 1. 문제 (현재)
- `sound_enabled` localStorage 키를 **Live Orders 와 KDS 가 공유** → 한 기기에서 한쪽 끄면 양쪽 다 꺼짐.
- **Floor Plan 은 새 주문 도착 알림음이 아예 없음** (서빙 직원이 Floor Plan/Off-table 만 보면 새 주문·픽업·배달 도착을 소리로 못 받음).
- 소리 **종류** 설정이 **주방 스테이션만** 있고(Settings 의 `alert_sound`), Live Orders/Floor Plan 은 없음(bell 고정).

## 2. 설계 (분리 + 단일 소스)

### 2.1 종류·on/off = Settings (매장 단위, operation_settings.orderSounds)
```ts
orderSounds: {
  liveOrders: { enabled: boolean; type: SoundPreset };  // 새 주문 반복 알림
  floorPlan:  { enabled: boolean; type: SoundPreset };  // 새 주문 도착 + ready 알림(서빙)
}
// 기본: 둘 다 { enabled: true, type: 'bell' }
// 주방 스테이션은 기존 per-station alert_sound 유지(스테이션 섹션에서 설정).
```
- SoundPreset = bell|beep|triple|urgent|melody|deep (utils/notificationSound).
- settingsGuard.js OPERATION_SETTINGS_ALLOWED_KEYS 에 `orderSounds` 추가(저장 보장).

### 2.2-A (2026-12-15 Irene 지시로 바뀜 — 이 절이 현재 진실) 새 주문 소리 = 기기 스위치 하나
> Irene «라이브오더나 포스에서 사운드 끄면 같이 꺼지게 해 … 주문을 받는 알림은 연결해서 꺼야지. 꺼도 왜 나와?»
- 실제 키는 아래 2.2 표와 달랐다: Live Orders `liveorders_sound_enabled` · Floor Plan `fp_ready_audio` · 그 밖 화면(POS Terminal 등, MainLayout 전역 3초 반복) `sound_enabled`. Live Orders/Floor Plan 에서 꺼도 POS Terminal 에선 계속 울렸다.
- 이제 **`sound_enabled` 하나** — 공용 `dev-frontend/src/utils/orderSoundMute.ts`(`isOrderSoundOn`·`setOrderSoundOn`·`useOrderSoundOn`). 옛 `liveorders_sound_enabled=false` 는 꺼짐으로 이어받는다. 끌 때 반복 소리도 바로 멈춘다.
- 스위치 있는 곳: Live Orders 스피커 · Floor Plan 스피커(서빙 ready 소리 `fp_ready_audio` 도 같이 끄고 켬) · 알림 설정 «Live Order Alert». POS Terminal 은 버튼 없음(🔒 보호파일) — 위 셋 중 아무 데서나 끄면 POS Terminal 도 꺼짐. MainLayout(🔒) 은 원래부터 매 알림마다 `sound_enabled` 를 읽으므로 무수정.
- 따로 남김: KDS 주방 소리(`kds_sound_enabled`) · 공급업체 받은 발주 소리(`seller_sound_enabled`) · 웹 푸시(OS 알림음 — 알림 설정의 개인 order_new 토글).

### 2.2 (옛 설계 — 2.2-A 로 대체) 기기별 음소거 = 화면별 분리된 localStorage 키 (공유 제거)
| 화면 | mute 키 |
|---|---|
| Live Orders | `sound_mute_liveorders` |
| KDS | `sound_mute_kds` |
| Floor Plan | `sound_mute_floorplan` |
- 각 화면 우측 스피커 아이콘 = 그 화면의 mute 키만 토글(이제 안 겹침).
- 효과적 재생 = `orderSounds[screen].enabled !== false && localStorage[muteKey] !== '1'`.

### 2.3 화면별 동작
- **Live Orders**: 새 주문 → `startRepeatingSound(orderSounds.liveOrders.type)`. mute=`sound_mute_liveorders`.
- **KDS**: 새 스테이션 품목 → `startRepeatingSound(station.alert_sound)`(종류=스테이션). mute=`sound_mute_kds`(분리).
- **Floor Plan(신규)**: `order-created` 소켓에서 새 주문이 off-table(또는 전체)이면 `orderSounds.floorPlan.type` 재생. ready 알림(ItemListView)도 같은 floorPlan 설정 사용. mute=`sound_mute_floorplan`.

### 2.4 Settings UI (Operations 탭, 신규 "주문 알림음" 섹션)
- Live Orders: 토글 + 종류 select(6종) + 미리듣기(▶)
- Floor Plan(서빙): 토글 + 종류 + 미리듣기
- 안내: "주방 알림음은 주방 스테이션 섹션에서 스테이션별로 설정"

## 3. 구현 순서
1. StoreContext.OperationSettings + defaults: `orderSounds`
2. Settings: OperationSettings 타입 + defaults + UI 섹션 + AutoSave
3. settingsGuard.js: `orderSounds` 화이트리스트
4. LiveOrders: 종류=설정, mute 키 분리
5. KDS(🔒 표시/사운드만, 인쇄 무접촉): mute 키 분리(`sound_mute_kds`)
6. Floor Plan: 새 주문 알림음 추가 + mute 키 + 스피커 토글
7. i18n 4언어 + 빌드 + mount + print-guard(KDS 인쇄 무변경 확인)

## 4. 가드
- KDS 변경 = 사운드 키만(인쇄 핸들러 무접촉). print-guard + 실화면 확인.
- 운영 데이터 무관(설정 JSON). 기존 무설정 매장 = 기본값(둘 다 on/bell).
