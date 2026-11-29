# 출퇴근 «근무지원»(다른 매장에서 일하는 날) — Fable 설계 (2026-11-29)

> 작성: Fable(리더) · 요청: Irene 2026-11-29 · 상태: **설계 확정 · 구현 전** · 구현은 Opus, 끝난 뒤 Fable `gate` 1회(매장 경계를 넘는 기록 = 보안 경계 + 운영 DB 칸 추가).
> 앞 설계: `docs/STAFF_ATTENDANCE_DESIGN.md`(§2 · §12) · `.claude/fable-design-20261128-attendance-roster.md`(근무표). 이 문서는 그 위에 얹는다.

## Irene 질문 0

막는 질문 없음. 아래 «Fable 이 정한 것» 은 전부 나중에 바꿀 수 있는 것(기록에 «어디서 일했나» 가 남으므로 규칙만 바꾸면 됨)이라 묻지 않는다.

## Irene 원문 (그대로)
1. «레스토랑 출퇴근 적용할 때 관리하는 내용이 시간, 휴무일, 근무지(다른 레스토랑에도 가능하게 표시 연동 가능? 그냥 표시만? 출퇴근 어떻게 표시하게 하지? 근무지원... 같은 브랜드나 같은 레스토랑 오너면... 이거 가능한지 검토 좀 해줘봐.»
2. (방식 3가지를 보고) «fable이 하게 해»

---

## 0. 판단

### 0-1. 결론: **가능하다. 방식은 «근무지원 배정»(나) — 단, 새 표·새 소속 없이 «이 날만 바꾸기» 에 «근무지» 한 칸을 더하는 형태로.**

| 방식 | 판정 | 이유(코드 실측) |
|---|---|---|
| 가) 표시만 | **기각** | 글자만 붙이면 출퇴근이 여전히 집 매장 네트워크를 검사한다(`checkNetwork` 가 집 매장 등록 주소와 비교). «같은 와이파이» 를 켠 매장의 직원은 B 매장에 가면 **못 찍거나**, 관리자가 매번 PIN 으로 넘겨야 한다. B 태블릿에서도 못 찍는다(`findStoreStaff` 가 B 소속만 찾음). 표시는 되는데 정작 출퇴근이 안 되는 반쪽. |
| 나) 근무지원 배정 | **채택** | 직원 소속·주간 근무표·휴가·합계는 그대로 집 매장 한 곳. 그 «날» 의 근무지만 B 로 바뀐다. 근무표의 «하루의 답은 한 곳(`resolveDay`)» 원칙을 그대로 지킨다 — 하루의 답에 «어디서» 가 붙을 뿐. |
| 다) 두 매장 정식 소속 | **기각** | `staff_work_profiles` 가 사람당 1줄(PK user_id)이라 근무표·쉬는 날·휴가 잔여·PIN 이 전부 두 벌로 갈라진다. 같은 사람의 근무시간이 두 장부로 쪼개져 급여 단계에서 다시 합쳐야 한다. 가끔 가는 «지원» 에 맞지 않는 무게. (정말로 두 매장에 반반 소속된 직원은 이번 범위 밖 — §8.) |

### 0-2. Fable 이 정한 것 (묻지 않음)

