# FutureMart — архитектура учебного стенда (этап 1, скелет)

Продуктовый план — `docs/qa-lab/PLAN.md` (разделы 2, 3, 7, 8), требования — SRS v1.0 (`docs/qa-lab/srs/`, ветка `feat/futuremart-spec`). Здесь — как это устроено в коде, как запустить локально и что нужно сделать владельцу для выкладки.

## 1. Компоненты

| Путь | Что это | Порт (dev) |
|---|---|---|
| `packages/lab-bugs` | Движок багов: загрузка каталога, активация по релизу/окружению, `bug('ID')` на AsyncLocalStorage, детерминированный матчер баг-репортов, рубрика качества репорта. Используется стендом и (позже) LMS | — |
| `apps/lab-api` | API магазина: Fastify 5 + Prisma 6, **своя** схема и **своя** БД (`LAB_DATABASE_URL`). Swagger: `/api/lab/docs` | 4100 |
| `apps/lab-web` | Витрина: Next.js 15 (App Router) + Tailwind 4, языки az/ru/en, `data-testid` на всех элементах | 3100 |
| `packages/lab-bugs/catalog.sample.yaml` | 5 образцовых багов для тестов. Реальный каталог `catalog.yaml` (60 багов) пишет команда курса отдельно | — |

LMS (`apps/api`, `apps/web`) **не затронута**: отдельная БД, отдельный Prisma-клиент (`apps/lab-api/generated/client`, не `node_modules/@prisma/client`), отдельные процессы.

```
браузер ─► nginx (lab.futureup.az / stage.lab.futureup.az)
             ├─ /api/lab/*  ─► lab-api :4100 ─► Postgres «futuremart»
             └─ /*          ─► lab-web :3100 (Next.js, всё через /api/lab в браузере)
```

## 2. Тенанты (песочница на студента)

- Каждая бизнес-таблица содержит `tenantId`; удаление тенанта каскадно удаляет все его строки.
- Все запросы фильтруются по `tenantId`; чужой заказ — **404**, а не 403 (не раскрываем существование).
- Привязка запроса к тенанту — одна функция `resolveTenant(request)` (`apps/lab-api/src/lib/tenant.ts`):
  1. `Authorization: Bearer <buyer JWT>` (выдаёт `/auth/login`/`/auth/register`, содержит `tid`);
  2. `X-Lab-Tenant: <tenant token>` (выдаёт `POST /api/lab/tenants/dev`, позже — LMS);
  3. если переданы оба и тенанты разные → `403 TENANT_MISMATCH`.
- **SSO с LMS (сделано, см. 2а):** LMS с сервера вызывает HMAC-подписанный `POST /api/lab/tenants/lms`, получает tenant token тенанта студента и открывает `<FUTUREMART_STAGE_URL>/<locale>?tenant=<token>`. Витрина сохраняет токен и убирает его из адресной строки. `Tenant.externalId = lms:<courseId>:<lmsUserId>`, `Tenant.groupId` → `lab_groups`.
- `POST /api/lab/tenants/dev` — создать песочницу без LMS. Разрешено при `NODE_ENV != production` или `LAB_ALLOW_DEV_TENANTS=true`.
- `POST /api/lab/reset` — «Сбросить мои данные»: удаляет покупателей, корзины, заказы и пересоздаёт магазин с тем же seed (≈60–100 мс локально). Логи запросов сохраняются.
- `PATCH /api/lab/tenant` — релиз (`1.0`/`1.1`/`1.2`), окружение, ручные переключатели багов. В проде только с `X-Lab-Admin-Key` (учитель).

### Генератор данных (сверен с SRS v1.0)
`apps/lab-api/src/seed/` — 12 районов Баку в зонах A/B/C (§9.2), базовые тарифы A 3,00 / B 4,00 / C 6,00 ₼ + надбавка за вес, 8 категорий (CAT-1), 40 продавцов, 300 товаров: `FM-1001…FM-1018` ровно по приложению A SRS (цена, старая цена, вес, остаток, продавец и его район), остальные сгенерированы.
- Промокоды §8.3 с абсолютными датами (Баку): `FIRST10`, `BAKU5` (лимит 100, **уже 99 использований**), истёкший `YAY20`, `NOVRUZ25` (не суммируется со скидкой продавца), `ERZAQ3` (только «Ərzaq»).
- Тестовые аккаунты §4 (только для локальной разработки и стенда, не секреты): `aysel@futuremart.az / Aysel2026` (нет заказов), `leyla@futuremart.az / Leyla2026` (два доставленных заказа — 5 и 20 дней назад), `tural@futuremart.az / Tural2026` (нет заказов).
- Слот «завтра 12:00–14:00» в зоне A засеян заполненным (20 из 20, таблица `slot_loads`; «завтра» — относительно момента сброса).
- Детерминирован по `Tenant.seed` (mulberry32): названия, артикулы, цены, остатки совпадают у одинакового seed. Сгенерированные продавцы не сидят в Nəsimi/Xətai/Binəqədi/Nərimanov — так шаги BUG-CAT-07 дают ровно товары приложения A.

