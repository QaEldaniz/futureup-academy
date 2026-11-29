/**
 * Web LMS paths -> app routes.
 *
 * Push messages carry `link` = Notification.link (a web path such as
 * /lms/student/courses/:courseId/lessons/:lessonId), universal links open https://futureup.az/lms/...,
 * and the app's own scheme is futureup://assignment/:id etc. Everything is mapped to an
 * Expo Router href here (pure function, unit-tested).
 */

const WEB_HOSTS = /^https?:\/\/(www\.)?(futureup\.az|futureupacademy\.az)(?=\/|$)/i;
const SCHEME = /^futureup:\/\/\/?/i;
const LOCALE_PREFIX = /^\/(az|ru|en)(?=\/|$)/;
const ID = '([A-Za-z0-9_-]+)';

function splitPath(input: string): { path: string; query: URLSearchParams } {
  let s = input.trim();
  const expoGo = s.indexOf('/--/'); // exp://host:8081/--/course/1 (Expo Go / dev servers)
  if (expoGo >= 0) s = s.slice(expoGo + 3);
  if (SCHEME.test(s)) s = '/' + s.replace(SCHEME, '');
  s = s.replace(WEB_HOSTS, '');
  if (!s.startsWith('/')) s = '/' + s;
  const hashless = s.split('#')[0];
  const q = hashless.indexOf('?');
  const path = (q >= 0 ? hashless.slice(0, q) : hashless).replace(/\/+$/, '') || '/';
  const query = new URLSearchParams(q >= 0 ? hashless.slice(q + 1) : '');
  return { path: path.replace(LOCALE_PREFIX, '') || '/', query };
}

const enc = encodeURIComponent;
/** Query-string ids must look like ids (cuid / uuid); anything else is ignored. */
const safeId = (v: string | null) => (v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null);

/** App routes that can be opened directly (futureup://course/..., /assignment/...). */
const APP_ROUTES: RegExp[] = [
  /^\/$/,
  /^\/(courses|grades|notifications|profile|assignments|habit)$/,
  new RegExp(`^/course/${ID}$`),
  new RegExp(`^/course/${ID}/(quizzes|assignments)$`),
  new RegExp(`^/course/${ID}/lesson/${ID}$`),
  new RegExp(`^/course/${ID}/quiz/${ID}$`),
  new RegExp(`^/assignment/${ID}$`),
  new RegExp(`^/results/${ID}$`),
];

/**
 * Returns the app href for a web/universal/app link, or null when the link has no screen in the
 * app (non-LMS pages, other roles). Unknown student LMS pages fall back to the notifications tab.
 */
export function mapLinkToRoute(link: string | null | undefined): string | null {
  if (!link) return null;
  const { path, query } = splitPath(link);

  if (!path.startsWith('/lms/')) {
    if (APP_ROUTES.some((r) => r.test(path))) {
      const qs = query.toString();
      return qs ? `${path}?${qs}` : path;
    }
    return null;
  }

  const m = (re: string) => path.match(new RegExp(`^/lms/student${re}$`));
  let r: RegExpMatchArray | null;

  if (m('')) return '/';
  if (m('/courses')) return '/courses';
  if ((r = m(`/courses/${ID}/lessons/${ID}`))) return `/course/${enc(r[1])}/lesson/${enc(r[2])}`;
  if ((r = m(`/courses/${ID}/assignments`))) {
    const a = safeId(query.get('assignment'));
    return a ? `/assignment/${enc(a)}?courseId=${enc(r[1])}` : `/course/${enc(r[1])}/assignments`;
  }
  if ((r = m(`/courses/${ID}/quizzes`))) {
    const start = safeId(query.get('start'));
    return start ? `/course/${enc(r[1])}/quiz/${enc(start)}` : `/course/${enc(r[1])}/quizzes`;
  }
  if ((r = m(`/courses/${ID}(?:/.*)?`))) return `/course/${enc(r[1])}`;
  if (m('/assignments')) {
    const a = safeId(query.get('assignment'));
    const c = safeId(query.get('course') || query.get('courseId'));
    if (a) return c ? `/assignment/${enc(a)}?courseId=${enc(c)}` : `/assignment/${enc(a)}`;
    return '/assignments';
  }
  if (m('/grades')) return '/grades';
  if (m('/quizzes')) return '/courses';
  if (m('/profile')) return '/profile';
  if (m('/achievements')) return '/';
  if (path.startsWith('/lms/student/')) return '/notifications';
  return null;
}
