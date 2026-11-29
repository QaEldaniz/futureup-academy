import type { NotificationType, PrismaClient } from '@prisma/client';
import { Expo, type ExpoPushMessage, type ExpoPushTicket, type ExpoPushReceipt } from 'expo-server-sdk';
import { Prisma } from '@prisma/client';
import { PUSH_LOCALES, normalizeLocale, type PushLocale } from './devices.js';

/**
 * One way to notify users: creates the in-app Notification rows (web bell, unchanged texts) and sends
 * a push to the recipients' mobile devices (Expo Push Service), localized by the device locale.
 *
 * - Push is fire-and-forget: it never throws into the request, never delays the response.
 * - Messages are sent in Expo chunks; tokens Expo reports as DeviceNotRegistered are deleted
 *   (from the send tickets right away, from the receipts ~15 min later).
 * - No devices → no push (only the Notification rows).
 * Push data: { notificationId, type, link } — `link` is the same web path as Notification.link.
 */

type Localized = Record<PushLocale, string>;
export type PushParam = string | number | Localized;

/** Localized push texts. {name} placeholders are filled from `push.params` (a param may be localized). */
export const PUSH_TEXTS = {
  NEW_ASSIGNMENT: {
    az: { title: 'Yeni tapşırıq', body: '«{title}»' },
    ru: { title: 'Новое задание', body: '«{title}»' },
    en: { title: 'New assignment', body: '“{title}”' },
  },
  ASSIGNMENT_GRADED: {
    az: { title: 'Tapşırıq qiymətləndirildi', body: '«{title}»: {grade}/{maxScore}' },
    ru: { title: 'Задание проверено', body: '«{title}»: {grade}/{maxScore}' },
    en: { title: 'Assignment graded', body: '“{title}”: {grade}/{maxScore}' },
  },
  ASSIGNMENT_RETURNED: {
    az: { title: 'Tapşırıq yenidən işlənməyə qaytarıldı', body: '«{title}» — müəllimin şərhinə baxın' },
    ru: { title: 'Задание вернули на доработку', body: '«{title}» — посмотрите комментарий преподавателя' },
    en: { title: 'Assignment returned for revision', body: '“{title}” — see the teacher’s comment' },
  },
  ASSIGNMENT_DUE: {
    az: { title: 'Son tarix sabahdır', body: '«{title}» — təhvil vermək üçün 24 saatdan az qalıb' },
    ru: { title: 'Дедлайн завтра', body: '«{title}» — до сдачи меньше 24 часов' },
    en: { title: 'Due tomorrow', body: '“{title}” — less than 24 hours left to submit' },
  },
  NEW_MESSAGE: {
    az: { title: '{sender}', body: '{text}' },
    ru: { title: '{sender}', body: '{text}' },
    en: { title: '{sender}', body: '{text}' },
  },
  NEW_QUIZ: {
    az: { title: 'Yeni test', body: '«{title}»' },
    ru: { title: 'Новый тест', body: '«{title}»' },
    en: { title: 'New quiz', body: '“{title}”' },
  },
  QUIZ_GRADED: {
    az: { title: 'Test yoxlanıldı', body: '«{title}»: {score}%' },
    ru: { title: 'Тест проверен', body: '«{title}»: {score}%' },
    en: { title: 'Quiz graded', body: '“{title}”: {score}%' },
  },
  BADGE_EARNED: {
    az: { title: 'Yeni nişan! {icon}', body: '«{name}»' },
    ru: { title: 'Новый значок! {icon}', body: '«{name}»' },
    en: { title: 'New badge! {icon}', body: '“{name}”' },
  },
  LESSON_OPENED: {
    az: { title: 'Yeni dərs açıldı', body: '{lesson}' },
    ru: { title: 'Открыт новый урок', body: '{lesson}' },
    en: { title: 'New lesson unlocked', body: '{lesson}' },
  },
  STREAK_REMINDER: {
    az: { title: 'Bugünkü hədəf hələ tamamlanmayıb', body: 'Seriyanı qorumaq üçün bir neçə dəqiqə kifayətdir 🔥 {streak}' },
    ru: { title: 'Цель на сегодня ещё не выполнена', body: 'Пара минут — и серия сохранится 🔥 {streak}' },
    en: { title: 'Today’s goal is not done yet', body: 'A few minutes keep your streak alive 🔥 {streak}' },
  },
  STREAK_REMINDER_START: {
    az: { title: 'Bugünkü hədəf', body: 'Bir neçə dəqiqə dərs — və seriya başlayır 🔥' },
    ru: { title: 'Цель на сегодня', body: 'Пара минут учёбы — и серия начнётся 🔥' },
    en: { title: 'Today’s goal', body: 'A few minutes of study start your streak 🔥' },
  },
  // Without content preview (default; app.config features.pushPreviews = true shows the texts above)
  NEW_MESSAGE_GENERIC: {
    az: { title: 'Yeni mesaj', body: 'Oxumaq üçün tətbiqi açın' },
    ru: { title: 'Новое сообщение', body: 'Откройте приложение, чтобы прочитать' },
    en: { title: 'New message', body: 'Open the app to read it' },
  },
  ASSIGNMENT_GRADED_GENERIC: {
    az: { title: 'Tapşırıq qiymətləndirildi', body: 'Nəticəyə tətbiqdə baxın' },
    ru: { title: 'Задание проверено', body: 'Результат — в приложении' },
    en: { title: 'Assignment graded', body: 'See the result in the app' },
  },
  QUIZ_GRADED_GENERIC: {
    az: { title: 'Test yoxlanıldı', body: 'Nəticəyə tətbiqdə baxın' },
    ru: { title: 'Тест проверен', body: 'Результат — в приложении' },
    en: { title: 'Quiz graded', body: 'See the result in the app' },
  },
  // Staff / parent notifications (web bell only: they have no app devices)
  NEW_SUBMISSION: {
    az: { title: 'Yeni təhvil', body: '{student} «{title}» tapşırığını təhvil verdi{late}' },
    ru: { title: 'Новая сдача', body: '{student} сдал(а) «{title}»{late}' },
    en: { title: 'New submission', body: '{student} submitted “{title}”{late}' },
  },
  QUIZ_NEEDS_GRADING: {
    az: { title: 'Test yoxlanılmalıdır', body: '{student} «{title}» testini bitirdi — açıq cavablar yoxlanılmalıdır' },
    ru: { title: 'Тест нужно проверить', body: '{student} завершил(а) «{title}» — есть открытые ответы' },
    en: { title: 'Quiz needs grading', body: '{student} completed “{title}” — open-ended answers to grade' },
  },
  CHILD_ASSIGNMENT_GRADED: {
    az: { title: 'Tapşırıq qiymətləndirildi', body: '{student}, «{title}»: {grade}/{maxScore}' },
    ru: { title: 'Задание проверено', body: '{student}, «{title}»: {grade}/{maxScore}' },
    en: { title: 'Assignment graded', body: '{student}, “{title}”: {grade}/{maxScore}' },
  },
  ACCOUNT_DELETE_REQUEST: {
    az: { title: 'Hesabın silinməsi sorğusu', body: '{name}' },
    ru: { title: 'Запрос на удаление аккаунта', body: '{name}' },
    en: { title: 'Account deletion request', body: '{name}' },
  },
} satisfies Record<string, Record<PushLocale, { title: string; body: string }>>;