### Тестовое время (SRS §4)
Заголовок `X-Test-Now: 2026-12-01T00:30:00+04:00` — запрос выполняется «как будто сейчас» указанное время: сроки промокодов, слоты и их «2 часа до начала», срок карты, возраст 16+ (по дате Баку). Только на stage и только для этого запроса (а значит, только для тенанта, который его прислал). На prod игнорируется (`X-Test-Now-Ignored: prod`), на stage в ответе `X-Test-Now-Applied`. Неверный формат → 400 `INVALID_TEST_NOW`.

### Что из SRS реализовано для каталога багов / что упрощено
Реализовано: отдельный шаг оплаты `POST /orders/{id}/pay` с резервом на 15 минут (ORD-7/8/15/16, ленивая «cron»-отмена на запросах тенанта), номер `FM-ГГГГММДД-NNNN`, даты `+04:00`, самовывоз, получатель, роли продавца-админа (`/admin/*`, видит все заказы тенанта) и поддержки (`/support/*`), возвраты (`refunds`), промокоды корзины (`cart_promos`) и журнал использований с 99 историческими записями BAKU5, MSG-1…42 на языке `Accept-Language`, уровни и сообщения логов (LOG-3/4/6), регистрация с именем/фамилией и проверками ACC-2…7, вход по телефону и блокировка ACC-11, `GET /me`.
Упрощено: базовый путь `/api/lab` (в SRS `…/v1`), нет адресной книги (ACC-16), почты (ACC-9, ACC-13, ORD-13, ORD-17), отзывов (CAT-13), корзины гостя (CART-1), праздничных дней (DLV-12), авто-отмены невостребованного самовывоза (DLV-10).

## 2а. Интеграция с LMS (SSO, банк заданий, баг-репорты)

Общей БД нет: LMS (`apps/api`) зовёт lab-api по HTTP **с сервера**, каждый вызов подписан HMAC.

**Подпись.** `X-Lab-Signature: sha256=<hex HMAC-SHA256(LAB_LMS_SHARED_SECRET, сырое тело JSON)>`, в теле `ts` (unix-секунды) и `nonce` (16–128 символов). lab-api (`src/lib/lms-auth.ts`): сначала подпись (timing-safe), потом `|now − ts| ≤ 120 с` (`LAB_LMS_MAX_SKEW_SEC`), потом nonce — вставка в `lab_nonces` (PK, повтор → `401 REPLAYED_REQUEST`; старые чистятся). Нет секрета → `503 LMS_DISABLED`. Эндпоинты скрыты из Swagger, не пишутся в журнал M15, лимит `LAB_LMS_RATE_LIMIT_MAX`/мин.

| lab-api (HMAC) | Что делает |
|---|---|
| `POST /api/lab/tenants/lms` `{lmsUserId, role: student\|teacher, displayName, groupId?, courseId, release?, ts, nonce}` | Идемпотентно: тенант по `externalId = lms:<courseId>:<lmsUserId>` (нет — создаёт и сидирует). Тенант следует релизу группы (`lab_groups`, по умолчанию 1.0); `release` учитывается только от учителя и переводит всю группу. Возвращает tenant token на `LAB_LMS_TOKEN_TTL` (12 ч) |
| `POST /api/lab/groups/release` `{groupId, release}` | Релиз группы → все её тенанты |
| `POST /api/lab/reports/match` `{lmsUserId, courseId, groupId?, report, alreadyFoundIds}` | `matchReport` (активные баги релиза тенанта, окружение stage = надмножество) + `reportQuality` |

