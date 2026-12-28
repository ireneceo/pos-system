# 직원 출퇴근·휴가 관리 — Fable 설계 (2026-10-16)

> 작성: Fable (리더) · 요청: Irene 2026-10-16 · 상태: **구현 완료 · Fable 게이트 PASS (2026-10-16, 개발서버 · 미배포)** — Irene «권고대로»(Q1·Q2·Q3 = A).
> 원본 설계 `.claude/fable-design-20261016-staff-attendance.md` · 판정 `.claude/fable-gate-20261016-staff-attendance.md`.
> 범위: 매장(Restaurant) 직원(role=Staff)만. 급여는 다음 단계(§9 에 «급여 때 쓸 자리» 만 남김).
> 규모: 새 표 6개 + 새 라우트 파일 + 새 화면 3개 = **대규모**. 구현은 이 문서를 설계로 삼아 Opus 가 하고, 끝난 뒤 Fable `gate` 검증 1회(새 시스템 + 보안 경계 + 운영 DB 마이그).

## Irene 원문 (그대로)
«스탭들 출퇴근 관리 좀 하자. 휴일하고, 휴일신청하고 승인하는 거랑, 출퇴근 찍는 거. 일단 급여는 빼고. 나중에 급여처리 할까 하는데 나라마다 달라서 어떻게 할지 모르겠네. 급여는 다음 테스트로 넘기자. 그리고 출퇴근 되는 건 같은 와이파이로 연결된 경우만 되게 하는 설정도 있게 해줘. 위치를 체크하는 좋은 방법이라. 검토하고 말해줘. 레스토랑에 추가한 스탭들만 정리되면 되는데. 다른 역할들까지는 필요없어. 매니저 같은 경우 없어도 되고 일단 레스토라에서만.»

---

## 0. Irene 가 정할 것 (3건) — 나머지는 Fable 이 정했고 §1~§8 에 반영

| # | 정할 것 | 선택지 | 각 결과 | Fable 권고 |
|---|---|---|---|---|
| Q1 | **매장 공용 태블릿(POS)에서 PIN 으로 찍기** 를 1차에 넣나 | A 넣는다 / B 개인 폰 로그인만 | A: 주방 직원처럼 폰을 안 꺼내는 사람도 카운터 태블릿에서 4자리 PIN 으로 찍음(기존 캐셔 PIN 재사용, 화면 1개 추가). B: 모든 직원이 자기 계정으로 로그인해 찍음 — 화면은 줄지만 폰 없는 직원은 못 찍음 | **A**. 식당 현장 표준(Toast·Square 도 PIN 타임클락). 추가 비용은 화면 1개·API 는 같은 것 |
| Q2 | **휴가 잔여일(연차 몇 일 남았나)** 추적을 1차에 넣나 | A 넣는다(직원별 연간 일수 입력 → 잔여 자동) / B 신청·승인만 | A: 승인 화면에 «잔여 12일 → 승인하면 10일» 이 보임, 직원도 자기 잔여 봄. B: 종이 수첩처럼 승인만 — 몇 일 썼는지는 목록 세어야 함 | **A(가벼운 형태)**. 일수를 안 적은 직원·종류는 «추적 안 함» 으로 비워 둘 수 있게 — 넣는 쪽 비용이 작고(표 1개), 없으면 승인 판단을 할 근거가 없음 |
| Q3 | **요금제 모듈 취급** | A 모든 매장 요금제에 포함(지금은 무료) / B 상위 요금제만 | A: 전 매장 바로 씀. 모듈 키(`staff_attendance`)는 만들어 두니 나중에 B 로 바꾸는 건 요금제 표만 고치면 됨. B: Basic 매장은 메뉴가 안 보임 | **A**. 첫 출시는 많이 쓰게 해 피드백을 받고, 유료 분리는 급여까지 붙은 뒤 |

Fable 이 정한 것(묻지 않음): 관리자 = **Restaurant Admin(+System Admin)** 만 — 지금 직원 관리 화면과 같은 범위(Owner·브랜드·푸드코트 제외, Irene «레스토랑에서만») · 네트워크 제한 기본값 **꺼짐**(매장이 네트워크를 등록한 뒤 켠다) · 근무표(로스터)·교대 배정·급여는 **비범위**.

---

## 1. 기능 정의

### 1-1. 세 덩어리
1. **출퇴근 찍기** — 직원이 «출근»·«퇴근» 을 누르면 시각·방법·네트워크 검사 결과가 기록된다. 하루 여러 번 가능(점심 끊고 저녁 다시 = 기록 2줄). 열린 출근(퇴근 안 찍음)은 직원당 **하나만**.
2. **휴가 신청·승인** — 직원이 종류·기간(반차 가능)·사유로 신청 → 관리자가 승인/반려. 승인된 휴가는 달력에 보이고 잔여일(Q2)에서 빠진다.
3. **휴일 달력** — ① 매장 휴일(공휴일·매장 휴무일) ② 직원별 주간 쉬는 요일(예: 월). 휴가 일수 계산과 «오늘 나와야 하는 사람» 판단의 기준.

### 1-2. «같은 와이파이» 검사 — 검토 결과 (Irene «검토하고 말해줘»)
- **웹 화면은 와이파이 이름(SSID)을 읽을 수 없다.** 브라우저가 보안상 막는다. 네이티브 안드로이드 앱은 읽을 수 있지만 실사용 0 이라 기준으로 삼지 않는다.
- **대신 «같은 인터넷 회선인가»** 를 본다 = 매장 라우터가 밖으로 나가는 공인 주소(서버가 보는 손님 주소)가 등록된 것과 같은가. 매장 와이파이에 붙은 폰은 전부 같은 공인 주소로 나오고, 집·모바일데이터는 다른 주소다. **실제로는 «같은 와이파이» 와 거의 같은 뜻**이고, 위조는 사실상 불가능(서버가 직접 본 주소라 손님이 꾸밀 수 없다).
- 한계 3개(그대로 안내): ① 매장 회선 주소가 바뀔 수 있다(라우터 재부팅·통신사 교체) → **자동 복구 장치**를 둔다(아래) ② 같은 건물 다른 가게가 같은 회선을 쓰면 통과(드묾) ③ 모바일데이터로는 못 찍는다(의도한 바).
- **자동 복구(설정 떠넘기지 않기 — 메모리 [[feedback_auto_over_manual_setup]])**: 주소가 바뀌어 직원이 막히면 화면에 «매장 네트워크가 아닙니다 — 관리자 확인» 이 뜨고, **관리자가 그 자리에서 자기 PIN 을 넣으면** 출근이 기록되고 **지금 주소가 매장 네트워크로 자동 등록**된다(관리자가 매장에 있음을 확인한 셈). 등록 키오스크 태블릿이 있는 매장은 그 기기가 서버에 닿을 때마다 보이는 주소를 **자동으로 따라간다**(키오스크는 늘 매장 안에 있으므로).
- **서버가 손님 실제 주소를 보려면 손볼 것 1개(백엔드 안에서 해결)**: 지금은 Cloudflare 를 거쳐 와서 `req.ip` 가 Cloudflare 쪽 주소다. `utils/clientIp.js` 하나를 만들어 — nginx 가 넘긴 연결 주소가 Cloudflare 대역이면 `CF-Connecting-IP` 헤더를, 아니면 연결 주소를 쓴다(Cloudflare 대역 표는 코드에 상수 + 주석에 출처). **nginx·운영 서버 설정 변경 없음**, Irene 할 일 없음. 구현 때 개발서버에서 «내 폰 주소가 맞게 찍히나» 1회 확인.

### 1-3. 찍는 방법 2가지 (Q1=A 기준)
| 방법 | 누가·어디서 | 식별 | 네트워크 검사 |
|---|---|---|---|
| **내 출퇴근(폰)** | 직원이 자기 계정으로 로그인한 폰/PC, 메뉴 «My Attendance» | 로그인 토큰 | 설정이 켜져 있으면 함 |
| **타임클락(공용 태블릿)** | 매장 POS 태블릿의 «Time Clock» 전체화면 — 로그인된 세션(관리자 또는 access_pos 직원) 위에서 | **4자리 PIN**(기존 `users.pin_code`, 매장 안 유일) → 그 직원으로 기록 | 똑같이 함(태블릿은 매장 안이라 늘 통과; 설정이 꺼진 매장도 그대로 동작) |

