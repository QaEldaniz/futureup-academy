# App Store listing — FutureUp Academy (AZ, RU, EN)

Limits are checked by `node docs/mobile/store/check-listing.mjs` (every fenced block marked
`text field=… lang=…` below is measured). Primary language in App Store Connect: **Azerbaijani (az)**,
extra localizations: **Russian (ru)**, **English (U.K. or U.S.)**.

Rules followed: no superlatives or claims we cannot prove ("best", "#1"), no prices, no other platforms
(no "Android", "Google Play"), no mention of other apps' brands in keywords, nothing about features
that are not in build 1.0. If the home-screen widget does not ship in 1.0, delete the widget line from
all three descriptions before submitting.

## App information (not localized)

| Field | Value |
|---|---|
| Bundle ID | `az.futureup.app` |
| SKU | `futureup-academy-ios` (any unique string; not visible to users) |
| Primary category | **Education** |
| Secondary category | none (optional: Productivity) |
| Support URL | `https://futureup.az/contact` |
| Marketing URL | `https://futureup.az` |
| Privacy Policy URL | `https://futureup.az/privacy` (section “Mobile application”; RU `https://futureup.az/ru/privacy`, EN `https://futureup.az/en/privacy`) |
| Copyright | `2026 FutureUp Academy` |
| Price | Free, no in-app purchases |
| Age rating | **16+** (questionnaire gives 4+, raised to 16+ because the app is for students aged 16 and over; see `age-rating.md`) |
| Content rights | “Does your app contain, show, or access third-party content?” → **Yes** (lesson presentations from Google Slides, embedded YouTube videos); “Do you have all necessary rights?” → **Yes** (course materials are the school’s own or used under the provider’s embed terms) |

Per-locale Support/Marketing/Privacy URLs: App Store Connect has one Privacy Policy URL per localization.
Use the AZ URL for az, `/ru/privacy` for ru, `/en/privacy` for en.

---

## AZ — Azərbaycan dili

```text field=name lang=az
FutureUp Academy
```

```text field=subtitle lang=az
Kurslar, dərslər və testlər
```

```text field=promo lang=az
Kurslarınız telefonunuzda: dərsləri keçin, testləri həll edin, tapşırıqları təhvil verin. İrəliləyiş saytdakı LMS ilə ortaqdır.
```

```text field=keywords lang=az
tələbə,dərs,kurs,test,tapşırıq,təhsil,LMS,qiymət,proqramlaşdırma,IT,akademiya,seriya,öyrənmə
```

```text field=whatsnew lang=az
İlk buraxılış: kurslar, dərslər, testlər, tapşırıqlar, qiymətlər, bildirişlər, günlük hədəf və seriya.
```

```text field=description lang=az
FutureUp Academy — FutureUp Academy tələbələri üçün rəsmi tətbiqdir. Kurslarınızı telefonda saytdakı kimi keçin: irəliləyiş tətbiq ilə LMS arasında ortaqdır.

Tətbiqə daxil olmaq üçün məktəbin verdiyi e-poçt və paroldan istifadə edin. Tətbiqdə qeydiyyat yoxdur: hesabı kursa yazılanda məktəb yaradır. Tətbiq 16 yaş və yuxarı tələbələr üçündür.

DƏRSLƏR
• Aktiv kurslar, ümumi irəliləyiş və növbəti dərs bir ekranda
• Dərslər qrupunuzun sırası ilə; bağlı dərslər müəllim açana qədər kilidli qalır
• Təqdimatlar birbaşa tətbiqdə vərəqlənir
• «Tamamlandı» qeydi — irəliləyiş saytda da dərhal görünür

TESTLƏR VƏ İMTAHANLAR
• Bir və ya bir neçə düzgün cavablı suallar, suallar arasında keçid
• Vaxt limiti və cəhdlərin sayı serverdə yoxlanılır
• Nəticə faiz və ballarla, izahlı təhlil, cəhdlərin tarixçəsi
• İnternet kəsiləndə cavablar itmir və bağlantı bərpa olunanda göndərilir

TAPŞIRIQLAR
• Təsvir, şablon və qiymətləndirmə meyarları
• Keçid, mətn və ya fayl ilə təhvil: kameradan foto, qalereyadan şəkil və ya sənəd
• Status, müəllimin qiyməti və şərhi; lazım olduqda yenidən təhvil
• Mətn qaralaması telefonda saxlanılır

QİYMƏTLƏR VƏ BİLDİRİŞLƏR
• Orta bal və kurslar üzrə qiymətlər
• Yeni dərs, yaxınlaşan son tarix və yoxlanılmış iş barədə bildirişlər

MOTİVASİYA
• Günlük hədəf (5, 10 və ya 20 dəqiqə, ya da 1 dərs) və günlər seriyası
• Dondurmalar və «Tətil» rejimi — fasilə seriyanı sıfırlamır
• Ana ekran üçün vidcet: seriya, hədəf və növbəti dərs

RAHATLIQ
• Azərbaycan, rus və ingilis dilləri
• Qaranlıq və işıqlı mövzu
• Saxlanılmış sessiyanı Face ID və ya Touch ID ilə açmaq

Tətbiqdə reklam və alışlar yoxdur. Hesabı Profil bölməsindən silmək olar.

Suallar üçün: info@futureup.az
```

