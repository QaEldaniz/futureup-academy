# Контракт API для мобильного приложения (v1.3)

Все изменения аддитивные для сайта: веб-клиент продолжает работать как раньше. Базовый URL — тот же, что у сайта (`https://futureup.az`, локально `http://localhost:4000`).

- v1.1 — уточнения по итогам реализации фазы 1 (сервер).
- v1.2 — исправления по ревью безопасности и требованиям приложения.
- v1.3 — исправления по итогам QA. Отличия перечислены в конце, в разделах «Изменения v1 → v1.1», «Изменения v1.1 → v1.2» и «Изменения v1.2 → v1.3».

## Общие заголовки мобильного клиента
- `X-Client: mobile`
- `X-App-Version: 1.0.0` (SemVer)
- `Accept-Language: az|ru|en`
- `Authorization: Bearer <accessToken>`

Мобильный клиент не использует cookie и CSRF. Ответы имеют прежний формат `{ success, data?, message?, code? }`. Приложение ориентируется на `code`; `message` сохранён для сайта и может быть текстом.
Лимиты отдаются как `429`; лимиты студента считаются по аккаунту, а не по IP (весь класс сидит за одним школьным NAT). Пока пароль временный (`mustChangePassword`), все эндпоинты студента, кроме перечисленных в описании, отвечают `403 { code: "PASSWORD_CHANGE_REQUIRED" }`.