| LMS `apps/api` (`/api/futuremart`) | Кто | Что |
|---|---|---|
| `POST /session` `{courseId, locale, groupId?}` | студент курса (не DROPPED, тестовые — тоже) / учитель курса | hand-off → `{url: <FUTUREMART_STAGE_URL>/<locale>?tenant=<token>, prodUrl, docsUrl}` |
| `POST /reset` `{courseId}` | то же | hand-off + `POST /api/lab/reset` с токеном |
| `GET /lessons/:lessonId` | студент (урок открыт) / учитель | показывать ли блок «Стенд FutureMart» (курс в `futuremart.courses` и у урока есть задания) |
| `GET /lessons/:lessonId/tasks`, `POST /lessons/:lessonId/tasks/:templateId/issue` | учитель/админ курса | банк заданий; «Выдать группе» → `Assignment` урока (заголовок `<код> · …`, maxScore 100), одно на шаблон (`assignments.taskTemplateId` UNIQUE → повтор `409 ALREADY_ISSUED`) |
| `POST /groups/:groupId/release` `{release}` | учитель/админ курса | релиз группы на стенде |
| `POST /reports`, `GET /reports/my` | студент | баг-репорт → вердикт `found / duplicate / not_a_bug / unknown` + рубрика качества. **Id бага, причины и кандидаты студенту не отдаются.** Стенд недоступен → сохраняется `unknown` для учителя |
| `GET /courses/:courseId/reports?verdict&groupId&format=csv`, `PATCH /reports/:id` | учитель/админ курса | список, счётчики по студентам (найдено / ложные), переопределение вердикта, CSV |

Витрина (`apps/lab-web/src/lib/lab-context.tsx`) уже сохраняет `?tenant=` и убирает его из адресной строки. Токен короткоживущий (12 ч): по истечении студент снова жмёт «Открыть стенд» в уроке — тенант и данные те же.

Банк заданий: `npx tsx apps/api/scripts/import-futuremart-tasks.ts` — `docs/qa-lab/teacher/lesson-blocks/<код>.futuremart_tasks.json` → `lesson_task_templates` (урок по метке `<!-- qa-import:<код> -->`), `<код>.md` → блок `<!-- futuremart:start -->…<!-- futuremart:end -->` в `Lesson.teacherGuide` (заменяется при повторном импорте, остальной план не трогается; `import-qa-course.mjs` этот блок сохраняет). Хосты `stage.lab.futureup.az` / `lab.futureup.az` в текстах заменяются на `FUTUREMART_STAGE_URL` / `FUTUREMART_PROD_URL`.

## 3. Движок багов

### Каталог
Схема записи (`packages/lab-bugs/src/types.ts`, имена полей = ключи YAML): `id, module, category?, title, requirement[], release{introduced, fixed|null}, severity, priority, difficulty 1–5, techniques[], found_by[], lessons[] (строки «1.9»), steps[], expected, actual, keywords[], not_a_bug_lookalikes[], implementation_hint, teacher_note`, опционально `prod: true|false`.
- id: `^BUG-(ACC|CAT|CART|PROMO|DLV|ORD|API|LOG|DB)-\d{2,3}$` — не пересекается с id требований SRS (`CART-7`). Старые id без префикса (`CART-07`) нормализуются в `BUG-CART-07`.
- `category`: validation | business | state | ui | incident | api | db | logs.
Файл — список багов или `{ version, bugs: [...] }`. Валидация zod с понятными ошибками (id, поле, причина). Какой файл грузится: `LAB_BUGS_CATALOG` → `packages/lab-bugs/catalog.yaml` → `catalog.sample.yaml`. Проверено: полный каталог команды курса (60 багов) грузится без ошибок, матчер узнаёт все 60 эталонных репортов как `found` и все 72 look-alike как `not_a_bug`.

### Активация
- Баг активен, если `introduced ≤ release < fixed` (`fixed: null` — не исправлен). Релизы сравниваются численно (`1.2 < 1.10`).
- **Prod-окружение** (`lab.futureup.az`): остаются только баги с `prod: true` **или** `difficulty ≥ 3` («лёгкие баги поймали до релиза»); `prod: false` исключает баг всегда. Порог и учёт флага настраиваются: `LAB_PROD_MIN_DIFFICULTY` (по умолчанию 3), `LAB_PROD_INCLUDE_FLAGGED` (по умолчанию true).
- Переопределения тенанта: `bugOverrides: { enable: [...], disable: [...] }` (disable сильнее).
- Окружение запроса: `LAB_ENV_BY_HOST` (`lab.futureup.az=prod,stage.lab.futureup.az=stage`) важнее настройки тенанта. Так один и тот же студент видит «stage против prod» на двух адресах.