PIN 화면은 토큰을 새로 발급하지 않는다(기존 `/api/staff/verify-pin` 과 다른 점) — 찍기만 하고 끝. 1분 안에 같은 PIN 으로 두 번 눌러도 1건.

### 1-4. 관리자가 하는 일
- 지금 누가 출근 중인가(실시간) · 기간별 기록·근무시간 합계 · **기록 고치기**(시각 수정, 사유 필수, 원래 값 보존) · 수동 추가(찍는 걸 잊은 날)
- 퇴근 안 찍고 16시간(설정) 지난 기록은 «미퇴근» 표시 → 관리자가 닫는다(자동으로 닫지 않는다 — 잘못된 시간을 만들어 내지 않기 위해)
- 휴가 승인/반려(메모) · 승인 뒤 시작 전 취소 가능 · 휴가 종류·직원별 연간 일수(Q2) · 매장 휴일 · 직원 쉬는 요일 · 네트워크 제한 설정

### 1-5. 비범위(다음)
근무표/교대 배정 · 급여(§9) · 지각/초과근무 판정 규칙 · 지문/얼굴 인식 · 사진 찍기 · GPS(폰 위치는 위조 쉬워 Irene 와이파이 방식이 더 낫다) · Owner/브랜드/푸드코트 화면 · 네이티브 앱 SSID 읽기.

---

## 2. 데이터 구조 (새 표 6개 + 설정 JSON 1칸)

모든 시각은 UTC 로 저장, **표시·하루 경계는 매장 타임존**(`utils/dateTimeHelper.getRestaurantTimezone` · `getDateBounds`). `work_date` 는 출근 시각을 매장 타임존으로 본 날짜(집계 키).

### 2-1. `attendance_records` — 출퇴근 1회 = 1줄
| 칸 | 형 | 뜻 |
|---|---|---|
| id, restaurant_id, user_id | INT | user 는 role=Staff 또는 Restaurant Admin(관리자도 찍을 수 있게) |
| work_date | DATE | 매장 타임존 기준 출근 날짜 |
| clock_in_at | DATETIME | |
| clock_out_at | DATETIME NULL | NULL = 열림 |
| **open_user_id** | INT NULL **UNIQUE** | 열려 있는 동안 = user_id, 닫히면 NULL → «직원당 열린 출근 1개» 를 DB 가 보장 |
| clock_in_method / clock_out_method | ENUM('self','pos_pin','admin') | 폰 / 태블릿 PIN / 관리자 수동 |
| clock_in_ip / clock_out_ip | VARCHAR(45) | 서버가 본 손님 주소 |
| clock_in_network / clock_out_network | ENUM('ok','off','override') | 검사 통과 / 제한 꺼짐 / 관리자 PIN 으로 통과 |
| override_by | INT NULL | 관리자 PIN 으로 통과시킨 관리자 |
| status | ENUM('open','closed','corrected') | |
| original_clock_in_at / original_clock_out_at | DATETIME NULL | 고치기 전 값(최초 1회만 채움) |
| corrected_by, corrected_at, correction_reason | | 고친 기록 |
| note | VARCHAR(255) | |
| created_at, updated_at | | |
인덱스: (restaurant_id, work_date) · (user_id, clock_in_at) · UNIQUE(open_user_id)

### 2-2. `staff_work_profiles` — 직원 근무 기본(users 표에 칸 안 늘림)
user_id PK · restaurant_id · `rest_days` JSON(요일 배열, 예 `[1]`=월) · `joined_at` DATE NULL · created/updated.
→ 급여 때 시급·급여 종류 칸이 **여기** 붙는다(§9). 없는 직원은 «쉬는 요일 없음».

### 2-3. `leave_types` — 매장별 휴가 종류
id · restaurant_id · code VARCHAR(30) · name VARCHAR(60) · is_paid BOOL · default_days DECIMAL(5,1) NULL(연간 기본 일수, NULL=추적 안 함) · requires_approval BOOL 기본 true · color CHAR(7) · is_active · sort_order. UNIQUE(restaurant_id, code).
매장이 처음 열 때 **말레이시아 기본 4종** 자동 생성: Annual(8일·유급) · Sick(14일·유급) · Unpaid(추적 안 함) · Emergency(추적 안 함). (고용법 1955 최소 기준 — 관리자가 바꿀 수 있음.)

### 2-4. `leave_entitlements` — 직원별 연간 일수 (Q2=A)
id · restaurant_id · user_id · leave_type_id · year SMALLINT · days DECIMAL(5,1). UNIQUE(user_id, leave_type_id, year).
잔여 = days − 그 해 승인된 신청 일수 합(저장하지 않고 계산). 행이 없으면 종류의 default_days, 그것도 NULL 이면 «추적 안 함».

### 2-5. `leave_requests`
id · restaurant_id · user_id · leave_type_id · start_date · end_date · half_day ENUM(NULL,'am','pm')(하루짜리일 때만) · days DECIMAL(5,1)(제출 시 계산해 저장) · reason VARCHAR(500) · status ENUM('pending','approved','rejected','cancelled') · decided_by · decided_at · decision_note VARCHAR(500) · cancelled_by · cancelled_at · created/updated.
인덱스 (restaurant_id, status, start_date) · (user_id, start_date).
**일수 계산**(한 함수 `utils/leaveDays.js`): 기간의 날짜 중 매장 휴일(2-6)과 그 직원 쉬는 요일(2-2)을 뺀 수, 반차면 0.5. 겹치는 기간에 pending/approved 가 있으면 400.

### 2-6. `store_holidays` — 매장 휴일
id · restaurant_id · date DATE · name VARCHAR(100) · kind ENUM('public','store_closed') · created_by. UNIQUE(restaurant_id, date, kind).
«국가 공휴일 가져오기» 는 저장소의 정적 표 `dev-backend/data/holidays/MY-<연도>.json`(전국 공휴일만, 주 공휴일은 수동)에서 넣는다(멱등).

### 2-7. 설정 — `restaurants.operation_settings.attendance` (새 표 없음)
```json
{ "network_restriction": false, "allow_self_clock": true, "allow_pos_pin_clock": true,
  "open_session_flag_hours": 16, "pin_override_registers_network": true }
```
저장은 **전용 라우트가 읽어서 합친 뒤 통째로 저장**한다(부분 저장이 다른 칸을 지우는 사고 — 메모리 [[reference_partial_save_overwrites_unsent]] — 와 `guardOperationSettings` 를 지난다).

### 2-8. `attendance_networks` — 등록된 매장 네트워크(여러 개 가능)
id · restaurant_id · label VARCHAR(60) · ip VARCHAR(45) · source ENUM('manual','pin_override','kiosk_auto') · registered_by · last_matched_at · is_active · created/updated. UNIQUE(restaurant_id, ip).
+ `kiosk_devices.last_seen_ip VARCHAR(45) NULL` 칸 1개 추가(기존 `authenticateKioskDevice` 가 last_seen_at 갱신하는 자리에서 같이 적음, 60초 간격 그대로) → `kiosk_auto` 행을 거기서 따라간다.

마이그: `scripts/migrate-create-staff-attendance.js` 1개(표 6개 CREATE IF NOT EXISTS + kiosk_devices 칸 + 모듈 등록) · 멱등 · `migrations.registry.json` `deploy` 에 등록. ENUM 은 새 표라 하드코딩 아님(기존 표 ENUM 변경 0).

---

## 3. API (`routes/attendance.js` 새 파일, `/api/restaurants/:restaurantId/attendance/...`)

가드 원칙: 전부 `authenticateToken` + `checkRestaurantAccess` + `requireModule('staff_attendance')`(Q3). 관리 API 는 추가로 `requireRole('Restaurant Admin','System Admin')`. 직원 본인 API 는 `req.user.id` 로만 자기 것(남의 user_id 못 넣음). 응답 형식 `{success,data}` 표준.