## Аутентификация
| Метод | Путь | Тело | Ответ (mobile) |
|---|---|---|---|
| POST | `/api/auth/unified-login` | `{ email, password }` | `200 { data: { token, refreshToken, expiresIn: 900, type: "student", redirect, mustChangePassword, user } }`. Cookie не ставятся. 400 `CREDENTIALS_REQUIRED` — нет email/пароля; 401 `INVALID_CREDENTIALS` — неверные данные (одинаково для неизвестного e-mail и неверного пароля); 403 `MOBILE_STUDENTS_ONLY` — верный пароль, но аккаунт не студента: токены не выдаются, приложение показывает «Приложение только для студентов»; 403 `ACCOUNT_INACTIVE` (`message: "ACCOUNT_PENDING_APPROVAL"`) — аккаунт деактивирован (в т.ч. после запроса на удаление); 423 `ACCOUNT_LOCKED` + `minutes` (число минут до разблокировки; `message: "ACCOUNT_LOCKED:<min>"`); 429 `TOO_MANY_LOGIN_ATTEMPTS` — больше 10 попыток в минуту на один e-mail; 429 без кода — больше 100 входов в минуту с одного IP |
| POST | `/api/auth/refresh` | `{ refreshToken }` | `200 { data: { token, refreshToken, expiresIn: 900 } }` (ротация, старый refresh сразу отозван). 401: `code: "REFRESH_RACE"` — этот токен только что (≤ 30 с) заменён другим запросом; сессия цела, **не выходить**: взять самый новый сохранённый refresh-токен и повторить, а если его нет (потерялся ответ) — экран входа. `code: "TOKEN_REUSE"` — повтор старого токена, вся сессия отозвана → экран входа. Без кода — нет/недействителен/истёк или `User deactivated` → экран входа |
| POST | `/api/auth/logout` | `{ refreshToken, deviceToken? }` | `200` всегда. Отзывается вся сессия (family) переданного refresh-токена вместе с её push-устройствами; `deviceToken` удаляется, если принадлежит владельцу access- или refresh-токена (работает и с истёкшим access-токеном). Разрешён при временном пароле |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword, refreshToken? }` | `200 { data: { redirect, mustChangePassword: false } }`. Все остальные сессии пользователя и их устройства отзываются; сессия, переданная в `refreshToken`, сохраняется (без `refreshToken` отзываются все). 400 `code`: `PASSWORD_REQUIRED`, `INVALID_CURRENT_PASSWORD`, `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG`, `PASSWORD_NEEDS_LETTER`, `PASSWORD_NEEDS_DIGIT`, `PASSWORD_SAME_AS_CURRENT`. Разрешён при временном пароле |
| POST | `/api/auth/forgot-password` | `{ email }` | `200 { message: "If the email exists, a reset code has been sent" }` — всегда одинаково, есть аккаунт или нет. Код (6 цифр, 15 мин) уходит на e-mail любого активного аккаунта, в т.ч. созданного школой (подтверждение e-mail не требуется). 400 — нет email; 429 — больше 5 в минуту с IP |
| POST | `/api/auth/reset-password` | `{ email, code, newPassword }` | `200`. Отзывает все сессии пользователя и удаляет его устройства; e-mail считается подтверждённым. 400 — нет полей; 400 `message: "Invalid or expired code"`; 400 `code`: `PASSWORD_TOO_SHORT`, `PASSWORD_TOO_LONG`, `PASSWORD_NEEDS_LETTER`, `PASSWORD_NEEDS_DIGIT` — та же политика, что у change-password (код при этом не тратится) |
| GET | `/api/auth/me` | — | без изменений |

Смена пароля на сайте, сброс пароля, пароль, заданный админом, деактивация и удаление студента админом завершают сессию в приложении: следующий `refresh` → 401, push на старое устройство больше не приходят.

## Конфиг приложения
`GET /api/app/config` (публичный, `Cache-Control: public, max-age=300`) → `{ data: { minVersion, latestVersion, storeUrls: { ios, android }, features: { [key]: boolean } } }`.
Значения хранятся в SiteSetting `app.config` (JSON, правится в админке на странице «Мобильное приложение» `/admin/mobile`, см. «Админка» ниже) поверх дефолтов в коде:
`minVersion: "1.0.0"`, `latestVersion: "1.0.0"`, `storeUrls: { ios: "", android: "" }` (пустая строка — ссылки пока нет), `features: { habit: true, reminders: true, widget: true, aiTutor: false, messages: false, pushPreviews: false }`.
Невалидные поля игнорируются по одному (версии — `X.Y.Z`, ссылки — только `https`, флаги — только boolean); `latestVersion` не бывает ниже `minVersion`.
Конфиг правится только отдельным эндпоинтом мобильного конфига в админке (ADMIN, с проверкой и аудитом, ветка `mobile/admin`); общий `PUT /api/admin/settings` с ключом `app.config` отвечает 400 `USE_ADMIN_MOBILE_CONFIG`.

## AI-помощник и чат с AI-репетитором
Сервер не менялся: приложение использует те же студенческие эндпоинты, что страница сайта `/lms/student/courses/[courseId]/ai-tutor` (`apps/api/src/routes/ai-tutor.routes.ts`).

| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| GET | `/api/ai-tutor/check/:courseId` | — | `{ data: { enabled } }` — включён ли репетитор для курса (`AiTutorConfig.isEnabled`) |
| GET | `/api/ai-tutor/history/:courseId` | — | `{ data: { sessionId?, messages: [{ role, content, timestamp }], feedback } }` — сообщения после последней «очистки» |
| DELETE | `/api/ai-tutor/history/:courseId` | — | `{ success }` — «Очистить чат» (скрывает переписку, журнал на сервере остаётся) |
| POST | `/api/ai-tutor/chat/:courseId` | `{ message (≤ 4000), lessonId?, assignmentId?, uiLocale }` | `application/x-ndjson`: строки `{"token":"…"}`, в конце `{"done":true,"sessionId":"…"}` или `{"error":"…"}` |

- Ошибки чата: 400 (пусто / длиннее 4000), 403 «Not enrolled», 403 «AI tutor not enabled for this course», 403 `locked: true` (урок/задание не открыты группе), 429 (30 сообщений в минуту), 500.
- Поток читается через `expo/fetch` (входит в пакет `expo`, нативных зависимостей не добавлено); если поток недоступен, ответ читается целиком в конце.
- Время в чате засчитывается пингом активности с `section: "ai-tutor"` (учебная секция, идёт в дневную цель).
- `features.aiTutor` в конфиге приложения: по умолчанию в приложении `true` (если конфиг недоступен), но явное `false` от сервера выключает AI-чат. Дефолт сервера сейчас `aiTutor: false` — чтобы включить чат, админ ставит `features.aiTutor = true` на странице «Мобильное приложение» (`/admin/mobile`), без выпуска приложения. С выключенным флагом или для курса, где репетитор не включён, робот показывает помощь без ИИ (открыть урок / задание / курс, кто преподаватель).
- Проактивные подсказки робота считаются **на телефоне** по правилам (`apps/mobile/src/lib/buddy/rules.ts`), без вызовов ИИ и без отправки данных на сервер. Отдельного эндпоинта для событий нет, поэтому показы / принятия / закрытия подсказок считаются только локально (`buddy.<studentId>.memory`).

## Устройства и push
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/devices` (studentAuth) | `{ token: "ExponentPushToken[...]", platform: "ios"\|"android", appVersion?, locale? }` | `200 { data: { token, platform, appVersion, locale, lastSeenAt, createdAt } }` (`token` замаскирован: `ExponentPushToken[abcd…wxyz]`), upsert по token (тот же телефон переходит к аккаунту, который зарегистрировал его последним; не больше 10 устройств на студента). 400 `code`: `INVALID_PUSH_TOKEN`, `INVALID_PLATFORM`, `INVALID_APP_VERSION` (SemVer), `INVALID_LOCALE` (az\|ru\|en; без `locale` берётся `Accept-Language`, иначе `az`). 429 — больше 20 в минуту |
| GET | `/api/devices` (studentAuth) | — | `200 { data: [device] }` — устройства текущего студента, токены замаскированы |
| DELETE | `/api/devices/:token` (studentAuth, полный token в URL-кодировке) | — | `204` (идемпотентно; чужой токен не трогается). 429 — больше 20 в минуту |

