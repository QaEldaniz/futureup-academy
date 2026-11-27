import type { Metadata } from 'next';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { buildMetadata } from '@/lib/seo';
import { getLegalContent } from '@/content/legal';
import { LegalPage } from '@/components/legal/LegalPage';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const messages = await getMessages({ locale });
  const meta = messages.meta as Record<string, string>;
  return buildMetadata({
    locale,
    path: '/privacy',
    title: meta?.privacyTitle || `${getLegalContent(locale).privacy.title} — FutureUp Academy`,
    description: meta?.privacyDescription || getLegalContent(locale).privacy.subtitle,
  });
}

export default async function PrivacyPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const messages = await getMessages({ locale });
  const contact = (messages.contact || {}) as Record<string, string>;
  return (
    <LegalPage
      kind="privacy"
      locale={locale}
      email={contact.emailText || 'info@futureup.az'}
      phone={contact.phoneText || '+994 55 333 85 75'}
    />
  );
}