---

## RU — Русский

```text field=name lang=ru
FutureUp Academy
```

```text field=subtitle lang=ru
Курсы, уроки и тесты
```

```text field=promo lang=ru
Ваши курсы в телефоне: проходите уроки, решайте тесты и сдавайте задания. Прогресс общий с LMS на сайте.
```

```text field=keywords lang=ru
студент,урок,курс,тест,задание,обучение,LMS,оценки,программирование,IT,академия,учеба,домашка
```

```text field=whatsnew lang=ru
Первый выпуск: курсы, уроки, тесты, задания, оценки, уведомления, дневная цель и серия дней.
```

```text field=description lang=ru
FutureUp Academy — официальное приложение для студентов FutureUp Academy. Проходите свои курсы на телефоне так же, как на сайте: прогресс общий у приложения и LMS.

Для входа используйте e-mail и пароль, которые выдала школа. Регистрации в приложении нет: аккаунт создаёт школа при записи на курс. Приложение для студентов от 16 лет.

УРОКИ
• Активные курсы, общий прогресс и следующий урок на одном экране
• Уроки в порядке вашей группы; закрытые уроки откроет преподаватель
• Презентации листаются прямо в приложении
• Отметка «Выполнено» — прогресс сразу виден и на сайте

ТЕСТЫ И ЭКЗАМЕНЫ
• Вопросы с одним или несколькими ответами, переход между вопросами
• Лимит времени и число попыток проверяет сервер
• Результат в процентах и баллах, разбор с пояснениями, история попыток
• При обрыве связи ответы не теряются и отправляются, когда сеть вернётся

ЗАДАНИЯ
• Описание, шаблон и критерии оценки
• Сдача ссылкой, текстом или файлом: фото с камеры, снимок из галереи или документ
• Статус, оценка и комментарий преподавателя, повторная сдача
• Черновик текста сохраняется на телефоне

ОЦЕНКИ И УВЕДОМЛЕНИЯ
• Средний балл и оценки по курсам
• Уведомления о новом уроке, близком дедлайне и проверенной работе

МОТИВАЦИЯ
• Дневная цель (5, 10 или 20 минут либо 1 урок) и серия дней
• Заморозки и режим «Каникулы» — перерыв не сбрасывает серию
• Виджет на главном экране: серия, цель и следующий урок

УДОБСТВО
• Азербайджанский, русский и английский языки
• Тёмная и светлая тема
• Разблокировка сохранённой сессии по Face ID или Touch ID

В приложении нет рекламы и покупок. Аккаунт можно удалить в разделе «Профиль».

Вопросы: info@futureup.az
```

---

## EN — English

```text field=name lang=en
FutureUp Academy
```

```text field=subtitle lang=en
Courses, lessons and quizzes
```

```text field=promo lang=en
Your courses on your phone: take lessons, do quizzes and hand in assignments. Progress is shared with the LMS on the website.
```

```text field=keywords lang=en
student,lesson,course,quiz,assignment,learning,LMS,grades,coding,IT,academy,study,homework,streak
```

```text field=whatsnew lang=en
First release: courses, lessons, quizzes, assignments, grades, notifications, daily goal and streak.
```

```text field=description lang=en
FutureUp Academy is the official app for FutureUp Academy students. Take your courses on your phone just as on the website: progress is shared between the app and the LMS.

Sign in with the email and password provided by the school. There is no sign-up in the app: the school creates your account when you enrol in a course. The app is for students aged 16 and over.

LESSONS
• Active courses, overall progress and your next lesson on one screen
• Lessons in your group’s order; locked lessons are opened by your teacher
• Presentations you can swipe through inside the app
• Mark a lesson as done and the progress shows on the website right away

QUIZZES AND EXAMS
• Single- and multiple-choice questions, jump to any question
• Time limits and attempt limits are checked by the server
• Results in percent and points, review with explanations, attempt history
• If the connection drops, your answers are kept and sent when you are back online

ASSIGNMENTS
• Description, template and grading criteria
• Hand in a link, text or a file: a camera photo, an image from your library or a document
• Status, the teacher’s grade and comment, resubmission when allowed
• Text drafts are saved on your phone

GRADES AND NOTIFICATIONS
• Average grade and grades by course
• Notifications about a new lesson, an upcoming deadline or graded work

MOTIVATION
• Daily goal (5, 10 or 20 minutes, or 1 lesson) and a daily streak
• Streak freezes and vacation mode, so a break does not reset your streak
• Home screen widget with your streak, goal and next lesson

CONVENIENCE
• Azerbaijani, Russian and English
• Dark and light theme
• Unlock your saved session with Face ID or Touch ID

No ads and no purchases. You can delete your account in Profile.

Questions: info@futureup.az
```
