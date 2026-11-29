import { Link } from '@/i18n/routing';
import { FileText, ShieldCheck, Mail, Phone, ArrowRight, CalendarDays, ScrollText, UserX } from 'lucide-react';
import { getLegalContent, LEGAL_UPDATED_AT, type LegalBlock, type LegalLinkTarget } from '@/content/legal';

type Kind = 'privacy' | 'terms' | 'accountDeletion';

interface Props {
  kind: Kind;
  locale: string;
  email: string;
  phone: string;
}

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;

/** Server-rendered layout shared by /privacy, /terms and /account-deletion. */
export function LegalPage({ kind, locale, email, phone }: Props) {
  const content = getLegalContent(locale);
  const { common } = content;
  const doc = content[kind];
  const other: Kind = kind === 'privacy' ? 'terms' : 'privacy';
  const otherLabel = other === 'privacy' ? common.otherPrivacy : common.otherTerms;
  const HeroIcon = kind === 'privacy' ? ShieldCheck : kind === 'terms' ? ScrollText : UserX;
  const linkLabel = (target: LegalLinkTarget) =>
    target === 'privacy' ? common.otherPrivacy : target === 'terms' ? common.otherTerms : content.accountDeletion.linkLabel;

  const renderBlock = (block: LegalBlock, key: number) => {
    if (typeof block === 'string') {
      return (
        <p key={key} className="text-gray-700 dark:text-gray-300 leading-relaxed">
          {block}
        </p>
      );
    }
    if ('list' in block) {
      return (
        <ul key={key} className="space-y-2.5">
          {block.list.map((item, i) => (
            <li key={i} className="flex gap-3 text-gray-700 dark:text-gray-300 leading-relaxed">
              <span className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary-500" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      );
    }
    if ('contacts' in block) {
      return (
        <div key={key} className="grid gap-3 sm:grid-cols-2">
          <a
            href={`mailto:${email}`}
            className="flex items-center gap-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4 hover:border-primary-300 dark:hover:border-primary-600 transition-colors"
          >
            <Mail className="w-5 h-5 text-primary-500 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{common.contactsEmail}</span>
              <span className="block font-medium text-gray-900 dark:text-white break-all">{email}</span>
            </span>
          </a>
          <a
            href={telHref(phone)}
            className="flex items-center gap-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4 hover:border-primary-300 dark:hover:border-primary-600 transition-colors"
          >
            <Phone className="w-5 h-5 text-primary-500 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">{common.contactsPhone}</span>
              <span className="block font-medium text-gray-900 dark:text-white">{phone}</span>
            </span>
          </a>
          <Link
            href="/contact"
            className="sm:col-span-2 inline-flex items-center gap-2 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >
            {common.contactsPage}
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      );
    }
    const target = block.link;
    return (
      <Link
        key={key}
        href={`/${target}`}
        className="inline-flex items-center gap-2 font-medium text-primary-600 dark:text-primary-400 hover:underline"
      >
        {linkLabel(target)}
        <ArrowRight className="w-4 h-4" aria-hidden="true" />
      </Link>
    );
  };

  return (
    <>
      {/* Hero */}
      <section className="relative pt-32 pb-14 sm:pt-40 sm:pb-16 overflow-hidden bg-bg-light dark:bg-bg-dark">
        <div className="absolute inset-0">
          <div className="absolute inset-0 bg-gradient-to-br from-primary-50 via-white to-secondary-50 dark:from-primary-900/20 dark:via-bg-dark dark:to-secondary-900/20" />
          <div className="absolute top-0 left-1/4 w-[500px] h-[500px] max-w-full bg-primary-500/10 rounded-full blur-3xl" />
        </div>
        <div className="absolute inset-0 bg-[linear-gradient(rgba(27,42,74,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(27,42,74,0.03)_1px,transparent_1px)] bg-[size:64px_64px]" />
        <div className="relative z-10 max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary-100/80 dark:bg-primary-900/30 border border-primary-200/50 dark:border-primary-700/30 mb-8">
            <HeroIcon className="w-4 h-4 text-primary-500" aria-hidden="true" />
            <span className="text-sm font-medium text-primary-700 dark:text-primary-300">{common.badge}</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold font-serif-heading text-gray-900 dark:text-white mb-6 break-words">
            {doc.title}
          </h1>
          <p className="max-w-2xl mx-auto text-base sm:text-lg text-gray-600 dark:text-gray-400 mb-6">{doc.subtitle}</p>
          <p className="inline-flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
            <CalendarDays className="w-4 h-4" aria-hidden="true" />
            {common.updatedLabel}: <time dateTime={LEGAL_UPDATED_AT}>{common.updatedDate}</time>
          </p>
        </div>
      </section>

      {/* Body */}
      <section className="pb-20 bg-bg-light dark:bg-bg-dark">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          {/* Contract priority note */}
          <div className="rounded-2xl border border-secondary-200 dark:border-secondary-800/60 bg-secondary-50/70 dark:bg-secondary-900/20 p-5 sm:p-6 flex gap-4">
            <FileText className="w-6 h-6 text-secondary-600 dark:text-secondary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold text-gray-900 dark:text-white mb-1">{common.contractTitle}</p>
              <p className="text-sm sm:text-base text-gray-700 dark:text-gray-300 leading-relaxed">{common.contractNote}</p>
            </div>
          </div>

          {/* Table of contents */}
          <nav
            aria-label={common.tocTitle}
            className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-surface-dark p-5 sm:p-6"
          >
            <p className="text-sm font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-3">{common.tocTitle}</p>
            <ol className="grid gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
              {doc.sections.map((s, i) => (
                <li key={s.id} className="flex gap-2">
                  <span className="text-gray-400 tabular-nums">{i + 1}.</span>
                  <a href={`#${s.id}`} className="text-primary-600 dark:text-primary-400 hover:underline">
                    {s.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {/* Sections */}
          <article className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-surface-dark p-5 sm:p-10 space-y-10">
            {doc.sections.map((s, i) => (
              <section key={s.id} id={s.id} className="scroll-mt-28 space-y-4">
                <h2 className="text-xl sm:text-2xl font-bold font-serif-heading text-gray-900 dark:text-white">
                  <span className="text-primary-500 mr-2 tabular-nums">{i + 1}.</span>
                  {s.title}
                </h2>
                {s.blocks.map(renderBlock)}
              </section>
            ))}
          </article>

          {/* Cross-link */}
          <div className="text-center">
            <Link
              href={`/${other}`}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-surface-dark text-gray-800 dark:text-gray-200 font-medium hover:border-primary-300 dark:hover:border-primary-600 transition-colors"
            >
              {otherLabel}
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
