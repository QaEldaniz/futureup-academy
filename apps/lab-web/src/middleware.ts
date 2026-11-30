import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_LOCALE, LOCALES } from './i18n/dict';

/** "/" and paths without a locale → "/az/…" (keeps the query, e.g. ?tenant= from the LMS). */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const first = pathname.split('/')[1];
  if ((LOCALES as readonly string[]).includes(first)) return NextResponse.next();
  const preferred = request.headers.get('accept-language')?.slice(0, 2);
  const locale = preferred === 'ru' || preferred === 'en' ? preferred : DEFAULT_LOCALE;
  // Behind nginx the app listens on 127.0.0.1:3100, so nextUrl's host is internal: use the public host.
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || request.nextUrl.host;
  const proto = (request.headers.get('x-forwarded-proto') || request.nextUrl.protocol.replace(':', '')).split(',')[0];
  const url = new URL(`/${locale}${pathname === '/' ? '' : pathname}${request.nextUrl.search}`, `${proto}://${host}`);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api|_next|favicon.ico|icon.svg|robots.txt).*)'],
};
