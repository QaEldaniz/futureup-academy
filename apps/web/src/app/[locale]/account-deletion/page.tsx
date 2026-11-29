import type { Metadata } from 'next';
import { getMessages, setRequestLocale } from 'next-intl/server';
import { buildMetadata } from '@/lib/seo';
import { getLegalContent } from '@/content/legal';
import { LegalPage } from '@/components/legal/LegalPage';

/**
 * Public account deletion page. Google Play requires a web link where users can request deletion of
 * their account and data without the app (Data safety form); the privacy policy links here as well.
 */

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const doc = getLegalContent(locale).accountDeletion;
  return buildMetadata({
    locale,
    path: '/account-deletion',
    title: `${doc.title} — FutureUp Academy`,
    description: doc.subtitle,
  });
}

export default async function AccountDeletionPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const messages = await getMessages({ locale });
  const contact = (messages.contact || {}) as Record<string, string>;
  return (
    <LegalPage
      kind="accountDeletion"
      locale={locale}
      email={contact.emailText || 'info@futureup.az'}
      phone={contact.phoneText || '+994 55 333 85 75'}
    />
  );
}
