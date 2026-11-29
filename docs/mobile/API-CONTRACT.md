# Контракт API для мобильного приложения (v1.1)

Все изменения аддитивные: веб-клиент продолжает работать как раньше. Базовый URL — тот же, что у сайта (`https://futureup.az`, локально `http://localhost:4000`).

v1.1 — уточнения по итогам реализации фазы 1 (сервер). Ничего из v1 не удалено и не переименовано; добавлены коды ошибок, поля и `GET /api/devices`. Отличия от v1 перечислены в конце, в разделе «Изменения v1 → v1.1».

## Общие заголовки мобильного клиента
- `X-Client: mobile`
- `X-App-Version: 1.0.0` (SemVer)
- `Accept-Language: az|ru|en`
- `Authorization: Bearer <accessToken>`

Мобильный клиент не использует cookie и CSRF. Ответы имеют прежний формат `{ success, data?, message?, code? }`.
Лимиты отдаются как `429`. Пока пароль временный (`mustChangePassword`), все эндпоинты студента, кроме перечисленных в описании, отвечают `403 { code: "PASSWORD_CHANGE_REQUIRED" }`.

## Аутентификация
| Метод | Путь | Тело | Ответ (mobile) |
|---|---|---|---|
| POST | `/api/auth/unified-login` | `{ email, password }` | `200 { data: { token, refreshToken, expiresIn: 900, type, redirect, mustChangePassword, user } }`. Cookie не ставятся. 400 — нет email/пароля, 401 — неверные данные, 403 `ACCOUNT_PENDING_APPROVAL` — аккаунт деактивирован (в т.ч. после запроса на удаление), 423 `ACCOUNT_LOCKED:<min>`, 429 — больше 30 попыток в минуту с IP. Приложение пускает только `type === 'student'`, остальным показывает «Приложение только для студентов» и вызывает logout |
| POST | `/api/auth/refresh` | `{ refreshToken }` | `200 { data: { token, refreshToken, expiresIn: 900 } }` (ротация, старый refresh сразу отозван). 401 — нет/недействителен/истёк/отозван, повторно использован (отзывается вся family) или `User deactivated` |
| POST | `/api/auth/logout` | `{ refreshToken, deviceToken? }` | `200` всегда. Refresh отзывается; `deviceToken` удаляется, если принадлежит владельцу access- или refresh-токена (работает и с истёкшим access-токеном). Разрешён при временном пароле |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword, refreshToken? }` | `200 { data: { redirect, mustChangePassword: false } }`. Все остальные refresh-токены пользователя отзываются; family, переданная в `refreshToken`, сохраняется (без `refreshToken` отзываются все). 400 `code`: `PASSWORD_REQUIRED`, `INVALID_CURRENT_PASSWORD`, `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG`, `PASSWORD_NEEDS_LETTER`, `PASSWORD_NEEDS_DIGIT`, `PASSWORD_SAME_AS_CURRENT`. Разрешён при временном пароле |
| POST | `/api/auth/forgot-password`, `/api/auth/reset-password` | без изменений | reset отзывает все refresh-токены пользователя |
| GET | `/api/auth/me` | — | без изменений |

Смена пароля на сайте, сброс пароля, пароль, заданный админом, и деактивация студента админом завершают сессию в приложении: следующий `refresh` → 401.

## Конфиг приложения
`GET /api/app/config` (публичный, `Cache-Control: public, max-age=300`) → `{ data: { minVersion, latestVersion, storeUrls: { ios, android }, features: { [key]: boolean } } }`.
Значения хранятся в SiteSetting `app.config` (JSON, правится в админке через настройки) поверх дефолтов в коде:
`minVersion: "1.0.0"`, `latestVersion: "1.0.0"`, `storeUrls: { ios: "", android: "" }` (пустая строка — ссылки пока нет), `features: { habit: true, reminders: true, widget: true, aiTutor: false, messages: false }`.
Невалидные поля игнорируются по одному (версии — `X.Y.Z`, ссылки — только `https`, флаги — только boolean); `latestVersion` не бывает ниже `minVersion`.

## Устройства и push
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/devices` (studentAuth) | `{ token: "ExponentPushToken[...]", platform: "ios"\|"android", appVersion?, locale? }` | `200 { data: { token, platform, appVersion, locale, lastSeenAt, createdAt } }`, upsert по token (тот же телефон переходит к аккаунту, который зарегистрировал его последним; не больше 10 устройств на студента). 400 `code`: `INVALID_PUSH_TOKEN`, `INVALID_PLATFORM`, `INVALID_APP_VERSION` (SemVer), `INVALID_LOCALE` (az\|ru\|en; без `locale` берётся `Accept-Language`, иначе `az`). 429 — больше 20 в минуту |
| GET | `/api/devices` (studentAuth) | — | `200 { data: [device] }` — устройства текущего студента |
| DELETE | `/api/devices/:token` (studentAuth, token в URL-кодировке) | — | `204` (идемпотентно; чужой токен не трогается). 429 — больше 20 в минуту |

