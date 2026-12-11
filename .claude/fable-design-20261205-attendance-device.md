# 출퇴근 «등록 기기» — 심카드(모바일 데이터) 기기 대응 · Fable 설계 (2026-12-05)

> 상태: **설계만.** 코드 변경 0. 구현은 급여관리 작업방(2229c224)의 미커밋 변경이 커밋된 뒤에 시작한다(같은 파일 `routes/attendance.js` · `utils/attendanceNetwork.js` · 출퇴근 화면을 고치므로).
> 앞 설계: `docs/STAFF_ATTENDANCE_DESIGN.md` §1-2·§1-3·§2-7·§2-8 · `.claude/fable-design-20261016-staff-attendance.md`

## Irene 원문 (그대로)
«레스토랑 직원이 출퇴근하는 거 와이파이 말고 심카드 쓰는 디바이스면 어떻게 해? 출퇴근을 해당 디바이스에서만 하게 설정하는 것도 추가하면 어때?»

---

## 0. 결론

1. **심카드 기기는 지금 방식으로 안 된다.** 지금 검사는 «매장 인터넷 회선의 바깥 주소가 등록된 것과 같은가» 인데, 심카드 기기의 바깥 주소는 통신사 것이라 수시로 바뀐다 → 매번 막히고 매번 관리자 PIN 이 필요하다.
2. **그리고 구멍이 하나 있다(지금 코드).** 관리자 PIN 으로 통과시키면 그 통신사 주소가 «매장 네트워크» 로 자동 등록된다. 통신사 주소는 여러 가입자가 같이 쓰는 주소일 수 있어, 같은 통신사를 쓰는 직원이 매장 밖에서도 통과할 수 있다. 크기는 **실측 못 함**(통신사·지역마다 다름) — 조용히 생기고 화면에 안 보인다는 점이 문제다.
3. **Irene 제안(«이 기기에서만») = 맞는 답이다. 넣는다.** 웹 화면이 «매장 안에 있음» 을 증명할 수 있는 수단은 둘뿐이다 — ① 매장 회선 주소(지금) ② 매장이 등록한 기기(서버가 발급한 열쇠를 가진 기기). 심카드 매장은 ②밖에 없다. 키오스크 등록 기기와 같은 방식이라 선례·부품이 이미 있다.
4. **모양: «출퇴근을 찍을 수 있는 곳» 하나의 검사에 증명 수단이 두 가지.** 매장 와이파이 / 등록 기기 — 매장이 각각 켠다. 둘 다 켜면 둘 중 하나만 맞아도 통과. 등록 기기만 켜면 = Irene 이 말한 «해당 기기에서만».
5. 직원 개인 폰이 심카드(모바일 데이터)인 경우: 웹으로는 그 폰이 매장 안에 있음을 증명할 방법이 없다(GPS 는 위조가 쉬워 §1-5 에서 이미 제외). → 매장 등록 기기에서 자기 PIN 으로 찍는다. **개인 폰을 «등록 기기» 로 만드는 것은 하지 않는다**(매장 밖으로 들고 나가므로 장소 증명이 아님).

---

## 1. 지금 방식의 한계·위험과 처리

| # | 사실(코드) | 위험 | 처리 |
|---|---|---|---|
| R1 | `checkNetwork` — 주소 불일치 + 관리자 PIN → `pin_override_registers_network`(기본 켜짐)면 `registerNetwork` | 심카드 기기에서 PIN 통과할 때마다 통신사 주소가 매장 네트워크로 쌓인다. IPv4 는 통신사 공유 주소일 수 있음 → 같은 통신사 다른 폰 통과 가능. 줄이 계속 늘어남 | **D5** 자동 등록 줄에 상한·멈춤 장치 + 등록 기기에서 온 요청은 자동 등록 안 함 |
| R2 | `followKioskAddress` — 키오스크가 닿을 때마다 `kiosk_auto` 줄이 그 주소로 이동, `is_active:true` 로 되살림 | 심카드 키오스크면 통신사 주소를 따라간다(1줄이라 범위는 좁음). 관리자가 그 줄을 꺼도 주소가 바뀌면 다시 켜진다 | **D6** 관리자가 끈 줄은 주소만 따라가고 다시 켜지 않음 |
| R3 | IPv6 는 /64 비교 | 모바일 회선은 보통 기기마다 /64 가 달라 남의 폰이 통과할 가능성은 낮다(통신사별 차이 — 확인 못 함). 대신 자주 바뀌어 매번 막힘 | 등록 기기로 해결 |
| R4 | 위험 크기 | **실측 안 함.** 통과하려면 «그 매장 직원 + 같은 통신사 + 같은 공유 주소에 걸림» 이 겹쳐야 함. 낮음~중간으로 추정하되 추정임 | 구현 때 개발서버에서 심카드 폰 1대로 주소가 얼마나 자주 바뀌는지 1회 관찰(선택) |

