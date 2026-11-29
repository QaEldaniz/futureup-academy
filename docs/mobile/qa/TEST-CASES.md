# Test cases — FutureUp Academy student app (stage 1)

Version 1.0 · 30.11.2026 · plan: [TEST-PLAN.md](TEST-PLAN.md) · sources: PLAN.md v1.0 §6, API-CONTRACT.md v1.1 (`7e95d04`), server branch `worktree-agent-a8c3c21ea890a89e9`, app `apps/mobile` WIP (Expo SDK 58, v1.0.0).

## 0. Conventions

### 0.1 Case header

`ID · Priority · Traceability · Env · Platform`

- **Priority**: P0 runs on every build (≈ 1 h, list in TEST-PLAN §8); P1 runs on every release candidate; P2 runs once per release.
- **Traceability**: `AC-nn` is an acceptance checklist item (TEST-PLAN §2); `Mx-yy` is a plan task; `F-nn` is a known contradiction or risk (TEST-PLAN §13). A case that references an `F-nn` describes the correct behaviour, so it is expected to fail until F-nn is fixed.
- **Env**:
  - `[L]` — local stand only (SQL, destructive steps, floods);
  - `[L/P]` — local stand or prod with test accounts;
  - `[P]` — prod only.

  Accounts (S1–S5, T1, A1) and content (C1, L1–L4, Q1–Q4, E1–E3, A1–A7) are defined in TEST-PLAN §10.
- Every mutation is followed by a **Verify** step (GET, SQL or a re-check in the UI).

### 0.2 UI texts

UI texts are quoted in Russian (app language RU) with the i18n key on first use, e.g. «Неверный e-mail или пароль» (`mInvalidCredentials`). AZ and EN values are in `packages/shared/i18n/mobile.ts` (keys `m*`) and `lms.ts`.

### 0.3 Requests

`MH` = the three headers of the mobile client: `X-Client: mobile`, `X-App-Version: 1.0.0`, `Accept-Language: ru`. Every request below that says `MH` sends exactly these headers. JSON bodies also send `Content-Type: application/json`.

```sh
cat > mh.cfg <<'EOF'
header = "X-Client: mobile"
header = "X-App-Version: 1.0.0"
header = "Accept-Language: ru"
EOF
export API=http://192.168.1.10:4000          # ENV-L: laptop IP in the LAN; ENV-P: https://futureup.az
login() { curl -s -K mh.cfg -H 'Content-Type: application/json' -X POST "$API/api/auth/unified-login" \
          --data "{\"email\":\"$1\",\"password\":\"$2\"}"; }
R=$(login "$S1_EMAIL" "$S1_PASSWORD"); S1_AT=$(jq -r .data.token <<<"$R"); S1_RT=$(jq -r .data.refreshToken <<<"$R")
# same for S2 (S2_AT), S3..S5, T1 (T1_AT), A1 (A1_AT): the API issues tokens to every role in mobile mode
```

Notation in the steps: `POST /api/devices · MH + Bearer S1 · {"token":"…"}`. As curl:

```sh
curl -s -i -K mh.cfg -H "Authorization: Bearer $S1_AT" -H 'Content-Type: application/json' \
  -X POST "$API/api/devices" --data '{"token":"…"}'
```

Notes on tokens:

- An access token lives 15 min. On `401 Unauthorized`, log in again.
- Every curl login is a new session (refresh-token family).
- Login is limited to 30 requests per minute per IP.

Error envelope: `{"success":false,"message":"…","code":"…"}` (`code` only where documented).

### 0.4 State checks (ENV-L)

```sh
q() { psql "$DATABASE_URL" -At -F '|' -c "$1"; }
S1_ID=$(q "SELECT id FROM students WHERE email='qa.student@local.test'")
sha() { printf %s "$1" | shasum -a 256 | cut -d' ' -f1; }   # refresh tokens are stored as sha256
```

Tables: `students`, `refresh_tokens`, `device_tokens`, `student_habits`, `study_days`, `notifications`, `audit_logs`, `lesson_progress`, `course_progress`, `quiz_attempts`, `quiz_answers`, `assignment_submissions`, `xp_transactions`, `group_lessons`, `site_settings`, `verification_tokens`. Columns are camelCase in quotes (`"userId"`).

---

## 1. AUTH — sign-in and session

### AUTH-01 · P0 · AC-10, M1-01, M3-01 · [L/P] · iOS+Android
**Verify that** a student signs in with e-mail and password, lands on the dashboard, and the API answers in mobile token mode.

**Preconditions**
- S1 is active with a permanent password. Check: `q "SELECT \"isActive\",\"mustChangePassword\" FROM students WHERE id='$S1_ID'"` → `t|f` (ENV-P: `GET /api/auth/me` after login → `mustChangePassword:false`).
- The app shows the Login screen (fresh install or after sign-out), with language «RU» selected at the bottom of the screen.

**Steps**
1. Type `  QA.Student@local.test ` (mixed case, leading and trailing spaces) and the S1 password, tap «Войти» (`mSignIn`).
   Expected: the dashboard opens with «Привет,» (`hello`) and the S1 name (`testID=dashboard-greeting`). Tab bar: «Панель · Мои курсы · Оценки · Уведомления · Профиль».
2. `POST /api/auth/unified-login · MH · {"email":"qa.student@local.test","password":"<S1>"}`
   Expected:
   - `200`;
   - `data.type="student"`, `data.mustChangePassword=false`, `data.redirect="/lms/student"`, `data.expiresIn=900`;
   - `data.token` is a JWT, `data.refreshToken` matches `^[0-9a-f]{80}$`, `data.user.id=$S1_ID`;
   - the response has **no** `Set-Cookie` header.
3. Verify: `GET /api/auth/me · MH + Bearer <data.token>` → `200`, `data.id=$S1_ID`, `data.type="student"`.
4. Verify [L]: `q "SELECT metadata FROM audit_logs WHERE \"userId\"='$S1_ID' AND event='LOGIN_SUCCESS' ORDER BY \"createdAt\" DESC LIMIT 1"` → `{"client": "mobile", "appVersion": "1.0.0"}`.

### AUTH-02 · P0 · AC-01, M1-02, M3-01 · [L] · iOS+Android
**Verify that** a student with a temporary password must set a new password and then lands on the dashboard.

**Preconditions**
- A1 has set a temporary password for S3: `PUT /api/admin/students/$S3_ID · Bearer A1 · {"password":"Temp-QA-2026a"}` → `200`.
- Check: `q "SELECT \"mustChangePassword\" FROM students WHERE id='$S3_ID'"` → `t`.
- The app shows the Login screen.

**Steps**
1. Sign in as S3 with `Temp-QA-2026a`.
   Expected: the screen «Задайте свой пароль» (`cpForcedTitle`) appears with the text «Вы вошли с временным паролем. Чтобы продолжить, задайте новый пароль.» (`cpForcedHint`). There is no tab bar; buttons «Сменить пароль» and «Выйти».
2. `GET /api/student/courses · MH + Bearer S3`
   Expected: `403 {"success":false,"code":"PASSWORD_CHANGE_REQUIRED","message":"Password change required"}`.
3. Fill «Текущий пароль» = `Temp-QA-2026a`, «Новый пароль» = `Mobile2026a`, «Повторите новый пароль» = `Mobile2026a`.
   Expected: five green requirement lines: «Не менее 8 символов», «Хотя бы одна буква», «Хотя бы одна цифра», «Отличается от текущего пароля», «Новые пароли совпадают».
4. Tap «Сменить пароль».
   Expected: «Пароль изменён. Перенаправляем...» (`cpSuccess`), then the dashboard with the S3 name and its courses.
5. Verify:
   - `q "SELECT \"mustChangePassword\" FROM students WHERE id='$S3_ID'"` → `f`;
   - `q "SELECT metadata->>'client' FROM audit_logs WHERE \"userId\"='$S3_ID' AND event='PASSWORD_CHANGED' ORDER BY \"createdAt\" DESC LIMIT 1"` → `mobile`.
6. Verify that this phone kept its session: force-quit the app and reopen it.
   Expected: the dashboard loads the courses without the Login screen (the app sent its `refreshToken` with change-password, so its family was kept).

### AUTH-03 · P1 · AC-01, M1-02 · [L/P] · API + iOS
**Verify that** change-password returns the documented 400 code for each invalid input and leaves the password unchanged.

**Preconditions**
- S4 has the permanent password P4; S4 is logged in via curl (`$S4_AT`).
- Run at most 10 requests per minute (rate limit, AUTH-04).

**Steps**
1. `POST /api/auth/change-password · MH + Bearer S4` with each body:

   | # | Body | Expected |
   |---|---|---|
   | a | `{}` | `400`, `code="PASSWORD_REQUIRED"` |
   | b | `{"currentPassword":"Wrong-pass1","newPassword":"Mobile2026a"}` | `400`, `code="INVALID_CURRENT_PASSWORD"` |
   | c | `{"currentPassword":"<P4>","newPassword":"Ab1"}` | `400`, `code="PASSWORD_TOO_SHORT"` |
   | d | `{"currentPassword":"<P4>","newPassword":"A1aaaa…"}` (129 chars) | `400`, `code="PASSWORD_TOO_LONG"` |
   | e | `{"currentPassword":"<P4>","newPassword":"12345678"}` | `400`, `code="PASSWORD_NEEDS_LETTER"` |
   | f | `{"currentPassword":"<P4>","newPassword":"abcdefgh"}` | `400`, `code="PASSWORD_NEEDS_DIGIT"` |
   | g | `{"currentPassword":"<P4>","newPassword":"<P4>"}` | `400`, `code="PASSWORD_SAME_AS_CURRENT"` |
2. Verify: `login "$S4_EMAIL" "<P4>"` → `200` (the password did not change). [L] `q "SELECT count(*) FROM audit_logs WHERE \"userId\"='$S4_ID' AND event='PASSWORD_CHANGE_FAILED' AND \"createdAt\">now()-interval '5 minutes'"` → `1` (only from row b).
3. App as S4: Profile → «Сменить пароль». Enter new `Mobile2026a` and repeat `Mobile2026b`, tap «Сменить пароль».
   Expected: «Новые пароли не совпадают» (`cpErrMismatch`); no request is sent (proxy).
4. New and repeat = `abcdefgh`.
   Expected: «Новый пароль: не менее 8 символов, хотя бы одна буква и одна цифра» (`cpErrWeak`); no request.
5. Current = `Wrong-pass1`, new and repeat = `Mobile2026a`.
   Expected: the request returns `400 INVALID_CURRENT_PASSWORD` and the app shows «Текущий пароль указан неверно» (`cpErrInvalidCurrent`).

### AUTH-04 · P2 · M1-02 · [L] · API
**Verify that** change-password is limited to 10 requests per minute per account, not per IP.

**Steps**
1. Within 60 s send 11× `POST /api/auth/change-password · MH + Bearer S4 · {"currentPassword":"Wrong-pass1","newPassword":"Mobile2026a"}`.
   Expected: requests 1–10 → `400 INVALID_CURRENT_PASSWORD`; request 11 → `429`.
2. In the same minute, from the same IP, send the same request with Bearer S5.
   Expected: `400 INVALID_CURRENT_PASSWORD`, not `429`.

### AUTH-05 · P1 · M3-01 · [L/P] · iOS+Android
**Verify that** a wrong password shows «Неверный e-mail или пароль», increments the failed-attempt counter, and empty fields are validated in the app.

**Preconditions**
- [L] `q "UPDATE students SET \"failedLoginAttempts\"=0, \"lockedUntil\"=NULL WHERE id='$S4_ID'"`.

**Steps**
1. Login screen: leave both fields empty, tap «Войти».
   Expected: «Введите e-mail и пароль» (`mLoginRequired`); no request is sent.
2. S4 e-mail with password `Wrong-pass1` → «Войти».
   Expected: «Неверный e-mail или пароль» (`mInvalidCredentials`); the app stays on Login.
3. `POST /api/auth/unified-login · MH · {"email":"<S4>","password":"Wrong-pass1"}`
   Expected: `401 {"success":false,"message":"Invalid credentials"}`.
4. `POST /api/auth/unified-login · MH · {"email":"","password":""}`
   Expected: `400 {"success":false,"message":"Email and password are required"}`.
5. Verify [L]:
   - `q "SELECT \"failedLoginAttempts\" FROM students WHERE id='$S4_ID'"` → `2` (steps 2 and 3);
   - the last `LOGIN_FAILED` row has metadata `{"reason":"invalid_password","attempts":2,"client":"mobile","appVersion":"1.0.0"}`.
6. Sign in with the correct P4.
   Expected: the dashboard opens. Verify: `failedLoginAttempts` → `0`.

### AUTH-06 · P1 · M3-01 · [L] · iOS+Android
**Verify that** five wrong passwords lock the account for 15 minutes, even for the right password.

**Preconditions**
- S4 has `failedLoginAttempts=0` and `lockedUntil=NULL`.

**Steps**
1. Five times `POST /api/auth/unified-login · MH · {"email":"<S4>","password":"Wrong-pass1"}`.
   Expected: `401` ×5.
2. Verify:
   - `q "SELECT \"failedLoginAttempts\", \"lockedUntil\" > now() + interval '14 minutes' FROM students WHERE id='$S4_ID'"` → `5|t`;
   - an `audit_logs` row `ACCOUNT_LOCKED` exists for S4.
3. App: sign in as S4 with the **correct** P4.
   Expected: «Слишком много неудачных попыток. Повторите через 15 мин.» (`mAccountLocked`, the number is 14 or 15).
4. Same request via API.
   Expected: `423`, `message` matches `^ACCOUNT_LOCKED:(14|15)$`, no `code`, no tokens.
5. Cleanup: `q "UPDATE students SET \"failedLoginAttempts\"=0, \"lockedUntil\"=NULL WHERE id='$S4_ID'"`. Verify: login → `200`.

### AUTH-07 · P2 · M3-01 · [L] · API + iOS
**Verify that** more than 30 login attempts per minute from one IP return 429 and the app shows the waiting message.

**Steps**
1. Within 60 s send 31× `POST /api/auth/unified-login · MH · {"email":"nobody@local.test","password":"x"}` (an unknown e-mail, so no account gets locked).
   Expected: requests 1–30 → `401`; request 31 → `429`.
2. Within the same minute, sign in from the app (same Wi-Fi, so the same IP).
   Expected: «Слишком много попыток. Подождите минуту.» (`mTooManyAttempts`).
3. After 60 s, sign in again.
   Expected: `200`, the dashboard.

Do not run on ENV-P: everyone behind the same IP is blocked (F-16).

### AUTH-08 · P1 · M1-03 · [L] · iOS+Android
**Verify that** a deactivated student with the right password is refused with «Аккаунт ещё не активен».

**Preconditions**
- `q "UPDATE students SET \"isActive\"=false WHERE id='$S4_ID'"`.
- Remember the refresh count: `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S4_ID'"` → N.

**Steps**
1. App: sign in as S4 with P4.
   Expected: «Аккаунт ещё не активен. Обратитесь в школу.» (`mAccountPending`).
2. API: the same login.
   Expected: `403 {"success":false,"message":"ACCOUNT_PENDING_APPROVAL"}` (no `code`, F-21).
3. Verify: the `refresh_tokens` count for S4 is still N (no session issued).
4. Cleanup: `isActive=true`.

### AUTH-09 · P1 · M3-01, M1-01 · [L/P] · iOS+Android
**Verify that** a teacher cannot use the app and the refresh token issued to the teacher is revoked.

**Steps**
1. App: sign in with T1's credentials.
   Expected: «Приложение только для студентов. Родители, преподаватели и администраторы работают на futureup.az.» (`mStudentsOnly`); the app stays on Login.
2. Verify [L]: `q "SELECT \"revokedAt\" IS NOT NULL FROM refresh_tokens WHERE \"userId\"='$T1_ID' ORDER BY \"createdAt\" DESC LIMIT 1"` → `t` (the app called logout).
3. Verify [L]: `q "SELECT count(*) FROM device_tokens WHERE \"userId\"='$T1_ID'"` → `0`.
4. Repeat with a parent account.
   Expected: the same message.

### AUTH-10 · P1 · M2-03 · [L/P] · iOS+Android
**Verify that** the session survives a phone restart and an expired access token.

**Preconditions**
- S1 is signed in on D1.

**Steps**
1. Restart the phone, open the app.
   Expected: the dashboard with the S1 name and the course list, no Login screen.
2. Send the app to the background for ≥ 16 min, then open it.
   Expected: the data refreshes (pull-to-refresh works), no Login screen.
3. Verify [L]:
   - `q "SELECT count(*) FROM audit_logs WHERE \"userId\"='$S1_ID' AND event='TOKEN_REFRESH' AND metadata->>'client'='mobile' AND \"createdAt\">now()-interval '3 minutes'"` → ≥ `1`;
   - `TOKEN_REUSE_DETECTED` count for the same period → `0`.

### AUTH-11 · P0 · AC-10, M2-03 · [L/P] · iOS+Android
**Verify that** after force-quitting and reopening the app the student is still signed in.

**Steps**
1. S1 signed in → swipe the app away in the app switcher → open it again.
   Expected: the dashboard opens directly with the S1 name; the course list loads.
2. Profile tab.
   Expected: name and e-mail of S1 (`profile-name`, `profile-email`), footer «FutureUp Academy · v1.0.0».

(In the P1 run, AUTH-10 adds a phone restart and token expiry.)

### AUTH-12 · P0 · AC-10, M1-02 · [L/P] · iOS+Android
**Verify that** changing the password on the website ends the app session within one access-token lifetime (≤ 15 min).

**Preconditions**
- D2: S5 is signed in to the app (dashboard).
- The time T0 is written down.

**Steps**
1. Browser: `/ru/login` as S5 → `/lms/change-password` → change the password P5 → P5′.
   Expected: the website shows success and stays signed in.
