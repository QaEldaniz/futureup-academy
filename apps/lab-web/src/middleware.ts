import { NextResponse, type NextRequest } from 'next/server';
import { DEFAULT_LOCALE, LOCALES } from './i18n/dict';

/** "/" and paths without a locale → "/az/…" (keeps the query, e.g. ?tenant= from the LMS). */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const first = pathname.split('/')[1];
  if ((LOCALES as readonly string[]).includes(first)) return NextResponse.next();
  const url = request.nextUrl.clone();
  const preferred = request.headers.get('accept-language')?.slice(0, 2);
  const locale = preferred === 'ru' || preferred === 'en' ? preferred : DEFAULT_LOCALE;
  url.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ['/((?!api|_next|favicon.ico|icon.svg|robots.txt).*)'],
};