1. **지원 갈 수 있는 매장 = 같은 브랜드(`restaurants.brand_id` 같음) 또는 같은 오너(`restaurant_managers` `ownership` 의 같은 사람)** — Irene 원문 그대로. 여기에 기계 조건 3개: 같은 시간대(`operation_settings.timeZone`) · 데모/시험 표식(`is_demo`·`is_test`) 같음 · 상대 매장이 영업 상태. 시간대가 다른 매장은 목록에 안 나온다(근무 시간·날짜 해석이 갈라지는 것을 구조로 막음).
2. **배정하는 사람 = 집 매장 관리자**(지금 근무표를 고치는 그 사람). B 매장 관리자의 승인 단계는 두지 않는다 — 같은 브랜드·같은 오너 안이라 이미 한 집이고, 승인 단계는 «지금 좀 와 줘» 같은 당일 지원을 막는다. 대신 B 관리자는 **자기 화면에서 본다**(오늘·근무표·기록, 읽기만).
3. **기록의 주인 = 집 매장**. 근무시간 합계·지각·기록 고치기는 집 매장 것. 기록에 «근무지 = B» 가 박힌다(출근 찍는 순간 — 지각과 같은 규칙: 나중에 근무표를 바꿔도 지난 기록은 안 변함). 급여 때 «B 에서 일한 시간» 을 따로 뽑을 수 있게 합계에 지원 시간을 같이 낸다.
4. **하루 = 한 근무지.** 오전 A · 저녁 B 같은 반나절 쪼개기는 이번 범위 밖(§8).
5. **출퇴근 찍는 방법**
   - **자기 폰**: 지금처럼 자기(집 매장) 계정 그대로. 계정을 바꾸거나 B 에 초대받을 필요 없음. 그 날 근무지가 B 면 서버가 **B 의 네트워크 설정·등록 주소**로 검사한다(자리 검사는 «일하는 자리» 기준).
   - **B 매장 태블릿 PIN**: 그 날 B 로 배정된 직원의 PIN 이 B 태블릿에서 통한다. PIN 은 매장 안에서만 겹치지 않으므로, B 직원과 번호가 겹치면 이름 목록에서 고르게 한다.
   - **집 매장 태블릿 PIN**: 언제나 됨(배정을 깜빡 안 지웠어도 집 매장 태블릿에서 찍으면 «집 매장 근무» 로 기록 — 태블릿은 실제 있는 자리의 증거).
6. **«늦어요» 알림**은 집 매장 관리자 + 그 날 근무지(B) 관리자 둘 다에게.
7. 모자(연결 계정) 체계·매장 접근 판정 4곳(`checkRestaurantAccess` 등)은 **건드리지 않는다.** 직원은 B 매장 주소로 들어가지 않는다 — 자기 매장 API 만 부른다. «5번째 판정처» 를 만들지 않는다(아래 `supportStores` 는 «사람이 매장에 접근 가능한가» 가 아니라 «매장↔매장이 한 집인가» 이고 출퇴근 안에서만 쓴다).

### 0-3. 구현 중 이 설계와 다른 판단이 필요해지면 즉시 멈추고 Fable 에 묻는다.

---

## 1. 기능 정의 (화면에서 일어나는 일)

1. **배정** — 집 매장 관리자가 근무표(Schedule)에서 직원의 날짜 칸을 눌러 «이 날만 바꾸기» 창을 연다. 새 칸 **Work location**: `This store`(기본) / 지원 가능한 매장 목록. B 를 고르고 저장 → 그 날 칸에 `→ B매장명` 표시. **Repeat until**(선택) 날짜를 넣으면 그 날까지 매일 같은 내용으로 저장(최대 31일 · 주간 쉬는 요일은 건너뜀).
   - 지원 가능한 매장이 하나도 없는 매장은 이 칸이 **아예 안 보인다**(지금과 100% 같은 화면).
   - 근무 시간은 그 요일의 주간 기본을 미리 채워 준다. 지원 날은 시간을 비워도 저장된다(= 근무·시간 미정 → 지각 판정 안 함).
2. **직원 화면(My Attendance)** — 오늘 근무지가 B 면 위쪽에 `Today you work at B매장명 · 10:00–18:00`. 네트워크 안내도 «B 매장 네트워크» 기준. 내 일정 목록에도 `→ B`. 버튼은 그대로 출근/퇴근 하나.
3. **B 매장 태블릿(Time Clock)** — PIN → 이름 아래 `Support from A매장명` → 출근/퇴근. PIN 이 겹치면 이름 버튼 2–3개 중 고름.
4. **집 매장 관리자** — Today: 그 직원 줄에 `At B매장명` · Records: 기록 줄에 `@ B매장명` · 월 합계에 Support 시간 칸.
5. **B 매장 관리자(읽기만)** — Today 에 «Support staff today»(누가·어느 매장에서·시간·지금 상태) · Schedule 아래 «Support from other stores»(그 주에 오는 날만) · Records 에 «Support received» 필터. 고치기·배정은 못 함(집 매장 관리자 몫).

---

## 2. 데이터 구조 — 칸 2개 추가(새 표 0 · ENUM 변경 0)

| 표 | 추가 칸 | 뜻 |
|---|---|---|
| `staff_shift_overrides` | `work_restaurant_id INT NULL` | NULL = 집 매장. 값 = 그 날 일하는 매장. `is_off=1` 이면 항상 NULL. |
| `attendance_records` | `work_restaurant_id INT NULL` | NULL = 집 매장에서 일함. 값 = 실제 일한 매장. **출근 순간 박고 다시 계산하지 않는다.** |

