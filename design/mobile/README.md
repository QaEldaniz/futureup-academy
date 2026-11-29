# FutureUp Academy: графика мобильного приложения

Иконки, сплэш и материалы для сторов для приложения на Expo (iOS и Android).
Всё собирается скриптом из векторного знака сайта (`apps/web/public/favicon.svg`).
Растровые картинки нигде не увеличиваются. Общий вид всех файлов: `preview.png`.

```
design/mobile/
  assets/   → копировать в apps/mobile/assets/   (попадает в сборку приложения)
  store/    → только для App Store Connect / Google Play Console, в приложение не класть
  generate_assets.py        пересборка всего
  make_store_screenshots.py сборка скриншотов для сторов
  preview.png               контактный лист для проверки
```

## Знак

Белая «F» (глиф Arial Bold, как в `favicon.svg`) и красная стрелка вверх.
Геометрия взята из `favicon.svg` без изменений, с одной правкой: стрелка
сдвинута вправо на 1.6 единицы viewBox. В исходном SVG наконечник стрелки
наезжает на верхнюю перекладину «F». На 32 px этого не видно, на 1024 px
бросается в глаза. Сайт эта правка не затрагивает.

## Цвета

Все цвета взяты из `@theme` в `apps/web/src/app/globals.css`.

| Роль | Hex | Токен |
|---|---|---|
| Фон иконки: диагональный градиент, сверху слева → снизу справа | `#1B2A4A` → `#0B1224` | primary-500 → primary-900 |
| Фон сплэша, сплошной фон adaptive icon | `#0B1224` | primary-900 |
| Стрелка, «Up» в логотипе, цвет уведомлений | `#CC2030` | secondary-500 |
| Выделение в подписях на тёмном фоне (как в hero сайта в тёмной теме) | `#EE6876` | secondary-400 |
| «F», заголовки | `#FFFFFF` | — |
| Подзаголовок в feature graphic | `#C5D0E6` | primary-100 |
| «ACADEMY» на тёмном фоне | `#9BADD3` | primary-200 |
| Свечение на фонах для сторов (как в og-image) | `#F97316` | accent-500 |

**Сверка с текущим конфигом приложения: оба цвета совпадают с брендом, менять не нужно.**
- Фон сплэша `#0B1224` = primary-900. В PWA-манифесте и `themeColor` сайта стоит
  `#0C1729`. Глазом разницы нет. Если нужно точное совпадение со статус-баром
  браузера, можно перевести сайт на `#0B1224`, но это необязательно.
- Цвет уведомлений `#CC2030` = secondary-500. Контраст с белой шторкой 5.5:1.
  В тёмной теме Android сам осветляет акцентный цвет.

Контраст (WCAG):

| Пара | Контраст |
|---|---|
| белая «F» на `#0B1224` | 18.6:1 |
| стрелка `#CC2030` на `#0B1224` | 3.4:1 (для графики нужно ≥ 3:1) |
| стрелка `#CC2030` на `#1B2A4A` (верх градиента, фавикон) | 2.6:1 (слабее всего, но читается за счёт разницы оттенков) |
| диск сплэша `#1B2A4A` на белом | 14.2:1 |
| ободок диска `#3A4D78` на `#0B1224` | 2.2:1 |

Если стрелку на тёмном захочется сделать ярче, есть готовый вариант: `#FF4D4D`
(5.7:1). Этот цвет уже стоит в иконке PWA (`icon-512.png`) и в `og-image.jpg`,
но в токенах темы его нет. Меняется одной константой `RED_500` в генераторе,
только для знака.

## Файлы и куда их подключать

| Файл | Размер | Что это |
|---|---|---|
| `assets/icon.png` | 1024×1024, RGB без альфы | Иконка iOS и App Store. Без скруглений: маску накладывает iOS |
| `assets/adaptive-foreground.png` | 1024×1024, RGBA | Передний слой Android. Ширина знака 37 % слоя: он внутри круга безопасной зоны 66 dp и занимает около 55 % видимой области |
| `assets/adaptive-background.png` | 1024×1024, RGB | Задний слой: тот же градиент, что у iOS |
| `assets/adaptive-monochrome.png` | 1024×1024, RGBA | Белый силуэт для тематических иконок Android 13+. Система берёт только альфа-канал |
| `assets/notification-icon.png` | 96×96, RGBA | Малая иконка уведомлений: чисто белый силуэт, отступ 8 px, края выровнены по пиксельной сетке |
| `assets/splash-icon.png` | 1024×1024, RGBA | Знак в тёмно-синем диске со светлым ободком. Диск занимает 60 % холста и помещается в круглую маску сплэша Android 12+ (2/3). Читается и на `#0B1224`, и на светлом фоне |
| `assets/favicon.png` | 48×48, RGBA | Фавикон для web-сборки Expo: тот же круг, что у сайта, выровнен по сетке |
| `store/play-store-icon.png` | 512×512, RGBA (32-bit) | Иконка для Google Play Console (Play сам скругляет углы). Её не просили, но без неё листинг в Google Play не заполнить |
| `store/feature-graphic-{az,ru,en}.png` | 1024×500, RGB без альфы | Feature graphic для Google Play. Всё важное не ближе 78 px к краям |
| `store/screenshot-frame-iphone-6.9.png` | 1320×2868, RGBA | Шаблон: фон бренда, зона подписи (пунктир) и прозрачный экран в рамке телефона |
| `store/screenshot-frame-android.png` | 1080×1920, RGBA | То же для Google Play |

