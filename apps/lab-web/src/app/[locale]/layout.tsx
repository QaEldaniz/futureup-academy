import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { LOCALES, isLocale } from '@/i18n/dict';
import { LabProvider } from '@/lib/lab-context';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SandboxGate } from '@/components/SandboxGate';
import '../globals.css';

export const metadata: Metadata = {
  title: { default: 'FutureMart — Bakının marketplace-i', template: '%s · FutureMart' },
  description: 'FutureUp tədris stendi: QA kursu üçün uydurma marketplace. Учебный стенд FutureUp — данные вымышленные.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#f97316', width: 'device-width', initialScale: 1 };

export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale}>
      <body className="min-h-dvh antialiased">
        <LabProvider locale={locale}>
          <div className="flex min-h-dvh flex-col">
            <Header />
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6" data-testid="page-main">
              <SandboxGate>{children}</SandboxGate>
            </main>
            <Footer />
          </div>
        </LabProvider>
      </body>
    </html>
  );
}
