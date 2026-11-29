# Контракт API для мобильного приложения (v1)

Все изменения аддитивные: веб-клиент продолжает работать как раньше. Базовый URL — тот же, что у сайта (`https://futureup.az`, локально `http://localhost:4000`).

## Общие заголовки мобильного клиента
- `X-Client: mobile`
- `X-App-Version: 1.0.0` (SemVer)
- `Accept-Language: az|ru|en`
- `Authorization: Bearer <accessToken>`

Мобильный клиент не использует cookie и CSRF. Ответы имеют прежний формат `{ success, data?, message?, code? }`.

## Аутентификация
| Метод | Путь | Тело | Ответ (mobile) |
|---|---|---|---|
| POST | `/api/auth/unified-login` | `{ email, password }` | `200 { data: { token, refreshToken, expiresIn: 900, type, mustChangePassword, user } }`. Cookie не ставятся. 401 — неверные данные, 423 `ACCOUNT_LOCKED:<min>`. Приложение пускает только `type === 'student'`, остальным показывает «Приложение только для студентов» и вызывает logout |
| POST | `/api/auth/refresh` | `{ refreshToken }` | `200 { data: { token, refreshToken, expiresIn } }` (ротация). 401 — недействителен, отозван или повторно использован (отзывается вся family) |
| POST | `/api/auth/logout` | `{ refreshToken, deviceToken? }` | `200`. Refresh отзывается, токен устройства удаляется |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword, refreshToken? }` | `200`. Все остальные refresh-токены пользователя отзываются; family, переданная в `refreshToken`, сохраняется |
| POST | `/api/auth/forgot-password`, `/api/auth/reset-password` | без изменений | reset отзывает все refresh-токены пользователя |
| GET | `/api/auth/me` | — | без изменений |

## Конфиг приложения
`GET /api/app/config` (публичный) → `{ data: { minVersion, latestVersion, storeUrls: { ios, android }, features: { [key]: boolean } } }`. Значения хранятся в SiteSetting `app.config` (JSON) с дефолтами в коде.

## Устройства и push
| Метод | Путь | Тело | Ответ |
|---|---|---|---|
| POST | `/api/devices` (studentAuth) | `{ token: "ExponentPushToken[...]", platform: "ios"\|"android", appVersion, locale }` | `200` upsert по token |
| DELETE | `/api/devices/:token` (studentAuth) | — | `204` |

Данные push-сообщения: `{ notificationId, type, link }`, где `link` — тот же веб-путь, что в `Notification.link` (например `/lms/student/courses/:courseId/assignments?assignment=:id`, `/lms/student/courses/:courseId/lessons/:lessonId`, `/lms/student/messages`). Приложение сопоставляет веб-пути со своими экранами.

Типы событий: `NEW_ASSIGNMENT`, `ASSIGNMENT_GRADED` (включая «вернули на доработку»), `ASSIGNMENT_DUE` (за 24 ч до дедлайна), `NEW_MESSAGE`, `NEW_GRADE`, `QUIZ_GRADED`, `BADGE_EARNED`, `COURSE_UPDATE` (урок открыт группе), `SYSTEM` (напоминание о серии).

## Загрузка файла к заданию
`POST /api/student/uploads` (studentAuth, multipart, поле `file`) → `200 { data: { url, name, size, mimeType } }`.
- 413 `FILE_TOO_LARGE` (больше 10 МБ);
- 415 `FILE_TYPE_NOT_ALLOWED` (разрешены pdf, doc(x), xls(x), ppt(x), png, jpg/jpeg, heic, webp, zip, txt, md, csv).

Полученный `url` передаётся как `fileUrl` в `POST /api/assignments/student/courses/:courseId/:assignmentId/submit`.

## Привычка: серия и дневная цель
`GET /api/student/habit` →
```json
{ "data": {
  "dailyGoal": { "type": "minutes", "value": 10 },
  "timezone": "Asia/Baku",
  "streak": 12, "bestStreak": 20, "freezes": 1, "vacationUntil": null,
  "remindersEnabled": true, "preferredHour": 19,
  "today": { "date": "2026-11-30", "minutes": 6, "lessonsCompleted": 0, "goalMet": false },
  "last7": [{ "date": "2026-11-24", "goalMet": true }]
} }
```
`PUT /api/student/habit` принимает частичное тело `{ dailyGoal?, timezone?, remindersEnabled?, preferredHour?, vacationUntil? }` и возвращает тот же объект. 400 — невалидные значения (`dailyGoal.type ∈ minutes|lessons`; minutes ∈ {5,10,20}; lessons ∈ {1}; timezone — IANA; preferredHour 0–23).

Учёба засчитывается только по серверным событиям: время из `POST /api/student/activity/ping` (приложение шлёт тот же пинг, что сайт, `section: "lesson"|"quiz"|"assignment"|"other"`), завершённые уроки, квизы, сданные задания.

Заморозка: +1 за каждые 200 XP, максимум 2. Пропущенный день тратит заморозку вместо сброса серии. В «каникулы» серия заморожена.

## Праздник после урока
Ответ `POST /api/student/courses/:courseId/lessons/:lessonId/progress` дополняется полем
`data.celebration = { xpAwarded, totalXp, streak, goalMet, lessonNumber }`, если статус стал COMPLETED.

## Удаление аккаунта
`POST /api/student/account/delete-request` (studentAuth) `{ reason? }` → `202`. Аккаунт деактивируется, refresh-токены и устройства удаляются, админам уходит уведомление и запись в аудит.