기존 매장(와이파이 방식)은 **아무것도 바뀌지 않는다** — 새 설정 기본값 꺼짐, 등록 기기 0개면 지금과 같은 판정.

---

## 2. 설계

### D1. 개념 — «찍을 수 있는 곳» 검사 하나, 증명 둘
```
검사 켜짐 = network_restriction || device_restriction
통과     = (network_restriction && 등록 주소 일치)
        || (device_restriction  && 이 매장의 활성 등록 기기 열쇠)
        || 관리자 PIN (지금처럼 1회 통과 — 기록에 override)
```
- 둘 다 꺼짐 = 어디서나(지금 기본).
- 와이파이만 = 지금과 동일.
- 등록 기기만 = «해당 기기에서만».
- 둘 다 = 와이파이에 붙은 개인 폰 + 등록 기기(심카드 태블릿 포함).
- 판정은 `checkNetwork` 자리 한 곳(`checkPlace` 로 넓힘) — `/clock` 과 `/me/status` 가 같은 함수를 쓴다(검사와 표시가 어긋나지 않게).

### D2. 데이터
**새 표 `attendance_devices`** (키오스크 표와 같은 모양 · 따로 둔다)
`id · restaurant_id · name VARCHAR(80) · token_hash CHAR(64) UNIQUE · status ENUM('active','revoked') · user_agent VARCHAR(255) NULL(등록 때) · last_seen_at · last_seen_ip VARCHAR(45) · created_by · revoked_at · revoked_by · created_at/updated_at` · 색인 (restaurant_id, status).

- **`kiosk_devices` 를 같이 쓰지 않는 이유:** 키오스크 열쇠는 «키오스크 결제 채널·카드단말기·주문 꼬리표» 를 여는 열쇠이고, 그 열쇠가 있는 기기는 앱 시작 때 손님 화면으로 보내진다(`KioskEntryGate`). 출퇴근 태블릿은 직원이 로그인해 쓰는 계산대 기기다 — 뜻이 다르다. 한 열쇠에 두 권한을 얹으면 출퇴근 기기 등록이 결제 경계를 건드린다. 방식(서버 발급 · 원문 1회 · DB 는 sha256 · 해제)만 그대로 가져온다.
- 등록된 **키오스크 태블릿은 출퇴근 기기로 치지 않는다**(손님 화면이라 직원 세션이 없음). 지금의 «키오스크 주소 따라가기» 는 와이파이 증명 쪽 장치로 그대로.

**`attendance_records` 칸 2개 추가:** `clock_in_device_id INT NULL` · `clock_out_device_id INT NULL` (어느 기기에서 찍었나 — 나중에 따질 근거).
**ENUM 확장:** `clock_in_network` · `clock_out_network` 에 `'device'` 추가 — 반드시 `expandEnum(sequelize,'attendance_records','clock_in_network',['device'])`(목록 하드코딩 금지). 값 뜻: ok=와이파이 일치 · device=등록 기기 · override=관리자 PIN · off=검사 꺼짐. 둘 다 맞으면 `device`(더 강한 증명) + device_id.

**설정(`operation_settings.attendance`)** — `device_restriction: false` 한 칸 추가(`DEFAULT_SETTINGS` · `SETTING_BOOLS`). 새 표·새 설정 칸 외 구조 변화 없음.

