# FutureUp API

Fastify 5 + Prisma 6 + PostgreSQL. Запуск: `npm run dev:api` из корня (порт 4000).

## ИИ на подписке Claude (локально) и тяжёлые ИИ-задачи на проде

**Решение владельца:** на проде платный API (`ANTHROPIC_API_KEY`) использует только чат ИИ-тьютора.
Аналитика по студентам, анализ тем вопросов к ИИ и генерация квизов на проде выключены
(`AI_OFFLOAD_HEAVY=true` → эти эндпоинты отвечают `403 { code: "AI_RUN_LOCALLY" }`, кнопки в web скрыты,
вместо них — «Аналитику обновляет руководство школы» и время последнего обновления).
Аналитику владелец обновляет сам со своего Mac через подписку Claude.

### Один раз на Mac

1. Установить Claude Code и войти **подпиской** (не API-ключом): `claude auth login`.
2. Приватность: claude.ai → Settings → Privacy — выключить «Help improve Claude» (использование чатов
   для обучения моделей): через подписку уходят вопросы студентов.
3. SSH-доступ к серверу по ключу: `ssh root@89.167.76.104 true` должен проходить без пароля.

### Обновить аналитику на проде

```bash
npm run ai:analytics                                   # все курсы с включённым ИИ-тьютором: аналитика + темы
npm run ai:analytics -- --course qa-engineering        # один курс
npm run ai:analytics -- --period month                 # week (по умолчанию) | month | lesson
npm run ai:analytics -- --only analytics               # analytics | topics | all
npm run ai:analytics -- --student someone@mail.com     # один студент (темы курса не пересчитываются)
npm run ai:analytics -- --model sonnet                 # opus (по умолчанию) | sonnet | haiku
npm run ai:analytics -- --dry-run                      # сгенерировать, но ничего не записывать
npm run ai:analytics -- --help
```

Что делает раннер (`apps/api/scripts/ai-analytics-run.mjs`, запускается через `tsx` из текущих исходников):

- принудительно включает провайдер `claude-cli` (подписка) и убирает `ANTHROPIC_API_KEY` из окружения;
  если CLI не найден или не залогинен — останавливается с подсказкой «выполните claude auth login»;
- читает `DATABASE_URL` прода по SSH (`grep ^DATABASE_URL= /root/app/apps/api/.env`) **только в память**
  (не печатает, не пишет на диск), поднимает туннель `ssh -N -L 15432:<db-host>:<db-port> root@89.167.76.104`
  и закрывает его при выходе, ошибке и Ctrl+C;
- обрабатывает студентов последовательно (тестовые аккаунты `isTest` исключены), печатает прогресс и итог;
- пишет результаты так же, как раньше писал сайт: `AiAnalyticsSnapshot` + `StudentAiProfile`, а анализ
  тем — в `SiteSetting` с ключом `_private.ai_topics:<courseId>` (публичный `GET /api/settings` ключи
  `_private.*` не отдаёт; супер-админ видит его через `GET /api/ai-tutor/conversations/:courseId/analysis`).

Локальная БД вместо прода (без туннеля): `npm run ai:analytics -- --database-url "postgresql://…"`
(или переменная `DATABASE_URL`). Код выхода: 0 — всё успешно, 2 — были ошибки по части студентов/курсов.

### Локальная разработка на подписке

```bash
npm run dev:subscription      # API :4000 с AI_PROVIDER=claude-cli (ключи API пустые) + web :3100
npm run accounts:local        # тестовые аккаунты в ЛОКАЛЬНОЙ БД → apps/api/LOCAL_TEST_ACCOUNTS.md (в .gitignore)
```

В режиме `claude-cli` в чате тьютора и на страницах аналитики/анализа есть выпадающий список
«Модель (локальный тест)» (Opus / Sonnet / Haiku); под ответом тьютора видно, какая модель ответила и
за сколько секунд. API принимает `testModel` только при активном `claude-cli` — на проде (NODE_ENV=production,
pm2, домены futureup.az) провайдер жёстко выключен и поле игнорируется.
Для тестов без подписки: `CLAUDE_BIN=/путь/к/фейковому/скрипту` с ответами в формате `claude -p --output-format json|stream-json`.