Устройство привязано к сессии, в которой его зарегистрировали (access-токен несёт её id), и удаляется вместе с ней: выход, смена/сброс пароля на другом устройстве, повтор старого refresh-токена, деактивация. **Приложение регистрирует устройство после каждого входа** (и при старте, если токен Expo изменился). В режиме «Смотреть как студент» `/api/devices` недоступен целиком (403 `VIEW_AS_FORBIDDEN`).

Данные push-сообщения: `{ notificationId, type, link }`, где `link` — тот же веб-путь, что в `Notification.link`. Тексты push на языке устройства (`locale`). По умолчанию push не раскрывают содержимое: `NEW_MESSAGE` — «Новое сообщение» без текста, `ASSIGNMENT_GRADED` / `QUIZ_GRADED` — без оценки; с `features.pushPreviews: true` в конфиге — текст сообщения и оценка. В production без `EXPO_ACCESS_TOKEN` сервер push не шлёт (уведомления в ленте создаются).

| Тип | Когда | `link` |
|---|---|---|
| `NEW_ASSIGNMENT` | новое задание, видимое студенту | `/lms/student/courses/:courseId/assignments?assignment=:id` |
| `ASSIGNMENT_GRADED` | задание проверено или вернули на доработку | то же |
| `ASSIGNMENT_DUE` | до дедлайна меньше 24 ч, работа не сдана (один раз на дедлайн) | то же |
| `NEW_QUIZ` | опубликован тест, видимый студенту (тест урока — только если урок открыт группе студента; тест без урока — всем записанным) | `/lms/student/courses/:courseId/quizzes` |
| `QUIZ_GRADED` | тест с открытыми вопросами проверен | `/lms/student/courses/:courseId/quizzes` |
| `NEW_MESSAGE` | новое сообщение | `/lms/student/messages` |
| `BADGE_EARNED` | новый значок | `/lms/student/achievements` |
| `COURSE_UPDATE` | преподаватель открыл урок(и) группе студента | один урок: `/lms/student/courses/:courseId/lessons/:lessonId`, несколько: `/lms/student/courses/:courseId` |
| `SYSTEM` | напоминание о дневной цели | `/lms/student` |

`NEW_GRADE` в v1 зарезервирован, сервер его пока не шлёт.

Лента уведомлений: `GET /api/notifications?page&limit&unreadOnly&lang` → `{ data: [{ id, type, title, message, link, isRead, createdAt, … }], total, unreadCount, page, limit, totalPages }`. `title`/`message` приходят на языке читателя: `lang` (az\|ru\|en; сайт передаёт язык LMS), иначе первый поддерживаемый язык из `Accept-Language`, иначе — сохранённый английский текст, как раньше. Уведомления без перевода (старые записи, служебные) всегда приходят с сохранённым текстом. Тексты ленты — полные (в отличие от push без превью). `PUT /api/notifications/:id/read` возвращает запись по тем же правилам.