- `restaurant_id` 는 두 표 모두 **집 매장 그대로**(뜻 변경 없음) → 기존 조회·합계·고치기·IDOR 검사가 전부 그대로 맞다.
- 인덱스: `staff_shift_overrides (work_restaurant_id, date)` · `attendance_records (work_restaurant_id, work_date)`.
- 마이그: `scripts/migrate-attendance-support.js` — information_schema 로 칸·인덱스 유무를 보고 없을 때만 추가(멱등) · `migrations.registry.json` `deploy` 등록(`migrate-attendance-roster.js` 뒤). 롤백 = 코드만 되돌림(NULL 칸은 남아도 무해).
- 모델: `StaffShiftOverride.js` · `AttendanceRecord.js` 에 칸 1개씩. association 추가 없음(매장 이름은 id 묶음으로 한 번에 읽는다).

---

## 3. 백엔드

### 3-1. 새 유틸 `utils/supportStores.js` — «한 집 매장» 판정 한 곳
```
listSupportStores(homeId, { transaction }) → [{ id, name }]   // 집 매장 제외
isSupportStore(homeId, otherId) → boolean                      // = listSupportStores 에 id 가 있는가 (같은 함수의 투영)
```
- 조건(전부 AND 뒤 OR 묶음): `(brand_id 가 NULL 아니고 같음) OR (restaurant_managers.relationship_type='ownership' 의 manager_id 를 하나라도 공유)` AND 시간대 같음(`getRestaurantTimezone`) AND `is_demo`·`is_test` 같음 AND 상대 `status` 가 영업 상태(집 매장 목록 화면이 쓰는 값과 같은 기준 — 구현 때 `restaurants-crud.js` 실측).
- 목록과 단건 판정이 **같은 함수**(메모리 «검사·수정은 같은 SQL»). 파일 머리 주석에 «사람의 매장 접근 판정이 아님 · 출퇴근 근무지원 전용 · 다른 용도로 가져다 쓰지 말 것».

### 3-2. `utils/workSchedule.js` (순수 함수)
- `baseDay`: override 가지에서 `place: override.work_restaurant_id || null` 를 같이 돌려준다(`is_off` 면 null). 주간·휴일 가지는 `place: null`.
- `resolveDay`: 휴가면 `place: null`(휴가가 먼저). 그 밖은 base 그대로.
- `segmentInstants` 결과를 쓰는 쪽에서 구간마다 `place_id` 를 달 수 있게 인자 그대로 통과(함수 자체 변경 없음).
- `shiftView`: `next` 와 `segments[]` 에 `place_id` 통과.
- jest `tests/work-schedule.test.js` 에 3건: override+place → place 나옴 / is_off+place → null / 승인 휴가+override place → null.

### 3-3. `routes/attendance-shared.js`
- `loadDayContext`: override 를 넘길 때 `work_restaurant_id` 포함. `day.override` 에 `work_restaurant_id` 추가. 반환에 `placeIds`(등장한 근무지 id 집합).
- `loadTodayShifts`: `instants[]` 각 항목에 `place_id`(그 구간이 속한 날짜의 day.place — 어제 자정 넘김 구간은 어제 것). `out` 값에 `place_id`(오늘 day.place).
- 새 `resolvePlace(u, at, graceMin)` — `loadTodayShifts` 한 사람 결과에서: `matchSegment` 가 붙는 구간이 있으면 그 `place_id`, 없으면 오늘 `day.place`(시간 미정 지원 날), 둘 다 없으면 null.
- 새 `placeNames(ids)` — `Restaurant.findAll({id: ids}, ['id','name'])` → Map.
- 새 `findClockTarget(tabletStoreId, pin, today, yesterday)` — 태블릿 PIN 후보 묶음:
  ① `users.restaurant_id = 태블릿 매장` AND pin(지금의 `findStoreStaff`) 
  ② `staff_shift_overrides(work_restaurant_id = 태블릿 매장, date IN [어제, 오늘], is_off=0)` 의 user 중 pin 일치·역할 STAFF_ROLES 
  ③ 열린 기록 `attendance_records(open_user_id NOT NULL, work_restaurant_id = 태블릿 매장)` 의 user 중 pin 일치(자정 넘겨 퇴근)
  → 활성 계정만, user id 로 중복 제거한 배열. 호출처는 0명=INVALID_PIN · 1명=그 사람 · 2명 이상=`PIN_AMBIGUOUS`.
