import type { Lang } from './i18n.js';

/**
 * SRS v1.0 §14: user-facing messages MSG-1…MSG-42. The API returns `error.message` in the language of
 * Accept-Language / ?lang (API-4); ru is the SRS source text, az and en are the localization.
 * Placeholders: {query}, {n}, {x}, {name}, {old}, {new}, {requestId}.
 */
export const MESSAGES = {
  'MSG-1': {
    ru: 'Поле обязательно для заполнения',
    az: 'Bu sahə mütləq doldurulmalıdır',
    en: 'This field is required',
  },
  'MSG-2': {
    ru: 'Используйте от 2 до 50 букв; допустимы пробел, дефис и апостроф',
    az: '2-dən 50-yə qədər hərf istifadə edin; boşluq, defis və apostrof icazəlidir',
    en: 'Use 2 to 50 letters; space, hyphen and apostrophe are allowed',
  },
  'MSG-3': { ru: 'Введите корректный email', az: 'Düzgün e-poçt daxil edin', en: 'Enter a valid email' },
  'MSG-4': { ru: 'Этот email уже зарегистрирован', az: 'Bu e-poçt artıq qeydiyyatdan keçib', en: 'This email is already registered' },
  'MSG-5': {
    ru: 'Введите номер в формате +994 XX XXX XX XX',
    az: 'Nömrəni +994 XX XXX XX XX formatında daxil edin',
    en: 'Enter the number as +994 XX XXX XX XX',
  },
  'MSG-6': {
    ru: 'Этот номер телефона уже зарегистрирован',
    az: 'Bu telefon nömrəsi artıq qeydiyyatdan keçib',
    en: 'This phone number is already registered',
  },
  'MSG-7': {
    ru: 'Пароль должен содержать от 8 до 64 символов, минимум одну букву и одну цифру',
    az: 'Şifrə 8-dən 64-ə qədər simvol, ən azı bir hərf və bir rəqəmdən ibarət olmalıdır',
    en: 'The password must be 8 to 64 characters long and contain at least one letter and one digit',
  },
  'MSG-8': { ru: 'Пароли не совпадают', az: 'Şifrələr uyğun gəlmir', en: 'Passwords do not match' },
  'MSG-9': { ru: 'Регистрация доступна с 16 лет', az: 'Qeydiyyat 16 yaşdan mümkündür', en: 'You must be at least 16 to register' },
  'MSG-10': { ru: 'Введите корректную дату рождения', az: 'Düzgün doğum tarixi daxil edin', en: 'Enter a valid date of birth' },
  'MSG-11': {
    ru: 'Необходимо принять условия использования',
    az: 'İstifadə şərtlərini qəbul etmək lazımdır',
    en: 'You must accept the terms of use',
  },
  'MSG-12': { ru: 'Неверный логин или пароль', az: 'Login və ya şifrə yanlışdır', en: 'Incorrect login or password' },
  'MSG-13': {
    ru: 'Слишком много попыток входа. Повторите через 15 минут',
    az: 'Həddən çox giriş cəhdi. 15 dəqiqədən sonra yenidən cəhd edin',
    en: 'Too many login attempts. Try again in 15 minutes',
  },
  'MSG-14': {
    ru: 'Если аккаунт с таким email существует, мы отправили на него ссылку для восстановления пароля',
    az: 'Bu e-poçtla hesab varsa, ona şifrənin bərpası üçün keçid göndərdik',
    en: 'If an account with this email exists, we have sent it a password reset link',
  },
  'MSG-15': { ru: 'Ссылка недействительна или устарела', az: 'Keçid etibarsızdır və ya köhnəlib', en: 'The link is invalid or has expired' },
  'MSG-16': {
    ru: 'Новый пароль не должен совпадать с текущим',
    az: 'Yeni şifrə cari şifrə ilə eyni olmamalıdır',
    en: 'The new password must differ from the current one',
  },
  'MSG-17': { ru: 'Введите минимум 2 символа', az: 'Ən azı 2 simvol daxil edin', en: 'Enter at least 2 characters' },
  'MSG-18': {
    ru: 'По запросу «{query}» ничего не найдено',
    az: '«{query}» sorğusu üzrə heç nə tapılmadı',
    en: 'Nothing found for “{query}”',
  },
  'MSG-19': {
    ru: 'Минимальная цена не может быть больше максимальной',
    az: 'Minimum qiymət maksimum qiymətdən böyük ola bilməz',
    en: 'The minimum price cannot be greater than the maximum price',
  },
  'MSG-20': { ru: 'Доступно только {n} шт.', az: 'Yalnız {n} əd. mövcuddur', en: 'Only {n} pcs available' },
  'MSG-21': {
    ru: 'Минимальная сумма заказа — 10,00 ₼. Добавьте товаров ещё на {x} ₼',
    az: 'Minimum sifariş məbləği — 10,00 ₼. Daha {x} ₼ məbləğində məhsul əlavə edin',
    en: 'The minimum order is 10,00 ₼. Add items for {x} ₼ more',
  },
  'MSG-22': { ru: 'Промокод не найден', az: 'Promokod tapılmadı', en: 'Promo code not found' },
  'MSG-23': { ru: 'Срок действия промокода истёк', az: 'Promokodun müddəti bitib', en: 'The promo code has expired' },
  'MSG-24': {
    ru: 'Промокод действует только на первый заказ',
    az: 'Promokod yalnız ilk sifarişə şamil olunur',
    en: 'The promo code is valid for the first order only',
  },
  'MSG-25': { ru: 'Промокод действует при сумме от {x} ₼', az: 'Promokod {x} ₼ məbləğindən etibarlıdır', en: 'The promo code requires at least {x} ₼' },
  'MSG-26': { ru: 'Вы уже использовали этот промокод', az: 'Siz bu promokoddan artıq istifadə etmisiniz', en: 'You have already used this promo code' },
  'MSG-27': {
    ru: 'Лимит использований промокода исчерпан',
    az: 'Promokodun istifadə limiti bitib',
    en: 'The promo code usage limit has been reached',
  },
  'MSG-28': {
    ru: 'В корзине нет товаров, на которые действует этот промокод',
    az: 'Səbətdə bu promokodun şamil olunduğu məhsul yoxdur',
    en: 'The cart has no items this promo code applies to',
  },
  'MSG-29': {
    ru: 'Вес заказа превышает 30 кг. Разделите заказ или выберите самовывоз',
    az: 'Sifarişin çəkisi 30 kq-ı keçir. Sifarişi bölün və ya özünüz götürməni seçin',
    en: 'The order weighs more than 30 kg. Split the order or choose pickup',
  },
  'MSG-30': { ru: 'Выберите время доставки', az: 'Çatdırılma vaxtını seçin', en: 'Choose a delivery time' },
  'MSG-31': {
    ru: 'Товар «{name}» закончился. Доступно: {n} шт.',
    az: '«{name}» məhsulu bitib. Mövcuddur: {n} əd.',
    en: '“{name}” is sold out. Available: {n} pcs',
  },
  'MSG-32': { ru: 'Время на оплату истекло. Заказ отменён', az: 'Ödəniş vaxtı bitdi. Sifariş ləğv edildi', en: 'Payment time is over. The order is cancelled' },
  'MSG-33': {
    ru: 'Оплата отклонена банком. Попробуйте другую карту',
    az: 'Ödəniş bank tərəfindən rədd edildi. Başqa kartla cəhd edin',
    en: 'The payment was declined by the bank. Try another card',
  },
  'MSG-34': {
    ru: 'Этот заказ нельзя отменить в текущем статусе',
    az: 'Bu sifarişi cari statusda ləğv etmək olmaz',
    en: 'This order cannot be cancelled in its current status',
  },
  'MSG-35': {
    ru: 'Цена товара «{name}» изменилась: было {old}, стало {new}',
    az: '«{name}» məhsulunun qiyməti dəyişdi: idi {old}, oldu {new}',
    en: 'The price of “{name}” has changed: was {old}, now {new}',
  },
  'MSG-36': { ru: 'Что-то пошло не так. Код ошибки: {requestId}', az: 'Nəsə səhv getdi. Xəta kodu: {requestId}', en: 'Something went wrong. Error code: {requestId}' },
  'MSG-37': { ru: 'Промокод {old} заменён на {new}', az: '{old} promokodu {new} ilə əvəz olundu', en: 'Promo code {old} replaced with {new}' },
  'MSG-38': {
    ru: 'Подтвердите email, чтобы оформить заказ',
    az: 'Sifariş vermək üçün e-poçtunuzu təsdiqləyin',
    en: 'Confirm your email to place an order',
  },
  'MSG-39': {
    ru: 'Отзыв могут оставить только покупатели, получившие этот товар',
    az: 'Rəyi yalnız bu məhsulu almış alıcılar yaza bilər',
    en: 'Only buyers who received this product can leave a review',
  },
  'MSG-40': {
    ru: 'В корзине может быть не больше 50 разных товаров',
    az: 'Səbətdə 50-dən çox fərqli məhsul ola bilməz',
    en: 'The cart can hold at most 50 different products',
  },
  'MSG-41': {
    ru: 'Возврат возможен в течение 14 дней после доставки',
    az: 'Geri qaytarma çatdırılmadan sonra 14 gün ərzində mümkündür',
    en: 'A refund is possible within 14 days after delivery',
  },
  'MSG-42': {
    ru: 'Можно заказать не больше 99 шт. одного товара',
    az: 'Bir məhsuldan 99 ədəddən çox sifariş etmək olmaz',
    en: 'You can order at most 99 pcs of one product',
  },
} as const satisfies Record<string, Record<Lang, string>>;

export type MsgId = keyof typeof MESSAGES;

/** Text of a message in the language, placeholders filled in. */
export function msg(id: MsgId, lang: Lang, vars: Record<string, string | number> = {}): string {
  let s: string = MESSAGES[id][lang] ?? MESSAGES[id].ru;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** GEN-2 money for message texts: 1234.5 → "1 234,50 ₼" (without the ₼ when `bare`). */
export function moneyText(qepik: number, bare = false): string {
  const neg = qepik < 0;
  const a = Math.abs(Math.round(qepik));
  const int = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const s = `${neg ? '−' : ''}${int},${String(a % 100).padStart(2, '0')}`;
  return bare ? s : `${s} ₼`;
}
