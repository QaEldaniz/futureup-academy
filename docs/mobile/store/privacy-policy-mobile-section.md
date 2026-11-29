# Privacy policy — “Mobile application” section and the account deletion page (for owner review)

Generated from the site content (`apps/web/src/content/legal/{az,ru,en}.json`): the privacy policy section
`mobile-app` (published at https://futureup.az/privacy#mobile-app, `/ru/privacy#mobile-app`, `/en/privacy#mobile-app`)
and the page https://futureup.az/account-deletion (`/ru/…`, `/en/…`). The rest of the policy is unchanged; its revision date is now 30.11.2026.
To change a text, edit the JSON files (the site renders them) and regenerate or update this copy.

**Decisions confirmed by the owner (30.11.2026):**

1. The app is for students **aged 16 and over** and is not designed for children (stated in the section intro).
2. Data is deleted or anonymised **within 30 days** of a request.
3. Kept after deletion: certificate records; contract and payment documents as required by law; grades/attendance only if required by law or the contract.
4. Contacts: `info@futureup.az`, `+994 55 333 85 75` (rendered from `messages/*.json → contact`).

Operational notes: admins get an in-app notification for each request (`POST /api/student/account/delete-request`); the data itself is deleted/anonymised manually (no automatic purge job), and the student is notified by email when done. The website LMS profile has no “Delete account” button yet (planned in M1-03), so the page offers the app and email. Sentry retention “no more than 90 days” holds for Sentry's standard plans.

## AZ — Azərbaycan dili

### Privacy policy, section 12 — Mobil tətbiq

Bu bölmə iOS və Android üçün FutureUp Academy mobil tətbiqinə aiddir. Tətbiq yalnız məktəbin 16 yaş və yuxarı tələbələri üçündür və uşaqlar üçün nəzərdə tutulmayıb. Hesabları məktəb yaradır, tətbiqdə qeydiyyatdan keçmək mümkün deyil. Siyasətin qalan müddəaları tətbiqə də şamil olunur. Burada tətbiqin əlavə etdiyi məqamlar təsvir olunur.

- Push-bildirişlər. Bildirişlərə icazə versəniz, tətbiq serverimizə telefonunuzdakı tətbiqin push-tokenini, platformanı (iOS və ya Android), tətbiqin versiyasını və tətbiqin dilini göndərir. Token yalnız dərslər, tapşırıqlar, qiymətlər, son tarixlər və günlük hədəf barədə bildirişlər üçün istifadə olunur. Token hesabdan çıxanda, hesab deaktiv edildikdə və ya silindikdə, həmçinin bildiriş xidməti tokenin artıq etibarlı olmadığını bildirdikdə silinir. Bildirişləri istənilən vaxt telefonun parametrlərində söndürə bilərsiniz. Dərs xatırlatmalarını tətbiqin profilində də söndürmək olar.
- Kamera, fotolar və fayllar. Tətbiq kameranı, foto qalereyanı və ya faylları yalnız siz tapşırığa nəsə əlavə etmək istədikdə açır. Yalnız seçdiyiniz foto və ya fayl yüklənir; tətbiq başqa heç nəyə baxmır və heç nə yükləmir. Yüklənmiş fayllar Cloudinary-də hesabınız üçün ayrıca qovluqda saxlanılır. Onları hər hansı digər təhvil verilmiş iş kimi müəllimləriniz və məktəb rəhbərliyi görür. Tətbiq səs yazmır.
- Face ID / barmaq izi. Biometrik kilid açmanı aktivləşdirsəniz, yoxlamanı telefonun əməliyyat sistemi aparır. Tətbiq yalnız nəticəni (uğurlu və ya uğursuz) alır. Biometrik məlumatlar telefondan kənara çıxmır və bizim onlara çıxışımız yoxdur.
- Tədris fəaliyyəti. Tətbiq açıq olduğu müddətdə bölmələr, kurslar və dərslər üzrə aktiv və passiv vaxtı — saytdakı LMS kimi — hesablayır və təxminən dəqiqədə bir dəfə serverə göndərir. Tətbiq arxa planda olduğu vaxt hesablanmır. Bu vaxt, həmçinin keçilmiş dərslər, testlər və təhvil verilmiş tapşırıqlar irəliləyiş, günlər seriyası və günlük hədəf üçün istifadə olunur. Seriya parametrləri (günlük hədəf, saat qurşağı, xatırlatma saatı, tətil tarixləri) hesabınızda saxlanılır.
- Nasazlıq diaqnostikası. Xətaları tapıb aradan qaldırmaq üçün tətbiq Sentry-yə nasazlıq və performans hesabatları göndərir: nə baş verdiyi, tətbiqin versiyası, cihazın modeli və əməliyyat sisteminin versiyası, həmçinin xətadan dərhal əvvəlki ekranlar və sorğular (məzmunu olmadan). Hesabatlar yalnız hesabın daxili nömrəsi ilə əlaqələndirilir. Onlarda adınız, e-poçtunuz, parolunuz, giriş tokenləri və işlərinizin məzmunu olmur.
- Telefondakı məlumatlar. Giriş tokenləri telefonun qorunan yaddaşında (iOS-da Keychain, Android-də Keystore) saxlanılır. Cavab qaralamaları və tətbiq parametrləri yalnız telefonda saxlanılır. Qaralamalar hesabdan çıxanda silinir.
- Texniki məlumatlar. Tətbiqə daxil olanda və onunla işləyəndə server təhlükəsizlik jurnalında tətbiqin versiyasını, IP ünvanını və cihazın identifikasiya sətrini (User-Agent) qeyd edir — sayt üçün olduğu kimi.

Bildirişlər Expo push-xidməti və Apple və Google bildiriş xidmətləri vasitəsilə çatdırılır. Nasazlıq hesabatlarını Sentry emal edir. Bu xidmətlər yalnız öz funksiyaları üçün lazım olan məlumatları alır.

Tətbiqdə reklam və daxili alışlar yoxdur. Tətbiq sizi digər şirkətlərin tətbiqlərində və saytlarında izləmir, reklam identifikatorlarından istifadə etmir. Biz məlumatları satmırıq.

Hesabın silinməsi: tətbiqdə «Profil» → «Hesabı sil» bölməsini açın və təsdiqləyin. Hesab dərhal deaktiv edilir: bütün cihazlarda hesabdan çıxış edilir, push-tokenlər silinir. Daha sonra 30 gün ərzində məktəb məlumatlarınızı silir və ya şəxsiyyətsizləşdirir — qanuna və ya müqaviləyə əsasən saxlamağa borclu olduğumuz məlumatlar istisna olmaqla (məsələn, verilmiş sertifikatlar barədə məlumatlar). Silinməni tətbiq olmadan da tələb etmək olar — hesabın silinməsi səhifəsinə baxın:

*[link: Hesabı necə silmək olar → /account-deletion]*

Tətbiq məlumatlarının saxlanma müddətləri: push-tokenlər hesabdan çıxana və ya hesab silinənə qədər saxlanılır (yalnız son istifadə olunan 10 cihaz saxlanılır). Nasazlıq hesabatları saxlanma müddəti bitdikdən sonra (ən çoxu 90 gün) Sentry-də avtomatik silinir. Tədris və fəaliyyət məlumatları «Məlumatları nə qədər saxlayırıq» bölməsində təsvir olunduğu kimi saxlanılır.

Tətbiq və məlumatlarınızla bağlı suallar üçün aşağıdakı «Əlaqə» bölməsindəki əlaqə vasitələrindən istifadə edin.

### Page /account-deletion — Hesabın silinməsi

_FutureUp Academy hesabını (mobil tətbiq və LMS) necə silmək olar və məlumatlarınızla nə baş verir._

#### 1. Tətbiqdə silmək

Telefonunuzda FutureUp Academy tətbiqi quraşdırılıbsa:

- tətbiqi açın və hesaba daxil olun;
- «Profil» bölməsinə keçin;
- «Hesabı sil» düyməsinə toxunun;
- «Sil» düyməsinə toxunaraq təsdiqləyin.

Hesab dərhal deaktiv edilir və bütün cihazlarda hesabdan çıxış edilir. Bu hesabla tətbiqə və ya saytdakı LMS-ə bir daha daxil olmaq mümkün olmayacaq.

#### 2. Tətbiq olmadan sorğu

Tətbiq artıq sizdə yoxdursa və ya daxil ola bilmirsinizsə, hesabın qeydiyyatda olduğu e-poçt ünvanından bizə yazın. Məktubun mövzusu — «Hesabın silinməsi»; tam adınızı və kursunuzu və ya qrupunuzu göstərin. Başqa ünvandan yazsanız, hesabın sizə məxsus olduğunu təsdiqləməyi xahiş edə bilərik. 18 yaşdan kiçik tələbə üçün sorğunu valideyn və ya qanuni nümayəndə göndərə bilər.

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

#### 3. Nə silinir

Sorğudan sonra 30 gün ərzində məktəb hesabın fərdi məlumatlarını silir və ya şəxsiyyətsizləşdirir:

- profil: ad, e-poçt, telefon nömrəsi və parolun heşi;
- təhvil verilmiş işlər: cavab mətnləri, keçidlər və yüklənmiş fayllar;
- quiz və test cavabları, dərslər üzrə irəliləyiş, nailiyyətlər və təcrübə xalları;
- LMS-də və tətbiqdə vaxt və fəaliyyət, günlər seriyası və günlük hədəf məlumatları;
- Süni intellekt müəllimi ilə yazışmalar və bildirişlər;
- bütün cihazlardakı push-tokenlər və sessiyalar (dərhal silinir).

Silinmə başa çatdıqda bunu e-poçt ilə bildiririk.

#### 4. Nə saxlanıla bilər

- verilmiş sertifikatlar barədə məlumatlar (ad, kurs, tarix və sertifikat nömrəsi) — sertifikatı QR-kod vasitəsilə yoxlamaq mümkün olsun deyə;
- müqavilə, ödəniş sənədləri və qiymət və ya davamiyyət qeydləri — yalnız qanun və ya müqavilə onların saxlanılmasını tələb etdikdə və yalnız tələb olunan müddət ərzində;
- silinmə sorğusunun özü barədə qeyd — onun yerinə yetirildiyinin sübutu kimi;
- sizi müəyyən etməyə imkan verməyən şəxsiyyətsizləşdirilmiş statistika.

Ehtiyat nüsxələrdəki məlumatlar adi ehtiyat nüsxə dövrü ərzində yenisi ilə əvəzlənir.

#### 5. Fikrinizi dəyişdiniz?

Silinmə başa çatmayana qədər məktəblə əlaqə saxlayın — hesaba girişi bərpa edə bilərik. Silindikdən sonra məlumatları bərpa etmək mümkün deyil.

#### 6. Əlaqə

Hesabın və məlumatlarınızın silinməsi ilə bağlı suallar:

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

*[link: Məxfilik Siyasəti → /privacy]*

---

## RU — Русский

### Privacy policy, section 12 — Мобильное приложение

Этот раздел относится к мобильному приложению FutureUp Academy для iOS и Android. Приложение предназначено только для студентов школы в возрасте от 16 лет и не рассчитано на детей. Аккаунты создаёт школа, зарегистрироваться в приложении нельзя. Остальные положения политики действуют и для приложения. Здесь описано то, что приложение добавляет.

- Push-уведомления. Если вы разрешите уведомления, приложение передаёт нашему серверу push-токен приложения на вашем телефоне, платформу (iOS или Android), версию приложения и язык приложения. Токен используется только для уведомлений об уроках, заданиях, оценках, дедлайнах и дневной цели. Токен удаляется при выходе из аккаунта, при деактивации или удалении аккаунта, а также когда сервис уведомлений сообщает, что токен больше не действует. Уведомления можно в любой момент отключить в настройках телефона. Напоминания об учёбе также отключаются в профиле приложения.
- Камера, фото и файлы. Приложение открывает камеру, галерею или файлы только тогда, когда вы сами прикрепляете что-то к заданию. Загружается только выбранное вами фото или файл; ничего другого приложение не просматривает и не загружает. Загруженные файлы хранятся в Cloudinary в отдельной папке вашего аккаунта. Их видят ваши преподаватели и администрация школы, как и любую другую сданную работу. Приложение не записывает звук.
- Face ID / отпечаток пальца. Если вы включите разблокировку по биометрии, проверку выполняет операционная система телефона. Приложение получает только результат (успех или отказ). Биометрические данные не покидают телефон, у нас нет к ним доступа.
- Учебная активность. Пока приложение открыто, оно считает активное и пассивное время по разделам, курсам и урокам — так же, как LMS на сайте, — и примерно раз в минуту отправляет его на сервер. Время, когда приложение свёрнуто, не учитывается. Это время, а также пройденные уроки, тесты и сданные задания используются для прогресса, серии дней и дневной цели. Настройки серии (дневная цель, часовой пояс, час напоминания, даты каникул) хранятся в вашем аккаунте.
- Диагностика сбоев. Чтобы находить и исправлять ошибки, приложение отправляет в Sentry отчёты о сбоях и производительности: что произошло, версию приложения, модель устройства и версию операционной системы, а также экраны и запросы непосредственно перед ошибкой (без их содержимого). Отчёты связаны только с внутренним номером аккаунта. В них нет вашего имени, e-mail, пароля, токенов входа и содержимого ваших работ.
- Данные на телефоне. Токены входа хранятся в защищённом хранилище телефона (Keychain на iOS, Keystore на Android). Черновики ответов и настройки приложения хранятся только на телефоне. Черновики удаляются при выходе из аккаунта.
- Технические данные. При входе и работе в приложении сервер записывает в журнал безопасности версию приложения, IP-адрес и строку идентификации устройства (User-Agent) — так же, как для сайта.

Уведомления доставляются через push-сервис Expo и сервисы уведомлений Apple и Google. Отчёты о сбоях обрабатывает Sentry. Эти сервисы получают только данные, необходимые для их работы.

В приложении нет рекламы и встроенных покупок. Приложение не отслеживает вас в приложениях и на сайтах других компаний и не использует рекламные идентификаторы. Мы не продаём данные.

Удаление аккаунта: в приложении откройте «Профиль» → «Удалить аккаунт» и подтвердите. Аккаунт сразу деактивируется: выполняется выход на всех устройствах, push-токены удаляются. Затем в течение 30 дней школа удаляет или обезличивает ваши данные, кроме тех, которые мы обязаны хранить по закону или по договору (например, сведения о выданных сертификатах). Запросить удаление можно и без приложения — см. страницу об удалении аккаунта:

*[link: Как удалить аккаунт → /account-deletion]*

Сроки хранения данных приложения: push-токены хранятся до выхода из аккаунта или его удаления (хранятся только 10 последних использованных устройств). Отчёты о сбоях автоматически удаляются в Sentry по истечении срока хранения (не более 90 дней). Учебные данные и данные об активности хранятся так, как описано в разделе «Сколько мы храним данные».

Вопросы о приложении и ваших данных: используйте контакты из раздела «Контакты» ниже.

### Page /account-deletion — Удаление аккаунта

_Как удалить аккаунт FutureUp Academy (мобильное приложение и LMS) и что происходит с вашими данными._

#### 1. Удаление в приложении

Если на телефоне установлено приложение FutureUp Academy:

- откройте приложение и войдите в аккаунт;
- перейдите на вкладку «Профиль»;
- нажмите «Удалить аккаунт»;
- подтвердите, нажав «Удалить».

Аккаунт сразу деактивируется, выполняется выход на всех устройствах. Войти с этим аккаунтом в приложение или в LMS на сайте больше не получится.

#### 2. Запрос без приложения

Если приложения у вас больше нет или войти не получается, напишите нам с адреса, на который зарегистрирован аккаунт. Тема письма — «Удаление аккаунта», укажите полное имя и курс или группу. Если вы пишете с другого адреса, мы можем попросить подтвердить, что аккаунт ваш. За студента младше 18 лет запрос может отправить родитель или законный представитель.

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

#### 3. Что удаляется

В течение 30 дней после запроса школа удаляет или обезличивает персональные данные аккаунта:

- профиль: имя, e-mail, телефон и хеш пароля;
- сданные работы: тексты ответов, ссылки и загруженные файлы;
- ответы в квизах и тестах, прогресс по урокам, достижения и очки опыта;
- время и активность в LMS и приложении, данные серии дней и дневной цели;
- переписка с ИИ-тьютором и уведомления;
- push-токены и сессии на всех устройствах (удаляются сразу).

Когда удаление завершено, мы сообщаем об этом по e-mail.

#### 4. Что может сохраниться

- сведения о выданных сертификатах (имя, курс, дата и номер сертификата), чтобы сертификат по-прежнему можно было проверить по QR-коду;
- договор, платёжные документы и записи об оценках или посещаемости — только если их хранения требует закон или договор и только в течение требуемого срока;
- запись о самом запросе на удаление — как подтверждение, что он выполнен;
- обезличенная статистика, по которой вас нельзя идентифицировать.

Данные в резервных копиях перезаписываются в обычном цикле резервного копирования.

#### 5. Передумали?

Пока удаление не завершено, свяжитесь со школой — мы можем восстановить доступ к аккаунту. После удаления данные восстановить нельзя.

#### 6. Контакты

Вопросы об удалении аккаунта и ваших данных:

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

*[link: Политика конфиденциальности → /privacy]*

---

## EN — English

### Privacy policy, section 12 — Mobile application

This section applies to the FutureUp Academy mobile app for iOS and Android. The app is only for students of the school aged 16 and over and is not designed for children. Accounts are created by the school, and you cannot register in the app. The rest of this policy applies to the app as well. This section describes what the app adds.

- Push notifications. If you allow notifications, the app sends our server a push token for the app on your phone, the platform (iOS or Android), the app version and the app language. We use the token only to send you notifications about lessons, assignments, grades, deadlines and your daily goal. The token is deleted when you sign out, when the account is deactivated or deleted, and when the notification service reports that it is no longer valid. You can turn notifications off in the phone settings at any time. Study reminders can also be turned off in the app profile.
- Camera, photos and files. The app opens the camera, the photo library or your files only when you choose to attach something to an assignment. Only the photo or file you select is uploaded; the app does not browse or upload anything else. Uploaded files are stored with Cloudinary in a separate folder for your account. Your teachers and the school administration can see them, as with any other submitted work. The app does not record audio.
- Face ID / fingerprint. If you turn on biometric unlock, the check is done by the phone’s operating system. The app gets only the result (success or failure). Biometric data never leaves the phone and we cannot access it.
- Study activity. While the app is open, it counts active and passive time by section, course and lesson, in the same way as the LMS on the website, and sends it to the server about once a minute. Time while the app is in the background is not counted. This time, together with completed lessons, quizzes and submitted assignments, is used for your progress, streak and daily goal. Your streak settings (daily goal, time zone, reminder hour, vacation dates) are stored with your account.
- Crash diagnostics. To find and fix errors, the app sends crash and performance reports to Sentry: what went wrong, the app version, the device model and operating system version, and the screens and requests just before the error (without their contents). Reports are linked only to an internal account number. They do not contain your name, email, password, sign-in tokens or the contents of your work.
- Data on the phone. Sign-in tokens are kept in the phone’s protected storage (Keychain on iOS, Keystore on Android). Drafts of answers and app settings are kept only on the phone. Drafts are deleted when you sign out.
- Technical data. When you sign in and use the app, the server records the app version, the IP address and the device’s browser identification string (User-Agent) in the security log, as it does for the website.

Notifications are delivered through the Expo push service and the Apple and Google notification services. Crash reports are processed by Sentry. These services receive only the data needed for their function.

The app has no advertising and no in-app purchases. It does not track you across other companies’ apps or websites, does not use advertising identifiers, and we do not sell data.

Deleting your account: in the app, open Profile → Delete account and confirm. The account is deactivated at once: you are signed out on all devices and push tokens are deleted. Within 30 days the school then deletes or anonymises your data, except data we must keep by law or under the contract (for example, records of issued certificates). You can also request deletion without the app. See the account deletion page:

*[link: How to delete your account → /account-deletion]*

Retention for app data: push tokens are kept until you sign out or the account is deleted (only the 10 most recently used devices are kept). Crash reports are deleted automatically by Sentry after its retention period (no more than 90 days). Learning and activity data are kept as described in the “How long we keep data” section.

Questions about the app and your data: use the contact details in the “Contact” section below.

### Page /account-deletion — Account deletion

_How to delete your FutureUp Academy account (mobile app and LMS) and what happens to your data._

#### 1. Delete your account in the app

If the FutureUp Academy app is installed on your phone:

- open the app and sign in;
- go to the Profile tab;
- tap Delete account;
- confirm by tapping Delete.

The account is deactivated immediately and you are signed out on all devices. You will not be able to sign in to the app or the LMS on the website with this account again.

#### 2. Request deletion without the app

If you no longer have the app or cannot sign in, send us an email from the address your account is registered with. Use the subject “Account deletion” and include your full name and your course or group. If you write from another address, we may ask you to confirm that the account is yours. A parent or legal guardian can send the request for a student under 18.

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

#### 3. What is deleted

Within 30 days of the request, the school deletes or anonymises the personal data of the account:

- profile: name, email, phone number and password hash;
- submitted work: answer texts, links and uploaded files;
- quiz and test answers, lesson progress, achievements and experience points;
- time and activity in the LMS and the app, streak and daily goal data;
- AI Tutor conversations and notifications;
- push tokens and sessions on all devices (these are deleted immediately).

When deletion is complete, we confirm it by email.

#### 4. What may be kept

- records of issued certificates (name, course, date and certificate number), so that a certificate can still be verified by its QR code;
- the contract, payment documents and grades or attendance records, only where the law or the contract requires the school to keep them, and only for the required period;
- a record of the deletion request itself, as proof that it was fulfilled;
- anonymised statistics that can no longer identify you.

Data in backups is overwritten during the normal backup cycle.

#### 5. Changed your mind?

Until the deletion is complete, contact the school and we can reactivate your account. After deletion, the data cannot be restored.

#### 6. Contact

Questions about deleting your account or your data:

*[contact card: info@futureup.az · +994 55 333 85 75 · link to the Contact page]*

*[link: Privacy Policy → /privacy]*