Конфиг Expo (`app.json` → `expo`; пути считаются от `apps/mobile`):

```json
{
  "icon": "./assets/icon.png",
  "android": {
    "adaptiveIcon": {
      "foregroundImage": "./assets/adaptive-foreground.png",
      "backgroundImage": "./assets/adaptive-background.png",
      "backgroundColor": "#0B1224",
      "monochromeImage": "./assets/adaptive-monochrome.png"
    }
  },
  "web": { "favicon": "./assets/favicon.png" },
  "plugins": [
    ["expo-notifications", {
      "icon": "./assets/notification-icon.png",
      "color": "#CC2030"
    }],
    ["expo-splash-screen", {
      "image": "./assets/splash-icon.png",
      "imageWidth": 160,
      "resizeMode": "contain",
      "backgroundColor": "#0B1224"
    }]
  ]
}
```

- Если указан `backgroundImage`, `backgroundColor` служит запасным вариантом.
  Если нужен сплошной фон без градиента, удалите `backgroundImage` и оставьте
  `backgroundColor: "#0B1224"`.
- Для светлого сплэша меняется только `backgroundColor` (например, `#FFFFFF`
  или `#FAF8F2`): картинка рассчитана на оба варианта. Тёмную тему можно задать
  через `"dark": { "backgroundColor": "#0B1224" }`.
- Подписи к уведомлениям, если они нужны в `app.json` вне плагина: `notification.icon` / `notification.color`, значения те же.

## Скриншоты для сторов

```bash
# один скриншот и одна подпись → оба размера (ios-6.9 и android)
python3 design/mobile/make_store_screenshots.py \
  --shot raw/01-home.png --lang az --caption "Kurslarını *hər yerdə* keç" --out store-shots/

# пакетом: все скриншоты × 3 языка
python3 design/mobile/make_store_screenshots.py --manifest captions.json --out store-shots/
```

```json
[
  {"shot": "raw/01-home.png",
   "caption": {"az": "Kurslarını *hər yerdə* keç", "ru": "Учись *где угодно*", "en": "Learn *anywhere*"}},
  {"shot": "raw/02-quiz.png",
   "caption": {"az": "Testlər və tapşırıqlar\n*bir yerdə*", "ru": "Задания и тесты\n*в одном месте*", "en": "Quizzes and assignments\n*in one place*"}}
]
```

- `*слово*` выделяется цветом secondary-400, `\n` переносит строку.
- Размер шрифта подбирается сам, максимум 3 строки.
- Скриншот вписывается в экран режимом cover. Пропорции экрана как у iPhone
  6.9" (1320×2868), так что скриншоты iPhone 16/17 Pro Max ложатся без обрезки.
  У Android-скриншотов 1080×2400 обрезается меньше 2 %.
- На выходе `out/<lang>/<ios-6.9|android>/<name>.png`, RGB без альфы, как
  требуют оба стора.
- `--targets ios-6.9` или `--targets android` собирает только один размер.

## Пересборка

```bash
python3 design/mobile/generate_assets.py   # ~4 с; перезаписывает assets/, store/, preview.png
```

Нужны Python 3 с Pillow, numpy и fontTools. `npm install` не нужен.

Шрифты:
- Arial Bold: системный в macOS, из него берётся глиф «F».
- Inter Bold и Inter Regular: шрифт сайта (Google Fonts, лицензия OFL). Скрипт
  ищет их в `design/mobile/fonts/`, `~/Library/Fonts`, `/Library/Fonts` и
  `/usr/share/fonts`. Если Inter не найден, подставляется Arial Bold и выводится
  предупреждение. Свой шрифт можно указать флагом `--font`.

Что где меняется:
- пропорции знака: константы `ICON_MARK`, `ADAPTIVE_MARK`, `SPLASH_DISC`, `SPLASH_MARK`;
- слоганы feature graphic: словарь `TAGLINES`.

Слоганы feature graphic. Заголовок взят из hero сайта (`home.hero.title` и `titleHighlight`):
- AZ: «Gələcəyini **bizimlə qur**», подзаголовок «Kurslar, testlər və tapşırıqlar — indi telefonunda»;
- RU: «Построй будущее **вместе с нами**», подзаголовок «Курсы, тесты и задания — теперь в телефоне»;
- EN: «Build your future **with us**», подзаголовок «Courses, quizzes and assignments — now on your phone».

Логотип в feature graphic — это `apps/web/public/images/logo.png`,
перекрашенный под тёмный фон: «Future» белым, «ACADEMY» цветом primary-200.
Он только уменьшен: с 521 до 400 px.