### `bug()` в коде
На каждый запрос открывается контекст AsyncLocalStorage (хук `onRequest`), после определения тенанта в него кладётся набор активных багов. Код приложения:
```ts
if (bug('BUG-CAT-07')) { /* багованная ветка */ } else { /* правильное поведение */ }
```
Вне контекста все баги выключены. Неизвестный id → выключен + одно предупреждение в лог. **Хуки:** подключены все 60 багов каталога. 55 — в apps/lab-api (`bug('BUG-…')` рядом с правильной веткой), 5 витринных (BUG-ACC-10, CAT-01, CAT-06, CART-03, CART-13) — в apps/lab-web: `GET /api/lab/tenant` отдаёт непрозрачную карту `features` (одни и те же ключи на всех релизах, без id и названий багов), соответствие ключей — `apps/lab-api/src/lib/ui-features.ts` ↔ `apps/lab-web/src/lib/ui-features.ts`. Проверка учителя по каждому багу — `docs/qa-lab/teacher/bug-verification.md`; автотесты — `apps/lab-api/test/bugs-*.test.ts`, `ui-features.test.ts`.

### Проверка баг-репортов (бесплатно, без ИИ)
`matchReport(report, catalog, { activeIds, alreadyFoundIds })` → `found | duplicate | not_a_bug | unknown` + `bugId`, `score`, `reasons[]` (по-русски), `candidates[]`.
- Нормализация ru/az/en: регистр, свёртка ə/ı/ö/ü/ğ/ş/ç/İ/ё, стоп-слова, лёгкий стемминг (снятие окончания + обрезка до 6 букв), отрицания («не», «нельзя», «not», «deyil», «-mir»).
- Сильные сигналы: суммы и числа (`10,50` = `10.5`), промокоды (`FIRST10`).
- Счёт: ключевые слова каталога 45% · точные значения 25% · пересечение текста 30% (без точных значений — 60/40) ± 0,1 за совпадение модуля из формы.
- `not_a_bug`: репорт описывает ожидаемое поведение из `not_a_bug_lookalikes` лучше, чем эталонный заголовок ближайшего бага (с учётом отрицаний и точных значений).
- `unknown` (к учителю): низкий счёт, два почти равных кандидата, или баг есть в каталоге, но не активен в релизе студента.
`reportQuality(report)` — рубрика 0–100: заголовок 20 · шаги 25 · ожидаемый 15 · фактический 15 · окружение/сборка 15 · severity+priority 10, с комментариями по-русски к каждой потере баллов.

## 4. API (кратко)

Все пути под `/api/lab`. Полная спецификация — Swagger `/api/lab/docs` (JSON: `/api/lab/docs/json`).
- Песочница: `POST /tenants/dev`, `GET|PATCH /tenant`, `POST /reset`, `GET /health`.
- Покупатель: `POST /auth/register`, `POST /auth/login`, `GET /auth/me`.
- Каталог: `GET /categories`, `GET /products?q&category&seller&minPrice&maxPrice&minRating&inStock&sort&page&limit&lang`, `GET /products/{id|FM-артикул}`.
- Корзина: `GET|DELETE /cart`, `POST /cart/items`, `PATCH|DELETE /cart/items/{productId}`, `POST|DELETE /cart/promo`.
- Доставка: `GET /delivery/districts`, `GET /delivery/slots`, `POST /delivery/quote`.
- Заказы: `POST /orders` (checkout), `GET /orders`, `GET /orders/{id|номер}`, `POST /orders/{id}/cancel`, `POST /orders/{id}/advance` (симуляция склада/курьера).
- Логи (M15): `GET /logs?requestId=req_…` — только свой тенант; тело запроса хранится с маскировкой паролей, токенов, CVV, номер карты → `**** 4242`.
- Каждый ответ: заголовок `X-Request-Id`; ошибки: `{ "error": { "code", "message", "field"?, "fields"?, "requestId" }, "requestId" }` (совместимо и с контрактом задачи, и с SRS API-4).
- Деньги — строки с 2 знаками (`"24.90"`, SRS API-6); пагинация по умолчанию 24 (API-3); фильтры каталога `priceMin`, `priceMax`, `rating`, `district`.
- Тестовые карты (ORD-15): `4111 1111 1111 1111`, `5555 5555 5555 4444` — успех; `4000 0000 0000 0002` — отказ (402); другой валидный номер — 422 `CARD_NOT_TEST`; номер без Luhn — 400.

