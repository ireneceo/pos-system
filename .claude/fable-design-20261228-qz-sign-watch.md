# 인쇄 서명 주소 — «지켜보기 → 막기» 두 단계 설계 (Fable · design · 2026-12-28)

근거: Irene 결정 2026-12-28(종이 확인 없이 두 단계) · 이전 판정 `.claude/fable-gate-20261221-amxwpssvd69-4.md` 1~6차 · 보관 코드 `.claude/qz-sign-login-20261228.patch`.
이 세션은 코드를 읽기만 했다(`routes/qz-tray.js` · `middleware/auth.js` · `utils/httpClient.ts` · `billPrint.js` 서명 요청부 · `routes/offline-events.js` · `models/SystemLog.js` · `utils/systemLogger.js`). 고친 파일 없음.

## 판정

**이 방식으로 진행한다.** 지켜보기 모드는 «지금 코드 그대로 서명하고, 답을 보낸 뒤에 따로 적는다» 로 짓는다. 서명하는 길에는 한 줄도 끼우지 않으므로 매장 인쇄는 바뀌지 않고, 종이 확인 없이 내보낼 수 있는 근거가 된다(인쇄 동작 변경이 아님). 3단계(막기 켜기)는 인쇄 동작 변경이지만 Irene 이 12-28 에 종이 없이 하기로 정했고, 그 대신 2단계 실측 + 켠 뒤 24시간 기록 + 한 줄 되돌리기를 둔다.

Irene 에게 물을 것 없음. 아래 선택은 전부 되돌릴 수 있는 것이라 여기서 정했다.

## 1. 정한 것 (갈림길과 고른 쪽)

| 갈림길 | 고른 쪽 | 까닭 |
|---|---|---|
| 전환 스위치 | **운영 `.env` 한 줄 `QZ_SIGN_MODE`** (요청마다 `process.env` 를 읽음) | 서명 길이 DB 에 기대지 않는다. system_settings 는 서명마다 DB 읽기(또는 캐시)가 붙고, DB 가 흔들릴 때 모드가 흔들린다 |
| 값 해석 | 글자 그대로 `block` 일 때만 막기. 없음·오타·빈 값 = 지켜보기 | 틀리면 «인쇄가 되는 쪽» 으로 넘어진다(매장 인쇄가 보안 한 건보다 먼저) |
| 기록 두는 곳 | **system_logs** (service=`qz-sign-watch` · category=`security`) | 운영 읽기 길(`prod-query.js`)과 관리 화면(/pos/admin/logs)이 이미 있다. 파일 로그는 ssh 가 필요하고 하루 회전 |
| 기록 수준 | 어긋남 = `warning` · 정상 묶음 = `info`. **`error`·`critical` 금지** | error 면 알림 메일이 나간다(외부 발송) |
| «막혔을 요청인가» 판정 | **진짜 `authenticateToken` 을 가짜 응답 객체로 한 번 더 돌린다**(답 보낸 뒤) | 손으로 다시 짠 판정은 비활성 계정·PIN 모자 회수·만료를 놓친다. 막기 모드가 실제로 낼 답과 같아야 2단계 숫자를 믿을 수 있다 |
| 기록 넘침 막기 | 같은 것은 10분에 한 줄(횟수 `n`) · 10분에 열쇠 500개·어긋남 줄 200개 상한 · 넘친 것은 `dropped` 숫자로 | 이 주소는 바깥에서 얼마든지 부를 수 있다 — 기록 표가 공격 수단이 되면 안 된다 |
| 정상 요청 | 한 줄씩 적지 않고 **10분 묶음 한 줄**(매장별 횟수) | 0줄이 «깨끗함» 인지 «기록기가 고장» 인지 가르려면 분모가 있어야 한다 |

## 2. 구조 (팀원이 이대로 짓는다 — `dev-backend/routes/qz-tray.js` 한 파일)

