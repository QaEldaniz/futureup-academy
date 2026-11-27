'use client';

import { ShieldCheck } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';

/**
 * Short data-collection notice for students in the LMS, linking to the public
 * Privacy Policy. Strings live here (not in lib/lms-translations.ts) so the
 * component is self-contained.
 */
const TEXT = {
  az: {
    body: 'Təhsil məqsədilə əməliyyatlarınızı, nəticələrinizi və AI Tutor ilə yazışmanızı saxlayırıq.',
    more: 'Ətraflı:',
    link: 'Məxfilik Siyasəti',
  },
  ru: {
    body: 'Мы сохраняем ваши действия, результаты и переписку с ИИ-тьютором для обучения.',
    more: 'Подробнее —',
    link: 'Политика конфиденциальности',
  },
  en: {
    body: 'We save your actions, results and AI Tutor conversations for learning purposes.',
    more: 'Learn more:',
    link: 'Privacy Policy',
  },
} as const;

/** Public site URL of the policy for a locale (az is the unprefixed default). */
const policyHref = (locale: string) => (locale === 'az' ? '/privacy' : `/${locale}/privacy`);

export function PrivacyNotice({ className = '' }: { className?: string }) {
  const { locale } = useLmsT();
  const t = TEXT[locale] || TEXT.az;

  return (
    <p
      className={`flex items-start gap-2 text-xs text-gray-500 dark:text-gray-400 leading-relaxed ${className}`}
    >
      <ShieldCheck className="w-4 h-4 shrink-0 mt-px text-gray-400 dark:text-gray-500" aria-hidden="true" />
      <span>
        {t.body} {t.more}{' '}
        <a
          href={policyHref(locale)}
          target="_blank"
          rel="noopener"
          className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
        >
          {t.link}
        </a>
      </span>
    </p>
  );
}