Безопасность: helmet, CORS только для `LAB_CORS_ORIGINS`, rate limit на тенант (`LAB_RATE_LIMIT_MAX`/мин, отдельно вход/регистрация и сидирование), секреты только из env, в проде сервер не стартует без `LAB_JWT_SECRET` ≥ 32 символов. Заложенные баги живут только внутри песочницы тенанта; домен стенда отдельный, cookie LMS недоступны.

## 5. Локальный запуск

```bash
PUPPETEER_SKIP_DOWNLOAD=1 npm install
createdb futuremart                                   # локальный Postgres
cp apps/lab-api/.env.example apps/lab-api/.env        # LAB_DATABASE_URL=postgresql://<user>@localhost:5432/futuremart
npm run db:deploy -w apps/lab-api                     # миграции
npm run dev:lab                                       # lab-bugs build → lab-api :4100 + lab-web :3100
```
Открыть http://localhost:3100 → «Создать dev-стенд». Swagger: http://localhost:4100/api/lab/docs.

Тесты:
```bash
npm run test -w packages/lab-bugs     # unit: каталог, активация, bug(), матчер, рубрика
npm run test -w apps/lab-api          # интеграционные, создаёт БД futuremart_test на localhost
npm run test:lab                      # оба
```
Интеграционные тесты работают только с БД, чьё имя оканчивается на `_test`, и только на localhost.

## 6. Окружения

| Адрес | Окружение | Что видит студент |
|---|---|---|
| `stage.lab.futureup.az` | stage | Все баги релиза группы |
| `lab.futureup.az` | prod | Тот же релиз, но только «тяжёлые» баги (≥3★) и помеченные `prod: true` |

Релиз задаётся на тенанте (позже — на группе в LMS одной кнопкой).

## 7. План выкладки (НЕ выполнено — требует явного «да» владельца)

Сервер тот же (Hetzner, `/root/app`, pm2 + nginx), процессы и БД отдельные.

### 7.1 Postgres
```bash
sudo -u postgres psql -c "CREATE ROLE futuremart LOGIN PASSWORD '<сгенерировать>';"
sudo -u postgres createdb -O futuremart futuremart
# роль futuremart не получает прав на БД LMS
```

### 7.2 Переменные окружения
`/root/app/apps/lab-api/.env` (права 600):
```
NODE_ENV=production
LAB_DATABASE_URL=postgresql://futuremart:<пароль>@127.0.0.1:5432/futuremart?schema=public
LAB_JWT_SECRET=<openssl rand -hex 32>
LAB_HOST=127.0.0.1
LAB_PORT=4100
LAB_CORS_ORIGINS=https://lab.futureup.az,https://stage.lab.futureup.az
LAB_ENV_BY_HOST=lab.futureup.az=prod,stage.lab.futureup.az=stage
LAB_ALLOW_DEV_TENANTS=true          # пока нет SSO с LMS; выключить после
LAB_ADMIN_KEY=<openssl rand -hex 24>
TRUST_PROXY=127.0.0.1
```
`/root/app/apps/lab-web/.env.local`: `NEXT_PUBLIC_LAB_DEV_TENANTS=true` (до SSO).

### 7.3 Сборка и процессы
```bash
cd /root/app && git pull --ff-only
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
npm run build -w packages/lab-bugs
npm run build -w apps/lab-api && npm run db:deploy -w apps/lab-api
npm run build -w apps/lab-web
pm2 start apps/lab-api/dist/server.js --name futuremart-api --cwd /root/app/apps/lab-api
pm2 start /root/app/node_modules/.bin/next --name futuremart-web --cwd /root/app/apps/lab-web -- start -p 3100 -H 127.0.0.1
pm2 save
```
Обновление: те же build-шаги + `pm2 restart futuremart-api futuremart-web`. Процессы LMS (`futureup-web`, `futureup-api`) не трогаются.