## Загрузка файла к заданию
`POST /api/student/uploads` (studentAuth, multipart, поле `file`) → `200 { data: { url, downloadUrl, name, size, mimeType } }`.
- Файлы приватные (Cloudinary `authenticated`, папка студента без его id в пути). `url` — постоянная ссылка на файл, которая сама по себе его не открывает: её передают как `fileUrl` при сдаче. `downloadUrl` — подписанная ссылка на 15 минут для предпросмотра.
- 400 `NO_FILE` (не multipart или нет поля `file`), 400 `FILE_EMPTY`;
- 413 `FILE_TOO_LARGE` (больше 10 МБ);
- 415 `FILE_TYPE_NOT_ALLOWED`, в теле `allowed: [расширения]`. Разрешённые типы (единственный источник — `ALLOWED_UPLOAD_TYPES` в `apps/api/src/utils/file-sniff.ts`):

  | Расширение | `mimeType` в ответе |
  |---|---|
  | pdf | application/pdf |
  | doc, docx | application/msword, application/vnd.openxmlformats-officedocument.wordprocessingml.document |
  | xls, xlsx | application/vnd.ms-excel, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet |
  | ppt, pptx | application/vnd.ms-powerpoint, application/vnd.openxmlformats-officedocument.presentationml.presentation |
  | png, jpg, jpeg, heic, heif, webp | image/png, image/jpeg, image/jpeg, image/heic, image/heif, image/webp |
  | zip | application/zip |
  | txt, md, csv | text/plain, text/markdown, text/csv (UTF-8) |

  Тип определяется по расширению имени файла и проверяется по содержимому, `Content-Type` клиента не учитывается. Исключение — фото: если расширение картиночное (png/jpg/jpeg/heic/heif/webp), а содержимое — другой разрешённый формат картинки, файл принимается по содержимому, а расширение в `name` исправляется (JPEG с именем `IMG_0001.HEIC`, который iOS перекодировал, → `mimeType: "image/jpeg"`, `name: "IMG_0001.jpg"`). HEIC/HEIF распознаются по `ftyp` (основной или совместимый бренд heic/heix/hevc/hevx/heim/heis/mif1/msf1/mif2/heif). Документы так не «спасаются»: PDF с именем `.docx` → 415;
- 429 — больше 10 загрузок в минуту;
- 502 `UPLOAD_FAILED` (хранилище не ответило, можно повторить), 503 `UPLOAD_NOT_CONFIGURED` (на сервере не настроен Cloudinary).

Сдача: `POST /api/assignments/student/courses/:courseId/:assignmentId/submit` `{ fileUrl?, linkUrl?, text? }` → `201`.
- `fileUrl` из загрузки должен быть из папки самого студента, иначе 400 `FILE_NOT_OWNED`; внешние http(s)-ссылки по-прежнему принимаются.
- Повторная сдача: `fileUrl` не передан → остаётся файл прошлой сдачи; `fileUrl: null` (или `""`) → файл удаляется. 400 `EMPTY` — нет ни файла (с учётом сохранённого), ни ссылки, ни текста.
- Во всех ответах с работой (студент, преподаватель, админ, родитель) рядом с приватным `fileUrl` приходит `fileDownloadUrl` — подписанная ссылка на 15 минут; открывать нужно её.

## Квизы: история попыток
`GET /api/quizzes/student/:quizId/attempts` (studentAuth) → `200 { data: { quiz: { id, title, maxAttempts, passingScore }, attempts: [{ id, score, status, startedAt, completedAt, timeSpentSec }] } }` — только свои попытки, новые первыми, без ответов. 403 — нет записи на курс или квиз ещё не открыт группе (`locked: true`), 404 — квиза нет или он не опубликован.