export type PushKey = keyof typeof PUSH_TEXTS;

export interface NotifyRecipient {
  userId: string;
  userType: string;
  /** Per-recipient link (defaults to NotifyInput.link). */
  link?: string | null;
}

export interface NotifyInput {
  recipients: NotifyRecipient[];
  type: NotificationType;
  /** Stored Notification title/message (English) — shown when no localized text exists. */
  title: string;
  message: string;
  link?: string | null;
  /** Localized push; without it the push repeats title/message. `false` = no push. */
  push?: { key: PushKey; params?: Record<string, PushParam> } | false;
  /**
   * Localized in-app texts (Notification.texts, served by GET /api/notifications in the reader's
   * language). Defaults to the push texts (always the full ones, never the no-preview variant).
   */
  inApp?: { key: PushKey; params?: Record<string, PushParam> };
}

export type NotificationTexts = Record<PushLocale, { title: string; message: string }>;

/** In-app texts of a notification in all languages, or null when it has no localized template. */
export function inAppTexts(input: Pick<NotifyInput, 'push' | 'inApp'>): NotificationTexts | null {
  const src = input.inApp || (input.push || null);
  if (!src || !PUSH_TEXTS[src.key]) return null;
  const out = {} as NotificationTexts;
  for (const l of PUSH_LOCALES) {
    const t = PUSH_TEXTS[src.key][l];
    out[l] = { title: clip(fill(t.title, src.params, l), 200), message: clip(fill(t.body, src.params, l), 1000) };
  }
  return out;
}

/**
 * Language of the reader: `?lang=` (az|ru|en), else the first supported Accept-Language entry,
 * else null (stored title/message as before).
 */