Данные push-сообщения: `{ notificationId, type, link }`, где `link` — тот же веб-путь, что в `Notification.link`. Тексты push на языке устройства (`locale`).

| Тип | Когда | `link` |
|---|---|---|
| `NEW_ASSIGNMENT` | новое задание, видимое студенту | `/lms/student/courses/:courseId/assignments?assignment=:id` |
| `ASSIGNMENT_GRADED` | задание проверено или вернули на доработку | то же |
| `ASSIGNMENT_DUE` | до дедлайна меньше 24 ч, работа не сдана (один раз на дедлайн) | то же |
| `NEW_QUIZ` | опубликован тест | `/lms/student/courses/:courseId/quizzes` |
| `QUIZ_GRADED` | тест с открытыми вопросами проверен | `/lms/student/courses/:courseId/quizzes` |
| `NEW_MESSAGE` | новое сообщение | `/lms/student/messages` |
| `BADGE_EARNED` | новый значок | `/lms/student/achievements` |
| `COURSE_UPDATE` | преподаватель открыл урок(и) группе студента | один урок: `/lms/student/courses/:courseId/lessons/:lessonId`, несколько: `/lms/student/courses/:courseId` |
| `SYSTEM` | напоминание о дневной цели | `/lms/student` |

`NEW_GRADE` в v1 зарезервирован, сервер его пока не шлёт.

## Загрузка файла к заданию
`POST /api/student/uploads` (studentAuth, multipart, поле `file`) → `200 { data: { url, name, size, mimeType } }`.
- 400 `NO_FILE` (не multipart или нет поля `file`), 400 `FILE_EMPTY`;
- 413 `FILE_TOO_LARGE` (больше 10 МБ);
- 415 `FILE_TYPE_NOT_ALLOWED` (разрешены pdf, doc(x), xls(x), ppt(x), png, jpg/jpeg, heic, webp, zip, txt, md, csv; тип определяется по расширению имени файла и проверяется по содержимому, `Content-Type` клиента не учитывается — имя файла должно иметь правильное расширение);
- 429 — больше 10 загрузок в минуту;
- 502 `UPLOAD_FAILED` (хранилище не ответило, можно повторить), 503 `UPLOAD_NOT_CONFIGURED` (на сервере не настроен Cloudinary).

`mimeType` — тип, определённый сервером. Полученный `url` передаётся как `fileUrl` в `POST /api/assignments/student/courses/:courseId/:assignmentId/submit` (ответ `201`).

## Привычка: серия и дневная цель
`GET /api/student/habit` →
```json
{ "data": {
  "dailyGoal": { "type": "minutes", "value": 10 },
  "timezone": "Asia/Baku",
  "streak": 12, "bestStreak": 20, "freezes": 1, "vacationUntil": null,
  "remindersEnabled": true, "preferredHour": null, "reminderHour": 19,
  "today": { "date": "2026-11-30", "minutes": 6, "lessonsCompleted": 0, "quizzesCompleted": 0, "assignmentsSubmitted": 0, "goalMet": false },
  "last7": [{ "date": "2026-11-24", "goalMet": true, "frozen": false }]
} }
```
- `preferredHour` — `number | null` (null = не задан); `reminderHour` — час напоминания фактически: `preferredHour`, иначе обычный час учёбы, иначе 19.
- `last7` — 7 дней по порядку, последний — сегодня; `frozen: true` — пропущенный день, который закрыла заморозка.
- `streak` уже включает сегодняшний день, если цель выполнена; если не выполнена — серия по вчерашний день.