## Квизы: прохождение
- `POST /api/quizzes/student/courses/:courseId/:quizId/start` → `201` (новая попытка) или `200` (продолжение открытой): `{ data: { attempt, questions, timeLimit } }`. В `attempt.answers` открытой попытки — только `{ id, attemptId, questionId, answer, createdAt }`.
- `POST /api/quizzes/student/attempts/:attemptId/answer` `{ questionId, answer }` → `200 { data: { id, attemptId, questionId, answer, createdAt } }`. Ответ можно менять до завершения. **Правильность (`isCorrect`) и баллы (`pointsEarned`) до завершения попытки не отдаются** ни для каких квизов.
- `POST /api/quizzes/student/attempts/:attemptId/complete` и `GET /api/quizzes/student/attempts/:attemptId/results` — результат и разбор, как раньше (правильные ответы и пояснения — только при `showResults: true`).
- Лимит времени (`timeLimit`, минуты) проверяет сервер. Дедлайн = `attempt.startedAt + timeLimit`, плюс **30 с запаса**: ответы и `complete`, пришедшие в пределах запаса (например, буфер ответов, отправленный сразу после восстановления сети), принимаются как обычно.
  - `answer` позже дедлайна + 30 с → `400 { code: "TIME_EXPIRED" }`, ответ не сохраняется; попытка закрывается со статусом `TIMED_OUT` и баллом по уже сохранённым ответам.
  - `complete` позже дедлайна + 30 с → `200`, как обычно, но `data.timedOut: true`, `attempt.status: "TIMED_OUT"`, `completedAt` = дедлайн, `timeSpentSec` = `timeLimit × 60`, XP за прохождение не начисляется. В пределах запаса — `data.timedOut: false`.
  - `answer` / `complete` уже закрытой по времени попытки → `400 TIME_EXPIRED` (результат — `GET …/results`); попытка не найдена или завершена иначе → `404 { code: "ATTEMPT_NOT_IN_PROGRESS" }`.
  - `start` при открытой попытке, у которой истекли дедлайн + 30 с, закрывает её как `TIMED_OUT` и начинает новую (если остались попытки).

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
- `last7` — 7 дней по порядку, последний — сегодня; прошедшие дни показывают то, что было засчитано; `frozen: true` — пропущенный день, который закрыла заморозка.
- `streak` уже включает сегодняшний день, если цель выполнена; если не выполнена — серия по вчерашний день.
- В режиме «Смотреть как студент» ответ считается только для чтения (ничего не создаётся и не списывается).

`PUT /api/student/habit` принимает частичное тело `{ dailyGoal?, timezone?, remindersEnabled?, preferredHour?, vacationUntil? }` и возвращает тот же объект. 400 с `code`:
`INVALID_BODY`, `INVALID_DAILY_GOAL` (`type ∈ minutes|lessons`; minutes ∈ {5,10,20}; lessons ∈ {1}), `INVALID_TIMEZONE` (IANA), `INVALID_REMINDERS_ENABLED` (boolean), `INVALID_PREFERRED_HOUR` (целое 0–23 или null), `INVALID_VACATION_UNTIL` (`YYYY-MM-DD` или null; не раньше сегодня и не позже чем через 60 дней, включительно).
Приложение отправляет `timezone` устройства при первом запуске; смена часового пояса не теряет и не засчитывает дважды ни один день.

Учёба засчитывается только по серверным событиям, по местной дате часового пояса студента:
- минуты — время, засчитанное `POST /api/student/activity/ping` (тот же пинг, что у сайта) с `section` из списка `lesson`, `quiz`, `quizzes`, `assignment`, `assignments`, `practice`, `courses`, `ai-tutor`; `dashboard`, `other` и неизвестные значения логируются как время в LMS, но в цель не идут. Лимит пинга — 20 в минуту на студента;
- уроки — первое завершение урока (`status: COMPLETED`); повторные и переключения COMPLETED ↔ IN_PROGRESS не считаются;
- завершённые квизы и сданные задания учитываются в `today.quizzesCompleted` / `today.assignmentsSubmitted` (на цель «минуты» и «1 урок» они не влияют).

XP за урок, квиз (и бонус за высокий балл), сдачу задания (и бонус за оценку) начисляется один раз на источник: пересдачи и повторные завершения XP не дают.
Заморозка: +1 за каждые 200 XP, набранные после первого обращения к привычке, максимум 2 (XP сверх лимита не копится). Пропущенный день тратит заморозку вместо сброса серии, только если серия есть (при серии 0 заморозки сохраняются). В «каникулы» (`vacationUntil`, включительно) пропуски не сбрасывают серию и не тратят заморозки.