- `belongs`·`requireOwnStaff`·`findStoreStaff`·`common`·`admin` 은 **변경 없음**.

### 3-4. `POST /clock` 순서 (바뀌는 것만)
```
homeId  = target.restaurant_id          // 기록의 주인
placeId = 근무지 (null = 집 매장)
```
- **self**: 가드 그대로(`belongs(req.user, rid)` → `findStoreStaff(rid, {id})`). 그러므로 `homeId = rid`.
  - `in`: 먼저 `loadTodayShifts(homeId, [target])` → `judged` 와 `placeId = resolvePlace(...)`. `placeId` 가 있으면 `isSupportStore(homeId, placeId)` 재확인(관계가 끊겼으면 placeId=null 로 취급 + 서버 로그). 판정 오류 시 placeId=null(지금 동작).
  - `out`: `placeId` = 열린 기록의 `work_restaurant_id`.
  - `allow_self_clock` 은 **집 매장** 설정. 네트워크는 **근무지** 매장: `placeStore = placeId ? loadStore(placeId) : store` → `checkNetwork(req, placeStore, placeId || homeId, admin_pin)`. 관리자 PIN 통과·자동 등록도 근무지 매장 관리자·근무지 매장 네트워크(지금 함수가 받은 매장 id 로 이미 그렇게 동작).
  - 불일치 409 `NETWORK_MISMATCH` 본문에 `work_place: {id,name}` 추가(화면이 «오늘은 B 매장 네트워크여야 합니다» 를 말할 수 있게).
- **pos_pin**: 세션 가드 그대로(태블릿 매장 = `rid`, RA 또는 access_pos). `allow_pos_pin_clock`·네트워크 = **태블릿 매장**(지금과 같음).
  - 대상: `findClockTarget(rid, pin, …)`. body 에 `user_id` 가 오면 후보 안에서 그 id 만(후보에 없으면 401 `INVALID_PIN`). 후보 2명 이상이고 `user_id` 없음 → **409 `PIN_AMBIGUOUS`** `data.candidates:[{user_id,name,home_store}]`.
  - `homeId = target.restaurant_id`, `placeId = (homeId === rid) ? null : rid`.
  - `in` 인데 후보가 ③(열린 기록)로만 잡힌 사람 = 이미 출근 → 기존 `ALREADY_CLOCKED_IN` 흐름 그대로.
  - 지각 판정은 **집 매장** 근무표·집 매장 grace: `judgeClockIn(homeId, target.id, homeStore, now)`.
- 기록 생성: `restaurant_id: homeId, work_restaurant_id: placeId`. `linkLateNotice(homeId, …)`.
- `out` 은 근무지 칸을 건드리지 않는다. 멱등·UNIQUE(open_user_id) 처리 그대로.
- 응답 `record` 에 `work_restaurant_id`·`work_restaurant_name`, `user` 에 `home_store`(태블릿 화면용).

`POST /pin-lookup` 도 같은 `findClockTarget` + `user_id` + `PIN_AMBIGUOUS`. shift 는 `shiftFor(target.restaurant_id, …)`(집 매장 근무표), 응답 `user.home_store`·`work_place`.

### 3-5. 근무표 API (`routes/attendance-schedule.js`)
- 새 `GET /support/stores` (admin) → `listSupportStores(rid)`. 빈 배열이면 화면이 근무지 칸을 숨긴다.
- `PUT /schedule/overrides`: body 에 `work_restaurant_id?`(없음/null/자기 매장 id = 집 매장) · `to?`(YYYY-MM-DD, `date` 이상 · 31일 이내).
  - `work_restaurant_id` 가 있으면 `isSupportStore(rid, id)` 아니면 **400 `NOT_SUPPORT_STORE`**. `is_off:true` 와 같이 오면 400.
  - `work_restaurant_id` 가 있을 때만 `segments` 생략/빈 배열 허용(시간 미정). 있으면 기존 `normalizeSegments`.
  - `to` 가 있으면 `date..to` 각 날짜에 같은 내용 upsert — 한 트랜잭션, 그 직원의 주간 쉬는 요일(`rest_days`)은 건너뜀, 응답 `data.saved:[{id,date}]`·`skipped:[date]`. `to` 없으면 지금 응답 모양 + `work_restaurant_id`.