export function readerLocale(lang: unknown, acceptLanguage: unknown): PushLocale | null {
  const q = normalizeLocale(lang);
  if (q) return q;
  if (typeof acceptLanguage !== 'string') return null;
  for (const part of acceptLanguage.split(',')) {
    const l = normalizeLocale(part.split(';')[0]);
    if (l) return l;
  }
  return null;
}

/** A Notification row as the reader sees it: title/message in their language, without `texts`. */
export function localizeNotification<T extends { title: string; message: string; texts?: unknown }>(row: T, locale: PushLocale | null) {
  const { texts, ...rest } = row;
  const t = locale && texts && typeof texts === 'object' ? (texts as Partial<NotificationTexts>)[locale] : null;
  return t?.title ? { ...rest, title: t.title, message: t.message ?? rest.message } : rest;
}

// ---------- transport (replaceable in tests) ----------

export interface PushTransport {
  send(messages: ExpoPushMessage[]): Promise<ExpoPushTicket[]>;
  receipts(ids: string[]): Promise<Record<string, ExpoPushReceipt>>;
}

let expoClient: Expo | null = null;
function expo() {
  expoClient ??= new Expo(process.env.EXPO_ACCESS_TOKEN ? { accessToken: process.env.EXPO_ACCESS_TOKEN } : {});
  return expoClient;
}

/** Production pushes need the Expo access token (push security on); without it pushes are skipped. */
export function expoPushConfigured(): boolean {
  return process.env.NODE_ENV !== 'production' || !!process.env.EXPO_ACCESS_TOKEN;
}
let warnedNoToken = false;

const expoTransport: PushTransport = {
  async send(messages) {
    if (!expoPushConfigured()) {
      if (!warnedNoToken) {
        warnedNoToken = true;
        console.warn('[PUSH] EXPO_ACCESS_TOKEN is not set: push notifications are skipped (in-app notifications still work)');
      }
      return [];
    }
    const tickets: ExpoPushTicket[] = [];
    for (const chunk of expo().chunkPushNotifications(messages)) tickets.push(...(await expo().sendPushNotificationsAsync(chunk)));
    return tickets;
  },
  async receipts(ids) {
    const out: Record<string, ExpoPushReceipt> = {};
    for (const chunk of expo().chunkPushNotificationReceiptIds(ids)) Object.assign(out, await expo().getPushNotificationReceiptsAsync(chunk));
    return out;
  },
};

let transport: PushTransport = expoTransport;
/** Tests: replace the Expo transport (pass null to restore it). */
export function setPushTransport(t: PushTransport | null) { transport = t ?? expoTransport; }

/** Delay before the push receipts are checked (Expo recommends ~15 min). 0 disables the check. */
let receiptDelayMs = process.env.NODE_ENV === 'test' ? 0 : 15 * 60_000;
export function setReceiptCheckDelay(ms: number) { receiptDelayMs = ms; }

const pending = new Set<Promise<unknown>>();
/** Waits for the pushes started so far (tests, graceful shutdown). */
export async function flushPushes() {
  while (pending.size) await Promise.allSettled([...pending]);
}
function track<T>(p: Promise<T>) {
  pending.add(p);
  p.finally(() => pending.delete(p)).catch(() => {});
}

// ---------- texts ----------

function fill(template: string, params: Record<string, PushParam> | undefined, locale: PushLocale) {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = params?.[k];
    if (v === undefined || v === null) return '';
    if (typeof v === 'object') return v[locale] || v.az || '';
    return String(v);
  }).trim();
}

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export function pushText(input: Pick<NotifyInput, 'title' | 'message' | 'push'>, locale: PushLocale) {
  if (input.push && PUSH_TEXTS[input.push.key]) {
    const texts = PUSH_TEXTS[input.push.key];
    const t = (texts[locale]?.title ? texts[locale] : null) || texts.az;
    return { title: clip(fill(t.title, input.push.params, locale), 120), body: clip(fill(t.body, input.push.params, locale), 240) };
  }
  return { title: clip(input.title, 120), body: clip(input.message, 240) };
}

// ---------- notify ----------

/**
 * Creates one Notification per recipient and (in the background) pushes it to their devices.
 * Returns the created notification ids (in recipient order).
 */
export async function notify(prisma: PrismaClient, input: NotifyInput): Promise<string[]> {
  const recipients = input.recipients.filter((r) => r.userId && r.userType);
  if (!recipients.length) return [];
  const texts = inAppTexts(input);
  const rows = await prisma.notification.createManyAndReturn({
    data: recipients.map((r) => ({
      userId: r.userId,
      userType: r.userType,
      type: input.type,
      title: input.title,
      message: input.message,
      link: r.link !== undefined ? r.link : input.link ?? null,
      texts: texts ?? Prisma.DbNull,
    })),
    select: { id: true, userId: true, userType: true, link: true },
  });
  if (input.push !== false) {
    track(withPreviewPolicy(prisma, input)
      .then((effective) => sendPush(prisma, effective, rows))
      .catch((err) => console.error('[PUSH ERROR]', err)));
  }
  return rows.map((r) => r.id);
}

