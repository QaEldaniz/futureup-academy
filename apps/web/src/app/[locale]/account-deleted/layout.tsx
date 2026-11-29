import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo';

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return buildMetadata({ locale, path: '/account-deleted', title: 'Account deletion — FutureUp Academy', noindex: true });
}

export default function AccountDeletedLayout({ children }: Props) {
  return children;
}