**마이그:** `scripts/migrate-attendance-devices.js` 1개(표 CREATE IF NOT EXISTS · 칸 2개 · expandEnum 2회) · 멱등 · `migrations.registry.json` `deploy`. 전부 «더하기» 라 옛 코드가 새 DB 위에서 그대로 돈다(롤백 = 코드만 되돌림, DB 그대로 둠).

### D3. API (`routes/attendance.js` · 전부 `/api/restaurants/:restaurantId/attendance/...`)
| 경로 | 권한 | 내용 |
|---|---|---|
| `POST /devices` `{name}` | 기존 `admin`(RA·System Admin + 매장 접근) | 32바이트 난수 열쇠 발급 → 응답에 원문 1회 · DB 는 sha256. 요청 기기의 user_agent·주소 기록 |
| `GET /devices` | admin | 목록 + `is_current`(요청 열쇠와 같은 줄) |
| `PATCH /devices/:id` `{name}` | admin | 이름만. 남의 매장 기기 = 404 |
| `POST /devices/:id/revoke` | admin | 해제. 마지막 기기를 해제해도 막지 않는다(분실 기기는 항상 끊을 수 있어야 함) — 응답에 `remaining_active` 를 실어 화면이 «등록 기기 없음 — 관리자 PIN 으로만 찍힘» 을 알린다 |
| `PUT /settings` | admin | `device_restriction` 을 켤 때 활성 기기 0개면 400 `NO_DEVICE`(지금 `NO_NETWORK` 와 같은 자리·같은 뜻) |
| `GET /me/status` | 기존 | `on_registered_device`(검사 안 씀 = null · true · false) 추가 · `device_revoked`(열쇠를 보냈는데 무효) |
| `POST /clock` | 기존 | `checkPlace` 로 판정. 실패 코드: 와이파이 증명이 켜져 있으면 지금 그대로 `NETWORK_MISMATCH`(화면 호환) · 등록 기기만 켠 매장은 `DEVICE_REQUIRED` — 둘 다 관리자 PIN 입력으로 이어짐 |

- **열쇠 전달:** 헤더 `X-Clock-Device`. 화면은 `pages/Attendance/attendanceApi.ts` 한 곳에서만 붙인다(전역 `httpClient` 무접촉 — 다른 API 로 열쇠가 나가지 않음).
- **무효 열쇠 = 401 이 아니라 «열쇠 없음» 으로 취급** + `device_revoked:true`. 키오스크와 다른 점: 여기서는 사람 로그인이 주 인증이고 열쇠는 장소 증명일 뿐이라, 해제된 기기에서도 와이파이가 맞으면 찍혀야 한다.
- **기기 소속:** 열쇠의 `restaurant_id` 가 «검사 대상 매장»(지금 코드의 `netStoreId` — 태블릿 PIN 은 태블릿 매장, 자기 폰은 근무지 매장)과 같아야 통과. 다른 매장 기기는 열쇠 없음과 같음(근무지원 §13 규칙 그대로).
- **로그인은 그대로 필요.** 등록 기기라도 Time Clock 은 지금처럼 관리자(또는 POS 권한 직원)가 로그인해 둔 화면 위에서 직원 PIN. 열쇠만으로 찍히는 무로그인 길은 만들지 않는다(새 공개 입구 0).
- `last_seen_at/ip` 갱신은 60초 간격(키오스크와 같음), 실패해도 찍기에 영향 없음.

### D4. 화면
1. **RA › Attendance › Settings — 카드 «Where staff can clock in»**(지금 «Store network check» 카드를 넓힘)
   - ☐ On the store Wi-Fi — 지금의 ①등록 ②켜기 ③확인 순서 카드 그대로 안에.
   - ☐ On registered store devices — 목록(이름 · 등록한 사람·날짜 · 마지막 사용 · «This device» 표시 · 해제) + **«Register this device»**(이름 입력 → 등록). 기기 0개면 스위치 잠김(와이파이 쪽과 같은 규칙).
   - 한 줄 안내: «Mobile-data (SIM) tablet? Register it here — the Wi-Fi check cannot recognise it.»
   - R1 멈춤 장치가 걸린 매장엔 노란 한 줄: «This store's internet address keeps changing (mobile data?). Register the device instead.»
   - 새 부품 `ClockDevicesCard.tsx` 로 분리(AttendancePage 가 이미 큼). 공용 컴포넌트(DataTable·Button·IconButton·ConfirmModal)만 — RA 기준.