- `DELETE /schedule/overrides/:id` 그대로(지원 취소 = 이 날만 바꾸기 지우기).
- `dayView`: `place: {id,name}|null` 추가(`GET /schedule`·`/me/schedule` 둘 다).
- `GET /schedule` 응답에 `support_in:[{user_id,name,home_store:{id,name},days:[…7칸]}]` — `staff_shift_overrides(work_restaurant_id=rid, date in 주)` 의 직원. **그 직원의 다른 날은 null**(B 관리자에게 남의 매장 근무표를 보여 주지 않는다). 각 날 = `{date, segments, note}`.
- `notifyLate`: 다음 구간의 `place_id` 가 있으면 받는 사람 = 집 매장 관리자 ∪ 근무지 매장 관리자. 사람마다 자기 매장 주소(`/restaurant/<그 사람 매장>/attendance?tab=today`)·`getUserAddressee(user.id,'restaurant',<그 사람 매장>)`. 메일 본문에 근무지 한 줄. 횟수 제한 규칙 그대로.

### 3-6. 조회 (`routes/attendance.js`)
- `recordView`: `work_restaurant_id` + 호출처가 `placeNames` 로 붙이는 `work_restaurant_name`.
- `GET /me/status`: `work_place:{id,name}|null`(다음 구간 또는 오늘) · `on_store_network`·`settings.network_restriction` 은 **근무지 매장 기준**으로 계산(열린 기록이 있으면 그 기록의 근무지).
- `GET /live`(집 매장): `working`·`overdue`·`expected` 각 줄에 `place`. 추가 `support_in:[{user_id,name,home_store,segments,state,late_by,open}]` — `work_restaurant_id=rid` 인 오늘·어제 override 직원을 집 매장별로 묶어 `loadTodayShifts(집매장…)` 후 `place_id===rid` 구간만으로 `liveState` · 그리고 `attendance_records(work_restaurant_id=rid, clock_out_at NULL)` 열린 기록.
- `GET /records`: 기본 그대로(+근무지 칸). `?scope=support_in` 이면 `where = { work_restaurant_id: rid, work_date between }`(집 매장 조건 없음) · 각 줄 `foreign:true`·`home_store`. 화면은 고치기 버튼을 숨긴다. **`PATCH /records/:id` 는 지금 조건(`restaurant_id: rid`) 그대로 → B 관리자가 남의 기록을 고치면 404**(변경 없음이 곧 방어).
- `GET /summary`: 직원별 `support_minutes`(근무지 칸이 있는 닫힌 기록의 분 합).
- `POST /records`(수동 추가): `work_restaurant_id?` — `isSupportStore` 통과 시에만 저장.

### 3-7. 손대지 않는 것
`middleware/auth.js` · `services/userContexts.js` · `utils/storePin.js` · `utils/attendanceNetwork.js`(받는 매장 id 만 달라짐) · 휴가·휴일 라우트 · 설정 저장 · 🔒 인쇄 보호 8파일 · KDS · `MainLayout.tsx`.

---

## 4. 화면 (디자인 기준 RA · 공용 Select/Button/DataTable/Modal · 장식 이모지 금지 · 화면 글은 영어 원문 + `attendance.json` 4언어)

| 파일 | 바뀌는 것 |
|---|---|
| `attendanceApi.ts` | 타입에 `place`·`work_restaurant_id/name`·`support_in`·`support_minutes` · `getSupportStores()` · clock/pin-lookup 에 `user_id` |
| `DayShiftModal.tsx` | **Work location** Select(지원 매장 0개면 안 그림) · **Repeat until** DateField(근무지 골랐을 때만) · 근무지 골랐으면 시간 비움 허용 · `NOT_SUPPORT_STORE` 오류 문구 |
| `tabs/ScheduleTab.tsx` | 날짜 칸에 `→ 매장명` 글자 칩(색은 기존 override 칩 계열) · 표 아래 «Support from other stores» 읽기 전용 줄(`support_in` 이 있을 때만) |
| `tabs/TodayTab.tsx` | 줄·카드에 `At 매장명` · «Support staff today» 카드(`support_in` 있을 때만 · 상태 글자는 기존 상태 어휘 재사용) |
| `tabs/RecordsTab.tsx` | 직원 이름 옆 `@ 매장명` · 필터 «Support received»(지원 매장이 있거나 받은 기록이 있을 때만) — 이 보기에서는 고치기 버튼 없음·Home store 칸 · 합계 줄에 Support 시간 · CSV 에 Work location 칸 |
| `MyAttendancePage.tsx` · `NetworkStatus.tsx` | 오늘 근무지 안내 한 줄 · 네트워크 문구의 매장 이름 = 근무지 · 내 일정 목록 `→ 매장명` · 409 때 «오늘은 B 매장 네트워크» 문구 |
| `TimeClockPage.tsx` | `PIN_AMBIGUOUS` → 이름 버튼 목록(터치 · 키보드 없음) → 고른 `user_id` 로 다시 · 이름 아래 `Support from 매장명` |
| `WeeklyPatternView.tsx`(프로필) | 다가오는 날 목록을 보여 주는 자리가 있으면 `→ 매장명`(없으면 무변경) |
| `public/locales/{en,ko,zh,ms}/attendance.json` | 새 키 전부 4언어 |