```
router.post('/sign', 관찰기 등록, 모드 갈래)          ← 새로 붙는 것은 이 두 개
  ├ 지켜보기: express.text(256kb) + 지금 커밋된 처리부 «글자 그대로»
  └ 막기:     authenticateToken + express.text(1kb) + e55b 처리부 «patch 그대로»
```

- **관찰기 등록** = `res.on('finish', …)` 만 걸고 바로 `next()`. 답이 나간 뒤에 돈다. 안에서 무슨 일이 나도 삼킨다(try/catch + 약속 `.catch`). 서명 처리부 안에는 아무것도 넣지 않는다.
- **모드 갈래** = `process.env.QZ_SIGN_MODE === 'block'` 이면 `next('route')` 로 둘째 `/sign` 으로, 아니면 그대로. 지켜보기 갈래는 커밋판(e218aebbf)의 parser 한도 256kb·`req.body || ''`·본문 없을 때의 답(실측: 200 · 빈 글 서명 — 8절 정정)까지 **그대로** 둔다 — 고치고 싶어도 고치지 않는다.
- 막기 갈래는 patch 의 `QZ_SIGN_SHAPE`·`noteQzSign`·처리부를 그대로 옮긴다. 손보지 않는다.
- 서버가 뜰 때 한 줄: `[QZ Tray] sign mode = watch|block` (전환이 먹었는지 읽기로 확인하는 곳 ①).

### 관찰기가 하는 일 (답이 나간 뒤)

1. 모은다 — 실제 답 코드 · `algorithm`(SHA1 = QZ 2.2 미만. 화면이 보내는 QZ 버전 정보는 이것뿐이다 — 보호파일을 고쳐 더 보내게 하지 않는다) · 본문 길이(글이면 바이트 수, 아니면 Content-Length) · 본문 모양 꼬리표(`ok` / `empty` / `hex_len`(16진인데 64자 아님) / `json` / `other` / `too_big`(1kb 초과)) · Referer 의 **경로만** 120자까지(물음표 뒤는 버림) · Origin 이 우리 주소가 아니면 그 host · `clientIp(req)` · User-Agent 300자.
2. **지켜보기일 때만** 그림자 판정 — Authorization 이 없으면 `no_token`. 있으면 `authenticateToken(req, 가짜res, 가짜next)` 을 돌려 next 가 불리면 통과, 아니면 가짜res 가 받은 코드로: 401 `user_gone`/`deactivated`/`pin_revoked`(error.code 로 가름) · 403 은 `jwt.decode` 로 exp 만 읽어 `expired`(+ 지난 시간, 시간 단위) 또는 `bad_token`. 가짜res 는 `status/json/send/set/setHeader/type/end` 를 받아 자기를 돌려주는 빈 껍데기.
3. **막기일 때**는 그림자 없이 실제 답 코드로 같은 꼬리표를 붙인다(401/403/400/413). 3단계의 «24시간 지켜보기» 가 같은 표·같은 조회로 된다.
4. 매장 번호 = 그림자(또는 진짜) 로그인의 `restaurant_id` → 없으면 Referer 경로의 `/restaurant/<숫자>` → 없으면 비움.
5. 어긋남(`auth` 가 통과 아님 **또는** 모양이 `ok` 아님)이면 열쇠 `까닭|계정 또는 IP|매장` 으로: 처음이면 바로 한 줄(n=1), 10분 안 반복은 세기만, 10분이 지난 뒤 다음 것이 올 때 `n=쌓인 수+1` 로 한 줄.
6. 정상이면 메모리에서 매장별로 세기만 하고, 10분 창이 넘어간 뒤 첫 요청 때 묶음 한 줄.

타이머는 두지 않는다(검사가 라우트를 불러도 프로세스가 안 붙잡힌다). 대가: 재시작하면 마지막 10분치 횟수가 빠진다 — 판단에 영향 없음.

### 적는 줄