### 3-1. 찍기
- `POST /clock` body `{ action:'in'|'out', method:'self'|'pos_pin', pin_code?, admin_pin?, note? }`
  - `self`: 대상 = req.user. `pos_pin`: 대상 = 같은 매장 pin_code 일치 직원(없으면 401 `INVALID_PIN`; 세션 주인은 RA 또는 access_pos 보유자여야 403).
  - 네트워크: 설정 켜짐 → `clientIp(req)` 가 `attendance_networks`(active) 에 있으면 `ok`; 없으면 ① `admin_pin` 이 RA 의 pin_code 와 맞으면 `override` + (설정 pin_override_registers_network) 네트워크 자동 등록 ② 아니면 **409 `NETWORK_MISMATCH`**(본문에 «관리자 PIN 으로 확인» 안내만, 등록 주소는 안 보냄). 설정 꺼짐 → `off`.
  - `in`: 열린 기록 있으면 409 `ALREADY_CLOCKED_IN`. `out`: 열린 기록 없으면 404 `NO_OPEN_SESSION`. 60초 안 같은 action 재요청 = 같은 기록 반환(멱등).
  - UNIQUE(open_user_id) 충돌 = 409 로 번역(동시 두 번 눌러도 1건).
- `GET /me/today` · `GET /me?from&to` — 내 기록 · `GET /me/status` — 지금 열린 기록 유무(버튼 상태)

### 3-2. 관리(RA)
- `GET /live` — 지금 출근 중 목록 · `GET /records?from&to&user_id&status` · `GET /summary?month=YYYY-MM` — 직원별 근무시간 합·일수·미퇴근 수
- `PATCH /records/:id` `{clock_in_at?, clock_out_at?, reason}`(reason 필수, 최초 수정 때 original_* 채움, status=corrected) · `POST /records` 수동 추가(method='admin') · `DELETE /records/:id` 는 **없음**(지우지 않고 고친다)
- `GET|PUT /settings` · `GET /networks` · `POST /networks/register-current {label}`(지금 요청의 주소를 등록 — 관리자가 매장 와이파이에서 누른다) · `PATCH /networks/:id` · `DELETE /networks/:id`
- `GET|PUT /profiles/:userId` `{rest_days, joined_at}`

### 3-3. 휴가·휴일
- `GET /leave/types` · `POST|PATCH|DELETE /leave/types(/:id)`(RA; 사용 중인 종류 삭제는 is_active=false 로)
- `GET /leave/balance?user_id&year`(직원은 자기만) · `PUT /leave/entitlements` `{user_id, leave_type_id, year, days}`(RA, Q2)
- `POST /leave/requests`(직원·RA 대리 가능) → 일수 계산·겹침 검사·pending · 알림(§6)
- `GET /leave/requests?status&from&to&user_id`(직원은 자기만)
- `POST /leave/requests/:id/approve|reject {note}`(RA) · `POST /leave/requests/:id/cancel`(직원: pending 만 / RA: approved 도 시작 전까지)
- `GET /holidays?year` · `POST /holidays` · `DELETE /holidays/:id` · `POST /holidays/import-national {year}`(RA)
- `GET /calendar?month` — 휴일 + 승인 휴가 + 쉬는 요일을 한 번에(달력 화면용)

### 3-4. 모듈·가드
- `AddonModule` `staff_attendance`(target_user_type 'restaurant', ui_routes `['/restaurant/*/attendance','/restaurant/*/my-attendance','/restaurant/*/time-clock']`) — `seed-purchase-orders-module.js` 패턴으로 마이그 안에서 등록, Q3=A 면 매장 요금제 전부에 포함.
- health-check 추가: `security` 익명 401 · 다른 매장 IDOR 403 · 직원이 남의 user_id 로 조회 403 · 네트워크 불일치 409 · 중복 출근 409 · `pos` 카테고리에 clock in→out→summary 흐름(데모 38, 이름 `[확인용]`).

---

## 4. 화면 (3개 + 설정 카드)