2. **Time Clock · My Attendance 위 표시(`NetworkStatus.tsx`)** — 초록 «Registered store device» / 초록 «Store Wi-Fi» / 노랑(둘 다 아님). 문구는 켜진 증명에 맞춰(등록 기기만 켠 매장에서 «와이파이에 연결하세요» 라고 하지 않는다).
3. **막혔을 때 문구** — `DEVICE_REQUIRED`: «Clock in on the store's registered device, or ask a manager to confirm with their PIN.» 관리자 PIN 칸은 지금 것 재사용.
4. 등록 직후 로그인은 **지우지 않는다**(키오스크와 반대 — 계산대 기기로 계속 쓰므로).
5. 사이드바·라우트 추가 없음 → 🔒 `MainLayout.tsx` 무접촉. i18n `attendance.json` 4개 언어.

### D5. 자동 등록 구멍 막기 (R1) — `checkNetwork`/`registerNetwork`
- 등록 기기 열쇠가 유효한 요청은 애초에 통과하므로 PIN 통과·자동 등록까지 가지 않는다.
- **등록 기기만 켠 매장(와이파이 증명 꺼짐)에서의 PIN 통과는 주소를 등록하지 않는다.**
- **멈춤 장치:** 한 매장에서 `pin_override` 출처 줄이 **최근 7일에 3개** 새로 생겼으면 그 뒤 PIN 통과는 주소를 등록하지 않는다(통과 자체는 됨) + 설정 카드에 위 노란 안내. 고정 회선 매장은 주소가 몇 달에 한 번 바뀌므로 걸리지 않는다.
- **상한:** `pin_override` 활성 줄은 매장당 최대 3개 — 넘으면 `last_matched_at`(없으면 생성일)이 가장 오래된 `pin_override` 줄을 끈다(`manual`·`kiosk_auto` 줄은 건드리지 않음).
- 숫자(7일·3개·3줄)는 `attendanceNetwork.js` 상수. 이미 쌓인 줄은 손대지 않는다(운영 데이터 쓰기 0) — 상한은 다음 등록 때부터 적용.

### D6. 키오스크 주소 따라가기 (R2) — `followKioskAddress`
- 주소 이동 때 `is_active` 를 강제로 켜지 않는다(관리자가 끈 상태 유지). 새로 만들 때만 켜짐. 한 줄 변경.

### D7. 분실·초기화·복구
| 상황 | 결과 | 복구 |
|---|---|---|
| 브라우저 데이터 삭제·앱 재설치·브라우저 바꿈 | 열쇠 사라짐 → 그 기기는 미등록으로 보임(노랑) | 관리자가 그 기기에서 로그인 → «Register this device». 옛 줄은 목록에 «마지막 사용» 이 멈춘 채 남음 → 해제 |
| 기기 분실·도난·퇴역 | — | 아무 기기에서나 목록 → 해제. 다음 요청부터 무효 |
| 등록 기기가 하나뿐인데 고장 | 등록 기기만 켠 매장은 전원이 막힘 | 관리자 PIN 으로 그날은 통과(기록에 override) → 새 기기 등록. 관리자가 없으면 나중에 기록 수동 추가(기존 기능) |
| iOS: Safari 와 홈 화면 앱은 저장소가 따로 | 한쪽에서 등록하면 다른 쪽은 미등록 | 실제로 쓰는 쪽에서 등록(안내 문구 한 줄) |