Напоминание (`SYSTEM`): только студентам с зарегистрированным устройством, не чаще одного раза в местный день, только если цель не выполнена, в `reminderHour`, не в каникулы, отключается `remindersEnabled: false`.

## Праздник после урока
Ответ `POST /api/student/courses/:courseId/lessons/:lessonId/progress` дополняется полем
`data.celebration = { xpAwarded, totalXp, streak, goalMet, lessonNumber }`, если урок завершён впервые. При повторной отправке COMPLETED и при других статусах поля нет. `lessonNumber` — строка (`"2.1"`, `"5"`), `totalXp` — с учётом начисленных за урок XP, `streak`/`goalMet` — как в `GET /api/student/habit`. `progress.completedAt` — дата первого завершения.

## Удаление аккаунта
`POST /api/student/account/delete-request` (studentAuth) `{ reason? }` → `202 { success: true, message: "ACCOUNT_DELETE_REQUESTED" }`. Аккаунт деактивируется, сессии и устройства удаляются, админам (ADMIN, SUPER_ADMIN) уходит уведомление, событие пишется в аудит. Повторный запрос тоже `202` (админов повторно не уведомляет). Разрешён при временном пароле.
400 `INVALID_REASON` — `reason` не строка или длиннее 1000 символов. После запроса вход отвечает 403 `ACCOUNT_PENDING_APPROVAL`, refresh — 401. Access-токен живёт до истечения (≤ 15 мин), приложение после 202 само выполняет выход.

Запрос сохраняется (таблица `account_delete_requests`, не больше одного открытого запроса на студента: повторный запрос сохраняет первый) и виден админам на `/admin/mobile`. Данные удаляются или обезличиваются вручную по регламенту школы; админ отмечает запрос обработанным с комментарием. Автоматически ничего не удаляется.

## Админка (веб, не для приложения)
Префикс `/api/admin/mobile`, только ADMIN и SUPER_ADMIN (роль перечитывается из БД; EDITOR, CEO, учителя, студенты → 403, без токена → 401). Страница `/admin/mobile`.
| Метод | Путь | Ответ |
|---|---|---|
| GET | `/config` | `{ config, defaults, stored, lastChange: { at, by } \| null }`, `config` = то, что отдаёт `GET /api/app/config` |
| PUT | `/config` | тело — весь конфиг `{ minVersion, latestVersion, storeUrls: { ios, android }, features }` → как GET. 400 `code`: `INVALID_BODY`, `INVALID_MIN_VERSION`, `INVALID_LATEST_VERSION` (X.Y.Z без ведущих нулей), `LATEST_BELOW_MIN`, `INVALID_STORE_URL` (https или пусто, ≤ 500), `INVALID_FEATURES` (boolean, ≤ 50), `INVALID_FEATURE_KEY`. Аудит `APP_CONFIG_UPDATED` (изменённые поля, до/после) |
| GET | `/devices/summary` | устройства по платформам и версиям, активные за 7/30 дней, ниже `minVersion` |
| GET | `/devices?search&platform&appVersion&page&limit` | студенты с устройствами (токены замаскированы). 400 `INVALID_PLATFORM`, `INVALID_APP_VERSION` |
| POST | `/test-push` `{ studentId, title?, message? }` | через `notify()`: `200 { notificationId, devices, removed }`. 400 `INVALID_STUDENT_ID`/`INVALID_TITLE`/`INVALID_MESSAGE`, 404 `STUDENT_NOT_FOUND`, 409 `STUDENT_INACTIVE`/`NO_DEVICES`, 429 — больше 5 в минуту на админа. Аудит `ADMIN_TEST_PUSH` |
| GET | `/delete-requests?status=PENDING\|PROCESSED` | `{ data: [...], counts }`, ожидающие первыми. 400 `INVALID_STATUS` |
| POST | `/delete-requests/:id/process` `{ note }` | отмечает обработанным. 400 `INVALID_NOTE` (1–1000), 404 `NOT_FOUND`, 409 `ALREADY_PROCESSED`. Аудит `ACCOUNT_DELETE_REQUEST_PROCESSED` |

