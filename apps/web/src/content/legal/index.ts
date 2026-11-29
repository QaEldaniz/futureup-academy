import az from './az.json';
import ru from './ru.json';
import en from './en.json';

/**
 * Legal page content (Privacy Policy, Terms of Service, Account deletion).
 *
 * Kept out of messages/*.json on purpose: those files are shipped to the client
 * on every public page via NextIntlClientProvider, while these long texts are
 * only needed by a few server-rendered pages.
 *
 * Block types: a plain string is a paragraph; { list } is a bullet list;
 * { contacts: true } renders the school's email/phone; { link: "privacy" | "terms" }
 * renders a link to the other legal page; { link: "account-deletion" } links to the
 * account deletion page (required by Google Play for the mobile app).
 */
export type LegalLinkTarget = 'privacy' | 'terms' | 'account-deletion';
export type LegalBlock = string | { list: string[] } | { contacts: true } | { link: LegalLinkTarget };

export interface LegalSection {
  id: string;
  title: string;
  blocks: LegalBlock[];
}

export interface LegalDoc {
  title: string;
  subtitle: string;
  sections: LegalSection[];
}

export interface LegalCommon {
  badge: string;
  updatedLabel: string;
  updatedDate: string;
  contractTitle: string;
  contractNote: string;
  tocTitle: string;
  contactsEmail: string;
  contactsPhone: string;
  contactsPage: string;
  otherPrivacy: string;
  otherTerms: string;
}

export interface LegalContent {
  common: LegalCommon;
  privacy: LegalDoc;
  terms: LegalDoc;
  /** /account-deletion — how to delete the account (mobile app + LMS). `linkLabel` titles links to it. */
  accountDeletion: LegalDoc & { linkLabel: string };
}

/** Date the legal texts were last revised (ISO, used for sitemap lastModified). */
export const LEGAL_UPDATED_AT = '2026-11-30';

const CONTENT: Record<string, LegalContent> = {
  az: az as LegalContent,
  ru: ru as LegalContent,
  en: en as LegalContent,
};

export function getLegalContent(locale: string): LegalContent {
  return CONTENT[locale] || CONTENT.az;
}