### D8. 보안 경계 · 정직한 한계
- 기기 등록·해제·설정 = RA/System Admin + `checkRestaurantAccess`(기존 `admin` 묶음). 남의 매장 기기 id = 404. 열쇠는 256비트 난수라 추측 불가, DB 유출로도 원문 복원 불가.
- **한계 1 — 열쇠 복사:** 웹 저장소의 열쇠는 그 태블릿을 손에 쥐고 개발자 도구를 다룰 줄 아는 사람이 꺼내 자기 폰에 심을 수 있다. 웹만으로는 기기 하드웨어에 묶을 수 없다(키오스크 열쇠도 같은 한계로 운영 중). 완화: 기록마다 기기 id·주소가 남고, 기기 목록에 «마지막 사용 시각·주소» 가 보인다. 더 강한 묶음(회전 열쇠·기기 내장 인증)은 끊김 많은 매장 환경에서 잠김 사고를 만들 수 있어 이번엔 넣지 않는다 — 실제 악용 정황이 나오면 그때.
- **한계 2 — 대리 찍기:** 등록 기기는 «장소» 만 증명한다. 남의 PIN 을 대신 누르는 것은 지금도 못 막는다(§1-5 사진·지문 비범위 그대로).
- **한계 3 — 들고 나가는 등록 기기:** 심카드 태블릿을 매장 밖으로 가져가면 밖에서도 찍힌다. 그래서 개인 폰은 등록 대상이 아니고, 화면 안내에 «매장에 두는 기기만 등록» 한 줄.
- 열쇠는 출퇴근 API 밖으로 나가지 않는다(D3).

### D9. 규모 · 파일 범위 (설계 밖 변경 0)
규모 **중**(새 표 1 · 기존 표 칸 2+ENUM · 라우트 4개 추가 · 화면 카드 1). 🔒 인쇄·KDS 보호 파일 **무접촉**.

백엔드
- 새: `models/AttendanceDevice.js` · `utils/attendanceDevice.js`(열쇠 발급·해시·조회·last_seen) · `scripts/migrate-attendance-devices.js`
- 수정: `models/index.js` · `models/AttendanceRecord.js`(칸 2 · ENUM 값) · `utils/attendanceNetwork.js`(DEFAULT_SETTINGS · D5 · D6) · `routes/attendance.js`(`checkPlace` · `/devices` 4개 · `/me/status` · `SETTING_BOOLS` · `NO_DEVICE` · 기록 저장 때 device_id) · `scripts/migrations.registry.json` · `scripts/health-check.js`

프론트
- 새: `pages/Attendance/ClockDevicesCard.tsx` · `utils/clockDevice.ts`(localStorage `attendance_device_token` 읽기·쓰기·지우기)
- 수정: `pages/Attendance/attendanceApi.ts`(헤더) · `AttendancePage.tsx`(설정 카드 자리) · `NetworkStatus.tsx` · `TimeClockPage.tsx` · `MyAttendancePage.tsx` · `locales/{en,ko,zh,ms}/attendance.json` · `public/sw.js`(마지막에 1회)

문서: `docs/STAFF_ATTENDANCE_DESIGN.md` §16 추가(§1-2 한계 ③ «모바일데이터로는 못 찍는다» 옆에 이 절 가리킴).

### D10. 검증 시나리오 (구현 뒤 팀원이 실행 · 숫자로)
데모 매장 38 · 시험 직원 Aina(7101)·Mei(RA 7100) · 끝나면 설정·기기·네트워크 원복(원본 먼저 저장).
1. 기본값 — 새 설정 꺼짐·기기 0: `/clock` 결과가 변경 전과 같음(off/ok/override 3경우).
2. 등록 → 응답에 열쇠 1회 · DB 에 원문 없음(sha256 만) · 목록에 `is_current`.
3. 등록 기기만 켬: 열쇠 있음 → 통과(`network='device'` · device_id 기록) / 열쇠 없음 → 409 `DEVICE_REQUIRED` / 관리자 PIN → override · **네트워크 줄 수 변화 0**.
4. 둘 다 켬: 와이파이만 맞음 → ok / 열쇠만 맞음 → device / 둘 다 아님 → `NETWORK_MISMATCH`.
5. 해제 → 같은 열쇠로 다시 → 막힘 + `device_revoked:true`. 와이파이가 맞으면 해제된 열쇠여도 통과.
6. 경계: 다른 매장(39) 기기 열쇠로 38 에서 → 열쇠 없음 취급 · 남의 매장 기기 PATCH/revoke → 404 · 직원(비관리자)의 등록 → 403 · 익명 → 401.
7. `device_restriction` 켜기 — 기기 0개 → 400 `NO_DEVICE`. 마지막 기기 해제 → 성공 + `remaining_active:0`.
8. D5: 7일 안 `pin_override` 3줄 뒤 4번째 PIN 통과 → 통과하되 줄 수 그대로 · 상한 3줄(가장 오래된 것 꺼짐, manual 줄 무변).
9. D6: 관리자가 끈 `kiosk_auto` 줄 — 주소가 바뀌어도 꺼진 채.
10. 근무지원: 지원 매장 태블릿(그 매장 등록 기기)에서 PIN → 통과 · 집 매장 기기 열쇠로 지원 매장 근무 self → 막힘.
11. 설정 저장이 급여 설정을 지우지 않음(`payroll` 칸 바이트 그대로 — 급여 설계 V-12 와 같은 확인).
12. 화면: 설정 카드 · Time Clock · My Attendance 실브라우저 mount(오류 0) · 등록→표시 초록→해제→노랑 · 폰 폭.
13. **반증(고장주입) 최소 2개:** `checkPlace` 에서 기기 소속 매장 비교를 빼면 6번이 실패하는가 · status 'active' 조건을 빼면 5번이 실패하는가.
14. 게이트: `verify-all`(프론트 확정 뒤 build 1회 → `--full` 1회) · `check-print-guard` 변경 0 · `check-enum-parity` · `check-migration-registry` · `check-sensitive-diff`.
- health-check 상설 추가: 익명·비관리자의 `/devices` 차단 · 남의 매장 기기 404 · 무효 열쇠 = 통과 아님.