/** Pushes whose text would reveal content (message text, grades) unless app.config enables previews. */
const PREVIEW_KEYS: Partial<Record<PushKey, PushKey>> = {
  NEW_MESSAGE: 'NEW_MESSAGE_GENERIC',
  ASSIGNMENT_GRADED: 'ASSIGNMENT_GRADED_GENERIC',
  QUIZ_GRADED: 'QUIZ_GRADED_GENERIC',
};
let previewsCache: { at: number; value: boolean } | null = null;
/** Tests: forget the cached app.config flag. */
export function resetPushPreviewCache() { previewsCache = null; }

async function pushPreviewsEnabled(prisma: PrismaClient): Promise<boolean> {
  if (previewsCache && Date.now() - previewsCache.at < 60_000) return previewsCache.value;
  let value = false;
  try {
    const row = await prisma.siteSetting.findUnique({ where: { key: 'app.config' } });
    value = !!row && JSON.parse(row.value)?.features?.pushPreviews === true;
  } catch { value = false; }
  previewsCache = { at: Date.now(), value };
  return value;
}

async function withPreviewPolicy(prisma: PrismaClient, input: NotifyInput): Promise<NotifyInput> {
  if (!input.push) return input;
  const generic = PREVIEW_KEYS[input.push.key];
  if (!generic || (await pushPreviewsEnabled(prisma))) return input;
  return { ...input, push: { key: generic, params: input.push.params } };
}

async function sendPush(
  prisma: PrismaClient,
  input: NotifyInput,
  rows: Array<{ id: string; userId: string; userType: string; link: string | null }>,
) {
  const devices = await prisma.deviceToken.findMany({
    where: { OR: rows.map((r) => ({ userId: r.userId, userType: r.userType })) },
    select: { token: true, userId: true, userType: true, locale: true },
  });
  if (!devices.length) return;
  const rowOf = new Map(rows.map((r) => [`${r.userType}:${r.userId}`, r]));
  const messages: ExpoPushMessage[] = [];
  for (const d of devices) {
    const row = rowOf.get(`${d.userType}:${d.userId}`);
    if (!row) continue;
    const locale = ((PUSH_LOCALES as readonly string[]).includes(d.locale) ? d.locale : 'az') as PushLocale;
    const { title, body } = pushText(input, locale);
    messages.push({
      to: d.token,
      title,
      body,
      sound: 'default',
      priority: 'high',
      data: { notificationId: row.id, type: input.type, link: row.link },
    });
  }
  if (!messages.length) return;

  const tickets = await transport.send(messages);
  const dead: string[] = [];
  const receiptToToken = new Map<string, string>();
  tickets.forEach((t, i) => {
    const token = messages[i]?.to as string;
    if (t.status === 'error') {
      if (t.details?.error === 'DeviceNotRegistered') dead.push(t.details.expoPushToken || token);
      else console.warn('[PUSH] ticket error', t.details?.error || t.message);
    } else if (t.id) {
      receiptToToken.set(t.id, token);
    }
  });
  if (dead.length) await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
  if (receiptDelayMs > 0 && receiptToToken.size) scheduleReceiptCheck(prisma, receiptToToken);
}

function scheduleReceiptCheck(prisma: PrismaClient, receiptToToken: Map<string, string>) {
  const timer = setTimeout(() => {
    track(checkReceipts(prisma, receiptToToken).catch((err) => console.error('[PUSH RECEIPTS ERROR]', err)));
  }, receiptDelayMs);
  timer.unref?.();
}

/** Deletes tokens whose receipts say DeviceNotRegistered. Exported for tests. */
export async function checkReceipts(prisma: PrismaClient, receiptToToken: Map<string, string>) {
  const receipts = await transport.receipts([...receiptToToken.keys()]);
  const dead: string[] = [];
  for (const [id, r] of Object.entries(receipts)) {
    if (r.status === 'error' && r.details?.error === 'DeviceNotRegistered') {
      const token = r.details.expoPushToken || receiptToToken.get(id);
      if (token) dead.push(token);
    }
  }
  if (dead.length) await prisma.deviceToken.deleteMany({ where: { token: { in: dead } } });
  return dead.length;
}