### 7.4 nginx
`/etc/nginx/sites-available/futuremart` (+ симлинк в `sites-enabled`, `nginx -t && systemctl reload nginx`):
```nginx
server {
    listen 80;
    listen 443 ssl;   # сертификат: см. 7.5
    server_name lab.futureup.az stage.lab.futureup.az;
    # ssl_certificate / ssl_certificate_key — см. 7.5

    client_max_body_size 1m;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location /api/lab/ {
        proxy_pass http://127.0.0.1:4100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```
`Host` обязателен: по нему API выбирает окружение (prod/stage).

### 7.5 DNS в Cloudflare (добавляет владелец)
| Тип | Имя | Значение | Proxy |
|---|---|---|---|
| A | `lab` | IP сервера Hetzner (тот же, что у futureup.az) | Proxied (оранжевое облако) |
| A | `stage.lab` | тот же IP | **см. ниже** |

**Важно про TLS:** бесплатный Universal SSL Cloudflare покрывает `futureup.az` и `*.futureup.az`, но **не** поддомены второго уровня вроде `stage.lab.futureup.az`. Варианты:
1. `stage.lab` — **DNS only** (серое облако) + сертификат Let's Encrypt на сервере: `certbot --nginx -d stage.lab.futureup.az` (и `-d lab.futureup.az`, если `lab` тоже держать без прокси);
2. включить Advanced Certificate Manager в Cloudflare (платно) и оставить прокси;
3. переименовать stage в одноуровневый `lab-stage.futureup.az` (покрывается Universal SSL, прокси бесплатно) — в коде меняется только `LAB_ENV_BY_HOST` и `LAB_CORS_ORIGINS`.

Для `lab.futureup.az` с прокси достаточно существующей схемы futureup.az (Origin-сертификат Cloudflare `*.futureup.az` или Let's Encrypt).

### 7.6 Откат
`pm2 delete futuremart-api futuremart-web && pm2 save`, удалить конфиг nginx и DNS-записи. LMS не зависит от стенда.

### 7.7 Интеграция с LMS (env + миграции)
Сгенерировать один секрет: `openssl rand -hex 32` и вписать **одно и то же значение** в оба файла.

`/root/app/apps/lab-api/.env` — добавить:
```
LAB_LMS_SHARED_SECRET=<секрет>
LAB_LMS_TOKEN_TTL=12h
LAB_ALLOW_DEV_TENANTS=false        # после включения SSO dev-стенды больше не нужны
```
`/root/app/apps/api/.env` — добавить:
```
FUTUREMART_API_URL=http://127.0.0.1:4100
LAB_LMS_SHARED_SECRET=<тот же секрет>
FUTUREMART_STAGE_URL=https://lab-stage.salesbot.az
FUTUREMART_PROD_URL=https://lab.salesbot.az
```
`/root/app/apps/lab-web/.env.local`: `NEXT_PUBLIC_LAB_DEV_TENANTS=false` (кнопка «Создать dev-стенд» скрыта).

Порядок:
```bash
cd /root/app && git pull --ff-only && PUPPETEER_SKIP_DOWNLOAD=1 npm ci
npm run build -w packages/lab-bugs
npm run db:deploy -w apps/lab-api && npm run build -w apps/lab-api          # миграция 20261201120000_lms_sso
(cd apps/api && npx prisma migrate deploy && npx prisma generate && npm run build)   # миграция 20261201120000_futuremart_link
(cd apps/api && npx tsx scripts/import-futuremart-tasks.ts --dry-run && npx tsx scripts/import-futuremart-tasks.ts)
npm run build -w apps/web && npm run build -w apps/lab-web
pm2 restart futuremart-api futuremart-web futureup-api futureup-web
```
Проверка: `curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:4100/api/lab/tenants/lms -H 'content-type: application/json' -d '{}'` → `401` (подпись обязательна); в LMS у студента группы «QA — поток 1» на уроке 1.9 — блок «Стенд FutureMart» → «Открыть стенд».

## 8. Что дальше (этап 1 → полный MVP)
- Настоящий `catalog.yaml` (60 багов) и хуки под его id; варианты багов для разных потоков.
- ~~SSO из LMS, блок «Стенд» на странице урока, проверка репортов в LMS~~ — сделано, см. 2а.
- Read-only роль Postgres с RLS для уроков SQL, страница ошибок (M15), M1 (восстановление пароля, адреса, 2FA).