새 페이지·새 라우트·사이드바 변경 **없음**. `App.tsx`·`MainLayout.tsx` 무접촉.

---

## 5. 구현 순서 (빌드 1회 · sweep 1회)
1. 마이그 + 모델 2칸 → `utils/supportStores.js` → `workSchedule.js`(+jest) → shared → clock/pin-lookup → 근무표 API → 조회 → health-check 케이스.
2. API 실호출 검증(§6)·고장주입 — 전부 빌드 없이.
3. 프론트 전부 + i18n → `npm run build:dev` 1회 → `verify-all --full` 1회 → Time Clock PIN 겹침 흐름 Playwright 클릭 1회(sweep 이 못 여는 화면).
4. `check-sensitive-diff` → Fable gate(숫자·diff 전달).
5. `docs/STAFF_ATTENDANCE_DESIGN.md` 에 §13 «근무지원» 요지 추가(새 문서 만들지 않음) · 메모리 `reference_work_schedule_single_source` 에 «근무지도 하루의 답에 들어 있다 · 기록 주인은 집 매장» 한 줄.

---

## 6. 검증 시나리오 (Opus 실행 → 숫자를 Fable gate 에)

**매장 쌍**: 개발 DB 에서 같은 오너 데모 쌍 = 매장 **2 ↔ 3**(오너 289, 둘 다 is_demo) — 양성. **38 ↔ 39**(브랜드 17/10 다름 · 공유 오너 없음) — 음성. 같은 브랜드 양성은 브랜드 1(매장 1·5·24) 중 데모끼리만 쓴다(실매장이 섞여 있으면 쓰지 않고 «같은 브랜드 양성 = jest/함수 단위로만 확인» 이라고 보고). 운영 매장 쓰기 0.