디자인 기준 RA(공용 DataTable·Button·Modal·PageComponents·DateField, 기하 글리프, danger #EF4444). i18n 새 namespace `attendance.json` 4언어.

### 4-1. RA «Attendance» — `/restaurant/:id/attendance` (사이드바 Management, Staff 옆)
탭: **Today**(출근 중 카드 목록 + 오늘 휴가자 + 미퇴근 경고) · **Records**(기간·직원 필터 표: 날짜·직원·출근·퇴근·시간·방법·네트워크·고침 표시, 행 액션 «고치기» 모달=사유 필수) · **Leave**(대기 중 먼저, 승인/반려 버튼 + 잔여 표시, 전체 이력) · **Calendar**(월 달력: 휴일·승인 휴가·쉬는 요일; 날짜 클릭→휴일 추가) · **Settings**(①네트워크 제한 스위치 + 등록 네트워크 표 + «지금 연결된 네트워크 등록» 버튼 — 버튼 옆에 «이 기기가 매장 와이파이에 붙어 있을 때 누르세요» ②찍는 방법 허용 스위치 2개 ③휴가 종류 표 ④직원별 연간 일수(Q2) ⑤직원 쉬는 요일).
Summary(월별 직원 근무시간)는 Records 탭 상단 집계 줄 — 급여 전 단계라 CSV 내보내기 1개만.

### 4-2. 직원 «My Attendance» — `/restaurant/:id/my-attendance` (Staff 사이드바 항상 보임; `staffHomePath` 는 바꾸지 않음)
> 2026-12-15 Irene «Clock in 메뉴가 레스토랑관리자에게 보이고 스탭들에게 안보여» — 직원 사이드바에서는 **맨 위 단독 칸 «Clock In / Out»**(`nav.clockIn`)으로 연다(예전 «Team & Marketing» 묶음 안에 숨어 있었음). 관리자 본인용 «My Attendance» 는 Team & Marketing 그대로. 공용 태블릿 «Time Clock» 은 그대로 RA·access_pos 만. 시험 `dev-frontend/e2e/staff-sidebar.spec.js`.
위: 큰 버튼 하나 «출근» ↔ «퇴근»(현재 상태로 전환, 누르면 시각·결과 토스트; 네트워크 불일치면 «매장 네트워크가 아닙니다 — 관리자에게 확인 요청» + 관리자 PIN 입력 칸). 아래: 오늘 기록 · 이번 달 기록 · 휴가(잔여 + 신청 버튼 → 모달: 종류·기간·반차·사유) · 내 신청 목록(대기 중 취소 가능).

### 4-3. «Time Clock» — `/restaurant/:id/time-clock` (POS 팔레트 전체화면, 터치 숫자패드)
PIN 4자리 → 직원 이름·현재 상태 확인 → «출근»/«퇴근» 한 번 → 3초 결과 → 초기화. 불일치면 관리자 PIN 칸. 진입: POS 사이드바 «Time Clock»(RA 또는 access_pos). `ProtectedRoute` requiredRole RA+Staff + access_pos 가드.

### 4-4. 알림
- 휴가 신청 → 그 매장 RA 들에게 in-app + 메일(`NOTIFICATION_CATEGORIES` 새 키 `staff_leave`, `sendNotification(recipientId,'staff_leave',…)`, 템플릿 `emailLayout`, URL 은 env 규칙). 승인/반려 → 신청 직원(이메일 없으면 in-app 만 — 발송 가드가 알아서 건너뜀).
- 미퇴근은 알림 안 보냄(Today 탭 경고만) — 1차는 조용히.

---

## 5. 코드 손댈 곳 (설계 밖 변경 0 원칙)

| 구분 | 파일 | 내용 |
|---|---|---|
| 새 모델 6 | `models/AttendanceRecord.js` `StaffWorkProfile.js` `LeaveType.js` `LeaveEntitlement.js` `LeaveRequest.js` `StoreHoliday.js` `AttendanceNetwork.js`(7개 파일, 표 6+1) | + `models/index.js` association·export |
| 모델 수정 1 | `models/KioskDevice.js` | `last_seen_ip` 칸 |
| 미들웨어 수정 1 | `middleware/kioskDevice.js` | last_seen 갱신 자리에서 ip 도 적고 `attendance_networks` kiosk_auto 행 갱신(try/catch, 실패해도 키오스크 흐름 무영향) |
| 새 유틸 3 | `utils/clientIp.js`(Cloudflare 판정) · `utils/leaveDays.js`(일수) · `utils/attendanceNetwork.js`(검사·등록 한 함수) | 검사와 등록이 같은 판정 함수를 쓴다(메모리 [[feedback_check_and_fix_same_sql]]) |
| 새 라우트 1 | `routes/attendance.js` | §3 전부, `server.js` 마운트(`/api/restaurants/:restaurantId/attendance`) — 기존 라우터 전역 가드 아래가 아니라 **자기 파일 안에서 가드**(메모리 [[reference_router_use_leaks_to_api_root]]) |
| 알림 | `routes/notification-settings.js` NOTIFICATION_CATEGORIES + 백엔드 `locales/` 4언어 템플릿 | |
| 마이그 1 | `scripts/migrate-create-staff-attendance.js` + `migrations.registry.json` deploy | + `data/holidays/MY-2026.json` `MY-2027.json` |
| health-check | `scripts/health-check.js` security/pos 케이스 | |
| 프론트 새 3 | `pages/Attendance/AttendancePage.tsx`(+ 탭 컴포넌트 분리, 800줄 넘지 않게) · `pages/Attendance/MyAttendancePage.tsx` · `pages/Attendance/TimeClockPage.tsx` | |
| 프론트 수정 | `App.tsx` 라우트 3 + lazy · `MainLayout.tsx` 사이드바 항목 3(**🔒 `_printPollFn` 블록 무접촉** — 메뉴 배열 줄만) · `components/Settings` 없음 · `locales/*/attendance.json` 4언어 · `nav.*` 키 | |
| 손대지 않음 | 🔒 인쇄 보호 8파일(MainLayout 은 메뉴 줄만 → 지문 변경은 뜨므로 Fable 게이트에서 diff 대조 후 `--bless`) · KDS · `routes/users.js`·`staff.js`(PIN 로직 재사용은 호출만) · `StaffPage.tsx`(링크 1개도 안 넣음 — 사이드바로 충분) | |

구현 순서(빌드 1회·sweep 1회 규칙): 백엔드(모델→마이그→유틸→라우트→health-check) 전부 → API 실호출 검증 → 프론트 3화면·i18n → `build:dev` 1회 → `verify-all --full` 1회 → Fable gate.

---

## 6. 검증 시나리오 (구현 뒤 Opus 가 실행, Fable 이 판정)

**API 실호출(데모 38, `[확인용]`):**
1. 직원 self 출근 201 → 같은 직원 다시 출근 409 → 퇴근 200 → `/me/today` 에 1줄, 시간 계산 맞음(매장 타임존 날짜).
2. 네트워크 제한 켬 + 네트워크 미등록 → 출근 409 NETWORK_MISMATCH → RA PIN 동봉 → 200 + `attendance_networks` 에 pin_override 행 생김 → 다음 직원 바로 200(ok).
3. **고장주입(의무)**: `clientIp` 가 X-Forwarded-For 만 믿게 바꾸면 위조 헤더로 통과하는지 → 바꾸기 전엔 막혀야 함(반증). Cloudflare 대역 밖 연결에서 `CF-Connecting-IP` 헤더를 꾸며 보내면 무시되는지.
4. 동시 출근 2요청(Promise.all) → 1건 201·1건 409, 기록 1줄(UNIQUE 증명 — UNIQUE 제거 시 2줄 생김 반증 1회).
5. 휴가: Annual 8일 설정 → 3일 신청(중간에 매장 휴일 1·쉬는 요일 1) → days=1 → 승인 → 잔여 7 → 겹치는 기간 재신청 400 → 반차 0.5.
6. 보안: 익명 401 · 다른 매장 RA 가 38 기록 403 · 직원이 `?user_id=남` 403(자기 것만 옴) · access_pos 없는 직원의 pos_pin 찍기 403 · PIN 틀림 401 · RA 아닌 직원이 approve 403 · 모듈 없는 매장 403 MODULE_NOT_INCLUDED(Q3=A 면 요금제에서 빼서 1회 확인 후 원복).
7. 기록 고치기: PATCH 사유 없이 400 → 사유 넣어 200 → original_* 보존 · status=corrected.
8. 키오스크 자동: 등록 키오스크 토큰으로 `/api/kiosk-devices/me` 호출 → `last_seen_ip` 채워지고 kiosk_auto 행 생김.
9. 알림: 신청 → RA 알림 1건(메일은 @example.com 테스트 계정 — 메모리 [[reference_healthcheck_temp_users_send_mail]]).

**기계 게이트:** `verify-all --full`(print-guard 는 MainLayout 메뉴 줄 변경만 뜨는지 diff 로 확인 후 bless) · `check-sensitive-diff`(보안 경계 ⑤ 해당 → Fable gate) · mount sweep 3화면 크래시 0 · 타임클락 PIN 흐름은 sweep 이 못 잡으니 Playwright 클릭 1회(메모리 [[reference_mount_sweep_misses_unreachable_screens]]) · i18n verify · health-check 전체.

**Irene 눈 확인(배포 뒤·실기기, `check:true`)**: 매장 와이파이 폰 → 출근 ok / 모바일데이터 폰 → 막힘 / 관리자 PIN → 통과+등록.

---

## 7. 배포 안전성
- 마이그는 새 표만(기존 표 변경 = kiosk_devices 칸 1개 추가) → 롤백 = 코드만 되돌리면 됨(표는 남아도 무해).
- 모듈 등록 마이그는 멱등(findOrCreate + 요금제 included_modules 에 없으면 추가).
- SW 버전은 프론트 변경 끝에 1회.
- 운영 nginx 는 미확인 — `clientIp` 가 백엔드 안에서 판정하므로 nginx 가 X-Real-IP 만 넘겨도 동작. 운영 배포 뒤 `/운영검증` 에서 RA 가 «지금 네트워크 등록» 눌렀을 때 주소가 Cloudflare 대역이 아닌지 1회 본다(대역이면 CF 헤더가 안 넘어온 것 → 그때 nginx 에 `proxy_pass_request_headers` 확인, 그 전엔 손대지 않음).

## 8. 요구사항 대조표
| Irene 원문 | 설계 |
|---|---|
| 출퇴근 찍는 거 | §1-1·1-3·2-1·3-1·4-2·4-3 |
| 휴일 | §1-1 ③ · 2-2(쉬는 요일) · 2-6(매장 휴일) · 4-1 Calendar |
| 휴일 신청·승인 | §2-3~2-5 · 3-3 · 4-1 Leave · 4-2 |
| 급여는 빼고, 나중에 | §9 자리만 · 금액 칸 0 |
| 같은 와이파이일 때만 되는 설정 | §1-2 · 2-7·2-8 · 3-1 네트워크 · 4-1 Settings |
| 레스토랑 직원만, 다른 역할·매니저 불필요 | 관리자 RA 만 · Owner/브랜드/푸드코트 제외(§0) |

## 9. 급여(다음 단계) 를 위해 지금 남겨 두는 것 — 구현하지 않음
- 근무시간은 기록에서 **계산**(저장 안 함) → 급여 때 규칙(반올림·휴게 공제·초과근무)을 뒤에 끼울 수 있다.
- `staff_work_profiles` 가 시급/월급·급여 종류·국가 규칙 키(예 `country:'MY'`)를 받을 자리. 나라별 차이(EPF·SOCSO 등 말레이시아 공제, 한국 4대보험)는 `payroll_rules/<국가>.js` 로 갈라 두면 된다 — 지금 결정할 것 없음.
- 휴가 `is_paid` 를 지금 둔 이유 = 급여 때 무급휴가 공제의 입력.


---

## 10. 구현 상태 (2026-10-16 · [Claude Code] 작업방 62218c29)

- 위 설계대로 구현. **설계와 다르게 정하고 Fable 이 받아들인 3가지:**
  1. IPv6 는 앞 64비트(/64)로 비교·저장(`utils/attendanceNetwork.networkKey`) — 같은 와이파이라도 폰마다 IPv6 뒤쪽이 다르다. IPv4 는 주소 그대로.
  2. 설정 저장(`PUT /settings`)은 `operation_settings` 원문을 행 잠금으로 읽고 `attendance` 칸만 바꿔 통째 저장(다른 칸 바이트 그대로) + `settingsGuard` 허용 키에 `attendance` 추가(설정 화면 저장이 이 칸을 지우지 않게).
  3. 앱 안 알림함이 없어 «앱 알림» = Today/Leave 탭 대기 건수 + 메일(`staff_leave`).
- 작은 추가: `POST /pin-lookup`(PIN 으로 이름·상태만 확인) · `GET /profiles`(직원 목록, PIN 원문 대신 has_pin) · PIN 시도 1분 20회 제한 · `leave_requests.created_by` · DATE 칸은 모델 get 으로 'YYYY-MM-DD'.
- 실제 손님 주소: `utils/clientIp.js`(루프백이면 nginx X-Real-IP · Cloudflare 대역이면 CF-Connecting-IP). 개발서버 실경로 확인 완료, **운영 nginx 는 배포 뒤 /운영검증에서 1회 확인**.
- 시험 계정(데모 38, 지우지 말 것): Aina (test staff)(PIN 7101, access_pos) · Bala (test kitchen)(7102, 주방만) · Mei (test manager)(RA, 7100) — 10-23 이름 영어로(§11).
- 다음(급여 제외 범위 밖): 급여(나라별 규칙 `payroll_rules/<국가>.js`) · 근무표 · 지각/초과근무.

## 11. 안내·표시 보완 (2026-10-23 · [Claude Code] 작업방 c14bd647 · Irene 실기기 확인 «문제 있음» 반영)
- 설정 탭 «Store network check» = ①와이파이 등록 → ②검사 켜기(①전엔 잠김) → ③확인, 순서 카드. «Added by» 뜻(Manager / Manager PIN / Kiosk) 한 줄.
- `GET /me/status` 에 `on_store_network`(검사 꺼짐 = null · 등록 주소 = true · 아니면 false, 읽기만 — last_matched_at 안 바꿈). Time Clock·My Attendance 위에 초록/노랑 표시(`NetworkStatus.tsx`).
- Time Clock = 관리자(또는 POS 권한 직원)가 그 기기에 한 번 로그인해 둔 공용 화면. 왼쪽 메뉴 «POS Terminal» 아래(새 전체 화면 창). 직원은 PIN 만 — 로그인 안 함. 로그아웃 상태로 주소를 열면 로그인 뒤 그 화면으로 돌아옴.
- 키오스크 주소 따라가기(`followKioskAddress`)는 공인 주소만(`isPublicKey` — 루프백·사설·링크로컬 제외).
- 시험 계정 이름 영어로 바뀜: Aina (test staff) · Bala (test kitchen) · Mei (test manager) — 영어 화면에 «[확인용]» 한글이 보이던 것.

## 12. 근무표 ↔ 출퇴근·지각 알림·휴가 연동 (2026-11-28 · [Claude Code] 작업방 e49ebe5c)
> 원본 설계 `.claude/fable-design-20261128-attendance-roster.md`(Fable · Irene 질문 0 · 기본값 D1~D8). 위 §1-5 의 비범위 «근무표·지각 판정» 을 채운다.
- Irene 원문: «Attendance 레스토랑 기능에 우리가 근무테이블 만든 게 관리하는 거랑 같이 연결되게 … 늦으면 늦는다고 알리고 이유 넣고, 휴가 신청하고 … 같이 제대로 동기화되고 알기 쉽게 ui/ux …»
- 검증 결과(그 전): 프로필 «Work Schedule» 은 프론트 고정값(매일 09–18, 저장 0) — 가짜 → 진짜 값(읽기 전용)으로 바꾸고 매장 직원(Staff·RA)만 탭을 봄.
- **하루의 답 = `utils/workSchedule.js` 한 곳**: 승인 휴가 > 이 날만 바꾸기 > 매장 휴일 > 주간 기본. 근무표·Today·지각 판정·휴가 일수·내 일정·프로필이 전부 이것.
- 저장: 쉬는 날 = `staff_work_profiles.rest_days`(유일) · 시간 = `shift_times`(새 칸) · 이 날만 = `staff_shift_overrides` · 지각 알림·사유 = `attendance_late_notices` · 출근 기록에 `scheduled_start_at/end_at/late_minutes` 를 찍는 순간 박음(나중에 근무표 바꿔도 지난 판정 불변) · 설정 `late_grace_minutes`(기본 5).
- 쓰기 한 곳 `saveWeekly`(attendance-shared) — 근무표 화면과 기존 쉬는 요일 저장 둘 다 거침(쉬는 날로 바뀐 요일 시간 지움). 설정 탭 쉬는 요일 칸은 읽기 + «Edit rest days in Schedule».
- 라우트: `routes/attendance-schedule.js`(근무표·내 일정·지각 알림) · 가드/헬퍼 `routes/attendance-shared.js`(사본 없음).
- 알림 `staff_late`(관리자 · 푸시+메일 4언어) — 직원이 미리 «I'll be late» 를 보낼 때만. 미리 안 알린 지각은 Today·Records 에만.
- 화면: Attendance «Schedule» 탭(주 표 · 폰은 카드) · Today «Late or not in yet»/«Coming later today» · Records 지각 배지·«Late only»·월 지각 합 · Settings «Lateness» · My Attendance 오늘 근무·«I'll be late»·지각 사유·My schedule 14일 · Time Clock 근무 시간·큰 사유 버튼 · 사이드바 변경 0(MainLayout 무접촉).
- 설계에 더한 것 1: 어제의 자정 넘김 구간도 오늘 출근 후보(18:00–02:00 근무자 01:00 출근 · D7).
- 비범위(다음): 지난 달 결근 집계 · 안 온 사람 자동 알림 · 조퇴/초과근무 표시 · 지각 인정 처리 · 동료 일정 · 교대 맞바꾸기 · 급여.
- 시험 데이터: `scripts/seed-attendance-roster-demo.js`(개발만·멱등) — 데모 38 Aina 월~토 10–18 · Bala 2구간 · Mei 시간 미정.

## 13. 근무지원 — 다른 매장에서 일하는 날 (2026-11-29 · [Claude Code] 작업방 cc96b3d6)
> 원본 설계 `.claude/fable-design-20261129-attendance-support.md`(Fable · Irene «fable이 하게 해» · Irene 질문 0). 방식 = «근무지원 배정»(표시만·두 매장 정식 소속은 기각 — 이유는 원본 §0-1).
- Irene 원문: «근무지(다른 레스토랑에도 가능하게 표시 연동 가능? 그냥 표시만? 출퇴근 어떻게 표시하게 하지? 근무지원... 같은 브랜드나 같은 레스토랑 오너면...)»
- **소속·주간 근무표·휴가·합계는 집 매장 한 곳.** 바뀌는 것은 그 «날» 의 근무지뿐 — `staff_shift_overrides.work_restaurant_id`(이 날만 바꾸기에 근무지 한 칸) · 기록 `attendance_records.work_restaurant_id`(출근 순간 박고 다시 계산 안 함). 두 표 모두 `restaurant_id` = 집 매장 그대로. 마이그 `migrate-attendance-support.js`(칸 2·인덱스 2 · 추가만).
- 지원 갈 수 있는 매장 = `utils/supportStores.js` 한 곳: 같은 브랜드 OR 같은 오너(`restaurant_managers` ownership) AND 같은 시간대 · demo/test 표식 같음 · 상대 영업 상태(active·trial·overdue). **사람의 매장 접근 판정이 아님**(접근 판정 4곳 무접촉).
- 배정 = 집 매장 관리자(근무표 «이 날만» 창의 Work location · Repeat until 최대 31일 · 쉬는 요일 건너뜀 · 지원 날은 시간 비워도 됨). B 매장 관리자는 읽기만(Today «Support staff today» · Schedule «Support from other stores» — 그 직원의 다른 날은 안 보임 · Records «Support received»). 고치기는 집 매장만(B 의 PATCH = 404).
- 찍기: 자기 폰 = 집 매장 계정 그대로, 네트워크 검사는 근무지 매장 설정·주소(관리자 PIN 도 근무지 매장 관리자) · B 태블릿 = 그 날(어제·오늘) B 로 배정된 직원 PIN 도 통함, 같은 PIN 이면 409 `PIN_AMBIGUOUS` → 이름 고름 · 집 매장 태블릿 = 언제나(근무지 null). 지각은 집 매장 근무표·grace. **(2026-12-26 §20 으로 바뀜 — 근무지가 근무표와 다르면 지각이 아니라 «근무표와 다름» · 배정 없는 연결 매장 직원 PIN 도 기본으로 통함)**
- «늦어요» 알림 = 집 매장 관리자 ∪ 근무지 매장 관리자(사람마다 자기 매장 주소 · 메일에 «Work location» 줄).
- 비범위(다음): 하루를 두 매장으로 쪼개기 · 두 매장 정식 소속 · B 가 지원 요청/승인 · 오너·브랜드 화면에서 여러 매장 근무표 · 매장 간 인건비 정산(지금은 `/summary.support_minutes` 숫자만).

## 14. 근무표 보드 — 참고 근무표 모양으로 보고·관리·인쇄 (2026-11-29 · [Claude Code] 작업방 cc96b3d6 · 1단계)
> 원본 설계 `.claude/fable-design-20261129-roster-board.md`(Fable · Irene «권고대로 진행해 줘» · Irene 질문 0). 참고 자료 `docs/reference-roster/ioi-mall-staff-roster.{html,pdf}`.
- 매장 «Shift rules» = `operation_settings.attendance` 의 `shift_presets`(근무 이름 ≤8) · `meal_breaks`(식사 ≤3) · `roster_notes`(≤1500자). 검사 한 곳 `utils/rosterRules.js`, 저장은 기존 `PUT /settings`. 마이그 0.
- 근무 구간 JSON 에 선택 칸 `shift`(근무 이름 id) — `normalizeSegments` 가 형식 맞을 때만 통과, 저장 때 그 매장에 없는 id 는 뗌. 근무 이름의 시간을 바꿔도 이미 넣은 근무표 시간은 그대로.
- **계획 시간(식사 뺀 것)은 `utils/workSchedule.js` `plannedMinutes`·`weekTotals` 한 곳** — 식사 구간과 그 날 근무가 식사 분 이상 겹칠 때만 뺀다(첫 구간 하나에서). 실제 출퇴근 기록·월 합계는 안 뺀다. jest 에 Fable 검산 12줄.
- 화면: Schedule 탭 [Week][Timeline] · Shift rules 창 · Print(`/restaurant/:id/attendance/roster-print` — 앱 틀 없는 전체 화면 경로, `MainLayout` 무접촉) · 칩·주간 시간·규칙 카드는 `RosterParts.tsx`(화면·인쇄 공용) · 색은 `rosterColors.ts` 한 곳 · 시간 막대 `RosterTimeline.tsx`(폰은 글 줄 + 얇은 막대).
- Week 표는 1025px 이상에서만(공용 표가 1024px 이하에서 상자로 바뀌어 요일 이름이 사라짐) — 그 아래는 요일 붙은 카드.
- 인쇄: 1쪽 = 주 표(요일이 줄 · 직원 6명씩)·주간 시간·규칙(넘치지 않음) · 2쪽부터 시간 막대(하루 인원이 많으면 여러 쪽). 한 주 내내 시간 미정인 직원은 인쇄 표 칸·시간 막대 날마다에서 빼고 한 줄로(«Hours not set this week: …»).
- Fable 화면 점검(`.claude/fable-review-20261129-roster-board.md`) 보완 M1~M7 반영: 폰 윗줄(‹ 짧은 날짜 › 한 줄 · 단추 2×2) · 식사 카드의 «Every shift» 줄 삭제 · 시 눈금 끝 글자 · 인쇄 마지막 쪽 회색 · 주 내내 미정 한 줄 · Week 칸 줄마다 짧게(단·복수 키) · 인쇄 2쪽 주 범위.
- 확인용 데이터 `scripts/seed-roster-board-demo.js`(개발만 · 데모 38 규칙 + «Sara (test roster)» 화~토 Open · 일 Close · 월 Off = 60 h work · 66 h incl. meals · 6 days).
- 2단계(다음 · Irene 확인 뒤): 주간 기본에 근무지(`shift_places`) · 오너·브랜드 «Staff roster» 보드(보기·인쇄만).

## 15. 급여관리 — 출퇴근·근무표·휴가에서 바로 (2026-12-05 · [Claude Code] 작업방 2229c224 · 레스토랑만)
> 원본 설계 `.claude/fable-design-20261205-payroll.md`(Fable). Irene 가 보낸 지금 쓰는 급여 파일(명세서 1쪽 + 1년 표: Standard · Shop/Grab/Online 매출 · Incentive % · Incentive · Salary · Overtime · Total Salary · Advance · Payment · Balance)과 같은 구성.
- 자리: Attendance › **Payroll** 탭(Leave 와 Calendar 사이 · 빨간 «꼭 고칠 것» 수 배지). 사이드바·MainLayout 무접촉. 급여를 열 수 있는 사람 = `attendance.payroll.admin_user_ids`(비면 매장 관리자 모두 · System Admin 은 늘) — 밖이면 탭이 안 보이고 API 403 `PAYROLL_FORBIDDEN`.
- 표 4개(`scripts/migrate-create-payroll.js`, registry `deploy`): `staff_pay_settings`(사람별 월급/시급 · 인센티브 % · 시작 잔액 · 법정공제 기본값 · 신분/EPF/세금 번호) · `payroll_months`(매장×달 · open/finalized · 매출 · 다시 열기 기록) · `payroll_lines`(사람×달 · 직원 확인 · 마감 때 얼린 snapshot) · `payroll_items`(더하기/빼기/법정공제/가불/지급 · 지우지 않고 void). ENUM 없음(VARCHAR).
- **계산 한 곳 `utils/payrollCalc.js`(순수 함수 · 센트 정수 · 반올림 half-up)** · 사실 모으기 `utils/payrollFacts.js`(출퇴근 기록 + 근무표 `workSchedule.resolveDay` + 승인 휴가) · 규칙 `utils/payrollSettings.js`(`operation_settings.attendance.payroll` · settingsGuard 보호). 화면은 계산하지 않는다.
  - 월급 = 월급 − (켜면) 무급휴가 일수 × 월급 ÷ 26(또는 그 달 날짜 수) · 시급 = 출퇴근 시간(근무표 식사 시간 무급이면 뺌) × 시급 · 인센티브 = 매출 합 × 사람별 % · 실지급 = 지급 합 − 공제 합(직원 법정공제 포함 · 회사 부담은 명세서에만).
  - 잔액 = 시작 잔액 + Σ(마감한 달 실지급 + 지금 진행 중인 달 실시간) − 가불 − 지급. 지급 단추는 «급여 전액» / «잔액 정산» 두 값을 미리 채움.
  - 초과근무·결근·시급 유급휴가는 **제안만**(관리자가 «넣기» 눌러야 급여에 들어감 · 넘기기 가능).
- 열린 달 = 매번 실시간 계산. **마감**하면 사람마다 snapshot(사실·계산·사람 정보·매출)을 얼리고 명세서 발행 — 이후 출퇴근을 고쳐도 급여는 그대로, 화면에 «마감 뒤 바뀜» 안내 + 고치기 창에 같은 안내(`payroll_finalized`). 다시 열기는 사유 필수(기록 남음 · 가불/지급은 유지).
- «확인할 것»: 빨강(마감 막음) = 퇴근 안 찍은 기록 · 결정 안 한 휴가 신청 · 인센티브 있는데 매출 미입력 · 실지급 마이너스 / 노랑(마감 때 «봤어요» 체크) = 결근일 · 직원 «안 맞아요» · 남은 제안 · 급여 미설정 직원.
- 매출: Shop = POS 매출(매출 보고와 같은 정의 `revenueOrderWhere` · 매장 타임존 달) 자동, 고치면 «직접 입력» · 다른 채널(기본 Grab Food · Online Shop · 최대 4)은 손 입력.
- 직원: My Attendance 에 «지난 달 시간 확인(맞아요/안 맞아요+한 줄)» · «내 급여명세서»(마감한 달 · 설정으로 끌 수 있음) · 출퇴근 찍으면 «이번 달 누적 시간» 한 줄. **공용 태블릿 Time Clock 에는 돈이 절대 안 보임**(시간 한 줄만).
- 명세서 인쇄: `/restaurant/:id/attendance/payslip-print?month=&user=`(관리자 · 한 사람이면 2쪽 1년 표) · `/restaurant/:id/my-attendance/payslip?month=`(직원 자기 것만) — 근무표 인쇄와 같은 전체 화면 경로. CSV 내보내기.
- 검사: jest `tests/payroll-calc.test.js`(19 · 반올림 고장주입 4 실패 확인) · health-check `security`(익명 401·직원 403·다른 매장 403·급여 관리자 밖 403·열린 달 직원 명세서 404) · `payment`(인센티브·실지급·동시 마감 5→1·마감 뒤 잠금 409·지급·잔액·다시 열기·설정 보존) · e2e `e2e/payroll.spec.js`(3폭 · 명세서 · 직원 · Time Clock 돈 0).
- 확인용 데이터 `scripts/seed-payroll-demo.js`(개발만 · 데모 38 · 급여 전용 시험 직원 Nora `r38:chk-pay-n` 월급 2,200+1%·시작 잔액 −500 · Ravi `r38:chk-pay-r` 시급 12 · Sara 월급 1,800 + 무급 1일). 출퇴근 health-check 가 지우는 `chk-att-a/b` 는 쓰지 않는다. 다시 돌리면 데모 38 급여 달·줄·항목을 지우고 새로 시작.
- Fable 게이트 보완(2026-12-05): 가불·지급은 금액·날짜를 PATCH 로 못 고침(409 `CANCEL_AND_RECORD` — 취소(사유) 후 다시 기록) · 직원 «확인» 은 직전 달만(400 `WRONG_MONTH` · 달 행 안 생김) · 마감한 달에 그 달 급여에 없던 사람의 항목 409 `NOT_IN_MONTH` · 인센티브 0% 직원 명세서에 매장 매출 안 실음 · 결근 제안은 기본급까지만 · 명세서 맨 위 한 줄 요약(파일 1쪽 첫 줄) · 인쇄 때 명세서 밖 화면 안내 숨김.
- 설계와 다름 — Fable 인정: 매장 급여 규칙을 Settings 탭이 아니라 Pay setup 안에(급여를 볼 수 있는 사람만 여는 곳) · Today 탭 한 줄 생략(탭 배지로 대신) · 급여 탭에선 위 «사용 순서» 안내를 접음.
- 알아 둘 것: 마감 안 한 지난 달의 실지급액은 다음 달 잔액에 0 으로 들어간다(설계 공식) — 마감 전에 지급을 먼저 적으면 다음 달에 «갚을 돈» 처럼 보인다. 지급은 마감 뒤에 적는 것이 순서(화면 순서 줄 ⑤).
- 1단계 범위 밖(다음): 법정공제 자동 계산표(EPF/SOCSO/EIS/PCB — 지금은 손 입력 · 외국인 EPF 2025-10 변경은 회계사 확인) · 오너·브랜드 여러 매장 급여 보기 · 은행 일괄이체 파일.

## 16. 기록 고치기 요청 · 퇴근 안 찍은 기록 · «How» 배지 (2026-12-14 · [Claude Code] 작업방 5d0a836c · Fable 설계+게이트 PASS)
- 설계 단일 진실: `.claude/fable-design-20261214-attendance-correction-request.md`
- **고치기 한 곳**: `utils/attendanceCorrection.js`(applyCorrection · createManualRecord · isStaleOpen · judgeClockIn) — 관리자 PATCH/POST 와 요청 승인이 같은 함수
- **요청**: 표 `attendance_correction_requests`(pending/approved/rejected/cancelled) · 라우트 `routes/attendance-corrections.js` — 직원은 본인 기록·빠진 날(60일·24h·겹침 막음) · 관리자 승인(행 잠금)/반려(메모 필수) · 직원 철회 · 알림 카테고리 `staff_correction`(메일 4언어). 대기 요청이 있는 기록은 직접 Correct 409 → Review 로
- **요청 승인은 닫힌 기록을 다시 열지 않는다** — «출근 시각만» 요청 뒤 퇴근이 찍혔으면 그 퇴근을 지킴(게이트 1차 보류 → 고침). 목록 응답 대기 줄에 `current_clock_in/out_at`
- **퇴근 안 찍은 기록**: `open_session_flag_hours`(기본 16) 넘게 열린 기록은 다음 «퇴근» 으로 닫지 않음 → 409 STALE_OPEN(«Still on that shift» = confirm_long) · 출근하면 옛 기록에 `left_open_at` 찍고 놓아 줌(No clock-out 빨강 · 관리자 Correct 가 근무표 끝으로 미리 채움)
- **급여**: «확인할 것» PENDING_CORRECTIONS(빨강)·LONG_RECORDS(노랑) — 계산·지문 무변경
- **How 배지**(`HowBadges.tsx`): Tablet PIN·Phone 파랑 · 관리자 회색 · Wi-Fi 검사 꺼진 매장(`clock_in_network='off'`)은 아무것도 안 보임(옛 «No check» 회색 = 직원이 뭘 안 한 것처럼 보였음) · 통과 «Store Wi-Fi» 초록 · 관리자 예외 주황

## 17. IOI몰 근무표 운영 입력 + 결근 시작 경계 + 주간 기본 근무지 (2026-12-19 · [Claude Code] 작업방 47011240)
> 원본 설계 `.claude/fable-design-20261219-ioi-roster-load.md`(Fable · Irene 질문 0) · 사실 `.claude/fable-facts-20261219-ioi-roster-load.md`.
- Irene 원문: «이거 운영에 IOI몰 근무스케줄이야. 이대로 12월만 별도, 그리고 1월부터는 다른 탭에 표시된 근무일정으로 제대로 넣어줘. 이름에 맞게. 그리고 넣기에 안맞는 개발된 곳이 있으면 수정해줘. 관리에 중요하니까 fable 검토 꼭 하고»
- 운영 입력(매장 29 · 일회성 `scripts/oneoff-ioi-roster-load.js` · 기본 시험 실행 · `--apply` 만 COMMIT): 주간 기본 = 1월부터 정규(Open 09:30–20:30 · Close 10:30–21:30) · 12월은 «이 날만» 줄(Full day 09:30–21:30)로 12-01~12-31 덮음 → 1월 1일부터 저절로 정규 · Yuki 화~금 = with MIN Cafe(매장 10) «이 날만» 줄 2026-12-01~2027-12-17 · Aiden Cover 는 직원 계정이 없어 매장 메모 · Sam·공용 계정 무접촉.
- **수정 A — 결근 시작 경계** (`utils/payrollFacts.loadFacts`): 결근은 `date >= max(프로필 created_at 의 매장 날짜, joined_at)` 일 때만(프로필 없으면 예전과 같음). 근무표를 처음 넣으면 그 전 날짜가 전부 결근으로 잡히던 문제. 초과근무·쉬는날 근무·지문·payrollCalc 무변경. health-check `payment` 1건(14/27/0) · 고장주입 확인.
- **수정 B — 주간 기본 근무지** (§14 «2단계» `shift_places`): `staff_work_profiles.shift_places` TEXT NULL(요일 → 매장 id · 마이그 `migrate-attendance-weekly-place.js` registry deploy) · `W.baseDay` 주간 근무 날 `place` · «이 날만» 줄이 이김 · `buildWeekly` 날 값 선택 칸 `place`(쉬는 날 버림 · 시간 없이 근무지만 가능) · `saveWeekly`/`cleanShiftPlaces` 쉬는 요일 근무지 지움 · `PUT /schedule/weekly` 연결 안 된 매장 400 `NOT_SUPPORT_STORE` · 받는 매장 읽기 3곳(`GET /schedule` support_in · `findClockTarget` · `liveSupportIn`)에 `weeklyGuests` 더하기만 · 화면 `WeeklyHoursModal` 요일마다 Work location(지원 매장 있거나 저장값 있을 때만 · 번역 키 재사용). jest 5 · health-check `security` 1건 · 고장주입 확인.
- 고치지 않음(판단): 주간 기본 «언제부터» 칸 · 1시간 Cover 의 식사 20분 계산 · 공용 계정·Sam 근무표 숨기기.
- 다음: 수정 B 운영 반영 뒤 Yuki 화~금을 주간 근무지로 옮기고 그 뒤 날짜 «with MIN Cafe» 줄 지우기(운영 쓰기 · Irene 지시로 · 안 해도 2027-12-17 까지 맞음).

## 18. 직원 «Remove» = 퇴사 처리 — 계정 행을 지우지 않는다 (2026-12-20 · [Claude Code] 작업방 bb658816 · Fable 설계 `.claude/fable-design-20261220-staff-remove.md`)
- 왜: 운영 직원 삭제가 500 «Column 'user_id' cannot be null»(삭제가 `activity_logs.user_id`·`comment_reads.user_id` 를 NULL 로 바꿈 — 운영은 NOT NULL, 개발은 NULL 허용). 출퇴근·급여·근무 표는 `user_id` 로만 사람을 가리켜, 행을 지우면 이름 없는 줄이 된다.
- 직원(`role='Staff'`) `DELETE /api/users/:id`(RA·SA) → `removeStaffAccount`: `is_active=false` · `removed_at` · `username` → `<원래>~x<id>`(Login ID 반납) · `email`·`pin_code`·`reset_token` NULL · 기기 알림 구독만 지움 · 그 밖 표는 한 줄도 안 바꿈(주문 `cashier_id` 도 그대로). 원래 username·email 은 활동 기록 `changes` 에.
- 막음(409, 아무것도 안 바뀜): 출근 중(`clock_out_at IS NULL AND left_open_at IS NULL`) `STAFF_CLOCKED_IN` · 다른 매장 연결(user_contexts) `STAFF_LINKED_ELSEWHERE` · 이미 퇴사 → 404.
- 빠지는 곳: `GET /api/users` 모든 역할(`removed_at IS NULL`) · 직원 수 자리(`countRestaurantSeats`·subscriptions) · 근무표·Today·태블릿은 `isActiveUser` 로 원래 빠짐 · 급여 설정 목록. 로그인·PIN 은 `is_active` 로 원래 막힘 + **살아 있던 토큰도 401 `ACCOUNT_DEACTIVATED`**(`authenticateToken` · `/auth/me`).
- 급여(`payrollFacts.buildMonth`): 열린 달 = 활성 + (비활성이지만 그 달 출퇴근·취소 안 된 급여 항목·넘어온 잔액이 있는 사람) · «급여 설정 안 됨» 은 활성만 · 퇴사일(매장 날짜)부터 결근 안 셈. 금액 공식 무변경 · 달 중간 퇴사 일할 계산 없음(예전과 같음).
- 비-직원 계정(SA 하드 삭제): 활동 기록 있으면 409 `USER_HAS_HISTORY` · 댓글 읽음은 NULL 대신 줄 삭제 · DB 제약이면 409 `USER_HAS_RECORDS` · 그 밖 500 `REMOVE_FAILED` — DB 원문은 화면에 안 보냄(화면은 code 로 번역 문구).
- 칸: `users.removed_at` DATETIME NULL (`scripts/migrate-user-removed-at.js` · registry deploy). 되살리기 화면 없음.
- 검사: health-check «직원 퇴사 ·» 4건(security 3 · payment 1) · 고장주입 6/6.

## 19. Today «오늘 퇴근한 사람» (2026-12-23 · [Claude Code] 작업방 ae734ebc)
- Irene «오늘은 나얌이 출근일인데 스케줄하고 다르게 유키가 늦었다고 표시나와» — 나얌은 09:31 출근 → 10:10 퇴근을 찍었고, `/live.expected` 의 `done` 을 그리는 칸이 화면에 없어 사라져 보였다. 근무표와 Today 는 같은 하루의 답을 읽고 있었다(불일치 없음).
- `/live.finished` = 오늘(work_date) 닫힌 기록, 한 사람 한 줄(마지막), 지금 일하는 사람 제외 · `left_early_minutes` = 구간 끝 − 퇴근(여유 분 이하면 0 · 근무표 없으면 null). 저장하지 않음. 화면 `TodayTab` 카드.
- 고치지 않음: 지원 날(with MIN Cafe) 배정인 사람이 집 매장 태블릿에서 찍으면 그 배정 시간 기준으로 지각(§13 설계 그대로). **(2026-12-26 §20 으로 바뀜 — 지각이 아니라 «근무표와 다름»)**

## 20. 근무표와 실제가 다를 때 — 기록에 꼬리표, 근무표는 안 고침 (2026-12-26 · [Claude Code] 작업방 3670d6ec · Fable 설계)
> 원본 설계(판정 순서·검산표·만들지 않을 것) `.claude/fable-design-20261226-attendance-mismatch.md` · 사실 `.claude/fable-facts-20261226-attendance-mismatch.md` · 결정 D66.
- 왜: IOI몰 유키가 근무표는 MIN Cafe 화~금인데 IOI 태블릿에서 찍어 238·282·343분 지각으로 떴다. Irene «완벽히 관리 안 되고 유연하게 움직이는 경우가 있다».
- **근무표 = 계획 · 기록 = 실제.** 출근을 찍는 순간 `utils/workSchedule.clockVerdict` 한 곳이 정한다: 근무지 다름 `place`(예정 시각 안 박음) · 시작보다 `roster_diff_minutes`(기본 120) 이상 늦거나 구간 밖 `time` · 쉬는 날/휴일/휴가 `rest`·`holiday`·`leave` · 유연 근무 `flex` → 전부 `late_minutes` NULL. 승인 줄 없음. «지각인가» 의 답은 그대로 `late_minutes > 0` 하나.
- 칸(추가만 · 마이그 `migrate-attendance-plan-diff.js` registry deploy · 옛 기록 백필 없음): `attendance_records` plan_diff·planned_restaurant_id·late_decided(_by·_at) · `staff_work_profiles.flex_hours`. 설정 `roster_diff_minutes`(30–600) · `allow_linked_store_clock`(기본 켬).
- 관리자 한 번 누르기 `POST /records/:id/late-decision` {not_late|late|auto} — 집 매장만 · 되돌릴 수 있음(원래 분은 박아 둔 예정 시각에서 다시 셈).
- 태블릿 PIN: 연결 매장(`utils/supportStores` — 같은 브랜드·오너) 직원은 배정 없이도 통함. 기록 주인은 집 매장. **매장 업무(store-tasks) 화면의 PIN 은 예전 범위 그대로**(`findClockTarget` 의 `linked` 는 출퇴근만 켠다).
- 자기 폰은 근무지를 모르므로 근무지를 견주지 않는다(시간만).
- 화면: Today «Not counted as late» · «Differs from roster» 배지 · Records 거르기·단추 · 주간 시간 창 «Flexible hours» · Settings 숫자·토글 · Time Clock/My Attendance 안내 한 줄.
- 급여: 계산·지문 무변경 — 지각 횟수에서만 빠진다.
- 검사: jest 검산표 22 · health-check 3건(데모 쌍 2↔3) · e2e `attendance-plan-diff.spec.js` · 확인용 `seed-attendance-plan-diff-demo.js`(매장 38 · Dana·Felix·Tara).

## 21. 안 찍은 출퇴근 — 관리자 «출근만 추가» · Time Clock 에서 직원이 직접 요청 (2026-12-28 · [Claude Code] 작업방 10558f65 · Fable 설계)
> 원본 설계 `.claude/fable-design-20261228-clock-missed.md` · 결정 D71.
- 왜: 운영 매장 29 는 34건 전부 태블릿 PIN 인데 고치기 요청(§16)은 로그인한 본인 화면에만 있었다(운영 요청 0건). 관리자 추가는 퇴근이 필수라 «출근을 안 찍고 일하는 중» 을 넣을 수 없었다.
- **관리자 추가**(`POST /records`): 퇴근을 비우면 열린 기록(`open_user_id` = 직원 · status corrected). 조건: 미래 금지 · 매장 «오래 열린 기록» 기준(16h) 안 `OPEN_TOO_OLD` · 이미 출근 409. **겹치는 기록은 400 `OVERLAP`**(새로 생긴 검사). 요청 승인 길은 퇴근 필수 그대로.
- **Time Clock «Forgot to clock?»**(`ClockFixPanel` · `TouchTimePicker` — 키보드 없음):
  - 출근 안 함 «I started earlier today» · 일하는 중 «I left earlier…» = 지금 찍기 + 시각 요청을 **한 트랜잭션**으로(`/clock` body `claim {at, reason_code}` · pos_pin 만).
  - «My clock-in time is wrong» · «No clock-out on … — I left at…» · «I missed a whole shift»(최근 7일) = 요청만 `POST /correction-requests/pin`(태블릿 세션 + PIN + pinLimiter · 틀린 PIN 400).
- 요청 규칙은 `attendanceCorrection.createRequestTx` 한 곳(본인 로그인·태블릿·claim). 요청 주인 = 집 매장, 태블릿 매장이 다르면 `work_restaurant_id` 에 남아 «빠진 근무» 승인 때 근무지가 된다.
- `/pin-lookup` 에 `fix {unclosed, pending, rejected}` · `open.pending_request` — 이메일 없는 직원이 대기·반려를 태블릿에서 본다.
- 칸(추가만 · 마이그 `migrate-attendance-correction-source.js` registry deploy): `attendance_correction_requests` reason_code·source·work_restaurant_id.
- 설계와 다른 점 1: `clock.openIssue` 문구는 자기 폰 화면도 같이 써서 그대로 두고 태블릿용 `clock.openIssueTap` 을 따로 만들었다.
- 급여: 계산 무변경 — 승인 전에는 누른 시각이 쓰이고, 대기 요청이 있는 달은 «확인할 것» 빨강(기존).
- 검사: health-check «안 찍은 출퇴근» 5건 · jest `clockFixTimes` · e2e `attendance-forgot-clock.spec.js`.
