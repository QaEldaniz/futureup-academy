/**
 * FutureMart training stand — LMS client helpers (API: apps/api/src/routes/futuremart.routes.ts).
 * The stand itself lives on its own domain; the LMS only hands the user over with a short-lived tenant token.
 */
import { authFetch } from './auth-fetch';

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '').replace(/\/api$/, '');
export const fmUrl = (path: string) => `${API_BASE}/api/futuremart${path}`;

export async function fmFetch<T = any>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T | null; body: any }> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await authFetch(fmUrl(path), { ...init, headers });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  return { ok: res.ok, status: res.status, data: body?.data ?? null, body };
}

/**
 * Opens the stand in a new tab. The tab is opened synchronously (inside the click handler, so popup
 * blockers allow it) and navigated once the LMS API returned the hand-off URL.
 */
export async function openStand(courseId: string, locale: string, opts: { prod?: boolean; groupId?: string; teamId?: string | null } = {}): Promise<string | null> {
  const w = typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null;
  const r = await fmFetch<{ url: string; prodUrl: string }>('/session', {
    method: 'POST',
    body: JSON.stringify({ courseId, locale, ...(opts.groupId ? { groupId: opts.groupId } : {}), ...(opts.teamId ? { teamId: opts.teamId } : {}) }),
  });
  if (!r.ok || !r.data) {
    w?.close();
    return r.body?.code || `HTTP_${r.status}`;
  }
  const target = opts.prod ? r.data.prodUrl : r.data.url;
  if (w) {
    w.opener = null;
    w.location.href = target;
  } else {
    window.location.href = target;
  }
  return null;
}

export type FmVerdict = 'found' | 'duplicate' | 'not_a_bug' | 'unknown';
export const LEVEL_ORDER = ['green', 'blue', 'purple', 'yellow'] as const;
export const LEVEL_EMOJI: Record<string, string> = { green: '🟢', blue: '🔵', purple: '🟣', yellow: '🟡' };

