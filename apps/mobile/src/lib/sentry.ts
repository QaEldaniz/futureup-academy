/**
 * Crash + performance reporting. Disabled when EXPO_PUBLIC_SENTRY_DSN is not set.
 * No personal data and not linked to the user (App Store privacy label "Diagnostics, not linked"):
 * no user context at all, no IP, request headers/bodies dropped, URLs reduced to a path with ids and
 * query strings removed.
 */
import { SENTRY_DSN } from '@/config';

type SentryModule = typeof import('@sentry/react-native');
let sentry: SentryModule | null = null;

export function initSentry() {
  if (!SENTRY_DSN || sentry) return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sentry = require('@sentry/react-native') as SentryModule;
    sentry.init({
      dsn: SENTRY_DSN,
      sendDefaultPii: false,
      tracesSampleRate: 0.2,
      enableAutoSessionTracking: true,
      beforeSend(event) {
        if (event.request) {
          delete event.request.headers;
          delete event.request.data;
          delete event.request.cookies;
        }
        delete event.user;
        if (event.request?.url) event.request.url = scrubUrl(event.request.url);
        return event;
      },
      beforeBreadcrumb(b) {
        if (b.data?.url) b.data.url = scrubUrl(String(b.data.url));
        if (b.data) { delete b.data.body; delete b.data.request_body; delete b.data.response_body; }
        if (typeof b.message === 'string') b.message = scrubText(b.message);
        return b;
      },
    });
  } catch {
    sentry = null;
  }
}

/** Path only, ids and tokens replaced: /api/student/courses/:id/lessons/:id */
export function scrubUrl(u: string): string {
  const path = u.split(/[?#]/)[0];
  const m = path.match(/^([a-z]+:\/\/[^/]+)(.*)$/i);
  const [origin, rest] = m ? [m[1], m[2]] : ['', path];
  return origin + rest.split('/').map((seg) => (/^[A-Za-z0-9_-]{16,}$/.test(seg) || /\d{3,}/.test(seg) ? ':id' : seg)).join('/');
}

/** Removes bearer tokens, JWTs and e-mail addresses from free text. */
export function scrubText(t: string): string {
  return t
    .replace(/Bearer\s+[\w.-]+/gi, 'Bearer [redacted]')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[jwt]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]');
}

export function captureError(e: unknown) {
  sentry?.captureException(e);
}

/** Wraps the root component when Sentry is enabled. */
export function withSentry<P extends object>(C: React.ComponentType<P>): React.ComponentType<P> {
  return sentry ? (sentry.wrap(C as React.ComponentType<Record<string, unknown>>) as unknown as React.ComponentType<P>) : C;
}