## Аудит
Каждое событие аудита с заголовком `X-Client: mobile` (вход, неудачный вход, refresh, выход, смена пароля и т.д.) получает в `metadata` поля `client: "mobile"` и `appVersion` (из `X-App-Version`); User-Agent и реальный IP клиента (за nginx) хранятся всегда.

## Изменения v1 → v1.1
- Добавлены: `GET /api/devices`; коды 400/429/502/503 у устройств и загрузки; `reminderHour`, `today.quizzesCompleted`, `today.assignmentsSubmitted`, `last7[].frozen` в привычке; ограничение `vacationUntil` (сегодня … +60 дней).
- `preferredHour` может быть `null` (в v1 в примере было число): по умолчанию напоминание приходит в обычный час учёбы, а не в фиксированное время.
- `celebration` приходит только при первом завершении урока.
- `NEW_MESSAGE`: `Notification.link` для студента и преподавателя теперь `/lms/<type>/messages` (прежний `/messages/:id` не открывался на сайте).
- В таблицу типов push добавлен `NEW_QUIZ`.

## Изменения v1.1 → v1.2
- Вход в приложение не-студентом: 403 `MOBILE_STUDENTS_ONLY` без токенов (раньше 200 с токенами и выход на клиенте). Лимит входа: 10 попыток в минуту на e-mail (429 `TOO_MANY_LOGIN_ATTEMPTS`), 100 в минуту на IP.
- Refresh: коды 401 `REFRESH_RACE` (сессия цела) и `TOKEN_REUSE` (сессия отозвана).
- Logout отзывает всю сессию. Устройства привязаны к сессии и удаляются вместе с ней — приложение регистрирует устройство после каждого входа.
- Токены устройств в ответах замаскированы; `/api/devices` закрыт в режиме «Смотреть как студент».
- Загрузки приватные: в ответе загрузки добавлен `downloadUrl`, в ответах с работой — `fileDownloadUrl` (подписанные, 15 мин); чужой файл при сдаче → 400 `FILE_NOT_OWNED`; при повторной сдаче без `fileUrl` файл сохраняется, `fileUrl: null` удаляет.
- `GET /api/quizzes/student/:quizId/attempts` — история попыток.
- Push по умолчанию без содержимого (сообщения, оценки); флаг `features.pushPreviews`.
- В цель засчитываются только учебные `section` пинга; лимит пинга — на студента.
- XP один раз на источник; заморозка не тратится при серии 0; прошедшие дни `last7` — как были засчитаны; смена часового пояса на запад сразу после создания привычки не теряет первый день.
- `app.config` больше не правится через общий `PUT /api/admin/settings` (400 `USE_ADMIN_MOBILE_CONFIG`).

## Изменения v1.2 → v1.3
- Квизы: `answer` и продолжение попытки (`start`) больше не возвращают `isCorrect` / `pointsEarned` — правильность видна только после завершения.
- Квизы: лимит времени проверяется на сервере с запасом 30 с; коды `TIME_EXPIRED` (400) и `ATTEMPT_NOT_IN_PROGRESS` (404); в ответе `complete` — `timedOut`.
- Сброс пароля работает для аккаунтов, созданных школой (раньше код молча не отправлялся); `reset-password` проверяет пароль той же политикой, что `change-password` (400 `PASSWORD_*`, раньше — минимум 6 символов).
- `NEW_QUIZ` больше не приходит студентам, чьей группе урок теста ещё не открыт (как у заданий); об открытии урока по-прежнему сообщает `COURSE_UPDATE`.
- Лента уведомлений локализована: `GET /api/notifications` отдаёт `title`/`message` на языке из `lang` или `Accept-Language` (новая nullable-колонка `notifications.texts`; старые записи — прежний текст).
- Вход: у всех ошибок входа (`unified-login`, а также старых `/login`, `/teacher/login`) есть `code`: `CREDENTIALS_REQUIRED`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED` (+ `minutes`), `ACCOUNT_INACTIVE`, `TOO_MANY_LOGIN_ATTEMPTS`, `MOBILE_STUDENTS_ONLY`. Прежние `message` не изменились.
- Загрузка: добавлен `heif`; фото принимается по содержимому (JPEG с именем `.HEIC` → `image/jpeg`, имя исправляется); в 415 — список `allowed`; полный список типов — в разделе «Загрузка файла к заданию».