- 어긋남: `level=warning · category=security · service=qz-sign-watch · message="QZ sign would-block: <까닭> · store=<번호|-> · n=<수>"`(막기 모드에서는 `blocked:`) · `user_id` · `ip_address` · `user_agent` · `status_code`=실제 답 · `details={ mode, reason, auth, shape, len, algo, path, origin, store, role, n, expiredHours }`
- 정상 묶음: `level=info · 같은 service · message="QZ sign ok summary · n=<수>"` · `details={ kind:'summary', mode, from, to, ok, stores:{매장번호:수}(300개까지), dropped }` — `mode` 가 전환 확인하는 곳 ②.
- **절대 적지 않는 것**: 본문 내용(앞글자 포함) · Authorization 값 · 쿠키 · Referer 의 물음표 뒤.

## 3. 검증 설계 (팀원이 돌리고, 독립 검증 세션이 판정)

1. **바이트 대조(핵심)** — RSA 서명(PKCS#1 v1.5)은 같은 입력이면 같은 결과다. 고치기 **전** 개발 서버에서 아래 경우의 답(코드·Content-Type·본문 전체)을 떠 두고, 고친 **뒤** 같은 요청으로 한 글자씩 대조: 64자 16진(SHA512 / `?algorithm=SHA1` / 소문자 `sha1` / 엉뚱한 값) · 16진 아닌 글 · 긴 글(200kb) · 257kb 초과(413) · 본문 없음(실측 200 — 8절) · `application/json`(500) × 로그인 없음 / 직원 토큰 / 만료 토큰 / 깨진 토큰 / 손님 토큰. 전부 같아야 한다. 하나라도 다르면 멈추고 다시 올린다.
2. **기록기가 사는지** — 로그인 없음 1건 → `no_token` 줄 1개 · 같은 요청 5번 더 → 줄이 안 늘어남 · 16진 아닌 글 → `shape=other` · 만료 토큰 → `expired` · 정상 요청 뒤 창을 넘겨(검증 때만 창 길이를 줄이는 숨은 길을 만들지 말 것 — 시계를 기다리거나 묶음 함수만 단위 시험) 묶음 줄. 본문에 표식 글자를 넣어 보내고 **그 줄 어디에도 표식·토큰이 없음**을 확인.
3. **반증** — ① 관찰기 안에서 일부러 던지게 해도 서명 답이 같음 ② `QZ_SIGN_MODE=block` 으로 개발 서버를 띄우면 지켜보기 계약 검사가 **실패**함 ③ 그 상태에서 보관해 둔 e55b 검사(`.claude/qz-sign-login-20261228.health-check.js.txt`)가 통과하고 막힌 요청이 `blocked:` 줄로 남음 ④ `QZ_SIGN_MODE=Block`·`on`·빈 값은 지켜보기로 돎. 끝나면 개발 `.env` 를 원래대로(줄 없음)·재시작·1번 대조 한 번 더.
4. **넘침** — 서로 다른 열쇠 600개(가짜 토큰 글자를 바꿔)로 불러 줄이 상한에서 멈추고 `dropped` 가 묶음에 찍히는지. 끝나면 개발 system_logs 의 시험 줄은 지운다.
5. **상시 검사(health-check `print` 또는 `security`)** — 검사가 같은 `.env` 의 `QZ_SIGN_MODE` 를 읽어 계약을 고른다: 지켜보기면 «로그인 없이 200 + 공개 인증서로 서명 검증 true · 직원 토큰 200 검증 true · 로그인 없는 요청 뒤 `qz-sign-watch` 줄 있음», 막기면 e55b 검사 블록. 어느 쪽도 «건너뜀으로 통과» 없음.
6. 게이트 — `check-print-guard` 8/8 변경 없음 · `health-check` 전체 · `verify-all`(화면 변경 없으니 `--full` 아님) · `check-sensitive-diff`. 결과는 독립 Fable 검증(gate 1회)에 넘긴다. 통과 뒤 커밋은 이 일의 파일만: `routes/qz-tray.js` · `scripts/health-check.js` 의 이 블록 · `docs/PRINT_DESIGN_GUIDE.md` 한 줄 · `docs/DECISIONS.md` 한 줄(아래) · 집계 스크립트.

`docs/DECISIONS.md` «🔒 인쇄 · KDS» 표에 한 줄: 2026-12-28 · Irene · «인쇄 서명 주소는 지켜보기(기록만)로 먼저 내보내고, 3~5일 기록이 깨끗하면 막기를 켠다 — 종이 확인 없이(한국 체류). 스위치 `QZ_SIGN_MODE`» · 지키는 곳 = health-check 그 검사 · 출처 = 이 문서.

## 4. 2단계 — 집계 방법 (남겨 둘 것)

`dev-backend/scripts/qz-sign-watch-report.js` 한 개(읽기 전용 · `prod-query.js` 를 불러 아래를 표로) — `node scripts/qz-sign-watch-report.js --days 5`. 관리 화면은 새로 만들지 않는다(/pos/admin/logs 에서 «QZ sign» 으로 찾으면 같은 줄이 보인다).

```sql
-- ① 기록기가 살아 있나 + 분모: 날짜별 정상 횟수·묶음 줄 수
SELECT DATE(timestamp) d, COUNT(*) rows_, SUM(JSON_EXTRACT(details,'$.ok')) ok_
  FROM system_logs WHERE service='qz-sign-watch' AND level='info' GROUP BY d;
-- ② 어긋남: 까닭 × 매장
SELECT JSON_UNQUOTE(JSON_EXTRACT(details,'$.reason')) reason, JSON_EXTRACT(details,'$.store') store,
       COUNT(*) rows_, SUM(JSON_EXTRACT(details,'$.n')) n, COUNT(DISTINCT user_id) users, COUNT(DISTINCT ip_address) ips
  FROM system_logs WHERE service='qz-sign-watch' AND level='warning' GROUP BY reason, store ORDER BY n DESC;
-- ③ 로그인 없는 요청이 매장에서 온 것인가: 그 IP 가 로그인 기록이 있는 IP 인가
SELECT w.ip_address, SUM(JSON_EXTRACT(w.details,'$.n')) n, MAX(JSON_UNQUOTE(JSON_EXTRACT(w.details,'$.path'))) path,
       (SELECT COUNT(*) FROM system_logs k WHERE k.ip_address=w.ip_address AND k.user_id IS NOT NULL) known_
  FROM system_logs w WHERE w.service='qz-sign-watch' AND w.level='warning' AND w.user_id IS NULL GROUP BY w.ip_address ORDER BY n DESC LIMIT 50;
-- ④ QZ 옛 판(SHA1) 매장
SELECT JSON_EXTRACT(details,'$.store') store, SUM(JSON_EXTRACT(details,'$.n')) n
  FROM system_logs WHERE service='qz-sign-watch' AND JSON_UNQUOTE(JSON_EXTRACT(details,'$.algo'))='SHA1' GROUP BY store;
```
(팀원: 묶음 줄의 `stores` 를 매장별로 펴는 것은 스크립트에서 한다. SQL 은 개발 DB 에서 먼저 돌려 맞춘다.)

**읽는 법(권고 기준 — 2단계 보고는 이 기준으로 Fable 에 한 번 올린다, kind `decision`)**
- ① 이 0줄이면 «깨끗함» 이 아니라 **기록기 고장** — 판단하지 않는다.
- «깨끗함» = 매장에서 온 어긋남 0. 매장에서 온 것 = 계정이 붙었거나 · 경로에 매장 번호가 있거나 · ③ 의 `known_>0`.
- 매장과 이어지지 않는 로그인 없는 요청(바깥 소음)은 막기 켜는 데 걸림돌이 아니다 — 그게 막으려는 대상이다.
- `expired` 가 매장에서 나오면: 그 화면은 지금 «만료된 채 손으로 인쇄» 를 하고 있다는 뜻. 막기를 켜면 그 인쇄가 멈춘다 → 켜기 전에 그 경우부터 본다.
- `shape` 어긋남이 로그인한 매장에서 나오면: QZ 가 64자 아닌 것을 보내는 판이 있다는 뜻 → 막기 조건을 고친 뒤 다시 지켜본다.

## 5. 3단계 — 켜기·지켜보기·되돌리기

- 켜기 전: 개발 `.env` 를 `block` 으로 두고 health-check(막기 계약) 통과 확인.
- 켜기 = 운영 `.env` 에 `QZ_SIGN_MODE=block` + 운영 백엔드 재시작. Irene 이 터미널에서 하는 한 줄로 안내한다(act 카드 · 명령은 메모리 `reference_pm2_stale_env_dotenv` 를 읽고 그 함정을 피하는 꼴로 쓴다). 확인은 읽기로: 시작 줄 `sign mode = block` 또는 다음 묶음 줄의 `mode`.
- 24시간: 위 ② 를 `mode=block` 으로 좁혀 본다. **계정이 붙었거나 매장으로 이어지는 `blocked:` 줄이 영업시간에 하나라도 나오면 바로 되돌린다**(같은 한 줄에서 값만 `watch`) — 원인은 되돌린 뒤에 본다.
- 깨끗하면 점검 amxwpssvd69-4 를 «좁힘 — 남은 위험은 Irene 결정(12-28)으로 받아들임» 으로 닫는다(5차 판정 그대로: 데모 로그인도 서명을 받는다).

## 6. 남는 한계 (감추지 않는다)

- 지켜보기 동안 **보안 구멍은 그대로 열려 있다**. 1단계는 구멍을 막는 것이 아니라 막아도 되는지 재는 것.
- 화면이 보내는 QZ 정보는 SHA1 여부뿐 — QZ 정확한 판 번호는 알 수 없다.
- 로그인 없는 요청의 매장은 Referer 경로와 IP 로 **짐작**한다. Referer 가 실제로 경로까지 오는지는 확인 안 함(같은 주소 요청이라 올 것으로 보지만, 개발에서 한 번 실측해 문서에 적는다).
- 그림자 판정은 서명 요청마다 계정 읽기 1~3번을 더 한다. 막기 모드가 낼 부하와 같다 — 부하 예행도 겸한다. 운영 MySQL 이 빠듯하면 `SchedulerRun`/슬로 로그로 보인다.
- 재시작 때 마지막 10분 횟수 빠짐 · system_logs 는 자동 삭제가 없다(상한이 있어 하루 최악 약 3만 줄 미만, 평소 수백 줄). 3단계가 끝나면 지켜보기 줄 정리를 한 번 검토한다.
- 종이는 여전히 «확인 못 함». 1단계는 바이트 대조가 그 자리를 대신하고, 3단계는 대신할 것이 없어 기록과 되돌리기로 받는다.

## 7. 팀원에게

1. 이 문서대로 `routes/qz-tray.js` 를 짓는다. 설계와 다른 판단이 필요해지면(예: 가짜 응답으로 `authenticateToken` 이 안 돌아감 · finish 가 안 불림) 고치지 말고 멈추고 올린다.
2. 🔒 보호파일 8개·`middleware/auth.js`·`httpClient.ts` 무접촉. manifest·bless-log 의 다른 방 변경은 건드리지도 커밋하지도 않는다.
3. 3절 1번 «전» 답을 **먼저** 뜬 다음에 코드를 고친다.
4. 끝나면 3절 결과 숫자를 들고 독립 검증(gate)을 띄운다. 그 판정이 나기 전에는 커밋하지 않는다. fable-gate 마커는 검증 세션 몫.
5. 보고에는 «운영 반영: 다음 배포 때» · «지켜보기 동안 구멍은 열려 있음» 두 줄을 넣는다.

---

## 8. 덧붙임 (2026-12-28 · 짓기 전 팀원 실측 4건에 대한 판정) — 위 절과 다르면 이 절이 이긴다

**정정(사실)**: 본문 없는 요청은 500 이 아니라 **200**(content-length:0 → 빈 글 서명)이고, 500 은 `application/json` 뿐이다(팀원 실측 60칸: 200 이 50 · 413 이 5 · 500 이 5 · 두 번 떠서 같음). 설계의 원칙은 그대로 — **떠 둔 60칸이 정답**이고 지켜보기 갈래는 그것과 같아야 한다. 413 은 개발용 시각·stack 을 빼고 대조하는 것 인정.

**판정: 넷 다 팀원 실측대로 바꾼다.** 전부 관찰기(답이 나간 뒤) 안의 일이라 서명 길에는 영향 없음.

1. **만료 토큰의 계정** — 관찰기에서 `jwt.verify(token, JWT_SECRET, { ignoreExpiration: true })` 로 서명을 확인한다. 서명이 맞으면 그 `userId` 는 믿는다: `expired` 줄에 `user_id` 를 채우고, 매장·역할은 `User.findByPk` 한 번으로 읽는다(실패하면 비움·삼킴). 서명이 틀리면 `bad_token` 이고 계정 칸은 비운다 — `jwt.decode` 로 읽은 값은 어디에도 적지 않는다(2절 2번의 `jwt.decode` 는 이것으로 대체). `expiredHours` 도 서명이 맞을 때만.
2. **`auth_error` 를 따로** — 서명이 맞고 만료도 아닌데 그림자 판정이 403 이면 `auth_error`(계정 번호 채움). 읽는 법: 규칙에 어긋난 요청이 아니라 **서버 쪽 사정(DB 등)으로 로그인 확인이 실패한 것**. 다만 막기를 켜면 이 요청도 인쇄가 멈추므로 버리지 않는다 — 2단계 보고에 «막기 모드에서 서버 사정으로 멈췄을 인쇄 N건» 으로 따로 올린다. 매장에서 0 이 아니면 켜기 전에 Fable 에 올린다.
3. **묶어 세기** — 2절 5·6번을 이렇게 바꾼다: 10분 창 하나. 열쇠가 처음이면 바로 한 줄(n=1), 창 안 반복은 세기만. **창이 넘어간 뒤 첫 요청 때** 정상 묶음 줄과 함께, 세어 둔 반복이 있는 열쇠마다 한 줄(`n=쌓인 수` · `details.rollup=true`)을 적고 열쇠 표를 비운다. 타이머 없음 그대로. 집계는 `SUM(n)` 그대로 맞는다(첫 줄 1 + 묶음 줄). 줄 수 최악 약 2배는 받아들인다.
4. **상한을 둘로** — «확인된 것»(토큰 서명이 맞음 — 만료 포함)과 «확인 안 된 것»(토큰 없음·서명 틀림)의 열쇠 표·줄 상한을 **따로** 둔다(각각 열쇠 500 · 10분에 줄 200 — 3번의 묶음 줄은 각자 몫에서 따로 200). 넘친 수는 묶음 줄에 `droppedKnown` / `droppedAnon` 으로 나눠 적는다(2절의 `dropped` 대체).
   - 남는 한계(적어 둔다): 로그인 없이 오는 **진짜 매장** 요청은 여전히 바깥 가짜 요청에 밀릴 수 있다 — 둘을 가를 믿을 표지가 없다. 그래서 읽는 법에 한 줄 더: **`droppedAnon > 0` 인 창이 있으면 그 기간은 «로그인 없는 매장 요청 0» 을 말할 수 없다** → 보고에 그 창 수를 적고, 많으면 깨끗하다고 판정하지 않는다. `droppedKnown > 0` 이면 상한을 올리고 다시 잰다.

**검증에 더할 것(3절)**: ① 서명 맞는 만료 토큰 → `expired` 줄에 계정·매장 있음 / 서명 틀린 «만료 꾸민» 토큰 → `bad_token` · 계정 칸 빔 ② `auth_error` 는 그림자 판정 함수에 «서명 맞음 + 403» 을 넣는 단위 시험으로(개발 DB 를 일부러 죽이지 않는다) ③ 한 번만 오고 다시 안 오는 열쇠를 7번 부른 뒤 창이 넘어가면 줄 합이 7 ④ 확인 안 된 열쇠 600개로 채운 같은 창에서 직원 토큰 어긋남 줄이 **그래도 적힘**(4번의 반증: 상한을 하나로 합치면 이 시험이 실패해야 한다).