2. Verify [L]: `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S5_ID' AND \"revokedAt\" IS NULL"` → `1` (only the browser's family).
3. D2: at T0 + 15 min (any time between T0 and T0 + 15 the app may still work: the access token lives up to 15 min), pull to refresh on the dashboard.
   Expected: the app shows the Login screen. Signing in with P5 fails («Неверный e-mail или пароль»); signing in with P5′ succeeds.
4. Cleanup: change the password back to P5 on the website.

### AUTH-13 · P1 · AC-10, M3-01, M1-02 · [L/P] · iOS+Android
**Verify that** «Забыли пароль?» resets the password with the e-mailed code and ends every session.

**Preconditions**
- S1 has `emailVerified=true`: `q "SELECT \"emailVerified\" FROM students WHERE id='$S1_ID'"` → `t`. Accounts created by the admin have `f` and **receive no code** (F-12).
- A curl session of S1 exists (`$S1_RT`).
- The app is signed out.

**Steps**
1. «Забыли пароль?» → screen «Восстановление пароля» → e-mail of S1 → «Отправить код».
   Expected: «Если qa.student@local.test зарегистрирован, на него отправлен код. Он действует 15 минут.» (`mCodeSent`).
2. Get the code from the mailbox, or [L] `q "SELECT code FROM verification_tokens WHERE email='qa.student@local.test' AND type='PASSWORD_RESET' AND used=false ORDER BY \"createdAt\" DESC LIMIT 1"`.
3. Enter code `000000` and new password `Reset2026ab` → «Сменить пароль».
   Expected: «Неверный или просроченный код» (`mInvalidCode`).
4. Enter the right code and `Reset2026ab` → «Сменить пароль».
   Expected: «Пароль изменён. Теперь можно войти.» → «Войти» returns to Login.
5. Verify:
   - `POST /api/auth/refresh · MH · {"refreshToken":"$S1_RT"}` → `401`;
   - [L] `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S1_ID' AND \"revokedAt\" IS NULL"` → `0`;
   - the verification token now has `used=t`.
6. Sign in with `Reset2026ab`.
   Expected: the dashboard.
7. API negatives on `POST /api/auth/reset-password` (no auth):

   | Body | Expected |
   |---|---|
   | `{"email":"<S1>"}` | `400` "Email, code and new password are required" |
   | `{"email":"<S1>","code":"000000","newPassword":"Reset2026ab"}` | `400` "Invalid or expired code" |
   | `{"email":"<S1>","code":"<valid>","newPassword":"12345"}` | `400` "Password must be at least 6 characters" |
8. Cleanup: set back the S1 password from LOCAL_TEST_ACCOUNTS.md (Profile → «Сменить пароль»).

Note: the server accepts 6+ characters here, while the app requires 8+, a letter and a digit (F-13).

### AUTH-14 · P0 · AC-10, M1-04, M2-03 · [L/P] · iOS+Android
**Verify that** sign-out revokes the refresh token, removes this phone's push token and wipes local drafts.

**Preconditions**
- S1 is signed in on D1 with push allowed (NTF-01 done).
- `GET /api/devices · MH + Bearer S1` (curl session) → an array containing D1's token. Note it as `$D1_PUSH`.
- A local draft exists: open A2 → type `draft-logout-check` in «Текстовый ответ», wait 1 s, go back.

**Steps**
1. Profile → «Выйти».
   Expected: the dialog «Выйти» / «Выйти на этом телефоне? Локальные черновики будут удалены.» (`mSignOutConfirm`) with «Отмена» and «Выйти».
2. Tap «Выйти».
   Expected: the Login screen.
3. Verify:
   - `GET /api/devices · MH + Bearer S1` → `data` does not contain `$D1_PUSH`;
   - [L] `q "SELECT count(*) FROM device_tokens WHERE token='$D1_PUSH'"` → `0`;
   - [L] `q "SELECT count(*) FROM audit_logs WHERE \"userId\"='$S1_ID' AND event='LOGOUT' AND metadata->>'client'='mobile' AND \"createdAt\">now()-interval '5 minutes'"` → `1`.
4. Sign in as S1 again and open A2.
   Expected: the «Текстовый ответ» field is empty (the draft was deleted). The language and theme chosen before sign-out are kept.
5. API: `POST /api/auth/logout · MH · {}`
   Expected: `200 {"success":true,"message":"Logged out"}` (always 200). Same with `{"refreshToken":"nope","deviceToken":"ExponentPushToken[x]"}` → `200`; nothing is deleted for other users.

### AUTH-15 · P1 · M1-01 · [L] · API
**Verify that** refresh rotates the token pair and reusing an old refresh token revokes the whole family.

**Steps**
1. Log in S1 via curl → `RT1`.
2. `POST /api/auth/refresh · MH · {"refreshToken":"RT1"}`
   Expected: `200`; `data.token` is a JWT, `data.refreshToken`=`RT2` ≠ `RT1`, `data.expiresIn=900`; no `Set-Cookie`.
3. Verify: `q "SELECT \"revokedAt\" IS NOT NULL, family FROM refresh_tokens WHERE token='$(sha RT1)'"` → `t|F`; the row for `$(sha RT2)` → `f|F` (same family F).
4. `POST /api/auth/refresh · MH · {"refreshToken":"RT1"}` (replay)
   Expected: `401 {"success":false,"message":"Token reuse detected. Please log in again."}`.
5. `POST /api/auth/refresh · MH · {"refreshToken":"RT2"}`
   Expected: `401` (the family is revoked).
6. Verify:
   - `q "SELECT count(*) FROM refresh_tokens WHERE family='F' AND \"revokedAt\" IS NULL"` → `0`;
   - an `audit_logs` row `TOKEN_REUSE_DETECTED` with `metadata.family="F"` exists.

### AUTH-16 · P1 · M1-01, M1-02 · [L] · API
**Verify that** refresh answers 401 for every invalid token and ignores refresh cookies in mobile mode.

**Steps**
1. `POST /api/auth/refresh · MH` with each body / setup:

   | # | Body / setup | Expected |
   |---|---|---|
   | a | `{}` | `401` "No refresh token" |
   | b | `{"refreshToken":12345}` | `401` "No refresh token" |
   | c | `{"refreshToken":"nope"}` | `401` "Invalid refresh token" |
   | d | valid `RT` after `q "UPDATE refresh_tokens SET \"expiresAt\"=now()-interval '1 second' WHERE token='$(sha RT)'"` | `401` "Refresh token expired" |
   | e | valid S4 `RT` after `q "UPDATE students SET \"isActive\"=false WHERE id='$S4_ID'"` | `401` "User deactivated" |
   | f | `{}` + cookie `futureup_refresh=<valid RT>` | `401` "No refresh token" (mobile reads only the body) |
2. Verify for e: `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S4_ID' AND \"revokedAt\" IS NULL"` → `0`.
3. Cleanup: S4 `isActive=true`.

### AUTH-17 · P1 · M2-02, R-01, F-02 · [L] · iOS+Android
**Verify that** parallel 401s cause exactly one refresh, and the session is not lost.

**Preconditions**
- S1 is signed in on D1; the phone traffic goes through a proxy (Proxyman/Charles).

**Steps**
1. Send the app to the background for ≥ 16 min, then open the dashboard. It fires 4 requests in parallel: courses, habit, assignments/my, unread-count.
   Expected:
   - the proxy shows exactly **one** `POST /api/auth/refresh`;
   - every request that got `401` is retried once and returns `200`;
   - the user stays signed in.
2. Verify: `q "SELECT event, count(*) FROM audit_logs WHERE \"userId\"='$S1_ID' AND \"createdAt\">now()-interval '2 minutes' AND event IN ('TOKEN_REFRESH','TOKEN_REUSE_DETECTED') GROUP BY 1"` → only `TOKEN_REFRESH|1`.
3. Lost-response variant (this step records current behaviour, F-02):
   - set a proxy breakpoint on the **response** of `/api/auth/refresh` after a 16-min wait;
   - when the request is held, drop the connection (or kill the app);
   - open the app again.

   Expected (with the current server): the server already rotated the token, so the app's old refresh token is a "reuse". The app shows Login, and audit has `TOKEN_REUSE_DETECTED`. Record the result. The target behaviour (session kept) needs a server grace period or the `REFRESH_RACE` code that the app already expects.

### AUTH-18 · P1 · M1-02 · [L] · iOS+Android
**Verify that** deactivation by the admin ends the app session and removes the phone's push token.

**Preconditions**
- S4 is signed in on D2 with push allowed. `GET /api/devices · MH + Bearer S4` → 1 device.

**Steps**
1. `PUT /api/admin/students/$S4_ID · Bearer A1 · {"isActive":false}`
   Expected: `200`, `data.isActive=false`.
2. Verify:
   - `q "SELECT count(*) FROM device_tokens WHERE \"userId\"='$S4_ID'"` → `0`;
   - `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S4_ID' AND \"revokedAt\" IS NULL"` → `0`.
3. D2 within ≤ 15 min (the access token may still work until then): pull to refresh.
   Expected: the Login screen.
4. Sign in as S4.
   Expected: «Аккаунт ещё не активен. Обратитесь в школу.»
5. Cleanup: `PUT … {"isActive":true}` → `200`.

### AUTH-19 · P1 · AC-01, M1-02 · [L] · iOS+Android
**Verify that** a password set by the admin ends every session and forces a new password at the next sign-in.

**Preconditions**
- S3 is signed in to the app after AUTH-02 (permanent password `Mobile2026a`).

**Steps**
1. `PUT /api/admin/students/$S3_ID · Bearer A1 · {"password":"Temp-QA-2026b"}`
   Expected: `200`.
2. Verify:
   - `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S3_ID' AND \"revokedAt\" IS NULL"` → `0`;
   - `mustChangePassword` → `t`.
3. App within ≤ 15 min → Login screen. Sign in with `Temp-QA-2026b`.
   Expected: «Задайте свой пароль».

### AUTH-20 · P1 · M3-01 · [L/P] · iOS (Face ID and Touch ID) + Android (fingerprint)
**Verify that** biometric unlock protects a saved session.

**Steps**
1. Profile → switch «Face ID / отпечаток» (`mBiometric`) on.
   Expected: the system biometric prompt appears; after success the switch is on.
2. Force-quit the app and reopen it.
   Expected: the screen «FutureUp заблокирован» (`mLockTitle`) with the S1 name; the system prompt appears automatically; after success the dashboard opens.
3. Background the app for 4 min, then return.
   Expected: no lock.
4. Background the app for 6 min, then return.
   Expected: the lock screen.
5. On the lock screen, cancel the system prompt and tap «Разблокировать».
   Expected: the prompt appears again (device passcode fallback allowed).
6. On a device without enrolled biometrics, turn the switch on.
   Expected: the alert «Face ID / отпечаток» / «На этом телефоне не настроена биометрия.»; the switch stays off.

### AUTH-21 · P2 · AC-11, F-19 · [L/P] · iOS+Android
**Verify that** «Войти с паролем» on the lock screen does not silently delete unsent drafts and quiz answers.

**Preconditions**
- Biometric lock is on (AUTH-20).
- A7 has an unsent draft `draft-lock-check`.

**Steps**
1. Lock screen → «Войти с паролем» (`mUsePassword`).
   Expected: a confirmation like on sign-out («Выйти на этом телефоне? Локальные черновики будут удалены.») is shown before anything is deleted. «Отмена» keeps the session and the draft.
2. Confirm, sign in, open A7.
   Expected: the draft is gone only after the confirmation.

Current code signs out immediately without confirmation (F-19).

### AUTH-22 · P1 · AC-01, M1-02 · [L] · API
**Verify that** with a temporary password only the session endpoints work and push registration waits until the password is changed.

**Preconditions**
- S3 has a temporary password (AUTH-02, precondition); curl session `$S3_AT`.

**Steps**
1. Call each endpoint with `MH + Bearer S3`:

   | Request | Expected |
   |---|---|
   | `GET /api/auth/me` | `200`, `data.mustChangePassword=true` |
   | `POST /api/devices` `{"token":"ExponentPushToken[qa-s3]","platform":"ios"}` | `403`, `code="PASSWORD_CHANGE_REQUIRED"` |
   | `GET /api/student/habit` | `403`, `code="PASSWORD_CHANGE_REQUIRED"` |
   | `POST /api/auth/logout` `{"refreshToken":"$S3_RT"}` | `200` |
2. Verify: `q "SELECT count(*) FROM device_tokens WHERE \"userId\"='$S3_ID'"` → `0`.
3. App: sign in S3, stay on «Задайте свой пароль» for 1 min, allow push in OS Settings beforehand (Android 13+ / iOS).
   Expected: no device is registered (`device_tokens` for S3 → `0`). After the password change and a relaunch, `GET /api/devices` returns 1 item.

---

## 2. DASH — dashboard

### DASH-01 · P0 · M3-02 · [L/P] · iOS+Android
**Verify that** the dashboard shows the student's active courses, overall progress, the next lesson and the next assignment.

**Preconditions**
- `GET /api/student/courses · MH + Bearer S1`: note for every item with `status="ACTIVE"` the `progress.percentage`, `openLessons`, `course._count.lessons`, `nextLesson`. For C1, `nextLesson` = NL (the first open, not completed lesson in group order, e.g. L1).
- `GET /api/assignments/student/my · MH + Bearer S1`: among items with `submission=null` or `submission.status` ∈ {NOT_SUBMITTED, RETURNED}, the one with the earliest `dueDate` is A4 if it is not submitted yet, otherwise A1. Call it NA.

**Steps**
1. Open the «Панель» tab.
   Expected:
   - card «Продолжить обучение» (`continueLearning`) with the C1 title in RU (`titleRu`), the line «Следующий урок: <NL titleRu>» and a progress bar at C1 `percentage`;
   - «Активные курсы» = number of ACTIVE enrollments;
   - «Общий прогресс» = rounded mean of their `percentage` + `%`;
   - section «Следующее задание» (`asgNext`) with the NA title, course title and «Срок: <date time>» (for A4 also the pill «Просрочено»);
   - section «Мои курсы» with one card per ACTIVE course: «<percentage>% · открыто <openLessons> из <_count.lessons>».
2. Tap «Продолжить обучение».
   Expected: the lesson screen of NL (title = NL `titleRu`).
3. Back → tap the «Следующее задание» card.
   Expected: the NA screen.
4. Back → «Смотреть все» next to «Мои курсы».
   Expected: the «Мои курсы» tab.

### DASH-02 · P1 · M3-02 · [L] · iOS+Android
**Verify that** a course with no open lessons says so and the button opens the course page.

**Preconditions**
- S6 (created by A1 with `"courseIds":["<C3>"]`, `"mustChangePassword":false`) is enrolled only in C3, where no lesson is open for the default group: `GET /api/student/courses · MH + Bearer S6` → C3 has `openLessons=0`, `nextLesson=null`.

**Steps**
1. Sign in as S6, open the dashboard.
   Expected: the «Продолжить обучение» card shows the C3 title and «🔒 Пока нет открытых уроков» (`noOpenLessonsYet`).
2. Tap «Продолжить обучение».
   Expected: the course page of C3 opens (not a lesson).

### DASH-03 · P1 · AC-03, M3-02 · [L/P] · iOS+Android
**Verify that** pull-to-refresh shows changes made on the website.

**Steps**
1. Dashboard: note the C1 percentage p.
2. Website as S1: complete an open, not completed lesson of C1 («Отметить выполненным»).
3. App: pull down on the dashboard.
   Expected: C1 percentage = `GET /api/student/courses` → C1 `progress.percentage` (> p), and the «Следующий урок» line moves to the next open lesson.

### DASH-04 · P2 · M3-02 · [L] · iOS
**Verify that** a student without enrollments sees an empty state.

**Steps**
1. Create a student via A1 without `courseIds` and with `"mustChangePassword":false` (or remove S6's enrollment), then sign in.
   Expected: the dashboard shows «Нет активных курсов» / «Вы ещё не записались ни на один курс»; there is no «Продолжить обучение» card; «Активные курсы» 0, «Общий прогресс» 0%.

---

## 3. CRS — courses and locked lessons

### CRS-01 · P0 · AC-02, M3-03 · [L/P] · iOS+Android
**Verify that** «Мои курсы» lists only the student's own enrollments and the filter works.

**Preconditions**
- [L] `q "SELECT \"courseId\", status FROM student_courses WHERE \"studentId\"='$S1_ID'"` → the set E (contains C1, not C2). ENV-P: compare with the website `/lms/student/courses`.

**Steps**
1. «Мои курсы» tab, filter «Все».
   Expected: exactly the courses of E (no C2). Each card shows the pill «Активный» / «Завершён», the next lesson or «🔒 Пока нет открытых уроков», and «прогресс <n>%».
2. API: `GET /api/student/courses · MH + Bearer S1`.
   Expected: `200`; the set of `data[].courseId` equals E.
3. Filter «Активный».
   Expected: only items with `status="ACTIVE"`.
4. Filter «Завершён».
   Expected: only items with `status="COMPLETED"` or `progress.percentage=100`; if none, «Курсы не найдены» (`noCoursesFound`).

Note: the plan says «Все / Активные / Завершённые», the app shows the status labels «Все / Активный / Завершён» (wording only).

### CRS-02 · P0 · AC-02, M3-04 · [L/P] · iOS+Android
**Verify that** a locked lesson is shown with a lock and cannot be opened from the course page.

**Preconditions**
- L3 is closed for QA-01: [L] `q "SELECT \"openedAt\" IS NULL FROM group_lessons WHERE \"groupId\"='demo-qa-group' AND \"lessonId\"='$L3'"` → `t`.

**Steps**
1. Open C1.
   Expected:
   - header with the course title, teacher name(s) and «Прогресс курса <p>%»;
   - «пройдено <done> из <open> открытых уроков»;
   - «Уроки и материалы · открыто <openLessons> из <total>».
   - The L3 row shows its number, title, the caption «Откроется преподавателем» (`lessonLockedShort`), a lock icon and reduced opacity.
2. Tap the L3 row.
   Expected: nothing happens (the row is disabled; VoiceOver announces it as dimmed/disabled).
3. Verify: `GET /api/student/courses/$C1 · MH + Bearer S1` → the `lessons[]` item for L3 is exactly `{id, titleAz, titleRu, titleEn, number, locked:true}`: no `descRu`, no `progress`, no `_count`.

### CRS-03 · P0 · AC-02 · [L/P] · API + iOS
**Verify that** a locked lesson is refused on direct API requests and via deep link, and no progress is stored.

**Steps**
1. `GET /api/student/courses/$C1/lessons/$L3 · MH + Bearer S1`
   Expected: `403 {"success":false,"locked":true,"message":"This lesson has not been opened by the teacher yet"}`; the body contains no `materials`, `titleRu` or `descRu`.
2. `POST /api/student/courses/$C1/lessons/$L3/progress · MH + Bearer S1 · {"status":"COMPLETED"}`
   Expected: the same `403` body.
3. Verify [L]: `q "SELECT count(*) FROM lesson_progress WHERE \"studentId\"='$S1_ID' AND \"lessonId\"='$L3'"` → `0`. Verify (API): `GET /api/gamification/my/xp` → `xpTotal` unchanged.
4. iOS: `xcrun simctl openurl booted "futureup://course/$C1/lesson/$L3"` or tap the link in Notes on a device.
   Expected: the screen «Этот урок ещё не открыт» (`lessonLockedTitle`) / «Преподаватель открывает уроки по мере прохождения группы. Загляните после занятия.» with a lock icon and **no** «Повторить» button.

### CRS-04 · P1 · AC-02 · [L/P] · API + iOS
**Verify that** a course the student is not enrolled in is refused everywhere.

**Steps**
1. `GET /api/student/courses/$C2 · MH + Bearer S1`
   Expected: `403 {"success":false,"message":"Not enrolled in this course"}`.
2. `GET /api/student/courses/$C2/lessons/$L_C2 · MH + Bearer S1` (any lesson of C2)
   Expected: `403` "Not enrolled in this course".
3. `GET /api/quizzes/student/courses/$C2` and `GET /api/assignments/student/courses/$C2` (both `MH + Bearer S1`)
   Expected: `403` "Not enrolled in this course".
4. Deep link `futureup://course/$C2`.
   Expected: «Не найдено или недоступно вам» (`mNotFound`) / «Попробуйте ещё раз чуть позже.» with «Повторить». No C2 title is shown anywhere.

### CRS-05 · P1 · AC-02 · [L] · API + iOS
**Verify that** an unpublished, unknown or foreign-course lesson returns 404.

**Steps**
1. Send each request with `MH + Bearer S1`:

   | Request | Expected |
   |---|---|
   | `GET /api/student/courses/$C1/lessons/$L4` (unpublished) | `404` "Lesson not found" |
   | `GET /api/student/courses/$C1/lessons/does-not-exist` | `404` "Lesson not found" |
   | `POST /api/student/courses/$C1/lessons/$L_C2/progress` `{"status":"COMPLETED"}` (lesson of C2 under C1) | `404` "Lesson not found" |
2. Verify: `q "SELECT count(*) FROM lesson_progress WHERE \"studentId\"='$S1_ID' AND \"lessonId\" IN ('$L4','$L_C2')"` → `0`.
3. Deep link `futureup://course/$C1/lesson/$L4`.
   Expected: «Не найдено или недоступно вам».

### CRS-06 · P1 · AC-02, M1-06 · [L/P] · iOS+Android
**Verify that** a lesson opened by the teacher becomes available after refresh and is locked again after closing.

**Steps**
1. `POST /api/teacher/courses/$C1/lesson-groups/demo-qa-group/open · Bearer T1 · {"lessonIds":["$L3"]}`
   Expected: `200`, `data.changed=["$L3"]`. (UI alternative: «Уроки группы» on the website.)
2. App: C1 → pull to refresh.
   Expected: L3 has no lock, shows its title and an empty circle icon; tapping it opens L3.
3. Verify: `GET /api/student/courses/$C1/lessons/$L3 · MH + Bearer S1` → `200`.
4. `POST /api/teacher/courses/$C1/lesson-groups/demo-qa-group/close · Bearer T1 · {"lessonIds":["$L3"]}` → `200`.
5. App: pull to refresh on C1.
   Expected: L3 is locked again. Verify: GET L3 → `403 locked`.

### CRS-07 · P1 · M3-04, R-14 · [L] · D-AND-1, D-iOS-1
**Verify that** a course with 81+ lessons scrolls smoothly on a budget phone.

**Preconditions**
- A course with ≥ 81 published lessons is visible to the student: `q "SELECT count(*) FROM lessons WHERE \"courseId\"='<id>' AND \"isPublished\""` ≥ 81. Use `test.student` / an `isTest` student so that all lessons are open, or open them for the group.

**Steps**
1. Open the course and fling to the end.
   Expected: the last lesson (number ≥ 81) is reached in ≤ 4 flings; after each fling stops, every visible row shows number and title (no blank rows for more than 0.5 s); no crash or ANR dialog.
2. Fling back to the top and open lesson 1.
   Expected: the lesson opens in ≤ 3 s on Wi-Fi.

### CRS-08 · P2 · M3-04 · [L] · iOS
**Verify that** the app shows lessons in the group's order with the same numbers as the website.

**Steps**
1. T1 changes the order of two open lessons for QA-01 on `/lms/teacher/courses/$C1/group-lessons`.
2. App: C1 → pull to refresh.
   Expected: the order and numbers of the rows equal the student's website page `/lms/student/courses/$C1` and `GET /api/student/courses/$C1` → `lessons[]` order.

---

## 4. LES — lesson and slides

### LES-01 · P0 · AC-03, M3-05 · [L/P] · iOS+Android
**Verify that** a lesson with a Google Slides presentation opens in the embedded viewer and the slides can be swiped.

**Preconditions**
- L1 has a material `https://docs.google.com/presentation/d/<id>/edit` (access «все, у кого есть ссылка»).
- Verify: `GET /api/student/courses/$C1/lessons/$L1 · MH + Bearer S1` → `200`, `data.materials[]` contains that URL.

**Steps**
1. Open L1.
   Expected:
   - header «Урок <number>»;
   - line «<course title> · Урок <current> из <total>»;
   - the lesson title and description;
   - the material tab chips if there are several materials;
   - a dark embedded viewer whose spinner disappears in ≤ 10 s on Wi-Fi and shows the first slide.
2. Swipe left / use the arrows in the viewer.
   Expected: slide 2 is shown, then back to slide 1; the screen does not scroll away.
3. Tap «Открыть в браузере» (`mOpenInBrowser`).
   Expected: the same presentation opens in the in-app browser (or the Google Slides app). Closing it returns to L1.
4. D-AND-1: repeat steps 1–2.
   Expected: no crash; slides change in ≤ 2 s.

### LES-02 · P1 · M3-05 · [L/P] · iOS+Android
**Verify that** Docs and Sheets templates open in the Google app or browser and «Сделать копию» opens the copy page.

**Preconditions**
- L1 has a material `https://docs.google.com/spreadsheets/d/<id>/edit`.

**Steps**
1. L1 → the tab of the spreadsheet material.
   Expected: a card with the kind label, the material title, a hint, and buttons «Открыть» (`materialOpen`) and «Сделать копию» (`materialMakeCopy`).
2. «Открыть».
   Expected: Google Sheets app (if installed) or the browser opens the file.
3. «Сделать копию».
   Expected: the Google "Make a copy" page (`…/copy`) of the same file opens.

### LES-03 · P0 · AC-03, M3-05 · [L/P] · iOS+Android
**Verify that** «Отметить выполненным» completes the lesson and the website shows the new progress.

**Preconditions**
- L2 is open for QA-01 and not completed by S1: `GET /api/student/courses/$C1/lessons/$L2` → `data.progress.status` ∈ {NOT_STARTED, IN_PROGRESS}.
- `GET /api/student/courses/$C1` → note `courseProgress.completed=k`, `open=n`.
- `GET /api/gamification/my/xp` → `xpTotal=X`.

**Steps**
1. Open L2.
   Expected: the green button «Отметить выполненным» (`markComplete`). Verify: `GET …/lessons/$L2` → `data.progress.status="IN_PROGRESS"`.
2. Tap «Отметить выполненным».
   Expected: the celebration modal (CEL-01). After «Продолжить», the button is replaced by the green «Завершён» (`statusCompleted`).
3. Verify:
   - `GET /api/student/courses/$C1` → `courseProgress.completed=k+1`, `percentage=round((k+1)/n*100)`;
   - L2 item `progress.status="COMPLETED"`;
   - `GET /api/gamification/my/xp` → `xpTotal=X+10`, `recentTransactions[0]` = `{amount:10, reason:"lesson_completed", sourceId:"$L2"}`.
4. Website as S1: `/lms/student/courses/$C1`.
   Expected: L2 is completed and the progress equals `percentage` from step 3.
5. App: back to C1.
   Expected: the L2 row shows a check icon and «Завершён»; the header percentage equals step 3.

### LES-04 · P1 · AC-03 · [L] · iOS+Android
**Verify that** opening a lesson marks it IN_PROGRESS exactly once.

**Preconditions**
- An open lesson L5 with no `lesson_progress` row for S1.

**Steps**
1. Open L5 and wait 3 s.
   Expected: the proxy shows one `POST /api/student/courses/$C1/lessons/$L5/progress` with body `{"status":"IN_PROGRESS"}` → `200`.
2. Verify: `q "SELECT status, \"startedAt\" IS NOT NULL FROM lesson_progress WHERE \"studentId\"='$S1_ID' AND \"lessonId\"='$L5'"` → `IN_PROGRESS|t`.
3. Go back and open L5 again.
   Expected: no new progress POST.
4. Website course page.
   Expected: L5 is «В процессе».

### LES-05 · P1 · M3-05 · [L] · iOS+Android
**Verify that** «Назад» / «Далее» move between open lessons only.

**Preconditions**
- In group order: L2 open, L3 closed, L5 open (L5 directly after L3).

**Steps**
1. Open L2 → «Далее».
   Expected: L5 opens, not L3. The header «Урок <current> из <total>» counts all published lessons of the group order (locked ones included).
2. On the first open lesson of the course.
   Expected: no «Назад» button.
3. On the last open lesson.
   Expected: no «Далее» button.
4. Verify: `GET …/lessons/$L2` → `data.navigation.next.id="$L5"`.

### LES-06 · P1 · M3-05 · [L] · iOS+Android
**Verify that** the lesson shows its assignment and quiz with the student's status and opens them.

**Preconditions**
- L1 has A1 (not submitted) and Q1 (no attempts).

**Steps**
1. Open L1 → block «Задание и квиз урока» (`mLessonTasks`).
   Expected:
   - row «Задание» with the A1 title, «Срок: <date>» and the pill «Не отправлено»;
   - row «Квиз» with the Q1 title, «3 вопросов» and the pill «Не пройден» (`mNotTaken`).
2. Tap A1.
   Expected: the A1 screen.
3. Back → tap Q1.
   Expected: the course quiz list with the Q1 card highlighted (red border) and placed first.
4. After QZ-01, reopen L1.
   Expected: the Q1 row shows «Лучший балл: 67%» and the pill «Сдан» (`statusPassed`).

### LES-07 · P2 · M3-05 · [L] · iOS
**Verify that** a broken Slides link falls back to an open button.

**Steps**
1. T1 adds a material to L1 with the URL of a deleted presentation; S1 opens L1 and selects it.
   Expected: after the WebView error, the embed is replaced by a card with the material title and «Открыть материал» (`openMaterial`); the app does not hang on the spinner.

### LES-08 · P2 · M3-05 · [L] · iOS+Android
**Verify that** Markdown in lesson descriptions renders lists, bold text and links.

**Steps**
1. T1 sets the L1 description to `**Цель**\n1.\nПервый пункт\n- второй\n[Документация](https://example.com)`.
2. Open L1.
   Expected:
   - «Цель» is bold;
   - «1. Первый пункт» is on one line (the lone "1." joins the next line);
   - «• второй» is a bullet;
   - «Документация» is underlined and opens example.com in the in-app browser.

### LES-09 · P1 · M4 rules, F-03 · [L] · API
**Verify that** completing the same lesson again does not award XP again.

**Preconditions**
- L2 is completed (LES-03); `GET /api/gamification/my/xp` → `xpTotal=Y`.

**Steps**
1. `POST /api/student/courses/$C1/lessons/$L2/progress · MH + Bearer S1 · {"status":"COMPLETED"}`
   Expected: `200`; `data.progress.status="COMPLETED"`; **no** `data.celebration`.
2. Verify:
   - `GET /api/gamification/my/xp` → `xpTotal=Y` (unchanged);
   - `q "SELECT count(*) FROM xp_transactions WHERE \"studentId\"='$S1_ID' AND reason='lesson_completed' AND \"sourceId\"='$L2'"` → `1`.

Current code awards +10 on every COMPLETED (F-03).

---

## 5. QZ — quizzes and exams

Fixture (TEST-PLAN §10.2):

- Q1 — lesson quiz of L1: 3 questions × 1 point (MULTIPLE_CHOICE, MULTIPLE_SELECT, TRUE_FALSE), `showResults=true`, `maxAttempts=2`, `passingScore=60`, no limit.
- Q2 — one OPEN_ENDED question, unlimited attempts.
- Q3 — lesson quiz of the locked L3.
- Q4 — published, 0 questions.
- Q5 — lesson quiz of L1: 3 MULTIPLE_CHOICE questions, `maxAttempts=0` (unlimited).
- Q6 — 4 questions, `questionsPerAttempt=2`, unlimited.
- E1 — exam, `timeLimit=2`, `maxAttempts=1`, opened for QA-01.
- E2 — exam, not opened.
- E3 — exam, 2 questions, `timeLimit=1`, unlimited, opened.

Attempt id: from the results URL, the proxy, or [L] `q "SELECT id FROM quiz_attempts WHERE \"studentId\"='$S1_ID' AND \"quizId\"='<quiz>' ORDER BY \"createdAt\" DESC LIMIT 1"`.

### QZ-01 · P0 · AC-04, M3-06 · [L/P] · iOS+Android
**Verify that** a lesson quiz can be completed in the app and its result and review match the website.

**Preconditions**
- `GET /api/quizzes/student/courses/$C1 · MH + Bearer S1` → the Q1 item has `attemptsUsed=0`, `canRetake=true`, `hasInProgress=false`, `locked=false`.
- `GET /api/gamification/my/xp` → `xpTotal=X`.

**Steps**
1. C1 → «Тесты» → Q1 card.
   Expected: the title and pills «3 вопросов», «0/2 попыток», «Проходной: 60%»; button «Начать тест» (`startQuiz`).
2. «Начать тест».
   Expected: an alert titled with Q1 and the text «3 вопросов · осталось попыток: 2», buttons «Отмена» / «Начать тест».
3. «Начать тест».
   Expected:
   - header «1 / 3»;
   - number bubbles 1–3;
   - «1 баллов» above the question («1 баллов · Выберите все подходящие» on the MULTIPLE_SELECT question);
   - footer «0/3 отвечено».

   Verify: the same GET → Q1 `hasInProgress=true`.
4. Q1: the correct option. «Далее» → Q2 (multiple select): only the first of the two correct options. «Далее» → Q3: the correct option.
   Expected: answered bubbles are green; footer «3/3 отвечено»; on question 3 the right button is «Отправить тест» (`submitQuiz`).
5. «Отправить тест».
   Expected: alert «Отправить тест» / «Отправить ответы? Изменить их потом будет нельзя.»
6. «Отправить тест».
   Expected: the results screen:
   - «66.7%», «2/3 баллов», the pill «Сдан», «Время: <m>m <s>s»;
   - «Обзор ответов» with 3 cards: #1 «1/1 б.» green; #2 «0/1 б.» red with «Ваш ответ:» (one option) and «Правильно:» (both options); #3 «1/1 б.»;
   - explanations with 💡.
7. Verify: `GET /api/quizzes/student/attempts/$ATT/results · MH + Bearer S1` → `200`, `data.status="GRADED"`, `data.score=66.7`, `data.totalPoints=2`, `data.maxPoints=3`, `data.passed=true`, 3 answers each with `question.correctAnswer`.
8. Verify XP and habit:
   - `GET /api/gamification/my/xp` → `xpTotal=X+20`, `recentTransactions[0].reason="quiz_completed"`;
   - `GET /api/student/habit` → `today.quizzesCompleted` +1.
9. Website as S1: `/lms/student/courses/$C1/quizzes`.
   Expected: Q1 shows best score 66.7%, attempts 1/2, passed; the attempt review shows the same chosen and correct options.
10. App: «К тестам».
    Expected: the Q1 card shows «1/2 попыток», the pill «Сдан», «Лучший балл · <date time>» with the button «66.7%» and the button «Пересдать».

### QZ-02 · P1 · M3-06 · [L/P] · iOS+Android
**Verify that** the app warns about unanswered questions and the number bubbles jump to a question.

**Steps**
1. Start Q5. Answer question 1, then tap bubble «3» and answer question 3.
   Expected: bubbles 1 and 3 are green, bubble 2 is not; footer «2/3 отвечено».
2. On question 3 tap «Отправить тест».
   Expected: alert «Есть вопросы без ответа» / «Нет ответа на вопросы: 2. Всё равно отправить?» with «Продолжить отвечать» and «Отправить тест».
3. «Продолжить отвечать».
   Expected: question 2 is shown (header «2 / 3»).
4. Leave question 2 unanswered, go to question 3 → «Отправить тест» → «Отправить тест».
   Expected: results with `maxPoints=3`; the unanswered question counts as 0 points (`GET …/results` → 2 answers, `maxPoints=3`).

### QZ-03 · P1 · M3-06 · [L/P] · iOS+Android
**Verify that** leaving an attempt asks for confirmation and reopening continues the same attempt with the saved answers.

**Steps**
1. Start Q5, answer question 1, tap Back (iOS) / the system back (Android).
   Expected: alert «Выйти из квиза?» / «Ответы сохранены. Можно продолжить позже.» with «Отмена» / «Выйти».
2. «Отмена».
   Expected: the quiz stays open on the same question.
3. Back → «Выйти».
   Expected: the quiz list; the Q5 card has the button «Продолжить тест» (`continueQuiz`) and the pill «В процессе».
4. «Продолжить тест».
   Expected: no alert; the same attempt opens; question 1 shows the saved answer.
5. Verify: `POST /api/quizzes/student/courses/$C1/$Q5/start · MH + Bearer S1 · {}` → `200` (not 201), `data.attempt.id` = the same id, `data.attempt.answers` has 1 item.

### QZ-04 · P0 · AC-05, M3-06 · [L/P] · iOS+Android
**Verify that** the exam timer follows the server start time and the attempt is submitted automatically when the time is over.

**Preconditions**
- E1 is opened for QA-01; S1 has 0 attempts: `GET /api/quizzes/student/courses/$C1` → E1 `attemptsUsed=0`, `locked=false`.

**Steps**
1. Phone settings: turn off automatic date & time and set the clock **10 minutes ahead**. Return to the app.
2. C1 → «Тесты» → E1.
   Expected: pills «Экзамен», «2 вопросов», «2 мин», «0/1 попыток».
3. «Начать тест» → alert «2 вопросов · 2 мин · осталось попыток: 1» → «Начать тест».
   Expected: the header timer (`testID=quiz-timer`) shows «2:00» or «1:59», not «0:00» (the app corrects the device clock by the server `Date` header), and counts down every second.
4. Answer question 1 only. Wait.
   Expected: from «1:00» the timer is red; at «0:00» the results screen opens without a confirmation dialog.
5. Verify: `GET /api/quizzes/student/attempts/$ATT/results · MH + Bearer S1` → `200`, `data.status="GRADED"`, `data.maxPoints=2`, `data.totalPoints` ∈ {0,1} (question 1 only), `data.timeSpentSec` between 118 and 125.
6. Restore automatic date & time.

### QZ-05 · P1 · AC-05, F-05 · [L/P] · API
**Verify that** the server refuses answers after the time limit, closes the attempt as TIMED_OUT and keeps earlier answers.

**Steps**
1. `POST /api/quizzes/student/courses/$C1/$E3/start · MH + Bearer S1 · {}`
   Expected:
   - `201`, `data.attempt.status="IN_PROGRESS"`, `data.timeLimit=1`;
   - every `data.questions[]` item has only `id, type, question, options, points, order` (no `correctAnswer`, no `explanation`).

   Save `ATT`, `QA=data.questions[0].id`, `QB=data.questions[1].id`.
2. Within 30 s: `POST /api/quizzes/student/attempts/$ATT/answer · MH + Bearer S1 · {"questionId":"$QA","answer":["<option id of QA>"]}`
   Expected: `200`.
3. At 65 s after `data.attempt.startedAt`: the same request for `$QB`.
   Expected: `400 {"success":false,"message":"Time limit exceeded"}`.
4. Verify: `GET /api/quizzes/student/attempts/$ATT/results` → `200`, `data.status="TIMED_OUT"`, `data.timeSpentSec=60`, `data.maxPoints=2`, `data.answers` contains only `$QA`. [L] `q "SELECT count(*) FROM quiz_answers WHERE \"attemptId\"='$ATT'"` → `1`.
5. `POST /api/quizzes/student/attempts/$ATT/complete · MH + Bearer S1`
   Expected: `404 {"success":false,"message":"Attempt not found or already completed"}`.
6. Late complete without answers: start E3 again → wait 65 s → `POST …/complete`.
   Expected (AC-05): `data.attempt.status="TIMED_OUT"`, `data.timeSpentSec=60`. Current code returns `GRADED` with `timeSpentSec≈65` (F-05).

### QZ-06 · P1 · AC-05 · [L/P] · iOS+Android
**Verify that** an attempt abandoned after its time ran out is closed as TIMED_OUT on the next start.

**Steps**
1. Start E3 in the app, answer question 1, Back.
   Expected: alert «Выйти из квиза?» / «Ответы сохранены, но таймер продолжает идти.» (`mLeaveQuizTimed`) → «Выйти».
2. Wait 70 s, open E3 again («Продолжить тест»).
   Expected: a **new** attempt starts with the timer at «1:00» / «0:59», and no answers are pre-selected.
3. Verify: the previous attempt → `GET …/results` → `data.status="TIMED_OUT"`, `data.completedAt` = `startedAt` + 60 s, 1 answer.

### QZ-07 · P0 · AC-05 · [L/P] · iOS+Android
**Verify that** the attempts limit is enforced by the server and shown in the app.

**Preconditions**
- E1 was used once (QZ-04): `GET /api/quizzes/student/courses/$C1` → E1 `attemptsUsed=1`, `canRetake=false`.

**Steps**
1. «Тесты» → E1 card.
   Expected: «1/1 попыток», «Лучший балл · <date>» with the score button, the text «Попыток не осталось» (`noAttemptsLeft`), no start button.
2. `POST /api/quizzes/student/courses/$C1/$E1/start · MH + Bearer S1 · {}`
   Expected: `400 {"success":false,"message":"Maximum attempts (1) reached"}`.
3. Verify: [L] `q "SELECT count(*) FROM quiz_attempts WHERE \"studentId\"='$S1_ID' AND \"quizId\"='$E1'"` → `1`; ENV-P: the list still shows `attemptsUsed=1`.
4. Deep link `futureup://course/$C1/quiz/$E1`.
   Expected: a screen with «Попыток не осталось» and «Назад».

### QZ-08 · P1 · AC-05 · [L/P] · API + iOS
**Verify that** an exam not opened by the teacher is locked in the app and refused by the API.

**Steps**
1. «Тесты» → E2.
   Expected: pill «Экзамен», a lock with «Откроется преподавателем» (`testLockedShort`), no start button.
2. `POST /api/quizzes/student/courses/$C1/$E2/start · MH + Bearer S1 · {}`
   Expected: `403 {"success":false,"locked":true,"message":"This test has not been opened by the teacher yet"}`.
3. Verify: `GET /api/quizzes/student/courses/$C1` → E2 `attemptsUsed=0`, `locked=true`.
4. Deep link `futureup://course/$C1/quiz/$E2`.
   Expected: the lock screen without «Повторить». It currently reuses the lesson texts «Этот урок ещё не открыт» — note as I18N-02 wording.
5. T1 opens E2: `POST /api/teacher/courses/$C1/lesson-groups/demo-qa-group/quizzes/$E2/open · Bearer T1` → `200`. App: pull to refresh.
   Expected: the E2 card shows «Начать тест». Close it again (`…/close`).

### QZ-09 · P1 · AC-02 · [L/P] · API
**Verify that** quizzes of a locked lesson are hidden and refused.

**Steps**
1. `GET /api/quizzes/student/courses/$C1 · MH + Bearer S1` and `GET /api/quizzes/student/my · MH + Bearer S1`
   Expected: neither list contains Q3.
2. `POST /api/quizzes/student/courses/$C1/$Q3/start · MH + Bearer S1 · {}`
   Expected: `403 {"success":false,"locked":true,"message":"This test has not been opened by the teacher yet"}`.
3. App: C1 → «Тесты».
   Expected: no Q3 card.

### QZ-10 · P0 · AC-11, M3-06 · [L/P] · iOS+Android
**Verify that** answers given offline are kept on the phone, sent when the connection returns, and the quiz cannot be submitted while answers are unsent.

**Steps**
1. Start Q5 online and answer question 1.
   Expected: no pending line.
2. Turn on airplane mode.
   Expected: the top banner «Нет сети — показаны сохранённые данные» (`mOfflineBanner`).
3. Answer questions 2 and 3.
   Expected: the yellow line «Не отправлено: 2 — отправим, когда появится сеть» (`mAnswersPending`); bubbles 2 and 3 are green.
4. «Отправить тест» → «Отправить тест».
   Expected: alert «Нет подключения к интернету» / «Ответы сохранены на телефоне и будут отправлены, когда появится связь. Затем завершите квиз.» (`mQuizSavedOffline`); the quiz stays open.
5. Force-quit the app (still offline). Reopen it, turn off airplane mode, go to C1 → «Тесты» → «Продолжить тест».
   Expected: the same attempt opens; questions 2 and 3 show the answers chosen offline; the pending line disappears within 5 s.
6. Verify: [L] `q "SELECT \"questionId\", answer FROM quiz_answers WHERE \"attemptId\"='$ATT' ORDER BY \"createdAt\""` → 3 rows with the chosen option ids. ENV-P: the proxy shows two `POST …/answer` → `200` after reconnecting.
7. «Отправить тест» → «Отправить тест».
   Expected: the results; `GET …/results` → `data.status="GRADED"`, 3 answers.

### QZ-11 · P1 · AC-05, AC-11, F-05 · [L/P] · iOS+Android
**Verify that** an answer given before the time limit while offline is not lost when it is delivered after the limit.

**Steps**
1. Start E3 online and answer question 1.
2. Airplane mode on. Answer question 2 at about «0:40».
   Expected: «Не отправлено: 1 — отправим, когда появится сеть».
3. Wait for «0:00».
   Expected: auto-submit fails offline → alert «Нет подключения к интернету» / «Ответы сохранены на телефоне…».
4. Airplane mode off, tap «Отправить тест».
   Expected (target): the results include question 2 (it was answered at 0:40). `GET …/results` → 2 answers.

Current behaviour: the server rejects the late delivery (`400 Time limit exceeded`), the app drops it silently, and the results show 1 answer (F-05). Record the actual answers count.

### QZ-12 · P1 · M3-06 · [L] · API
**Verify that** answer, complete and results refuse invalid input with the documented status and change nothing.

**Preconditions**
- A fresh Q5 attempt `ATT5` (in progress) and a Q6 attempt `ATT6` (2 of 4 questions drawn).

**Steps**
1. Send each request with `MH + Bearer S1`:

   | # | Request | Expected |
   |---|---|---|
   | a | `POST /api/quizzes/student/attempts/$ATT5/answer` `{"questionId":"<Q5 q1>"}` | `400` "questionId and answer are required" |
   | b | same, `{"answer":["x"]}` | `400` "questionId and answer are required" |
   | c | same, `{"questionId":"<a question of Q1>","answer":["x"]}` | `404` "Question not found" |
   | d | `POST …/attempts/$ATT6/answer` `{"questionId":"<a Q6 question not drawn>","answer":["x"]}` | `400` "Question is not part of this attempt" |
   | e | `POST /api/quizzes/student/attempts/does-not-exist/answer` `{"questionId":"x","answer":["x"]}` | `404` "Attempt not found or already completed" |
   | f | `GET /api/quizzes/student/attempts/$ATT5/results` (in progress) | `404` "Completed attempt not found" |
   | g | `POST /api/quizzes/student/attempts/$ATT5/complete`, twice | 1st `200`; 2nd `404` "Attempt not found or already completed" |
2. Verify: [L] `q "SELECT count(*) FROM quiz_answers WHERE \"attemptId\" IN ('$ATT5','$ATT6')"` equals the count before rows a–e.

### QZ-13 · P1 · M3-06, F-17 · [L] · API + iOS
**Verify that** start refuses not-enrolled, unpublished and empty quizzes with the documented status and a localized message in the app.

**Steps**
1. Send each request with `MH + Bearer S1 · {}`:

   | # | Request | Expected |
   |---|---|---|
   | a | `POST /api/quizzes/student/courses/$C2/<quiz of C2>/start` | `403` "Not enrolled in this course" |
   | b | `POST /api/quizzes/student/courses/$C1/<unpublished quiz of C1>/start` | `404` "Quiz not found or not published" |
   | c | `POST /api/quizzes/student/courses/$C1/$Q4/start` | `400` "Quiz has no questions" |
2. Verify: [L] none of a–c created an attempt (`quiz_attempts` count for S1 unchanged).
3. App: «Тесты» → Q4 (shows «0 вопросов») → «Начать тест» → «Начать тест».
   Expected: an info screen in the app language with «Назад». Current app shows the raw English server text «Quiz has no questions» (F-17).

### QZ-14 · P1 · M3-06, M1-05 · [L/P] · iOS+Android
**Verify that** an open-ended answer waits for the teacher, and the teacher's grade arrives as a push and updates the result.

**Steps**
1. Start Q2, type «Мой развёрнутый ответ» → «Отправить тест» → «Отправить тест».
   Expected:
   - the results show no percentage;
   - «Ожидается ручная проверка некоторых ответов» (`awaitingManualGrading`);
   - «Некоторые ответы требуют ручной проверки преподавателем…» (`manualGradingNote`);
   - the review card has the pill «Ожидает оценки».
2. Verify: `GET …/results` → `data.status="COMPLETED"`, `data.score=null`, `data.passed=null`.
3. T1 grades the answer on the website, or `PUT /api/quizzes/attempts/$ATT/answers/$ANS_ID/grade · Bearer T1 · {"pointsEarned":1,"isCorrect":true}` → `200`.
4. D1 (app in background).
   Expected: within 60 s the push «Тест проверен» / ««<Q2 title>»: 100%». Tapping it opens the C1 quiz list.
5. Open the Q2 attempt.
   Expected: «100%», pill per the passing score. Verify: `GET …/results` → `data.status="GRADED"`, `data.score=100`.

### QZ-15 · P1 · AC-04 · [L/P] · iOS+Android
**Verify that** the attempt history (best and last attempt) matches the website after a retake.

**Preconditions**
- Q1 attempt 1 = 66.7% (QZ-01).

**Steps**
1. Q1 → «Пересдать» → alert «… · осталось попыток: 1» → «Начать тест» → answer all three **wrong** → submit.
   Expected: results «0%», «0/3 баллов», pill «Не сдан».
2. «К тестам».
   Expected: the Q1 card shows «2/2 попыток», «Лучший балл · <date1>» «66.7%», «Последняя попытка · <date2>» «0%», «Попыток не осталось».
3. Tap «66.7%», then «0%».
   Expected: each opens the matching results screen.
4. Website `/lms/student/courses/$C1/quizzes`.
   Expected: two attempts with 66.7% and 0%, best 66.7%.
5. App «Оценки».
   Expected: Q1 appears once with 2/3 (66.7%) — the best attempt only (GRD-03).

### QZ-16 · P2 · M3-06 · [L] · iOS
**Verify that** with `showResults=false` the review shows no correct answers or explanations.

**Steps**
1. T1 sets Q5 «Показывать результаты» off (`showResults=false`). S1 completes Q5.
   Expected: the result shows the percentage but no «Правильно:» lines and no 💡 explanations.
2. Verify: `GET …/results` → no `answers[].question.correctAnswer`, no `explanation`.

### QZ-17 · P2 · M3-06 · [L] · iOS+Android
**Verify that** a random-subset attempt resumes with the same questions, and a double tap starts only one attempt.

**Steps**
1. Start Q6.
   Expected: «1 / 2»; the API shows `data.attempt.questionIds` with 2 ids.
2. Leave and continue.
   Expected: the same 2 questions in the same order; `questionIds` unchanged.
3. Complete the attempt. On the Q6 card tap «Пересдать», then tap «Начать тест» in the alert twice quickly.
   Expected: one quiz screen. Verify: [L] `q "SELECT count(*) FROM quiz_attempts WHERE \"studentId\"='$S1_ID' AND \"quizId\"='$Q6' AND status='IN_PROGRESS'"` → `1`.

---

## 6. ASG — assignments

### ASG-01 · P0 · AC-06, M3-07 · [L/P] · iOS+Android
**Verify that** an assignment is submitted with a link and the teacher sees it on the website.

**Preconditions**
- `GET /api/assignments/student/courses/$C1/$A1 · MH + Bearer S1` → `200`, `data.submission=null`, `data.isOverdue=false`.
- `GET /api/student/habit` → `today.assignmentsSubmitted=n`.

**Steps**
1. Open A1 (from L1 or Profile → «Мои задания»).
   Expected:
   - pill «Ожидание»; title; course; button «Урок <n>: <L1 title>»; «Срок: <date time>»; «Макс. балл: 100»; «от <teacher>»;
   - form «Отправить задание» with «Укажите ссылку на работу или текстовый ответ.»;
   - fields «Ссылка на работу» (hint about Google access) and «Текстовый ответ»;
   - «Файл» with «Галерея», «Камера», «Файлы» and «До 10 МБ: pdf, docx, xlsx, pptx, изображения, zip, txt»;
   - «Черновик автоматически сохраняется на телефоне.» and the button «Отправить».
2. «Ссылка на работу» = `https://github.com/futureup-qa/demo` → «Отправить».
   Expected:
   - green «Работа отправлена» (`asgSubmittedOk`), pill «Отправлено»;
   - card «Ваша работа» with «Отправлено: <date time>», «Ждёт проверки преподавателем» and the link;
   - button «Переотправить».
3. Verify: the same GET → `data.submission.status="SUBMITTED"`, `linkUrl="https://github.com/futureup-qa/demo"`, `fileUrl=null`, `text=null`; `GET /api/student/habit` → `today.assignmentsSubmitted=n+1`.
4. Website as T1: `/lms/teacher/courses/$C1/assignments?assignment=$A1`.
   Expected: S1's submission with this link and status Submitted. T1's bell has «New Submission» «<S1 name> submitted "<A1 title>"».

### ASG-02 · P0 · AC-06, M1-07, M3-07 · [L/P] · iOS+Android
**Verify that** a photo from the camera is uploaded with progress, submitted, and opens for the teacher.

**Steps**
1. A5 → «Камера».
   Expected: on first use, the system camera prompt (iOS text «FutureUp Academy needs the camera to photograph your work for assignments.») → Allow.
2. Take a photo of a page → «Use Photo».
   Expected: the line «<file name> · NN%» with a progress bar, then a file chip with the name and «Удалить»; «Отправить» is disabled while uploading.
3. Verify (proxy):
   - `POST /api/student/uploads` → `200`, `data.mimeType="image/jpeg"`, `data.size` ≤ 10485760;
   - `data.url` starts with `https://res.cloudinary.com/` and contains `/student-uploads/$S1_ID/`.
4. «Отправить».
   Expected: «Работа отправлена»; «Ваша работа» has «Просмотреть файл».
5. Verify: `GET /api/assignments/student/courses/$C1/$A5` → `submission.status="SUBMITTED"`, `submission.fileUrl` = `data.url` of step 3.
6. «Просмотреть файл».
   Expected: the photo opens in the in-app browser.
7. Website as T1: open A5 submissions.
   Expected: the file link of S1 opens the same photo.
8. Camera permission denied (Settings → FutureUp → Camera off) → «Камера».
   Expected: alert «Нужно разрешение» / «Разрешите доступ к камере в Настройках, чтобы сфотографировать работу.»

### ASG-03 · P0 · AC-06, M3-07, F-18 · [L/P] · iOS+Android
**Verify that** an image from the gallery is uploaded and submitted, including an iPhone HEIC photo.

**Preconditions**
- iOS: Settings → Camera → Formats → «Высокая эффективность»; take a photo with the system Camera, so the library asset is HEIC.
- Android: a JPEG photo in the gallery.

**Steps**
1. A6 → «Галерея».
   Expected: on first use, the photos prompt → allow (with iOS «limited access», pick the photo).
2. Pick the photo.
   Expected: the upload finishes and a file chip appears; **no** «Этот тип файла не поддерживается».
3. Verify (proxy): `POST /api/student/uploads` → `200`; `data.mimeType` is `image/jpeg` or `image/heic` and matches the file name extension in `data.name` (`.jpg`/`.jpeg` ↔ `image/jpeg`, `.heic` ↔ `image/heic`).
4. «Отправить».
   Expected: «Работа отправлена». Verify: `GET …/$A6` → `submission.fileUrl` = `data.url`.
5. Website as T1.
   Expected: the file opens. Record whether a HEIC file can be viewed in the teacher's browser.

If step 2 shows the 415 message, log a defect against F-18: the name comes from `fileName` (`.HEIC`) and the content is JPEG.

### ASG-04 · P0 · AC-06, M3-07 · [L/P] · iOS+Android
**Verify that** a Markdown text answer is submitted unchanged and rendered.

**Steps**
1. A2 → «Текстовый ответ», type:
   ```
   ## Ответ
   **Тест-кейс 1**: вход
   - шаг 1
   - шаг 2
   `code`
   ```
2. «Отправить».
   Expected: «Работа отправлена». «Ваша работа» renders the heading «Ответ», bold «Тест-кейс 1», two bullets and `code` in a monospace font.
3. Verify: `GET /api/assignments/student/courses/$C1/$A2` → `submission.text` equals the typed text including line breaks; `linkUrl=null`, `fileUrl=null`, `status="SUBMITTED"`.
4. Website as T1.
   Expected: the text is visible in the S1 submission of A2.

### ASG-05 · P1 · AC-06, M1-07 · [L/P] · iOS+Android
**Verify that** documents from «Файлы» (PDF, DOCX) are uploaded and replace the previous file on re-submission.

**Steps**
1. A6 (Submitted, ASG-03) → «Переотправить».
   Expected: the form opens prefilled with the previous file.
2. «Удалить» on the file chip → «Файлы» → pick `report.pdf` (≤ 10 MB) → «Отправить».
3. Verify:
   - upload `data.mimeType="application/pdf"`, `data.name="report.pdf"`, `data.url` ends with `.pdf` (raw files keep the extension after a 32-hex name);
   - `GET …/$A6` → `submission.fileUrl` = new URL, `submittedAt` later than before, `status="SUBMITTED"`.
4. Repeat with `notes.docx`.
   Expected: `data.mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"`.

### ASG-06 · P1 · M3-07 · [L/P] · API + iOS
**Verify that** an empty submission and invalid links are refused in the app and by the API with codes EMPTY / INVALID_URL.

**Steps**
1. App, A7 with all fields empty → «Отправить».
   Expected: «Укажите ссылку на работу или текстовый ответ.» (`provideAtLeastOne`); no request (proxy).
2. «Ссылка на работу» = `github.com/x`.
   Expected: the field error «Ссылка должна начинаться с http:// или https://» (`asgInvalidUrl`); «Отправить» shows the same error and sends nothing.
3. API `POST /api/assignments/student/courses/$C1/$A7/submit · MH + Bearer S1` with each body:

   | Body | Expected |
   |---|---|
   | `{}` | `400`, `code="EMPTY"` |
   | `{"text":"   "}` | `400`, `code="EMPTY"` |
   | `{"linkUrl":"ftp://files.example/x"}` | `400`, `code="INVALID_URL"`, "Links must start with http:// or https://" |
   | `{"fileUrl":"javascript:alert(1)"}` | `400`, `code="INVALID_URL"` |
4. Verify: `GET …/$A7` → `data.submission=null`.

### ASG-07 · P1 · AC-06, M1-06 · [L/P] · iOS+Android
**Verify that** a work returned for revision can be re-submitted and its status resets.

**Preconditions**
- A5 is SUBMITTED (ASG-02); push is allowed.

**Steps**
1. T1 returns A5 on the website with feedback «Добавьте второй скриншот», or `PUT /api/assignments/submissions/$SUB_A5/grade · Bearer T1 · {"status":"RETURNED","feedback":"Добавьте второй скриншот"}` → `200`, `data.status="RETURNED"`.
2. D1.
   Expected: the push «Задание вернули на доработку» / ««<A5 title>» — посмотрите комментарий преподавателя». Tapping it opens A5:
   - pill «Возвращено»;
   - a card «Преподаватель вернул работу на доработку — исправьте и отправьте снова.», «Отзыв преподавателя:» «Добавьте второй скриншот»;
   - the form «Переотправить» open and prefilled with the previous file.
3. «Галерея» → another photo → «Отправить».
   Expected: «Работа отправлена»; pill «Отправлено».
4. Verify: `GET …/$A5` → `submission.status="SUBMITTED"`, `grade=null`, `feedback=null`, `fileUrl` = new upload.
5. Website as T1.
   Expected: A5 status is Submitted again.

### ASG-08 · P1 · AC-06, M3-07 · [L/P] · API + iOS
**Verify that** a graded work cannot be re-submitted (409 ALREADY_GRADED) and the app explains why.

**Preconditions**
- A1 is SUBMITTED. In the app, A1 is open with the form shown via «Переотправить» (stale screen).

**Steps**
1. T1 grades A1 (85/100, «Хорошо»); in the P0 run this is NTF-03: `PUT /api/assignments/submissions/$SUB_A1/grade · Bearer T1 · {"grade":85,"feedback":"Хорошо"}` → `200`.
2. App (stale form): link = `https://github.com/futureup-qa/demo-v2` → «Отправить».
   Expected: the red box «Работа уже оценена. Чтобы изменить её, попросите преподавателя вернуть её на доработку.» (`asgAlreadyGraded`).
3. `POST /api/assignments/student/courses/$C1/$A1/submit · MH + Bearer S1 · {"linkUrl":"https://github.com/futureup-qa/demo-v2"}`
   Expected: `409 {"success":false,"code":"ALREADY_GRADED","message":"This assignment has already been graded"}`.
4. Verify: `GET …/$A1` → `submission.status="GRADED"`, `grade=85`, `linkUrl="https://github.com/futureup-qa/demo"`.
5. Pull to refresh on A1.
   Expected: pill «Оценено · 85/100»; card «Балл: 85/100», «Отзыв преподавателя:» «Хорошо»; no form and no «Переотправить».

### ASG-09 · P0 · AC-11, M3-07 · [L/P] · iOS+Android
**Verify that** an assignment draft survives no connection and an app restart, and is submitted later.

**Steps**
1. Open A7 online. Type the text `Офлайн-черновик` and the link `https://example.com/draft`.
   Expected: the hint «Черновик автоматически сохраняется на телефоне.»
2. Airplane mode on → «Отправить».
   Expected: «Нет связи. Ответ сохранён как черновик — отправьте, когда появится сеть.» (`mSubmitOffline`); the fields keep their text.
3. Force-quit the app, airplane mode off, reopen, open A7.
   Expected: the form is open with `Офлайн-черновик` and `https://example.com/draft`.
4. «Отправить».
   Expected: «Работа отправлена».
5. Verify: `GET …/$A7` → `submission.text="Офлайн-черновик"`, `linkUrl="https://example.com/draft"`.
6. Back, reopen A7.
   Expected: «Ваша работа» shows the submission; the form is closed (the draft was cleared).

### ASG-10 · P1 · AC-02 · [L/P] · API + iOS
**Verify that** an assignment of a locked lesson is hidden and refused.

**Steps**
1. `GET /api/assignments/student/courses/$C1` and `GET /api/assignments/student/my` (both `MH + Bearer S1`)
   Expected: no A3.
2. `GET /api/assignments/student/courses/$C1/$A3`
   Expected: `403 {"success":false,"locked":true,"message":"This lesson has not been opened by the teacher yet"}`.
3. `POST …/$A3/submit · {"text":"x"}`
   Expected: the same `403`.
4. Verify: [L] `q "SELECT count(*) FROM assignment_submissions WHERE \"assignmentId\"='$A3'"` → `0`.
5. App: C1 → «Задания» and Profile → «Мои задания».
   Expected: no A3 card.

### ASG-11 · P1 · AC-02 · [L/P] · API
**Verify that** submissions to a course the student is not enrolled in, or to an unknown assignment, are refused.

**Steps**
1. Send each request with `MH + Bearer S1`:

   | Request | Expected |
   |---|---|
   | `GET /api/assignments/student/courses/$C2` | `403` "Not enrolled in this course" |
   | `POST /api/assignments/student/courses/$C2/<assignment of C2>/submit` `{"text":"x"}` | `403` "Not enrolled in this course" |
   | `POST /api/assignments/student/courses/$C1/does-not-exist/submit` `{"text":"x"}` | `404` "Assignment not found or inactive" |
   | `GET /api/assignments/student/courses/$C1/does-not-exist` | `404` "Assignment not found" |
2. Verify: S2's view of the C2 assignment has no submission from S1: `GET … · Bearer S2` → `data.submission` unchanged.

### ASG-12 · P1 · M3-07 · [L/P] · iOS+Android
**Verify that** an overdue assignment is marked and a late submission is stored as LATE.

**Steps**
1. Open A4 (deadline yesterday).
   Expected: pill «Просрочено»; the date in red with «(Просрочено)»; in the form «(Просрочено — будет отмечено как опоздание)».
2. Submit text `late`.
   Expected: pill «Отправлено · Опоздание»; «Отправлено: <date> · сдано после срока».
3. Verify: `GET …/$A4` → `submission.status="LATE"`, `data.isOverdue=false`.

### ASG-13 · P2 · M3-07, F-23 · [L] · iOS
**Verify that** `futureup://assignment/:id` opens the assignment and an unknown id shows «Не найдено».

**Steps**
1. `xcrun simctl openurl booted "futureup://assignment/$A1"` (or a link in Notes on a device).
   Expected: the A1 screen (the course is resolved from `/api/assignments/student/my`).
2. `futureup://assignment/does-not-exist`.
   Expected: «Не найдено или недоступно вам». Current app: «Извините, произошла ошибка…» (F-23).

### ASG-14 · P2 · M3-07 · [L] · iOS
**Verify that** the filter chips count like the API status filters.

**Steps**
1. Profile → «Мои задания».
   Expected: chips «Всего · n», «Ожидание · a», «Отправлено · b», «Оценено · c», «Просрочено · d».
2. Compare with `GET /api/assignments/student/my?status=pending|submitted|graded|overdue` (`MH + Bearer S1`).
   Expected: a = pending count (NOT_SUBMITTED or RETURNED), b = submitted (SUBMITTED or LATE), c = graded, d = overdue, n = no filter.
3. Tap each chip.
   Expected: the list shows exactly these items; for an empty filter «Нет заданий с таким статусом».

### ASG-15 · P2 · M3-07 · [L] · iOS+Android
**Verify that** Google Docs/Sheets links in the assignment description appear as templates.

**Steps**
1. T1 puts `https://docs.google.com/spreadsheets/d/<id>/edit` into the A7 description. Open A7.
   Expected: the card «Шаблоны для задания» with «Нажмите «Сделать копию», заполните свою копию и сдайте ссылку на неё.», the kind label, «Открыть» and «Сделать копию».
2. Tap «Открыть», then «Сделать копию».
   Expected: they open the file and `/copy` respectively.

---

## 7. UPL — student file upload (`POST /api/student/uploads`)

Test files:

```sh
{ printf '%%PDF-1.4\n'; head -c $((10*1024*1024-9)) /dev/zero | tr '\0' ' '; } > max.pdf   # exactly 10 485 760 bytes
{ cat max.pdf; printf ' '; } > big.pdf                                                     # 10 MB + 1 byte
printf 'MZ' > virus.pdf; head -c 100 /dev/zero >> virus.pdf                                # Windows exe content
: > empty.pdf
```

Request:

```sh
curl -s -i -K mh.cfg -H "Authorization: Bearer $S1_AT" -F "file=@<path>;filename=<name>" "$API/api/student/uploads"
```

### UPL-01 · P1 · M1-07 · [L/P] · API
**Verify that** an uploaded PDF goes to the student's folder with an unguessable name and its URL submits an assignment.

**Steps**
1. Upload `sample.pdf` (any real PDF ≤ 10 MB).
   Expected: `200`, `data` = `{url, name:"sample.pdf", size:<bytes>, mimeType:"application/pdf"}`; `url` matches `https://res.cloudinary.com/<cloud>/raw/upload/…/futureup/student-uploads/$S1_ID/[0-9a-f]{32}\.pdf`.
2. `POST /api/assignments/student/courses/$C1/$A7/submit · MH + Bearer S1 · {"fileUrl":"<url>"}`
   Expected: `201`.
3. Verify: `GET …/$A7` → `submission.fileUrl="<url>"`.
4. Upload the same file again.
   Expected: a different `url` (a new random name, no overwrite).

### UPL-02 · P1 · M1-07 · [L/P] · API + iOS
**Verify that** files are limited to 10 MB.

**Steps**
1. Upload `max.pdf`.
   Expected: `200`, `data.size=10485760`.
2. Upload `big.pdf`.
   Expected: `413 {"success":false,"code":"FILE_TOO_LARGE","message":"File is larger than 10 MB"}`.
3. App: «Файлы» → pick a 12 MB PDF.
   Expected: «Файл больше 10 МБ» (`mFileTooLarge`) immediately (no upload request when the size is known). For a file whose size the picker does not report: the server's 413 is shown with the same text.

### UPL-03 · P1 · M1-07 · [L/P] · API + iOS
**Verify that** disallowed types and content that does not match the extension are refused with 415.

**Steps**
1. Upload each file:

   | Upload | Expected |
   |---|---|
   | `virus.pdf` (MZ content) | `415`, `code="FILE_TYPE_NOT_ALLOWED"` |
   | `run.exe` | `415` |
   | `page.html` (`<html><script>`) | `415` |
   | `a.svg` (`<svg/>`) | `415` |
   | `photo.png` with JPEG bytes | `415` |
   | `noext` with PDF bytes | `415` |
2. Verify: the 415 message lists the allowed extensions; nothing is stored (Cloudinary media library folder unchanged).
3. App: «Файлы» → pick a renamed `virus.pdf`.
   Expected: «Этот тип файла не поддерживается» (`mFileTypeNotAllowed`).

### UPL-04 · P1 · M1-07 · [L/P] · API
**Verify that** a request without a file, an empty file, no token and a non-student token are refused.

**Steps**
1. Send each request:

   | Request | Expected |
   |---|---|
   | JSON body `{"file":"x"}` with `MH + Bearer S1` | `400`, `code="NO_FILE"` |
   | multipart with the field `document` instead of `file` | `400`, `code="NO_FILE"` |
   | `empty.pdf` | `400`, `code="FILE_EMPTY"` |
   | `sample.pdf` without `Authorization` | `401` "Unauthorized" |
   | `sample.pdf` with `Bearer T1` | `403` "Student access required" |

### UPL-05 · P1 · M1-07 · [L/P] · API
**Verify that** every whitelisted type with matching content is accepted with the server-detected MIME type.

**Steps**
1. Upload one real file of each type:

   | File | `data.mimeType` |
   |---|---|
   | `.pdf` | `application/pdf` |
   | `.doc` | `application/msword` |
   | `.docx` | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
   | `.xls` | `application/vnd.ms-excel` |
   | `.xlsx` | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` |
   | `.ppt` | `application/vnd.ms-powerpoint` |
   | `.pptx` | `application/vnd.openxmlformats-officedocument.presentationml.presentation` |
   | `.png` | `image/png` |
   | `.jpg` / `.JPEG` | `image/jpeg` |
   | `.heic` | `image/heic` |
   | `.webp` | `image/webp` |
   | `.zip` | `application/zip` |
   | `.txt` (UTF-8, Azerbaijani letters) | `text/plain` |
   | `.md` | `text/markdown` |
   | `.csv` | `text/csv` |

   Expected: `200` for each. Images get a URL without an extension (`…/image/upload/…/<32 hex>`); other files keep the extension.

### UPL-06 · P2 · M1-07 · [L] · API + iOS
**Verify that** storage failures return 503 / 502 and the app offers a retry.

**Steps**
1. Restart the API without `CLOUDINARY_*`, upload `sample.pdf`.
   Expected: `503 {"success":false,"code":"UPLOAD_NOT_CONFIGURED","message":"File storage is not configured"}`.
2. Restart with a wrong `CLOUDINARY_API_SECRET`, upload `sample.pdf`.
   Expected: `502 {"success":false,"code":"UPLOAD_FAILED","message":"Upload failed, try again"}`.
3. App in both states: attach a file.
   Expected: «Не удалось загрузить файл. Попробуйте ещё раз.» (`mUploadFailed`); text and link drafts are kept.
4. Restore the variables.

---

## 8. GRD — grades

### GRD-01 · P1 · M3-08 · [L/P] · iOS+Android
**Verify that** the grades screen shows the same average and items as the API and the website.

**Steps**
1. `GET /api/student/grades · MH + Bearer S1` → note `average` and `data[]` (value, maxValue, type, course, title).
2. App «Оценки».
   Expected:
   - «Общий средний» = `round(average)`%;
   - «Всего оценок» = `data.length`;
   - one card per course with the mean of its items in %;
   - each row: the title, a pill with the type («Тест» / «Экзамен» / «Задание»), the date, «value/maxValue» and «%»;
   - teacher comments are shown under the row.
3. Website `/lms/student/grades`.
   Expected: the same average and items.

### GRD-02 · P2 · M3-08 · [L] · iOS
**Verify that** a student without grades sees an empty state.

**Steps**
1. Student without grades → «Оценки».
   Expected: «Общий средний» «0%» (the API returns `average:0` for an empty feed), «Всего оценок» 0, «Оценок пока нет» (`noGradesYet`).

### GRD-03 · P2 · M3-08 · [L/P] · iOS
**Verify that** only the best attempt per quiz is listed after a retake.

**Steps**
1. After QZ-15 (Q1: 66.7% and 0%) → «Оценки».
   Expected: one Q1 row with 2/3 (67%), not two rows.
2. Verify: `GET /api/student/grades` → exactly one item with `source="QUIZ"` for Q1.

---

## 9. NTF — notifications, push and deep links

Push needs a physical device and a build with `EAS_PROJECT_ID` (TEST-PLAN §3). Push texts are those of `utils/notify.ts` (`PUSH_TEXTS`) in the device's registered `locale`. The feed (bell) shows the stored English `Notification.title/message` (I18N-01).

### NTF-01 · P0 · M3-09, M1-04 · [L/P] · iOS + Android 13+ (+ Android 8–12 variant)
**Verify that** push permission is asked after the first completed lesson with an explanation first, and the device is registered.

**Preconditions**
- Fresh install on D1, signed in as S1.
- `GET /api/devices · MH + Bearer S1` (curl) → no token of D1.

**Steps**
1. Use the app for 1 min (dashboard, a course).
   Expected: no system notification prompt.
2. Complete a lesson (LES-03) → celebration → «Продолжить».
   Expected: alert «Не пропустите важное» (`mPushAskTitle`) / «Получайте уведомления, когда открывается урок, близится дедлайн или проверена работа.» with «Не сейчас» / «Разрешить».
3. «Разрешить» → the system prompt → Allow.
4. Verify:
   - `GET /api/devices · MH + Bearer S1` → an item `{token:"ExponentPushToken[…]", platform:"ios"|"android", appVersion:"1.0.0", locale:"ru"}` with `lastSeenAt` of the last minute;
   - [L] `q "SELECT \"userType\", platform, locale FROM device_tokens WHERE \"userId\"='$S1_ID'"` → `student|<platform>|ru`.
5. Complete another lesson.
   Expected: no explanation alert again.

Android 8–12 (D-AND-1): notifications need no runtime permission, so the token is registered right after sign-in (step 1 already shows the device in `GET /api/devices`) and step 2 shows no alert.

### NTF-02 · P1 · M3-09 · [L/P] · iOS
**Verify that** «Не сейчас» is respected and the device registers later when notifications are allowed in Settings.

**Steps**
1. Fresh install → complete a lesson → «Продолжить» → «Не сейчас».
   Expected: no system prompt. Verify: `GET /api/devices` → no D1 token.
2. Complete another lesson.
   Expected: no alert (asked once per sign-in).
3. iOS Settings → FutureUp Academy → Notifications → Allow. Force-quit and open the app.
   Expected: `GET /api/devices` → D1 token present.

### NTF-03 · P0 · AC-06, M1-06 · [L/P] · iOS+Android
**Verify that** a grade from the teacher arrives as a push and opens the graded assignment.

**Preconditions**
- A1 SUBMITTED by S1 (ASG-01); D1 registered (NTF-01); the app is in the background.

**Steps**
1. T1 grades A1 on the website: 85 / 100, feedback «Хорошо». API alternative: `PUT /api/assignments/submissions/$SUB_A1/grade · Bearer T1 · {"grade":85,"feedback":"Хорошо"}` → `200`, `data.status="GRADED"`.
2. D1, within 60 s.
   Expected: the push «Задание проверено» / ««<A1 title>»: 85/100».
3. Tap the push.
   Expected: the A1 screen with the pill «Оценено · 85/100», «Балл: 85/100», «Отзыв преподавателя:» «Хорошо».
4. Verify: `GET /api/notifications · MH + Bearer S1` → `data[0]`:
   - `type="ASSIGNMENT_GRADED"`, `title="Assignment Graded"`;
   - `message` ends with `: 85/100`;
   - `link="/lms/student/courses/$C1/assignments?assignment=$A1"`.

### NTF-04 · P0 · M1-06, M3-09 · [L/P*] · iOS+Android
**Verify that** a lesson opened by the teacher arrives as a push and opens that lesson from a cold start.

**Preconditions**
- L3 closed for QA-01; D1 registered; the app is force-quit.
- \*On ENV-P use a `beta.qa*` account (`test.student` gets no COURSE_UPDATE, F-20).

**Steps**
1. T1: «Уроки группы» → open L3 for QA-01, or `POST /api/teacher/courses/$C1/lesson-groups/demo-qa-group/open · Bearer T1 · {"lessonIds":["$L3"]}` → `200`, `data.changed=["$L3"]`.
2. D1, within 60 s.
   Expected: the push «Открыт новый урок» with the body = L3 `titleRu`.
3. Tap the push.
   Expected: the app starts directly on the L3 lesson screen (title = L3 `titleRu`), not on the dashboard.
4. Verify:
   - `GET /api/notifications · MH + Bearer S1` → `data[0].type="COURSE_UPDATE"`, `title="New Lesson Opened"`, `link="/lms/student/courses/$C1/lessons/$L3"`;
   - `GET …/lessons/$L3` → `200`.
5. Cleanup: close L3 (`…/close {"lessonIds":["$L3"]}`).

### NTF-05 · P1 · M3-09 · [L/P] · iOS+Android
**Verify that** the feed, the unread badge, «mark as read» and «read all» stay in sync with the server.

**Preconditions**
- S1 has ≥ 3 unread notifications.
- `GET /api/notifications/unread-count · MH + Bearer S1` → `data.count=u`.

**Steps**
1. Look at the tab bar.
   Expected: the «Уведомления» tab badge shows u («99+» if > 99).
2. Open the tab.
   Expected: newest first; unread items have a highlighted background, bold title and a red dot; each shows title, message and «<day month, hh:mm>»; the header link «Прочитать все (u)».
3. Tap an unread `ASSIGNMENT_GRADED` item.
   Expected: the assignment screen opens. Back: the item is no longer bold.
4. Verify: `GET /api/notifications/unread-count` → `u-1`; the item has `isRead=true`.
5. «Прочитать все (u-1)».
   Expected: all items lose the dot; the header link disappears; the badge disappears.
6. Verify: unread-count → `0`.
7. Scroll to the end of a feed with > 30 items.
   Expected: the next page loads (`?page=2&limit=30`), no duplicates.
8. After opening a notification **from a push** (NTF-03), check the feed item.
   Expected (P2): it is shown as read. Current app does not mark it.

### NTF-06 · P1 · M1-06, M3-09 · [L/P] · iOS+Android
**Verify that** each push type opens the matching screen (app in background and app killed).

**Steps**
1. Trigger each push, tap it once with the app in background and once with the app killed:

   | Trigger (T1 / A1 on the website) | Push (RU) | Opens |
   |---|---|---|
   | new assignment A8 in C1 (no lesson) | «Новое задание» / ««A8»» | A8 assignment screen |
   | return A5 for revision | «Задание вернули на доработку» | A5 |
   | publish a new quiz without lesson | «Новый тест» / ««title»» | C1 «Тесты» |
   | open 2 lessons at once (`{"upToLessonId":…}`) | «Открыт новый урок» / «Новых уроков: 2» | C1 course page |
   | badge earned (e.g. first XP badge) | «Новый значок! <icon>» / ««name»» | dashboard |
   | daily-goal reminder (HAB-09) | «Цель на сегодня…» | dashboard |
   | T1 sends a message on `/lms/teacher/messages` | «<sender>» / «<text>» | Notifications tab |
   | open-ended quiz graded (QZ-14) | «Тест проверен» | C1 «Тесты» |
2. Verify for each: `GET /api/notifications` → newest item `link` equals the documented link (API-CONTRACT.md:43-53), e.g. `NEW_MESSAGE` → `/lms/student/messages`.

### NTF-07 · P1 · M1-06 · [L] (ENV-P: `beta.qa*`) · iOS+Android
**Verify that** «Дедлайн завтра» is sent once per deadline to students who have not handed in.

**Preconditions**
- T1 creates A9 in C1 (no lesson) with the deadline = now + 3 h.
- S1 has not submitted A9; S5 submitted A9 (text); both have devices.

**Steps**
1. Restart the API (the job runs 30 s after start; otherwise ≤ 60 min).
   Expected: S1's phone gets the push «Дедлайн завтра» / ««A9» — до сдачи меньше 24 часов»; S5's phone gets nothing.
2. Verify:
   - `q "SELECT \"userId\" FROM notifications WHERE type='ASSIGNMENT_DUE' AND link LIKE '%assignment=$A9'"` → one row per active, real C1 student without a submission: contains `$S1_ID`, does not contain `$S5_ID`. Note the count N;
   - `q "SELECT \"dueNotifiedFor\" = \"dueDate\" FROM assignments WHERE id='$A9'"` → `t`.
3. Restart the API again.
   Expected: no second push; the count is still N.
4. T1 moves the deadline to now + 5 h, restart.
   Expected: S1 gets the push again (count 2N).
5. Tap the push.
   Expected: the A9 screen.

### NTF-08 · P1 · M1-05, F-08 · [L/P] · iOS+Android
**Verify that** push texts follow the app language registered for the device.

**Steps**
1. App language RU. Verify: `GET /api/devices` → D1 `locale="ru"`. T1 returns A5.
   Expected: «Задание вернули на доработку».
2. Profile → «Язык» → EN.
3. Verify: `GET /api/devices` → D1 `locale="en"`.
4. T1 returns A5 again.
   Expected (contract): «Assignment returned for revision» / «“A5” — see the teacher’s comment».
5. Current app (F-08): steps 3–4 still give `ru` until the app is force-quit and reopened; then `locale="en"`. Record the result.
6. AZ: `locale="az"` → «Tapşırıq yenidən işlənməyə qaytarıldı».

### NTF-09 · P1 · M1-04 · [L/P] · iOS+Android
**Verify that** a signed-out phone gets no push and the notification is still in the feed after the next sign-in.

**Steps**
1. S1 signs out on D1 (AUTH-14). T1 grades or returns an S1 work.
   Expected: no push on D1 within 2 min.
2. Sign in on D1, open «Уведомления».
   Expected: the notification is in the feed (unread).
3. After sign-in, verify: `GET /api/devices` → D1 registered again (on launch).

### NTF-10 · P1 · M1-04 · [L/P] · iOS+Android
**Verify that** when another student signs in on the same phone, the push token moves to that student.

**Steps**
1. On D1: S1 signs out, S2 signs in (push already allowed for the app).
2. Verify:
   - `GET /api/devices · MH + Bearer S1` → no D1 token;
   - `GET /api/devices · MH + Bearer S2` → the D1 token with `lastSeenAt` now.
3. T1 grades an S1 work.
   Expected: no push on D1. A grade for S2 arrives on D1.

### NTF-11 · P2 · M3-09, F-10 · [P] · iOS+Android · **Blocked until AASA / assetlinks are published**
**Verify that** universal links `https://futureup.az/lms/student/...` open the app.

**Preconditions**
- `curl -s https://futureup.az/.well-known/apple-app-site-association` → JSON with `applinks` for `az.futureup.app`.
- `curl -s https://futureup.az/.well-known/assetlinks.json` → the app package and SHA-256 fingerprint.

**Steps**
1. Tap `https://futureup.az/lms/student/courses/$C1/lessons/$L1` in Notes (iOS) or run `adb shell am start -a android.intent.action.VIEW -d "<url>"`.
   Expected: the app opens the L1 lesson.
2. `https://futureup.az/ru/lms/student/grades`.
   Expected: the «Оценки» tab.
3. `https://futureup.az/courses`.
   Expected: opens in the browser (not an LMS path).

### NTF-12 · P2 · M3-07, M3-09 · [L] · iOS+Android
**Verify that** `futureup://` links map to app screens and unknown or other-role paths fall back safely.

**Steps**
1. Open each link with `xcrun simctl openurl booted "<link>"` or `adb shell am start -a android.intent.action.VIEW -d "<link>"`:

   | Link | Opens |
   |---|---|
   | `futureup://course/$C1` | C1 course page |
   | `futureup://course/$C1/quizzes` | C1 «Тесты» |
   | `futureup://course/$C1/lesson/$L1` | L1 |
   | `futureup://assignment/$A1` | A1 |
   | `futureup://grades` | «Оценки» tab |
   | `futureup://habit` | «Серия и дневная цель» |
   | `futureup:///lms/student/achievements` | dashboard |
   | `futureup:///lms/teacher/courses` | dashboard (no teacher screen) |
   | `futureup://course/..%2F..%2Fadmin` | dashboard (the id does not match the route pattern); no crash |

### NTF-13 · P1 · M1-06, F-14 · [L] · API + iOS
**Verify that** publishing a quiz of a lesson that is closed for the student's group does not notify that student.

**Steps**
1. T1 creates Q8 linked to the closed L3 and publishes it (first publish).
   Expected (as for NEW_ASSIGNMENT): no push on D1. Verify: `q "SELECT count(*) FROM notifications WHERE \"userId\"='$S1_ID' AND type='NEW_QUIZ' AND message LIKE '%<Q8 title>%'"` → `0`.
2. Tap «Уведомления».
   Expected: no Q8 item.

Current code notifies every ACTIVE enrollment and leaks the title (F-14). Record.

### NTF-14 · P2 · M3-09 · [L/P] · iOS+Android
**Verify that** a push received while the app is open shows a banner and updates the badge.

**Steps**
1. App open on the dashboard; T1 grades a work.
   Expected: a banner at the top (no sound); the «Уведомления» badge increases within 60 s (polling `unread-count` every 60 s).
2. Tap the banner.
   Expected: the assignment screen.

### NTF-15 · P2 · M1-05 · [L] · iOS
**Verify that** a token reported by Expo as `DeviceNotRegistered` is removed.

**Steps**
1. D1 registered → uninstall the app (no sign-out). T1 grades an S1 work twice, 1 min apart.
2. Wait up to 15 min (receipt check).
3. Verify: `q "SELECT count(*) FROM device_tokens WHERE token='$D1_PUSH'"` → `0`.

### NTF-16 · P2 · R-07 · [P] · D-AND-1, D-AND-2
**Verify that** push arrives on Samsung and Xiaomi after hours in the background with default battery settings.

**Steps**
1. Use the app, leave it in the background for ≥ 12 h (overnight). T1 grades a work in the morning.
   Expected: the push arrives within 5 min.
2. If not, repeat with Xiaomi «Автозапуск» on and battery «Без ограничений» (or Samsung «Не оптимизировать»).
   Expected: the push arrives. Put the needed settings into the beta guide.

### DEV-01 · P1 · M1-04 · [L/P] · API
**Verify that** `POST /api/devices` validates input, upserts by token and `GET /api/devices` lists only the caller's devices.

**Steps**
1. Send each request as `POST /api/devices · MH + Bearer S1`:

   | # | Body | Expected |
   |---|---|---|
   | a | `{"token":"not-a-token","platform":"ios"}` | `400`, `code="INVALID_PUSH_TOKEN"` |
   | b | `{"platform":"ios"}` | `400`, `code="INVALID_PUSH_TOKEN"` |
   | c | `{"token":"ExponentPushToken[qa-1]","platform":"web"}` | `400`, `code="INVALID_PLATFORM"` |
   | d | `{"token":"ExponentPushToken[qa-1]","platform":"ios","appVersion":"v1"}` | `400`, `code="INVALID_APP_VERSION"` |
   | e | `{"token":"ExponentPushToken[qa-1]","platform":"ios","locale":"de"}` | `400`, `code="INVALID_LOCALE"` |
   | f | `{"token":"ExponentPushToken[qa-1]","platform":"ios","appVersion":"1.0.0","locale":"ru"}` | `200`, `data={token:"ExponentPushToken[qa-1]",platform:"ios",appVersion:"1.0.0",locale:"ru",lastSeenAt,createdAt}` |
   | g | `{"token":"ExponentPushToken[qa-1]","platform":"ios","appVersion":"1.1.0","locale":"en"}` | `200`, same `createdAt`, `appVersion:"1.1.0"`, `locale:"en"` |
2. Verify:
   - `GET /api/devices · MH + Bearer S1` → exactly one item with token `ExponentPushToken[qa-1]`, `appVersion:"1.1.0"`, `locale:"en"`;
   - [L] rows a–e stored nothing (`device_tokens` count unchanged).

### DEV-02 · P1 · M1-04 · [L/P] · API
**Verify that** the locale falls back to Accept-Language then `az`, and devices are refused without a student session.

**Steps**
1. `POST /api/devices` · `X-Client: mobile`, `Accept-Language: ru-RU,ru;q=0.9`, `Bearer S1` · `{"token":"ExpoPushToken[qa-2]","platform":"android"}`
   Expected: `200`, `data.locale="ru"`.
2. Same with `Accept-Language: de` and token `ExpoPushToken[qa-3]`.
   Expected: `data.locale="az"`.
3. Send each request:

   | Request | Expected |
   |---|---|
   | no `Authorization` | `401` "Unauthorized" |
   | `Bearer T1` | `403` "Student access required" |
   | `Bearer S3` (temporary password) | `403`, `code="PASSWORD_CHANGE_REQUIRED"` |
4. `DELETE /api/devices/ExpoPushToken%5Bqa-2%5D · MH + Bearer S1`
   Expected: `204`, empty body. Repeat → `204` again. Verify: `GET /api/devices` has no `qa-2`.

### DEV-03 · P2 · M1-04 · [L] · API
**Verify that** at most 10 devices are kept per student (the least recently seen is dropped).

**Steps**
1. Register `ExponentPushToken[d0]` … `ExponentPushToken[d10]` in that order (≤ 20 requests per minute).
2. Verify: `GET /api/devices` → 10 items, `d0` is absent, the first item is `d10`.

---

## 10. HAB — streak, daily goal, freezes, vacation, reminders

Today `D` = `TZ=<student timezone> date +%F` (default `Asia/Baku`). `D-1`, `D-2` are the previous days. SQL is ENV-L only.

### HAB-01 · P0 · AC-07, M1-09, M4-02 · [L/P] · iOS+Android
**Verify that** the daily goal ring and the streak update after a completed lesson (server data).

**Preconditions**
- `GET /api/student/habit · MH + Bearer S1` → note `streak=s`, `today.lessonsCompleted=0`, `today.goalMet=false`.
- [L] P0 reset (TEST-PLAN §10.3) gives `s=0`.

**Steps**
1. Profile → «Серия и дневная цель» (`mHabitTitle`) → «Дневная цель»: chips «5 мин», «10 мин», «20 мин», «1 урок». Tap «1 урок».
   Expected: the chip «1 урок» is highlighted.
   Verify: `GET /api/student/habit` → `dailyGoal={"type":"lessons","value":1}`.
2. Dashboard.
   Expected: the habit card shows ring «0%»; «Дневная цель: 0 из 1 урока»; «Позанимайтесь сегодня, чтобы начать серию» (s = 0) or «Выполните цель сегодня, чтобы сохранить серию» (s > 0).
3. Complete L2 (LES-03), close the celebration, return to the dashboard.
   Expected: the ring is full with a check; «Сегодня засчитано — отлично!» (`mStreakDone`); «Дневная цель: 1 из 1 урока»; the flame number s+1 with «день» (RU plural, CEL-03); today's dot (last of 7, framed) has a check.
4. Verify: `GET /api/student/habit` → `today.lessonsCompleted=1`, `today.goalMet=true`, `streak=s+1`, `bestStreak≥s+1`, `last7[6]={date:"D",goalMet:true,frozen:false}`.

### HAB-02 · P1 · AC-07, M1-09, F-06 · [L/P] · iOS+Android
**Verify that** study minutes come from the activity pings and dashboard time does not count.

**Preconditions**
- Goal «5 мин»; `GET /api/student/habit` → `today.minutes=m`, `today.goalMet=false`.

**Steps**
1. Stay on the dashboard for 3 min, touching the screen every 30 s.
2. Verify: `GET /api/student/habit` → `today.minutes=m`. The proxy shows pings with `"section":"dashboard"` and `data.credited.active` > 0.
3. Open L1 and stay 6 min, touching every 30 s.
   Expected: the proxy shows `POST /api/student/activity/ping` about every 60 s with `{"activeSeconds":~60,"passiveSeconds":0,"section":"lesson","courseId":"$C1","lessonId":"$L1"}` → `200`, `data.credited.active` ≤ 75.
4. Verify: `GET /api/student/habit` → `today.minutes ≥ m+5`, `today.goalMet=true`.
5. Stay 4 min on L1 without touching the screen.
   Expected: after 2 min without input the pings report `passiveSeconds` instead of `activeSeconds`; the minutes still grow (passive time counts).

Note F-06: time on Profile / Grades / Notifications is sent as section `other` (or the previous section) and also counts.

### HAB-03 · P1 · AC-07, M1-09 · [L/P] · iOS+Android
**Verify that** changing the time zone keeps the streak and counts no day twice.

**Preconditions**
- `GET /api/student/habit` → `timezone="Asia/Baku"`, `today.goalMet=false`; note `streak=s`, `bestStreak=b`, `last7`.

**Steps**
1. Phone: Date & Time → automatic off → time zone New York. Open Profile → «Серия и дневная цель».
   Expected: the card «Дни считаются по поясу Asia/Baku, а телефон в поясе America/New_York.» with «Использовать пояс телефона».
2. Tap «Использовать пояс телефона».
   Expected: the card disappears.
3. Verify: `GET /api/student/habit` →
   - `timezone="America/New_York"`;
   - `today.date` = `TZ=America/New_York date +%F`;
   - `streak=s`, `bestStreak=b`;
   - `last7` = 7 consecutive distinct dates ending with the New York `today.date`.
4. Study until today's goal is met.
   Expected: `GET` → `today.goalMet=true`, `streak=s+1` (today counted once).
5. Set the phone back to Baku → «Использовать пояс телефона».
   Expected: `timezone="Asia/Baku"`; `streak` is not lower than after step 4.

The app does not switch the time zone by itself (TEST-PLAN §13, question 2).

### HAB-04 · P1 · AC-07, M1-09 · [L] · iOS
**Verify that** study before and after local midnight is counted on two different days.

**Preconditions**
- Pick a zone Z where it is now 23:48–23:52:
  ```sh
  for z in Pacific/Kiritimati Pacific/Tongatapu Pacific/Auckland Asia/Kamchatka Asia/Tokyo Asia/Dubai Europe/Moscow Europe/London America/New_York America/Los_Angeles Pacific/Honolulu; do echo "$z $(TZ=$z date +%H:%M)"; done
  ```
- `PUT /api/student/habit · MH + Bearer S1 · {"timezone":"<Z>","dailyGoal":{"type":"minutes","value":5}}` → `200`, `data.timezone="<Z>"`, `data.dailyGoal.value=5`. Note `streak=s` (today not met).

**Steps**
1. Study on a lesson screen from about 23:50 to 23:59 (Z time), touching every 30 s.
2. At 23:59, verify: `GET /api/student/habit` → `today.date=D`, `today.minutes≥5`, `today.goalMet=true`, `streak=s+1`.
3. Keep studying 00:00–00:07, then verify: `GET` →
   - `today.date=D+1`;
   - `today.minutes` ≤ 7 (only minutes after midnight);
   - `today.goalMet=true`, `streak=s+2`;
   - `last7[5]={date:"D",goalMet:true,…}`.
4. Verify: `q "SELECT date, seconds, \"goalMet\" FROM study_days WHERE \"studentId\"='$S1_ID' ORDER BY date DESC LIMIT 2"` → rows `D+1` and `D`, each `seconds ≥ 300` and `goalMet=t`.
5. Cleanup: `PUT … {"timezone":"Asia/Baku"}`.

### HAB-05 · P1 · AC-07, M1-09 · [L] · API + iOS
**Verify that** a freeze covers one missed day and is used up, and a miss without a freeze resets the streak.

**Preconditions (SQL)**
```sql
-- S1: streak 3 up to D-2, 1 freeze, D-1 missed
UPDATE student_habits SET streak=3, "bestStreak"=3, freezes=1, "vacationUntil"=NULL,
  "freezeXpBase"=(SELECT "xpTotal" FROM students WHERE id='<S1>'), "settledThrough"=DATE '<D-2>'
  WHERE "studentId"='<S1>';
DELETE FROM study_days WHERE "studentId"='<S1>' AND date >= DATE '<D-1>';
INSERT INTO study_days (id,"studentId",date,seconds,"goalMet","updatedAt")
  VALUES ('qa-hab05','<S1>',DATE '<D-2>',600,true,now())
  ON CONFLICT ("studentId",date) DO UPDATE SET "goalMet"=true, frozen=false;
```

**Steps**
1. `GET /api/student/habit · MH + Bearer S1`
   Expected:
   - `streak=3`, `bestStreak=3`, `freezes=0`;
   - `last7[5]={date:"<D-1>",goalMet:false,frozen:true}`, `last7[4]={date:"<D-2>",goalMet:true,frozen:false}`.
2. Verify:
   - `q "SELECT frozen FROM study_days WHERE \"studentId\"='$S1_ID' AND date=DATE '<D-1>'"` → `t`;
   - `q "SELECT \"settledThrough\" FROM student_habits WHERE \"studentId\"='$S1_ID'"` → `<D-1>`.
3. App: Profile → «Серия и дневная цель».
   Expected: the flame «3» with «дня»; «Выполните цель сегодня, чтобы сохранить серию»; «Заморозки» «❄️ 0». The D-1 dot should be marked as frozen. Current app shows it as an empty "missed" dot (F-07).
4. Second miss without a freeze:
   ```sql
   UPDATE student_habits SET streak=3, freezes=0, "settledThrough"=DATE '<D-2>' WHERE "studentId"='<S1>';
   DELETE FROM study_days WHERE "studentId"='<S1>' AND date >= DATE '<D-1>';
   ```
   `GET /api/student/habit` → `streak=0`, `bestStreak=3`, `last7[5]={date:"<D-1>",goalMet:false,frozen:false}`.
5. App: pull to refresh.
   Expected: «0» and «Позанимайтесь сегодня, чтобы начать серию»; «Лучшая серия» 3.

### HAB-06 · P1 · AC-07, M1-09 · [L] · API
**Verify that** freezes are earned at +1 per 200 XP after the habit start, at most 2, and XP above the cap is not banked.

**Preconditions (SQL)**
```sql
UPDATE student_habits SET freezes=0, "freezeXpBase"=(SELECT "xpTotal" FROM students WHERE id='<S1>') WHERE "studentId"='<S1>';
```
Note `B` = `q "SELECT \"freezeXpBase\" FROM student_habits WHERE \"studentId\"='$S1_ID'"`.

**Steps**
1. `UPDATE students SET "xpTotal"="xpTotal"+250 WHERE id='<S1>'`; `GET /api/student/habit`
   Expected: `freezes=1`. Verify: `freezeXpBase=B+200`.
2. `+450` XP; `GET`
   Expected: `freezes=2`. Verify: `freezeXpBase=B+600`.
3. `+200` XP; `GET`
   Expected: `freezes=2` (cap). Verify: `freezeXpBase=B+800` (the 200 XP were not banked).
4. App: «Серия и дневная цель».
   Expected: «Заморозки» «❄️ 2» and «Заморозка спасает серию в пропущенный день. +1 за каждые 200 XP, максимум 2.»; the dashboard card shows «❄️ заморозок: 2».

### HAB-07 · P1 · AC-07, M4-01 · [L/P] · iOS+Android (+SQL on L)
**Verify that** vacation mode pauses the streak: misses neither reset it nor use freezes, and reminders stop.

**Steps**
1. «Серия и дневная цель» → switch «Режим «Каникулы»» on.
   Expected: the subtitle «До <D+7 in ru-RU>» (`mVacationUntil`); dashboard card: snow icon and «Каникулы: серия заморожена».
2. Verify: `GET /api/student/habit` → `vacationUntil="<D+7>"`.
3. [L] Missed days inside the vacation:
   ```sql
   UPDATE student_habits SET streak=2, "bestStreak"=2, freezes=1, "vacationUntil"=DATE '<D-1>', "settledThrough"=DATE '<D-3>' WHERE "studentId"='<S1>';
   DELETE FROM study_days WHERE "studentId"='<S1>' AND date >= DATE '<D-2>';
   ```
   `GET` → `streak=2`, `freezes=1`, `last7[4]` and `last7[5]` have `goalMet:false,frozen:false`.
4. Switch the vacation off.
   Expected: `GET` → `vacationUntil=null`; the card returns to the normal state.

### HAB-08 · P1 · M1-09 · [L/P] · API
**Verify that** `PUT /api/student/habit` refuses invalid values with the documented codes, leaves the state unchanged, and accepts the boundaries.

**Preconditions**
- `GET /api/student/habit` → note the full object H0.

**Steps**
1. `PUT /api/student/habit · MH + Bearer S1` with each body:

   | # | Body | Expected |
   |---|---|---|
   | a | `[]` | `400`, `code="INVALID_BODY"` |
   | b | `{"dailyGoal":{"type":"minutes","value":15}}` | `400`, `code="INVALID_DAILY_GOAL"` |
   | c | `{"dailyGoal":{"type":"lessons","value":2}}` | `400`, `code="INVALID_DAILY_GOAL"` |
   | d | `{"dailyGoal":null}` | `400`, `code="INVALID_DAILY_GOAL"` |
   | e | `{"timezone":"Mars/Olympus"}` | `400`, `code="INVALID_TIMEZONE"` |
   | f | `{"remindersEnabled":"yes"}` | `400`, `code="INVALID_REMINDERS_ENABLED"` |
   | g | `{"preferredHour":24}` | `400`, `code="INVALID_PREFERRED_HOUR"` |
   | h | `{"preferredHour":7.5}` | `400`, `code="INVALID_PREFERRED_HOUR"` |
   | i | `{"vacationUntil":"<D-1>"}` | `400`, `code="INVALID_VACATION_UNTIL"` |
   | j | `{"vacationUntil":"<D+61>"}` | `400`, `code="INVALID_VACATION_UNTIL"` |
   | k | `{"vacationUntil":"2026-02-30"}` | `400`, `code="INVALID_VACATION_UNTIL"` |
   | l | `{"timezone":"Nowhere/City","preferredHour":9}` | `400`, `code="INVALID_TIMEZONE"` (nothing applied) |
2. Verify: `GET /api/student/habit` → equals H0 (`timezone`, `preferredHour`, `dailyGoal`, `vacationUntil` unchanged).
3. Boundaries, each → `200`, and `GET` shows the value:
   - `{"vacationUntil":"<D>"}`;
   - `{"vacationUntil":"<D+60>"}`;
   - `{"vacationUntil":null}`;
   - `{"preferredHour":0}`, `{"preferredHour":23}`, `{"preferredHour":null}`.
4. `GET /api/student/habit` without `Authorization` → `401`; with `Bearer T1` → `403` "Student access required".

### HAB-09 · P1 · AC-07, M1-10 · [L] (ENV-P: `beta.qa*`) · iOS+Android
**Verify that** the daily-goal reminder arrives at the chosen hour, once per local day, only while the goal is not met.

**Preconditions**
- S1 device registered; `remindersEnabled=true`; `vacationUntil=null`; today's goal not met (`GET` → `today.goalMet=false`).
- `q "UPDATE student_habits SET \"lastReminderDate\"=NULL WHERE \"studentId\"='$S1_ID'"`.
- The current Baku hour H has ≥ 20 min left; otherwise use the next hour.

**Steps**
1. «Серия и дневная цель» → reminders on → set the hour to H with «−» / «+».
   Expected: «H:00»; the subtitle «Около H:00».
   Verify: `GET` → `preferredHour=H`, `reminderHour=H`.
2. Restart the API (tick after 30 s) or wait ≤ 15 min.
   Expected: one push. With `streak > 0`: «Цель на сегодня ещё не выполнена» / «Пара минут — и серия сохранится 🔥 <streak>». With `streak = 0`: «Цель на сегодня» / «Пара минут учёбы — и серия начнётся 🔥».
3. Tap the push.
   Expected: the dashboard.
4. Verify:
   - `q "SELECT \"lastReminderDate\" FROM student_habits WHERE \"studentId\"='$S1_ID'"` → `D`;
   - `q "SELECT title, link FROM notifications WHERE \"userId\"='$S1_ID' AND type='SYSTEM' AND \"createdAt\"::date=current_date"` → one row `Daily goal reminder|/lms/student`.
5. Wait 30 min (2 more ticks) or restart the API twice.
   Expected: no second push; the SQL count stays `1`.

### HAB-10 · P1 · AC-07, M1-10 · [L] · API
**Verify that** no reminder is sent when the goal is met, reminders are off, vacation is on, or no device is registered.

**Steps**
1. For each state, set up the HAB-09 preconditions (hour H, `lastReminderDate=NULL`) and change one thing:

   | State | Setup |
   |---|---|
   | goal met | complete today's goal first |
   | reminders off | Profile → «Напоминания об учёбе» off; `GET` → `remindersEnabled=false` |
   | vacation | «Режим «Каникулы»» on |
   | no device | `DELETE /api/devices/<token>` |
2. After a matching tick, verify for each: `q "SELECT count(*) FROM notifications WHERE \"userId\"='$S1_ID' AND type='SYSTEM' AND \"createdAt\">now()-interval '20 minutes'"` → `0`, and no push.

### HAB-11 · P1 · M1-10, F-07 · [L] · iOS
**Verify that** without a preferred hour the app shows the hour the reminder will really be sent.

**Preconditions**
- `PUT /api/student/habit · {"preferredHour":null}`.
- S1's study days started around 08:10 Baku: `q "UPDATE study_days SET \"firstActivityAt\"=(date + time '04:10') WHERE \"studentId\"='$S1_ID'"` (04:10 UTC = 08:10 Baku; at least one row must exist).
- Check: `GET` → `reminderHour=8`.

**Steps**
1. «Серия и дневная цель».
   Expected: the reminder row and the hour control show «08:00» (`reminderHour`). Current app shows «19:00» (F-07).
2. Tap «+».
   Expected: `PUT {"preferredHour":9}` (from the real hour). Current app sends 20.

### HAB-12 · P2 · M1-09 · [L/P] · iOS
**Verify that** lowering the goal after studying counts today at once, and studying on the website and the app at the same time is not counted twice.

**Steps**
1. Goal 10 min; study 6 min (`today.minutes=6`, `goalMet=false`) → set «5 мин».
   Expected: `GET` → `today.goalMet=true`, `streak` +1; the ring is full.
2. Keep the website lesson page and the app lesson screen open for 10 min at the same time, both active.
   Expected: `today.minutes` increases by ≤ 11 (the server credits at most the wall-clock time between pings).

### HAB-13 · P1 · AC-07, R-09, F-16 · [L] · API
**Verify that** a class of more than 20 students behind one IP gets every activity ping credited.

**Preconditions**
- 21 students with tokens `TOK[1..21]` (A1 creates them in a loop, `mustChangePassword:false`).

**Steps**
1. From one IP within 60 s:
   ```sh
   for i in $(seq 1 21); do curl -s -o /dev/null -w "%{http_code}\n" -K mh.cfg -H "Authorization: Bearer ${TOK[$i]}" \
     -H 'Content-Type: application/json' -X POST "$API/api/student/activity/ping" \
     --data '{"activeSeconds":60,"passiveSeconds":0,"section":"lesson"}'; done
   ```
   Expected: 21× `200`.
2. Verify: each student's `GET /api/student/habit` → `today.minutes=1`.

Current code limits pings to 20 per minute per IP: the 21st returns `429` and that student's minute is lost (F-16). On prod, also check whether nginx hides client IPs: `SELECT ip, count(*) FROM audit_logs WHERE "createdAt">now()-interval '1 day' GROUP BY 1 ORDER BY 2 DESC LIMIT 5;` — if one IP (127.0.0.1) dominates, the per-IP limits are effectively global.

---

## 11. CEL — celebration after a lesson

### CEL-01 · P0 · M4-03, M1-09 · [L/P] · iOS+Android
**Verify that** the first completion of a lesson shows the celebration with the server's numbers.

**Preconditions**
- L2 not completed; `GET /api/gamification/my/xp` → `xpTotal=X`; `GET /api/student/habit` → `streak=s`, goal «1 урок» (HAB-01).

**Steps**
1. L2 → «Отметить выполненным».
   Expected: a modal with confetti and a trophy:
   - «Урок <L2 number> пройден!» (`mLessonDone`);
   - «+10» «XP»;
   - flame «s+1» with the plural «день» / «дня» / «дней»;
   - «Дневная цель выполнена 🎯» (`mGoalReached`);
   - «Отлично — продолжайте серию.» and «Продолжить».
2. Verify (proxy): the progress response `data.celebration` =
   `{"xpAwarded":10,"totalXp":X+10,"streak":s+1,"goalMet":true,"lessonNumber":"<number as string>"}`, and `data.coursePercentage` = the new percentage.
3. «Продолжить».
   Expected: the modal closes; on the first lesson this triggers the push explanation (NTF-01).

### CEL-02 · P1 · M4-03, F-03 · [L/P] · API + iOS
**Verify that** a repeated completion shows no XP celebration and awards no XP.

**Steps**
1. Complete L1 on the website as S1 while the app shows L1 with «Отметить выполненным» (stale). In the app tap «Отметить выполненным».
   Expected: the modal shows only «Урок <n> пройден!», «Отлично — продолжайте серию.» and «Продолжить» (no XP, no flame).
2. Verify: the response has no `data.celebration`.
3. Verify: `GET /api/gamification/my/xp` → `xpTotal` unchanged by step 1 (expected; current code adds +10, F-03).

### CEL-03 · P2 · M4-03 · [L] · iOS
**Verify that** the streak word uses the right plural in RU, EN and AZ.

**Steps**
1. Set `student_habits.streak` before completing a lesson so that the celebration shows N = 1, 2, 5, 11, 21, 22.
   Expected:
   - RU: 1 «день», 2 «дня», 5 «дней», 11 «дней», 21 «день», 22 «дня»;
   - EN: 1 «day», others «days»;
   - AZ: always «gün».
2. The dashboard card shows the same words.

---

## 12. WGT — home-screen widget

**Blocked:** the current build has no native widget target (`apps/mobile/src/lib/widgetBridge.ts:3`, F-09). The app only stores a snapshot (`kv` key `widget.snapshot`). Run these cases when the widget ships; until then AC-08 is open.

### WGT-01 · P1 · AC-08, M4-04 · [L/P] · iOS (WidgetKit) + Android (App Widget)
**Verify that** the widget shows the streak and the goal ring and opens the next lesson.

**Steps**
1. Add the FutureUp widget to the home screen.
   Expected:
   - the flame number = `GET /api/student/habit` → `streak`;
   - the ring = goal progress («<done> из <target> мин» / «урока»);
   - «Следующий урок» = the dashboard's next lesson title.
2. Tap «Следующий урок».
   Expected: the app opens `futureup://course/<courseId>/lesson/<nextLessonId>` — that lesson's screen.

### WGT-02 · P2 · M4-04 · [L/P] · iOS+Android
**Verify that** the widget updates after studying in the app and in the background.

**Steps**
1. Complete a lesson in the app, go to the home screen.
   Expected: within 1 min the widget shows the new streak and a full ring.
2. Study on the website only, wait for the background refresh (≤ 1 h by OS policy).
   Expected: the widget shows the new numbers.

### WGT-03 · P2 · M4-04, M2-03 · [L/P] · iOS+Android
**Verify that** the widget shows no personal data after sign-out.

**Steps**
1. Sign out.
   Expected: the widget shows the neutral state (no name, streak 0 / sign-in prompt). `widget.snapshot` is removed from the local store (it is in the logout wipe list).

---

## 13. PRF — profile, language, theme, account deletion

### PRF-01 · P1 · M3-10 · [L/P] · iOS+Android
**Verify that** the profile shows the student's data, XP, rank and badges as on the server.

**Steps**
1. Profile tab.
   Expected:
   - avatar (photo or the first letter), name and e-mail = `GET /api/auth/me` `name`, `email`;
   - «Всего XP» = `GET /api/gamification/my/summary` → `xpTotal`, «Ранг» `#<rank>`, «Значки» `<earnedBadges>/<totalBadges>`;
   - rows «Серия и дневная цель», «Напоминания об учёбе» (switch), «Face ID / отпечаток», «Сменить пароль», «Мои задания», «Выйти», «Удалить аккаунт» (red);
   - footer «FutureUp Academy · v1.0.0».
2. Complete a lesson, return to Profile.
   Expected: «Всего XP» increased by 10 (a pull or reopen may be needed).

### PRF-02 · P0 · AC-09, M2-04 · [L/P] · iOS+Android
**Verify that** AZ, RU and EN switch on every screen without mixed languages or raw keys.

**Steps**
1. Profile → «Язык» (`mLanguage`): segments «Авто · AZ · RU · EN». Tap AZ.
   Expected: the screen redraws at once in Azerbaijani: «Dil», «Mövzu», «Çıxış», «Hesabı sil»; tabs «İdarə paneli · Kurslarım · Qiymətlər · Bildirişlər · Profil».
2. Visit dashboard → «Kurslarım» → C1 → L1 → «Testlər» → A7 (not submitted) → «Qiymətlər».
   Expected:
   - every UI label is Azerbaijani: «Salam,», «Öyrənməyə davam et», «Növbəti dərs», «Kurs irəliləyişi», «Tamamlandı işarələ», «Testə başla», «Tapşırığı göndər», «Ümumi ortalama»;
   - course and lesson titles use `titleAz`;
   - dates use Azerbaijani month names;
   - no English UI word and no raw key (texts like `mDeleteAccount`, `cpTitle`).
3. Switch to EN and repeat the same screens.
   Expected: «Hello,», «Continue Learning», «Next lesson», «Course Progress», «Mark Complete», «Start Quiz», «Submit Assignment», «Overall Average»; tabs «Dashboard · My Courses · Grades · Notifications · Profile»; `titleEn`.
4. Switch to RU and repeat.
   Expected: «Привет,», «Продолжить обучение», «Следующий урок», «Прогресс курса», «Отметить выполненным», «Начать тест», «Отправить задание», «Общий средний».
5. Force-quit and reopen.
   Expected: the chosen language is kept.
6. Verify: the proxy shows `Accept-Language: <chosen>` on the next request.

Known exceptions are logged separately, not under this case: the notification feed texts (I18N-01) and raw server messages (I18N-02).

### PRF-03 · P1 · M2-04 · [L/P] · iOS+Android
**Verify that** the theme is dark by default, can be switched to light or system, and is kept.

**Steps**
1. Fresh install → Login.
   Expected: dark background (navy) and light text.
2. Profile → «Тема»: «Тёмная · Светлая · Системная». Choose «Светлая».
   Expected: all screens are light at once, including the tab bar, headers and the quiz screen.
3. Choose «Системная» and toggle the OS dark mode.
   Expected: the app follows the OS without restarting.
4. Force-quit and reopen.
   Expected: the choice is kept.
5. In both themes check the lesson, quiz, results and assignment screens.
   Expected: all text is readable (no dark text on dark backgrounds); pills and error boxes are visible.

### PRF-04 · P0 · AC-12, M1-03 · [L] (ENV-P: `beta.qa*` only, agreed) · iOS+Android
**Verify that** a student can delete the account from the profile: the account is deactivated, sessions and devices are removed, and the admins are notified.

**Preconditions**
- S4 is signed in on the phone with push allowed: `GET /api/devices · MH + Bearer S4` → 1 item.
- `q "SELECT \"isActive\" FROM students WHERE id='$S4_ID'"` → `t`.

**Steps**
1. Profile → «Удалить аккаунт» (`mDeleteAccount`).
   Expected: alert «Удалить аккаунт» / «Аккаунт будет деактивирован, школа удалит или обезличит ваши данные. Это действие необратимо.» with «Отмена» / «Удалить».
2. «Отмена».
   Expected: nothing changes (`isActive=t`).
3. «Удалить аккаунт» → «Удалить».
   Expected: alert «Удалить аккаунт» / «Заявка отправлена. Аккаунт деактивирован.» → OK → the Login screen.
4. Verify:
   - `q "SELECT \"isActive\" FROM students WHERE id='$S4_ID'"` → `f`;
   - `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S4_ID' AND \"revokedAt\" IS NULL"` → `0`;
   - `q "SELECT count(*) FROM device_tokens WHERE \"userId\"='$S4_ID'"` → `0`;
   - `q "SELECT metadata FROM audit_logs WHERE event='ACCOUNT_DELETE_REQUESTED' AND \"userId\"='$S4_ID' ORDER BY \"createdAt\" DESC LIMIT 1"` → `{"reason": null, "alreadyInactive": false, "client": "mobile", "appVersion": "1.0.0"}`.
5. `GET /api/notifications · Bearer A1` → `data[0]`:
   - `type="SYSTEM"`, `title="Account deletion request"`;
   - `message` contains the S4 e-mail and «The account is deactivated.»;
   - `link="/admin/students?search=<url-encoded e-mail>"`.
   ENV-P: the admin's bell on the website.
6. Sign in as S4.
   Expected: «Аккаунт ещё не активен. Обратитесь в школу.»
7. Cleanup: `PUT /api/admin/students/$S4_ID · Bearer A1 · {"isActive":true}` → `200`.

### PRF-05 · P1 · AC-12, M1-03 · [L] · API
**Verify that** the delete request validates the reason, allows a temporary password, is idempotent and notifies the admins once.

**Steps**
1. Send each request to `POST /api/student/account/delete-request` with `MH`:

   | # | Auth · body | Expected |
   |---|---|---|
   | a | Bearer S4 · `{"reason":42}` | `400`, `code="INVALID_REASON"` |
   | b | Bearer S4 · `{"reason":"<1001 × x>"}` | `400`, `code="INVALID_REASON"` |
   | c | no Authorization · `{}` | `401` |
   | d | Bearer T1 · `{}` | `403` "Student access required" |
   | e | Bearer S3 (temporary password) · `{}` | `202` |
   | f | Bearer S4 · `{"reason":"QA: курс окончен"}` | `202 {"success":true,"message":"ACCOUNT_DELETE_REQUESTED"}` |
   | g | Bearer S4 (same access token, < 15 min) · `{}` | `202` |
2. Verify:
   - after a and b: S4 `isActive=t`;
   - after f: `isActive=f`, the audit reason `"QA: курс окончен"`;
   - A1's `SYSTEM` notifications for S4: +1 after f, still +1 after g (no second notice).
3. `POST /api/auth/refresh` with S4's refresh token → `401`; login → `403 ACCOUNT_PENDING_APPROVAL`.
4. Cleanup: reactivate S3 and S4.

### PRF-06 · P1 · M3-10, M1-02 · [L/P] · iOS+Android
**Verify that** a voluntary password change from the profile keeps this phone signed in and ends the other sessions.

**Steps**
1. S5 has a second session via curl (`$S5_RT`). App: Profile → «Сменить пароль» → current, new `Mobile2026q`, repeat → «Сменить пароль».
   Expected: «Пароль изменён. Перенаправляем...», and after ~1 s back to Profile.
2. Verify: `POST /api/auth/refresh · MH · {"refreshToken":"$S5_RT"}` → `401`.
3. Force-quit and reopen the app.
   Expected: still signed in.
4. Cleanup: change back.

### PRF-07 · P1 · M1-10, M3-10 · [L/P] · iOS+Android
**Verify that** the study-reminders switch in Profile changes the server setting.

**Steps**
1. Profile → «Напоминания об учёбе» off.
   Verify: `GET /api/student/habit` → `remindersEnabled=false`; «Серия и дневная цель» shows the switch off and no hour control.
2. On again.
   Expected: `remindersEnabled=true`; the hour control is back.
3. Server error case: stop the API, toggle.
   Expected: alert «Извините, произошла ошибка. Попробуйте ещё раз.» / «Попробуйте ещё раз чуть позже.»; after restart and reopen, the switch shows the server value.

### PRF-08 · P2 · M5-01 · [L/P] · D-iOS-1, D-AND-1
**Verify that** with the largest system font every action stays reachable.

**Steps**
1. iOS: Accessibility → «Увеличенный текст» at maximum. Android: font size and display size at maximum.
2. Go through Login, dashboard, lesson, quiz (question and bottom bar), assignment form and Profile.
   Expected:
   - no button text is cut so that its meaning is lost;
   - the quiz bottom bar («Назад», «Далее» / «Отправить тест») stays visible above the keyboard;
   - every screen scrolls to its last control.

### PRF-09 · P2 · M5-01 · [L/P] · iOS (VoiceOver), Android (TalkBack)
**Verify that** the screen reader announces controls with their role and state.

**Steps**
1. VoiceOver / TalkBack: login fields and buttons.
   Expected: they are read with their labels.
2. Quiz options.
   Expected: «переключатель/флажок, выбрано» (radio/checkbox, checked).
3. A locked lesson row.
   Expected: announced as dimmed/disabled.
4. Tabs.
   Expected: the badge count is read on «Уведомления».

---

## 14. I18N — language consistency

### I18N-01 · P1 · AC-09, F-17 · [L/P] · iOS+Android
**Verify that** the notification feed is shown in the app language.

**Steps**
1. App language RU. T1 grades a work, opens a lesson, returns a work. Open «Уведомления».
   Expected (AC-09): titles and messages in Russian (like the push texts).
2. Record the actual result. The current server stores English only (`Assignment Graded`, `Lesson "…" is now open`, `Daily goal reminder`) and the app shows these as-is (F-17).
3. Switch to AZ and EN.
   Expected: the same items in that language.

### I18N-02 · P2 · AC-09, F-17 · [L] · iOS
**Verify that** server messages and statuses never appear raw in the UI.

**Steps**
1. Check each case in RU:

   | Where | Expected (localized) | Current |
   |---|---|---|
   | QZ-13 c: quiz without questions | a localized message | «Quiz has no questions» |
   | an enrollment with status `DROPPED` (`q "UPDATE student_courses SET status='DROPPED' WHERE …"`) on «Мои курсы» | a localized pill | «DROPPED» |
   | QZ-08 step 4: locked exam | an exam-specific text | «Этот урок ещё не открыт» |
   | a ping or answer error caused by a server 400 | no raw English | — |
2. Log each mismatch as a separate Minor defect.

### I18N-03 · P1 · AC-09, M2-04 · [L/P] · iOS+Android
**Verify that** the default language follows the phone and unsupported phone languages fall back to Azerbaijani.

**Steps**
1. Fresh install with the phone language Russian.
   Expected: Login in RU («С возвращением», «Войти»).
2. Fresh install with the phone language English.
   Expected: EN («Welcome back», «Sign in»).
3. Fresh install with Deutsch as the phone's only preferred language.
   Expected: AZ («Xoş gəlmisiniz», «Daxil ol»). With several preferred languages, the first supported one is used.
4. On Login, tap «EN», «RU», «AZ».
   Expected: the texts change at once; after sign-in the same language is used. Profile «Язык» shows that language (not «Авто»).
5. Profile «Авто».
   Expected: back to the phone language.

### I18N-04 · P2 · AC-09 · [L/P] · iOS
**Verify that** one term is used for one concept on the screens of one flow.

**Steps**
1. AZ: Login «Parol» / «Parolu unutmusunuz?» vs change-password «Şifrə» / «Cari şifrə».
   Expected: one term. Current: both (mobile.ts:45 vs lms.ts `cp*`).
2. RU: header «Квиз» (quiz screen, `mQuiz`) vs «Тесты» / «Начать тест» / «Отправить тест».
   Expected: one term.
3. Log as Minor (copy).

---

## 15. OFF — offline and poor network

### OFF-01 · P0 · AC-11, M2-06 · [L/P] · iOS+Android
**Verify that** without internet the app shows an understandable state and recovers by itself.

**Steps**
1. Dashboard loaded online → airplane mode on.
   Expected: within 3 s the yellow top banner «Нет сети — показаны сохранённые данные»; the loaded dashboard stays visible.
2. Open a screen that was not loaded in this session (e.g. «Оценки»).
   Expected: a loading indicator under the banner (no crash, no empty "no grades" state).
3. Airplane mode off.
   Expected: the banner disappears within 5 s and the screen loads by itself.
4. [L] Server down: stop the API, open another not-yet-loaded screen.
   Expected: within ≤ 10 s «Нет подключения к интернету» / «Проверьте подключение. Введённые данные сохранены на телефоне.» with «Повторить».
5. Start the API → «Повторить».
   Expected: the data loads.

### OFF-02 · P1 · AC-11 · [L/P] · iOS+Android
**Verify that** signing in without a connection shows the offline text and keeps the typed e-mail.

**Steps**
1. Airplane mode on → Login → e-mail and password → «Войти».
   Expected: «Проверьте подключение. Введённые данные сохранены на телефоне.»; the e-mail stays in the field.
2. Airplane mode off → «Войти».
   Expected: the dashboard.

### OFF-03 · P1 · AC-11, R-01 · [L] · iOS (Network Link Conditioner «Very Bad Network»), Android emulator (EDGE)
**Verify that** on a very slow network screens end in data or an error (never an endless spinner) and nothing is submitted twice.

**Steps**
1. Open a screen that was not loaded yet in this session (e.g. «Оценки»).
   Expected: within 70 s (20 s timeout × up to 3 tries) either the data or the error screen with «Повторить».
2. Pull to refresh on the already loaded dashboard.
   Expected: the refresh spinner stops within 70 s; on failure the previously loaded data stays (no error screen over cached data).
3. Submit A7 with text `slow-net` once.
   Expected: the button shows a spinner and is not tappable again; the proxy shows exactly one `POST …/submit`. Then either «Работа отправлена», or, after a 20 s timeout, «Нет связи. Ответ сохранён как черновик — отправьте, когда появится сеть.»
4. Verify: `GET …/$A7` → if the server received it, `submission.text="slow-net"` with one `submittedAt`; the draft is still on the phone in the timeout case.

### OFF-04 · P1 · AC-10, AC-11, R-01 · [L/P] · iOS+Android
**Verify that** losing the network while the access token is expired does not sign the student out.

**Steps**
1. Signed in → background ≥ 16 min → airplane mode on → open the app.
   Expected: no Login screen; the offline banner; cached screens visible.
2. Airplane mode off.
   Expected: the data loads; still signed in.
3. Verify [L]: in the last 5 min one `TOKEN_REFRESH` and no `TOKEN_REUSE_DETECTED` for S1.

### OFF-05 · P1 · AC-11, M3-07 · [L/P] · iOS+Android
**Verify that** an upload interrupted by the network shows an error and keeps the rest of the answer.

**Steps**
1. A7: text `upload-check`. «Файлы» → an 8 MB PDF; at ~30 % turn on airplane mode.
   Expected: the progress disappears and «Проверьте подключение. Введённые данные сохранены на телефоне.» appears; the text stays.
2. Airplane mode off → «Файлы» → the same PDF.
   Expected: 100 % and the chip.
3. «Отправить».
   Expected: `201`; the submission has the text and the file.

### OFF-06 · P2 · AC-11 · [L/P] · iOS
**Verify that** «Отметить выполненным» without a connection reports an error and does not pretend success.

**Steps**
1. Open an open, not completed lesson online → airplane mode → «Отметить выполненным».
   Expected: alert «Извините, произошла ошибка. Попробуйте ещё раз.» / «Попробуйте ещё раз чуть позже.»; the button stays; no celebration.
2. Online → «Отметить выполненным».
   Expected: COMPLETED and the celebration.

### OFF-07 · P1 · AC-10, AC-11 · [L/P] · iOS+Android
**Verify that** a cold start without a connection keeps the saved session.

**Steps**
1. Signed in → force-quit → airplane mode on → open.
   Expected: the app opens signed in (no Login), with the offline banner and a loading state; the name on Profile is the saved one.
2. Airplane mode off.
   Expected: the data loads.

---

## 16. UPD — «Обновите приложение» and `GET /api/app/config`

`PUT /api/admin/settings` replaces the whole `app.config` value. Always send the full JSON. The response has `Cache-Control: public, max-age=300`: after a change, a phone may need up to 5 minutes.

### UPD-01 · P0 · M1-08, M2-06 · [L] (ENV-P only in an agreed window) · iOS+Android
**Verify that** a `minVersion` above the installed version blocks the app with the update screen, and lowering it unblocks the app.

**Preconditions**
- `GET /api/app/config` → `data.minVersion="1.0.0"`; the app works.

**Steps**
1. `PUT /api/admin/settings · Bearer A1 · {"app.config":"{\"minVersion\":\"1.0.1\",\"latestVersion\":\"1.0.1\",\"storeUrls\":{\"ios\":\"https://apps.apple.com/app/id6700000000\",\"android\":\"https://play.google.com/store/apps/details?id=az.futureup.app\"}}"}`
   Expected: `200`.
2. Verify: `GET /api/app/config` (no auth) →
   - `200`, header `Cache-Control: public, max-age=300`;
   - `data.minVersion="1.0.1"`, `data.latestVersion="1.0.1"`, `data.storeUrls` as sent;
   - `data.features={"habit":true,"reminders":true,"widget":true,"aiTutor":false,"messages":false}`.
3. Force-quit the app and reopen it. The app first uses the cached config, then fetches the new one, so the dashboard may show for a moment. If the dashboard stays for more than 10 s, wait 5 min (HTTP cache) and reopen.
   Expected: the screen «Обновите приложение» (`mUpdateTitle`) / «Эта версия (1.0.0) больше не поддерживается. Установите версию 1.0.1 или новее.» with «Обновить» replaces the whole UI; no tabs; back gestures do nothing.
4. «Обновить».
   Expected: the App Store / Google Play page of the URL from step 1.
5. Restore: `PUT … {"app.config":"{\"minVersion\":\"1.0.0\",\"latestVersion\":\"1.0.0\"}"}` → `200`. Reopen (≤ 5 min).
   Expected: the dashboard.

### UPD-02 · P1 · M1-08 · [L] · iOS+Android
**Verify that** without a store link the update screen shows no button.

**Steps**
1. `app.config` = `{"minVersion":"1.0.1","latestVersion":"1.0.1"}` (no `storeUrls`); `GET` → `storeUrls={"ios":"","android":""}`. Reopen the app.
   Expected: the update screen with the texts but **no** «Обновить» button.

### UPD-03 · P1 · M1-08, AC-11 · [L] · iOS+Android
**Verify that** a blocked app stays blocked offline.

**Steps**
1. UPD-01 steps 1–3 (blocked) → airplane mode → force-quit → open.
   Expected: the update screen (from the cached config), not the dashboard.
2. Online, restore `minVersion` 1.0.0 → reopen after ≤ 5 min.
   Expected: the dashboard.

### UPD-04 · P1 · M1-08 · [L] · API
**Verify that** invalid fields in the stored config are ignored one by one and the response stays valid.

**Steps**
1. Store each `app.config` value via `PUT /api/admin/settings`, then call `GET /api/app/config`:

   | Stored | `GET` `data` |
   |---|---|
   | `{"minVersion":"v2","latestVersion":5}` | `minVersion="1.0.0"`, `latestVersion="1.0.0"` |
   | `{"storeUrls":{"ios":"http://insecure","android":"javascript:alert(1)"}}` | `storeUrls={"ios":"","android":""}` |
   | `{"features":{"ok":true,"bad":"yes","no spaces":true}}` | the defaults + `"ok":true` only |
   | `{not json` | the defaults |
   | `{"minVersion":"2.0.0","latestVersion":"1.9.9"}` | `minVersion="2.0.0"`, `latestVersion="2.0.0"` |
2. After the last row, reopen the app.
   Expected: the update screen with «Установите версию 2.0.0 или новее.» Restore 1.0.0.

### UPD-05 · P2 · M1-08, F-11 · [L] · iOS
**Verify that** feature flags from the config switch features without a release.

**Steps**
1. `app.config` = `{"features":{"habit":false,"reminders":false}}` → reopen after ≤ 5 min.
   Expected (contract): no habit card on the dashboard, no «Серия и дневная цель» and no reminders row in Profile. Current app ignores `features` (F-11). Restore.

### UPD-06 · P2 · M2-02 · [L] · iOS+Android
**Verify that** every API request sends the mobile headers and no cookies.

**Steps**
1. Proxy: browse dashboard, lesson, quiz, assignment, profile.
   Expected: every request to `/api/*` has `X-Client: mobile`, `X-App-Version: 1.0.0`, `Accept-Language: <app language>`, and `Authorization: Bearer <JWT>` (except login, forgot/reset, app config). No `Cookie` header; no `X-CSRF-Token`.

---

## 17. SEC — security (OWASP MASVS L1 subset)

### SEC-01 · P0 · AC-02, M5-02 · [L/P] · API
**Verify that** a student cannot read or change another course's lesson by direct request.

**Steps**
1. `GET /api/student/courses/$C2/lessons/$L_C2 · MH + Bearer S1`
   Expected: `403 {"success":false,"message":"Not enrolled in this course"}`; the body has no lesson fields.
2. `POST /api/student/courses/$C2/lessons/$L_C2/progress · MH + Bearer S1 · {"status":"COMPLETED"}`
   Expected: `403` "Not enrolled in this course".
3. Verify: [L] `q "SELECT count(*) FROM lesson_progress WHERE \"studentId\"='$S1_ID' AND \"lessonId\"='$L_C2'"` → `0`; `GET /api/gamification/my/xp` (S1) → `xpTotal` unchanged.
4. Reverse: `GET /api/student/courses/$C1 · MH + Bearer S2`
   Expected: `403`.

### SEC-02 · P1 · M1-04, M5-02 · [L] · API
**Verify that** a student cannot remove or see another student's push device.

**Preconditions**
- S2 has a registered token TS2 (`GET /api/devices · Bearer S2`).

**Steps**
1. `DELETE /api/devices/<TS2 url-encoded> · MH + Bearer S1`
   Expected: `204`.
2. Verify: `GET /api/devices · MH + Bearer S2` → still contains TS2.
3. `POST /api/auth/logout · MH + Bearer S1 · {"deviceToken":"<TS2>"}`
   Expected: `200`. Verify: TS2 still present for S2.
4. `GET /api/devices · MH + Bearer S1`
   Expected: no TS2.

Note: by contract, `POST /api/devices` with an existing token moves it to the caller. The token is never shown in the UI.

### SEC-03 · P1 · M1-07, F-15 · [L/P] · API
**Verify that** uploads land in the student's own folder under an unguessable name and are not readable without permission.

**Steps**
1. Upload a PDF as S1.
   Expected: `data.url` contains `/student-uploads/$S1_ID/` and a 32-hex name.
2. `curl -s -o /dev/null -w '%{http_code}' "<url>"` with no auth.
   Expected (PLAN M1-07 «приватная папка»): `401` / `403` or a signed, expiring URL. Current: `200`, public by URL (F-15). Record.
3. Verify: the URL is not returned to other students: `GET /api/assignments/student/courses/$C1/<assignment> · Bearer S5` does not contain it.

### SEC-04 · P1 · M5-02 · [L] · API
**Verify that** a student cannot answer, complete or read another student's quiz attempt.

**Preconditions**
- S5 has an in-progress attempt `ATT_S5` on Q5 and a completed attempt `ATT_S5c`.

**Steps**
1. Send each request with `MH + Bearer S1`:

   | Request | Expected |
   |---|---|
   | `POST /api/quizzes/student/attempts/$ATT_S5/answer` `{"questionId":"<Q5 q1>","answer":["<option>"]}` | `404` "Attempt not found or already completed" |
   | `POST /api/quizzes/student/attempts/$ATT_S5/complete` | `404` |
   | `GET /api/quizzes/student/attempts/$ATT_S5c/results` | `404` "Completed attempt not found" |
2. Verify: [L] `ATT_S5` still `IN_PROGRESS` with the same answers count.

### SEC-05 · P1 · M5-02 · [L] · API
**Verify that** a student cannot read, mark or delete another user's notification.

**Steps**
1. Take `N_S2` = an unread notification id of S2.
2. Send each request with `MH + Bearer S1`:

   | Request | Expected |
   |---|---|
   | `PUT /api/notifications/$N_S2/read` | `404` "Notification not found" |
   | `DELETE /api/notifications/$N_S2` | `404` "Notification not found" |
3. Verify: `GET /api/notifications · Bearer S2` → `N_S2` present, `isRead=false`.
4. `PUT /api/notifications/read-all · Bearer S1` → `data.updated` = S1's unread count. Verify: S2's unread-count unchanged.

### SEC-06 · P1 · M5-02 · [L] · API
**Verify that** a student never receives another student's submission in assignment responses.

**Preconditions**
- S5 submitted A1 with text `secret-S5`.

**Steps**
1. `GET /api/assignments/student/courses/$C1/$A1 · MH + Bearer S1`, `GET /api/assignments/student/courses/$C1 · …`, `GET /api/assignments/student/my · …`
   Expected: `data.submission` is S1's own or `null`; the bodies do not contain `secret-S5` (`grep -c secret-S5` → `0`).

### SEC-07 · P1 · M2-03, M5-02 · [L] · iOS simulator / Android emulator (debug build)
**Verify that** tokens are stored only in SecureStore, never in the app's files.

**Steps**
1. Sign in, use the app for 2 min. iOS: `C=$(xcrun simctl get_app_container booted az.futureup.app data); grep -rl "eyJ" "$C" | head`.
   Expected: no file (JWTs start with `eyJ`; the kv SQLite store holds only drafts, settings and the profile).
2. Android: `adb shell run-as az.futureup.app sh -c 'grep -rl eyJ /data/data/az.futureup.app 2>/dev/null'`.
   Expected: no output.
3. After sign-out repeat.
   Expected: still nothing; the drafts table has no `draft.` / `quiz.` keys.

### SEC-08 · P1 · M5-02 · [P] build artifacts · iOS IPA, Android APK
**Verify that** the app bundle contains no secrets.

**Steps**
1. iOS: `unzip -q app.ipa -d ipa && strings -a ipa/Payload/*.app/main.jsbundle | grep -E -i 'sk-ant-|api_secret|CLOUDINARY_API_SECRET|JWT_SECRET|EXPO_ACCESS_TOKEN|DATABASE_URL|postgres://|BEGIN (RSA |EC )?PRIVATE KEY'`.
   Expected: no matches.
2. Android: the same `grep` over `apk/assets/index.android.bundle` and `strings` of `classes*.dex`.
   Expected: no matches.
3. Allowed public values: the Sentry DSN, the EAS project id, `https://futureup.az`.

### SEC-09 · P1 · M5-02 · [P] · iOS+Android
**Verify that** the production build talks to the API over HTTPS only.

**Steps**
1. Proxy with a trusted root certificate: use the app for 5 min.
   Expected: every request goes to `https://futureup.az/api/…`; no `http://`.
2. `plutil -p ipa/Payload/*.app/Info.plist | grep -A3 NSAppTransportSecurity`.
   Expected: no `NSAllowsArbitraryLoads => true`.
3. Android: `aapt dump xmltree app.apk AndroidManifest.xml | grep -i cleartext`.
   Expected: absent or `usesCleartextTraffic` false.

### SEC-10 · P1 · M2-05, M5-02 · [L/P] · iOS+Android
**Verify that** crash reports and logs contain no tokens and no personal data.

**Steps**
1. With Sentry enabled, trigger an error (e.g. stop the API during a quiz submit), open the event in Sentry.
   Expected: no `request.headers` (no `Authorization`), no `request.data`, `user` = `{id}` only (no e-mail, name or IP); breadcrumb URLs without query strings.
2. [L] API output during AUTH-01…AUTH-16: `grep -E 'Bearer [A-Za-z0-9_-]+\.|"refreshToken":"[0-9a-f]{80}"' api.log`.
   Expected: no matches.

### SEC-11 · P1 · M1-01 · [L] · API
**Verify that** `X-Client: mobile` does not bypass CSRF for a cookie session.

**Steps**
1. Log in on the web (cookies `futureup_token`, `futureup_csrf`).
2. Send each request:

   | Request | Expected |
   |---|---|
   | `POST /api/auth/change-password` with the cookies + `X-Client: mobile`, no `X-CSRF-Token`, body `{"currentPassword":"x","newPassword":"y"}` | `403 {"success":false,"message":"CSRF validation failed"}` |
   | the same with `X-CSRF-Token: <futureup_csrf>` | `400` (validation), not `403` |
   | `POST /api/student/account/delete-request` with S4's cookies, no CSRF | `403` |
3. Verify: S4 still `isActive=t`.

### SEC-12 · P1 · M5-02 · [L/P] · API
**Verify that** student endpoints refuse missing, invalid and non-student tokens.

**Steps**
1. Send each request:

   | Request | Expected |
   |---|---|
   | `GET /api/student/courses` without `Authorization` | `401 {"success":false,"message":"Unauthorized"}` |
   | `GET /api/student/courses` · `Authorization: Bearer garbage` | `401` |
   | `GET /api/student/courses` · a JWT for S2 signed with another secret | `401` |
   | `GET /api/student/courses` · Bearer T1 | `403` "Student access required" |
   | `GET /api/student/habit` · Bearer A1 | `403` "Student access required" |
   | `POST /api/student/uploads` · Bearer of a parent | `403` "Student access required" |

### SEC-13 · P1 · M1-11 · [L] · API
**Verify that** upload and device limits count per student, not per IP.

**Steps**
1. From one IP, 11 uploads of a small PDF in 60 s as S1.
   Expected: 1–10 → `200`; 11 → `429`.
2. Immediately an upload as S5 from the same IP.
   Expected: `200`.
3. 21× `POST /api/devices` as S1 in 60 s (`ExponentPushToken[r0..r20]`).
   Expected: the 21st → `429`.

### SEC-14 · P1 · M1-02 · [L] · API
**Verify that** a deactivated student's access token expires within 15 min and cannot be refreshed.

**Steps**
1. S4 curl session (`S4_AT`, `S4_RT`). A1 deactivates S4.
2. `GET /api/student/courses · MH + Bearer S4_AT`
   Expected: `200` (documented: the access token lives up to 15 min).
3. After 15 min: the same request.
   Expected: `401`.
4. `POST /api/auth/refresh · {"refreshToken":"$S4_RT"}`
   Expected: `401`. The message is "Token reuse detected. Please log in again." because the revoked token is treated as a reuse; audit gets `TOKEN_REUSE_DETECTED`. Note: a false reuse alert after admin revocation.
5. Reactivate.

### SEC-15 · P2 · M5-02 · [L] · iOS
**Verify that** a deep link to another student's assignment shows no data.

**Steps**
1. `futureup://assignment/<assignment of C2>?courseId=$C2`.
   Expected: «Не найдено или недоступно вам» (403 not enrolled); no title.
2. Without `courseId`.
   Expected: no data (currently «Извините, произошла ошибка…», F-23).

### SEC-16 · P1 · M5-02, F-04 · [L/P] · API
**Verify that** answer correctness is not revealed during an attempt.

**Steps**
1. Start E3 or Q5. `POST /api/quizzes/student/attempts/$ATT/answer · MH + Bearer S1 · {"questionId":"$QA","answer":["<option A>"]}`
   Expected (PLAN.md:22): the response has no `isCorrect` and no `pointsEarned`.
2. Re-answer the same question with option B, then C.
   Expected: no response reveals which option is right.
3. `POST …/start` again (resume).
   Expected: `data.attempt.answers[]` has no `isCorrect` / `pointsEarned`.

Current code returns both fields, so a student can find the right option before completing an exam (F-04). Severity: Critical for exams.

### SEC-17 · P2 · M2-03, F-22 · [P] · iOS
**Verify that** reinstalling the app does not restore the previous student's session.

**Steps**
1. Signed in → delete the app (no sign-out) → reinstall from TestFlight → open.
   Expected: the Login screen. Current: the Keychain keeps the tokens, so the previous session may open (F-22). Record.

---

## 18. REG — website regression after the phase-1 server changes

Run on the same environment as the API change, before each prod deploy. Use a desktop browser with DevTools.

### REG-01 · P0 · M1-01 · [L/P] · Web
**Verify that** web sign-in still uses cookies only and redirects each role.

**Steps**
1. `/ru/login` as S5 → `/lms/student`.
   Expected (DevTools → Cookies): `futureup_token` (HttpOnly, Path=/), `futureup_refresh` (HttpOnly, Path=/api/auth), `futureup_csrf` (not HttpOnly, Path=/); on prod also Secure and SameSite=Strict.
2. Network `POST /api/auth/unified-login` (no `X-Client`).
   Expected: `200`, `data.token` present; **no** `data.refreshToken`, **no** `data.expiresIn`.
3. Sign in as T1, A1, a parent, and S3 (temporary password).
   Expected: `/lms/teacher`, `/admin`, `/lms/parent`, `/lms/change-password`.
4. Verify: `GET /api/auth/me` (cookie) → `200` with the right `type`.

### REG-02 · P0 · M1-01 · [L/P] · Web
**Verify that** the web session refreshes after idle time and refresh-token reuse is still detected.

**Steps**
1. Signed in, idle 16 min, click a menu link.
   Expected: the page loads; no redirect to `/login` (fix `bc61ae7`). Network: `POST /api/auth/refresh` → `200 {"success":true}` (no `data`) with new `Set-Cookie` for the three cookies.
2. curl `POST /api/auth/refresh` with the **old** refresh cookie value (copied before step 1).
   Expected: `401` "Token reuse detected. Please log in again." and `Set-Cookie` clearing the cookies.
3. Browser: wait until the next refresh.
   Expected: redirect to `/login` (family revoked).

### REG-03 · P0 · M1-01 · [L/P] · Web
**Verify that** CSRF protection works for cookie sessions and is not required for Bearer clients.

**Steps**
1. Send each request:

   | Request | Expected |
   |---|---|
   | `POST /api/assignments/student/courses/$C1/$A2/submit` with the browser cookies, no `X-CSRF-Token`, `{"text":"csrf"}` | `403 {"success":false,"message":"CSRF validation failed"}` |
   | the same with `X-CSRF-Token: <futureup_csrf>` | `201` |
   | `POST /api/auth/logout` with cookies, no CSRF | `200` (skip-list) |
   | `POST /api/assignments/student/courses/$C1/$A2/submit · MH + Bearer S5` (no cookies) | `201` |

### REG-04 · P0 · M1-02 · [L/P] · Web + app
**Verify that** changing the password on the website keeps that browser signed in and ends the other sessions.

**Steps**
1. S5 is signed in in browser B1, in browser B2 (another profile) and in the app (D2). B1: `/lms/change-password` → change.
   Expected: `200`, `data.redirect="/lms/student"`, `data.mustChangePassword=false`; B1 stays signed in, also after 16 min idle (its refresh works).
2. B2 after ≤ 15 min, any navigation.
   Expected: `/login`.
3. App after ≤ 15 min.
   Expected: the Login screen.
4. Verify: `q "SELECT count(*) FROM refresh_tokens WHERE \"userId\"='$S5_ID' AND \"revokedAt\" IS NULL"` → `1`.
5. Wrong current password on the web.
   Expected: the page error; the count unchanged.

### REG-05 · P1 · M1-02 · [L] · Web
**Verify that** the temporary-password flow on the website still works.

**Steps**
1. A1 sets a password for S3 → web sign-in.
   Expected: `/lms/change-password`.
2. Open `/lms/student` by URL.
   Expected: the API answers `403 PASSWORD_CHANGE_REQUIRED` and the page returns to `/lms/change-password`.
3. Change the password.
   Expected: `/lms/student` works.

### REG-06 · P0 · M1-05, M1-09 · [L/P] · Web
**Verify that** submitting, grading and returning assignments on the website work as before (plus the new streak counter).

**Steps**
1. S5 on the web submits A2 (text).
   Expected: `201`; the page shows Submitted; T1's bell «New Submission».
2. T1 grades it 90/100.
   Expected:
   - S5's bell «Assignment Graded» "…has been graded: 90/100" with a link that opens the assignment;
   - the e-mail to S5 if `emailNotifications` is on;
   - a linked parent gets a bell with the link `/lms/parent`.
3. T1 returns another S5 submission with feedback.
   Expected: S5's bell «Assignment Returned»; S5 re-submits → `201`; re-submitting the graded A2 → the page shows the 409 error.
4. Verify:
   - `GET /api/assignments/student/courses/$C1/$A2` (cookie) → `status="GRADED"`, `grade=90`;
   - `xp_transactions` for S5 has `assignment_submitted` (+15) and `assignment_high_grade` (+25);
   - `GET /api/student/habit` (S5) → `today.assignmentsSubmitted` increased.

### REG-07 · P0 · M1-09 · [L/P] · Web
**Verify that** the quiz flow on the website is unchanged.

**Steps**
1. S5 on the web: Q5 → start → answer → finish.
   Expected: the result equals `GET /api/quizzes/student/attempts/<id>/results`; XP +20 (+30 at ≥ 90 %); the attempts counter increases.
2. E3 on the web: answer after 1 min.
   Expected: «Time limit exceeded» behaviour as in QZ-05 (TIMED_OUT).
3. T1 → quiz statistics.
   Expected: the attempt is listed.
4. Verify: `GET /api/student/habit` (S5) → `today.quizzesCompleted` +1.

### REG-08 · P0 · M1-05 · [L/P] · Web
**Verify that** the notification bell works and the new message link opens the LMS messages page.

**Steps**
1. S5 bell: list, unread counter, click → opens `link` and marks it read; «mark all read»; delete one.
   Expected: the counters match `GET /api/notifications/unread-count`.
2. T1 writes to S5 on `/lms/teacher/messages`.
   Expected: S5's bell `NEW_MESSAGE` with `link="/lms/student/messages"`; clicking opens the messages page (no 404).
3. S5 replies.
   Expected: T1's bell `link="/lms/teacher/messages"`.

### REG-09 · P1 · M1-02 · [L] · Web (admin)
**Verify that** admin edits keep student sessions, while deactivation and a new password end them.

**Steps**
1. A1 edits S4's name.
   Expected: S4's web session continues.
2. A1 deactivates S4.
   Expected: S4's web session ends at the next refresh (≤ 15 min); a web sign-in shows the "account not active" message.
3. A1 sets a password.
   Expected: S4 must change it at the next sign-in.
4. Reactivate.

### REG-10 · P1 · M1-02, F-12, F-13 · [L/P] · Web
**Verify that** forgot / reset password on the website works and ends every session.

**Steps**
1. `/ru/forgot-password` with S1's e-mail (`emailVerified=t`) → code → new password.
   Expected: success; every S1 session (web and app) ends; sign-in with the new password works.
2. Repeat for an account created by the admin (`emailVerified=f`).
   Expected: the page says the code was sent, but no e-mail arrives (F-12). Record.
3. Reset to a 6-character password.
   Expected: accepted (F-13). Record.

### REG-11 · P1 · M1-01 · [L/P] · Web
**Verify that** web sign-out clears the session.

**Steps**
1. «Выйти».
   Expected: the three cookies are removed. `POST /api/auth/refresh` with the old refresh cookie → `401`. Browser Back shows no LMS data (redirect to `/login`).

### REG-12 · P1 · M1-06 · [L] · Web (teacher)
**Verify that** opening lessons for a group on the website works and notifies only that group's real students.

**Steps**
1. T1 `/lms/teacher/courses/$C1/group-lessons` → open L3 for QA-01.
   Expected: `200`; the page shows L3 open.
2. Verify:
   - S1/S3/S4/S5 (QA-01) each get one `COURSE_UPDATE` «New Lesson Opened» with `link=/lms/student/courses/$C1/lessons/$L3`;
   - students of other groups, test students (`isTest`) and DROPPED enrollments get none.
3. Open L3 again.
   Expected: no new notification.
4. Close L3.
   Expected: no notification.

### REG-13 · P1 · M1-09 · [L/P] · Web
**Verify that** lesson completion and time on site on the website work as before and feed the streak.

**Steps**
1. S5 marks a lesson complete on the web.
   Expected: `200` (the response also has `celebration`, which the web ignores); XP +10; course progress updated; T1's student page shows the same.
2. S5 stays 5 min on a lesson page.
   Expected: T1's time-on-site report for S5 grows by about 5 min; `GET /api/student/habit` (S5) → `today.minutes` +5.

### REG-14 · P1 · M1-06, M1-10 · [L] (prod: owner checks logs) · API
**Verify that** the background jobs start and run without errors or duplicates.

**Steps**
1. After an API start, check the log.
   Expected: `background jobs started` with `["assignment-due","streak-reminders"]`; within 2 h no `job failed`; `pm2 status` shows no restarts.
2. With two API processes.
   Expected: no duplicate `ASSIGNMENT_DUE` / `SYSTEM` notifications. Verify: `SELECT "userId", type, count(*) FROM notifications WHERE type IN ('ASSIGNMENT_DUE','SYSTEM') AND "createdAt">now()-interval '1 day' GROUP BY 1,2 HAVING count(*)>1` → only moved deadlines.

### REG-15 · P2 · M1-08 · [L/P] · API
**Verify that** public settings still hide private keys and private keys cannot be written.

**Steps**
1. `GET /api/settings` (no auth).
   Expected: may contain `app.config` (public by design); no `_private.*` keys.
2. `PUT /api/admin/settings · Bearer A1 · {"_private.x":"y"}`
   Expected: `400`; nothing stored.

---

## 19. Coverage of documented 4xx

Every documented 4xx response is covered by at least one case.

| Endpoint | Status / code | Case |
|---|---|---|
| `POST /api/auth/unified-login` | 400 (no e-mail/password) | AUTH-05 |
| | 401 invalid credentials | AUTH-05 |
| | 403 `ACCOUNT_PENDING_APPROVAL` | AUTH-08, PRF-04 |
| | 423 `ACCOUNT_LOCKED:<min>` | AUTH-06 |
| | 429 (> 30/min/IP) | AUTH-07 |
| `POST /api/auth/refresh` | 401 no / invalid / expired / reused / deactivated | AUTH-15, AUTH-16, SEC-14 |
| `POST /api/auth/change-password` | 400 `PASSWORD_REQUIRED`, `INVALID_CURRENT_PASSWORD`, `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG`, `PASSWORD_NEEDS_LETTER`, `PASSWORD_NEEDS_DIGIT`, `PASSWORD_SAME_AS_CURRENT` | AUTH-03 |
| | 403 CSRF (cookie client) | SEC-11, REG-03 |
| | 429 (10/min per account) | AUTH-04 |
| `POST /api/auth/reset-password` | 400 missing fields / invalid code / < 6 chars | AUTH-13 |
| any student endpoint | 401 no / invalid token | SEC-12, UPL-04, DEV-02 |
| | 403 non-student | SEC-12, DEV-02, HAB-08, PRF-05, UPL-04 |
| | 403 `PASSWORD_CHANGE_REQUIRED` | AUTH-02, AUTH-22, DEV-02 |
| `POST /api/devices` | 400 `INVALID_PUSH_TOKEN`, `INVALID_PLATFORM`, `INVALID_APP_VERSION`, `INVALID_LOCALE` | DEV-01 |
| | 429 (> 20/min per student) | SEC-13 |
| `DELETE /api/devices/:token` | 204 own / foreign / repeated | DEV-02, SEC-02 |
| `POST /api/student/uploads` | 400 `NO_FILE`, `FILE_EMPTY` | UPL-04 |
| | 413 `FILE_TOO_LARGE` | UPL-02 |
| | 415 `FILE_TYPE_NOT_ALLOWED` | UPL-03 |
| | 429 (> 10/min per student) | SEC-13 |
| | 502 `UPLOAD_FAILED`, 503 `UPLOAD_NOT_CONFIGURED` | UPL-06 |
| `POST /api/assignments/student/courses/:c/:a/submit` | 400 `EMPTY`, `INVALID_URL` | ASG-06 |
| | 403 not enrolled | ASG-11, SEC-06 |
| | 403 `locked` | ASG-10 |
| | 404 not found / inactive | ASG-11 |
| | 409 `ALREADY_GRADED` | ASG-08 |
| `GET /api/assignments/student/courses/:c[/:a]` | 403 not enrolled, 403 locked, 404 | ASG-10, ASG-11 |
| `PUT /api/student/habit` | 400 `INVALID_BODY`, `INVALID_DAILY_GOAL`, `INVALID_TIMEZONE`, `INVALID_REMINDERS_ENABLED`, `INVALID_PREFERRED_HOUR`, `INVALID_VACATION_UNTIL` | HAB-08 |
| `POST /api/student/account/delete-request` | 400 `INVALID_REASON`, 401, 403 | PRF-05 |
| `GET /api/student/courses/:c` | 403 not enrolled | CRS-04 |
| `GET /api/student/courses/:c/lessons/:l` | 403 not enrolled, 403 `locked`, 404 | CRS-03, CRS-04, CRS-05, SEC-01 |
| `POST …/lessons/:l/progress` | 403 not enrolled, 403 `locked`, 404 | CRS-03, CRS-05, SEC-01 |
| `GET /api/quizzes/student/courses/:c` | 403 not enrolled | CRS-04 |
| `POST /api/quizzes/student/courses/:c/:q/start` | 403 not enrolled, 404 not published, 403 `locked`, 400 no questions, 400 max attempts | QZ-13, QZ-08, QZ-09, QZ-07 |
| `POST /api/quizzes/student/attempts/:id/answer` | 400 missing fields, 400 not part of attempt, 400 time limit, 404 attempt, 404 question | QZ-12, QZ-05, SEC-04 |
| `POST …/attempts/:id/complete` | 404 | QZ-05, QZ-12, SEC-04 |
| `GET …/attempts/:id/results` | 404 | QZ-12, SEC-04 |
| `PUT /api/notifications/:id/read`, `DELETE /api/notifications/:id` | 404 | SEC-05 |
| `POST /api/student/activity/ping` | 429 (> 20/min per IP) | HAB-13 |
| `PUT /api/admin/settings` | 400 `_private.*` | REG-15 |

Not reachable from the app or without a broken database: `GET /api/student/courses/:id` → 404 "Course not found" (cascade delete removes the enrollment); `GET /api/student/me` and `GET /api/gamification/my/*` → 404 "Student not found".