1. `listSupportStores(2)` 에 3 있음 · `(38)` 에 39 없음 · 시간대를 다르게 둔 사본으로는 빠짐(함수 단위).
2. 매장 2 관리자: `PUT /schedule/overrides {work_restaurant_id:3}` 200 → `GET /schedule` 그 칸 `place.id=3` · 매장 38 관리자가 `{work_restaurant_id:39}` → 400 `NOT_SUPPORT_STORE` · `is_off+work_restaurant_id` 400 · `to` 7일 → 쉬는 요일 건너뛴 수만큼 저장.
3. self 출근(매장 3 네트워크 제한 꺼짐) → 201, 기록 `restaurant_id=2, work_restaurant_id=3` · `/me/status.work_place.id=3`.
4. 매장 3 네트워크 제한 켬 + 미등록 주소 → 409 `NETWORK_MISMATCH`(본문 work_place) → **매장 3** 관리자 PIN → 201 override + 매장 3 네트워크에 등록 · **매장 2** 관리자 PIN 으로는 401(자리 주인만). 끝나면 설정 원복(원본 먼저 저장 — 메모리 «설정 바꾸는 검사는 원본 먼저»).
5. 매장 3 태블릿 세션: 배정 없는 매장 2 직원 PIN → 401 `INVALID_PIN` · 배정 후 → 201(`restaurant_id=2, work_restaurant_id=3`) · 퇴근 200.
6. PIN 겹침: 매장 3 직원과 같은 PIN 인 매장 2 지원 직원 → 409 `PIN_AMBIGUOUS` 후보 2 → `user_id` 넣어 201 · 후보에 없는 `user_id` → 401.
7. 집 매장 태블릿: 배정이 3 인 날 매장 2 태블릿 PIN → 201, `work_restaurant_id NULL`.
8. 매장 3 관리자: `/live.support_in` 1명 · `/schedule.support_in` 에 배정 날만(다른 날 null) · `/records?scope=support_in` 그 기록 1줄 · 그 id 로 `PATCH` → 404 · 매장 39 관리자에겐 전부 0줄/403.
9. 매장 2 관리자: `/records` 줄에 `work_restaurant_name` · `/summary.support_minutes` = 그 기록 분 · 근무표에서 override 지워도 지난 기록 근무지 그대로.
10. 지각: 지원 날 10분 늦게 출근 → `late_minutes` 박힘(집 매장 grace) · «늦어요» → 받는 사람에 매장 2·3 관리자 둘 다(메일은 @example.com 계정).
11. 회귀: 지원 매장이 없는 매장 38 의 `/schedule`·`/live`·`/clock`·`/pin-lookup` 응답이 새 칸(null/빈 배열) 말고는 전과 같음 · 기존 출퇴근 health-check 전부 통과 · `work-schedule` jest 전부.
12. **고장주입(의무 · 각각 넣고 → 실패 확인 → 원복)**: ① `PUT overrides` 의 `isSupportStore` 검사 제거 → 2번 400 이 200 으로 바뀌어 케이스 실패 ② `findClockTarget` ② 가지에서 `work_restaurant_id` 조건 제거 → 5번 첫 401 이 깨짐 ③ `support_in` 의 «다른 날 null» 제거 → 8번 깨짐. 프론트 고장주입 없음.
13. health-check 영구 케이스(`security`): 2번의 400 · 5번의 401 · 8번의 PATCH 404 · 다른 매장 관리자 0줄.

**시험 데이터**(지우지 않음 · 화면 글 영어): 매장 2 직원 1명에게 오늘·내일 `→ 매장 3` 배정(note `Support demo`). 보고 «확인할 곳» 은 매장 2 Schedule/Today, 매장 3 Today. dev-login 표에 매장 2·3 관리자 역할키가 없으면 꼬리표 없이 링크만 — **이 일 때문에 `devLoginAccounts.js`·오너/브랜드 연결 데이터를 바꾸지 않는다.**

**확인 불가로 남는 것**: 실제 두 매장 와이파이에서의 폰 출근(실기기) — 보고 «확인할 곳» 에 «폰에서» 한 줄.

---

## 7. 배포 안전성
- 마이그 = NULL 칸 2개 + 인덱스 2개(기존 값·ENUM 무변경). 옛 코드가 새 칸을 몰라도 동작 → 코드 롤백만으로 되돌림.
- 지원 매장이 없는 매장(지금 운영 매장 대부분)은 화면·동작 변화 0(§6-11 이 증명).
- 운영 반영: 다음 배포 때(이 방에서 배포 묻지 않음). SW 버전은 프론트 끝에 1회.

## 8. 비범위(다음)
하루를 두 매장으로 쪼개기 · 두 매장 정식 소속(반반 직원) · B 관리자가 지원을 요청/승인하는 흐름 · 오너·브랜드 화면에서 여러 매장 근무표 한눈에 보기 · 지원 시간의 매장 간 인건비 정산(급여 단계 — 지금은 `support_minutes` 숫자만 남김) · 시간대가 다른 매장 사이 지원.

## 9. 요구사항 대조
| Irene 원문 | 설계 |
|---|---|
| 근무지 — 다른 레스토랑에도 가능하게 | §0-1 채택 · §2 근무지 칸 |
| 표시 연동 가능? 그냥 표시만? | 표시만은 기각(§0-1) — 표시 + 실제 출퇴근 연동(§3-4) |
| 출퇴근 어떻게 표시하게 하지 | §1 ②~⑤ · §4 (집 매장 `→ B`/`@ B` · B 매장 «Support staff today») |
| 근무지원 | «이 날만 바꾸기» + Work location(§1 ①) |
| 같은 브랜드나 같은 레스토랑 오너면 | `supportStores`(§3-1) — 그 범위 밖은 400 |
| 가능한지 검토 | 가능 · 새 표 0 · 칸 2개 · 접근 판정 4곳 무접촉 |