`PUT /api/student/habit` принимает частичное тело `{ dailyGoal?, timezone?, remindersEnabled?, preferredHour?, vacationUntil? }` и возвращает тот же объект. 400 с `code`:
`INVALID_BODY`, `INVALID_DAILY_GOAL` (`type ∈ minutes|lessons`; minutes ∈ {5,10,20}; lessons ∈ {1}), `INVALID_TIMEZONE` (IANA), `INVALID_REMINDERS_ENABLED` (boolean), `INVALID_PREFERRED_HOUR` (целое 0–23 или null), `INVALID_VACATION_UNTIL` (`YYYY-MM-DD` или null; не раньше сегодня и не позже чем через 60 дней, включительно).

Учёба засчитывается только по серверным событиям, по местной дате часового пояса студента:
- минуты — время, засчитанное `POST /api/student/activity/ping` (тот же пинг, что у сайта; любая `section`, кроме `dashboard`);
- уроки — первое завершение урока (`status: COMPLETED`); повторные не считаются;
- завершённые квизы и сданные задания учитываются в `today.quizzesCompleted` / `today.assignmentsSubmitted` (на цель «минуты» и «1 урок» они не влияют).

Заморозка: +1 за каждые 200 XP, набранные после первого обращения к привычке, максимум 2 (XP сверх лимита не копится). Пропущенный день тратит заморозку вместо сброса серии. В «каникулы» (`vacationUntil`, включительно) пропуски не сбрасывают серию и не тратят заморозки.

Напоминание (`SYSTEM`): только студентам с зарегистрированным устройством, не чаще одного раза в местный день, только если цель не выполнена, в `reminderHour`, не в каникулы, отключается `remindersEnabled: false`.

## Праздник после урока
Ответ `POST /api/student/courses/:courseId/lessons/:lessonId/progress` дополняется полем
`data.celebration = { xpAwarded, totalXp, streak, goalMet, lessonNumber }`, если урок завершён впервые (статус стал COMPLETED). При повторной отправке COMPLETED и при других статусах поля нет. `lessonNumber` — строка (`"2.1"`, `"5"`), `totalXp` — уже с начисленными XP, `streak`/`goalMet` — как в `GET /api/student/habit`.

## Удаление аккаунта
`POST /api/student/account/delete-request` (studentAuth) `{ reason? }` → `202 { success: true, message: "ACCOUNT_DELETE_REQUESTED" }`. Аккаунт деактивируется, refresh-токены и устройства удаляются, админам (ADMIN, SUPER_ADMIN) уходит уведомление, событие пишется в аудит. Повторный запрос тоже `202` (админов повторно не уведомляет). Разрешён при временном пароле.
400 `INVALID_REASON` — `reason` не строка или длиннее 1000 символов. После запроса вход отвечает 403 `ACCOUNT_PENDING_APPROVAL`, refresh — 401. Access-токен живёт до истечения (≤ 15 мин), приложение после 202 само выполняет выход.

## Аудит
Каждое событие аудита с заголовком `X-Client: mobile` (вход, неудачный вход, refresh, выход, смена пароля и т.д.) получает в `metadata` поля `client: "mobile"` и `appVersion` (из `X-App-Version`); User-Agent хранится всегда.

## Изменения v1 → v1.1
- Добавлены: `GET /api/devices`; коды 400/429/502/503 у устройств и загрузки; `reminderHour`, `today.quizzesCompleted`, `today.assignmentsSubmitted`, `last7[].frozen` в привычке; ограничение `vacationUntil` (сегодня … +60 дней).
- `preferredHour` может быть `null` (в v1 в примере было число): по умолчанию напоминание приходит в обычный час учёбы, а не в фиксированное время.
- `celebration` приходит только при первом завершении урока (иначе повторная отметка давала бы повторный «праздник»).
- `NEW_MESSAGE`: `Notification.link` для студента и преподавателя теперь `/lms/<type>/messages` (прежний `/messages/:id` не открывался на сайте). Это же значение приходит в push.
- В таблицу типов push добавлен `NEW_QUIZ` (сервер слал его и раньше).