export const fmTexts = {
  az: {
    blockTitle: 'FutureMart stendi',
    blockHint: 'Təlim marketpleysi: sizin şəxsi nüsxəniz. Burada tapşırıqları yerinə yetirin və tapdığınız bagları göndərin.',
    open: 'Stendi aç',
    openProd: 'Prod versiyası',
    swagger: 'Swagger API',
    reset: 'Məlumatlarımı sıfırla',
    resetConfirm: 'Stenddəki bütün sifarişləriniz, səbətləriniz və alıcılarınız silinəcək. Davam edilsin?',
    resetDone: 'Məlumatlar sıfırlandı',
    report: 'Bag-reportu göndər',
    notConfigured: 'Stend hələ qoşulmayıb — müəllimə yazın',
    error: 'Stend əlçatan deyil, bir az sonra yenidən cəhd edin',
    fTitle: 'Başlıq (Nə? Harada? Nə vaxt?)',
    fSteps: 'Təkrarlama addımları',
    fExpected: 'Gözlənilən nəticə',
    fActual: 'Faktiki nəticə',
    fEnv: 'Mühit (stage/prod, brauzer, buraxılış)',
    fSeverity: 'Severity',
    fPriority: 'Priority',
    fAttach: 'Əlavələr üçün link (skrinşot, video, request-id)',
    submit: 'Göndər',
    cancel: 'Ləğv et',
    sending: 'Yoxlanılır…',
    myReports: 'Bag-reportlarım',
    quality: 'Reportun keyfiyyəti',
    byTeacher: 'müəllim tərəfindən',
    verdict: { found: 'Bag tapıldı', duplicate: 'Dublikat — bu bagı artıq tapmısınız', not_a_bug: 'Bag deyil — tələblərə uyğundur', unknown: 'Müəllim yoxlayacaq' } as Record<string, string>,
    required: 'Başlıq, addımlar, gözlənilən və faktiki nəticə mütləqdir',
    sandbox: 'Qum qutusu',
    mySandbox: 'Mənim qum qutum',
    team: 'Komanda',
    resetTeamConfirm: '«{name}» komanda qum qutusunun məlumatları bütün komanda üçün silinəcək. Davam edilsin?',
    accountsTitle: 'Stendin test hesabları',
    accountsHint: 'Hər qum qutusunda var və sıfırlamadan sonra bərpa olunur. Uydurma, yalnız stend üçün məlumatlar.',
    accountsError: 'Hesabların siyahısını yükləmək alınmadı',
    role: { buyer: 'Alıcı', seller_admin: 'Satıcı-admin', support: 'Dəstək' } as Record<string, string>,
    account: 'Hesab',
    email: 'E-poçt',
    password: 'Şifrə',
  },
  ru: {
    blockTitle: 'Стенд FutureMart',
    blockHint: 'Учебный маркетплейс: ваша личная копия. Выполняйте здесь задания урока и сдавайте найденные баги.',
    open: 'Открыть стенд',
    openProd: 'Prod-версия',
    swagger: 'Swagger API',
    reset: 'Сбросить мои данные',
    resetConfirm: 'Все ваши заказы, корзины и покупатели на стенде будут удалены, магазин пересоздан. Продолжить?',
    resetDone: 'Данные сброшены',
    report: 'Сдать баг-репорт',
    notConfigured: 'Стенд ещё не подключён — напишите учителю',
    error: 'Стенд недоступен, попробуйте чуть позже',
    fTitle: 'Заголовок (Что? Где? Когда?)',
    fSteps: 'Шаги воспроизведения',
    fExpected: 'Ожидаемый результат',
    fActual: 'Фактический результат',
    fEnv: 'Окружение (stage/prod, браузер, релиз)',
    fSeverity: 'Severity',
    fPriority: 'Priority',
    fAttach: 'Ссылка на вложения (скриншот, видео, request-id)',
    submit: 'Отправить',
    cancel: 'Отмена',
    sending: 'Проверяем…',
    myReports: 'Мои баг-репорты',
    quality: 'Качество отчёта',
    byTeacher: 'учитель',
    verdict: { found: 'Баг найден', duplicate: 'Дубликат — этот баг вы уже нашли', not_a_bug: 'Не баг — так по требованиям', unknown: 'Проверит учитель' } as Record<string, string>,
    required: 'Заголовок, шаги, ожидаемый и фактический результат обязательны',
    sandbox: 'Песочница',
    mySandbox: 'Моя песочница',
    team: 'Команда',
    resetTeamConfirm: 'Данные командной песочницы «{name}» будут удалены для всей команды, магазин пересоздан. Продолжить?',
    accountsTitle: 'Тестовые аккаунты стенда',
    accountsHint: 'Есть в каждой песочнице и возвращаются после сброса. Вымышленные данные только для стенда.',
    accountsError: 'Не удалось загрузить список аккаунтов',
    role: { buyer: 'Покупатель', seller_admin: 'Продавец-админ', support: 'Поддержка' } as Record<string, string>,
    account: 'Аккаунт',
    email: 'E-mail',
    password: 'Пароль',
  },
  en: {
    blockTitle: 'FutureMart stand',
    blockHint: 'Training marketplace: your private copy. Do the lesson tasks here and submit the bugs you find.',
    open: 'Open the stand',
    openProd: 'Prod version',
    swagger: 'Swagger API',
    reset: 'Reset my data',
    resetConfirm: 'All your orders, carts and buyers on the stand will be deleted and the shop re-created. Continue?',
    resetDone: 'Data reset',
    report: 'Submit a bug report',
    notConfigured: 'The stand is not connected yet — ask your teacher',
    error: 'The stand is unavailable, try again later',
    fTitle: 'Title (What? Where? When?)',
    fSteps: 'Steps to reproduce',
    fExpected: 'Expected result',
    fActual: 'Actual result',
    fEnv: 'Environment (stage/prod, browser, release)',
    fSeverity: 'Severity',
    fPriority: 'Priority',
    fAttach: 'Attachments link (screenshot, video, request-id)',
    submit: 'Submit',
    cancel: 'Cancel',
    sending: 'Checking…',
    myReports: 'My bug reports',
    quality: 'Report quality',
    byTeacher: 'teacher',
    verdict: { found: 'Bug found', duplicate: 'Duplicate — you already found this bug', not_a_bug: 'Not a bug — works as specified', unknown: 'Your teacher will review it' } as Record<string, string>,
    required: 'Title, steps, expected and actual result are required',
    sandbox: 'Sandbox',
    mySandbox: 'My sandbox',
    team: 'Team',
    resetTeamConfirm: 'The data of the team sandbox "{name}" will be deleted for the whole team and the shop re-created. Continue?',
    accountsTitle: 'Test accounts of the stand',
    accountsHint: 'They exist in every sandbox and come back after a reset. Fictional, stand-only data.',
    accountsError: 'Could not load the accounts',
    role: { buyer: 'Buyer', seller_admin: 'Seller admin', support: 'Support' } as Record<string, string>,
    account: 'Account',
    email: 'E-mail',
    password: 'Password',
  },
};

export const SEVERITIES = ['Blocker', 'Critical', 'Major', 'Minor', 'Trivial'];
export const PRIORITIES = ['High', 'Medium', 'Low'];

export const verdictCls: Record<string, string> = {
  found: 'bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400',
  duplicate: 'bg-amber-100 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400',
  not_a_bug: 'bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-400',
  unknown: 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400',
};