### D11. 배포 안전성
- 마이그는 더하기만(표·NULL 칸·ENUM 값 추가) → 옛 코드와 양립, 순서 사고 없음. ENUM 은 `expandEnum` + 배포 게이트 `check-enum-parity`.
- 기본값 꺼짐 → 배포 직후 어떤 매장도 판정이 바뀌지 않는다. D5·D6 만 즉시 적용되는데, 둘 다 «덜 등록하는» 방향이라 누가 새로 막히지 않는다(이미 등록된 줄 무변).
- 롤백 = 코드만 이전 릴리스로. 새 표·칸은 남겨도 무해.
- **Fable 검증(gate) 1회 대상** — 누가 출퇴근을 찍을 수 있는가의 경계 + 운영 DB 구조 변경 + 기록이 급여 계산의 입력. 구현·자체 검증 숫자가 나온 뒤 1회.
- 급여 작업방과의 순서: 그 방 커밋 뒤 시작. 같은 파일을 두 방이 동시에 고치지 않는다.

---

## 3. Irene 이 정할 것 (2건) — 나머지는 위에서 Fable 이 정함

**Q1. 넣을까요?**
- A. 위 설계대로 넣는다 — 등록 기기 + 자동 등록 구멍 막기(D5·D6). **← Fable 권고.** 심카드 매장의 유일한 해법이고, 기존 매장은 변화 0.
- B. 구멍 막기(D5·D6)만 먼저, 등록 기기는 나중에. 심카드 매장은 그때까지 매번 관리자 PIN. (작지만 Irene 질문의 답이 되지 않음 — 권고하지 않음)
- C. 안 한다. (구멍이 남으므로 권고하지 않음)

**Q2. «등록 기기만» 켠 매장에서 직원 개인 폰 출퇴근은?**
- A. 막는다 — 개인 폰은 등록 기기가 아니므로 찍히지 않고, 매장 기기에서 PIN 으로 찍는다. 휴가 신청·내 기록 보기는 개인 폰에서 그대로. **← Fable 권고.** «해당 기기에서만» 이라는 말 그대로이고, 개인 폰 등록은 장소를 증명하지 못한다.
- B. 직원마다 개인 폰 1대를 «본인 기기» 로 묶는 기능을 더한다(남의 폰으로 못 찍게). 장소 증명이 아니라 본인 확인 쪽의 다른 기능이고, 폰 바꿀 때마다 관리자 손이 간다 — 필요해지면 별도 건으로. (지금은 권고하지 않음)

## 4. 확인 못 한 것
- 통신사 공유 주소로 남이 통과할 실제 확률(R4) — 실측 없음.
- 말레이시아 통신사 모바일 IPv6 가 기기마다 /64 인지 — 확인 없음.
- 열쇠 복사 악용(D8 한계 1) — 가능성만 있고 사례 없음.
