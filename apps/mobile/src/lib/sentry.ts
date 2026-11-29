/**
 * Crash + performance reporting. Disabled when EXPO_PUBLIC_SENTRY_DSN is not set.
 * No personal data: no IP, no e-mail/name, Authorization headers and request bodies are stripped;
 * only the opaque student id is attached as user id.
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
        if (event.user) event.user = { id: event.user.id };
        return event;
      },
      beforeBreadcrumb(b) {
        if (b.category === 'fetch' || b.category === 'xhr') {
          // keep method/status, drop query strings
          if (b.data?.url) b.data.url = String(b.data.url).split('?')[0];
        }
        return b;
      },
    });
  } catch {
    sentry = null;
  }
}

export function setUserContext(id: string | null) {
  sentry?.setUser(id ? { id } : null);
}

export function captureError(e: unknown) {
  sentry?.captureException(e);
}

/** Wraps the root component when Sentry is enabled. */
export function withSentry<P extends object>(C: React.ComponentType<P>): React.ComponentType<P> {
  return sentry ? (sentry.wrap(C as React.ComponentType<Record<string, unknown>>) as unknown as React.ComponentType<P>) : C;
}
