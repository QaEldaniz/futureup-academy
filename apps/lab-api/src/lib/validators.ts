import { bug } from '@futureup/lab-bugs';
import type { MsgId } from './messages.js';
import { ageOn, bakuDate } from './time.js';

/**
 * Field rules of SRS §6 (ACC-2…ACC-7), shared by registration, profile and checkout.
 * Each returns null when valid or the MSG id of the error. Bug hooks are named and local.
 */

/** ACC-2 letters: Latin, Cyrillic and the Azerbaijani alphabet (ə, ı, ö, ü, ğ, ş, ç + capitals, İ). */
const NAME_RE = /^[A-Za-zА-Яа-яЁёƏəIıİiÖöÜüĞğŞşÇç' -]{2,50}$/;
// BUG-ACC-01: ə, Ə and ı were never added to the character class.
const NAME_RE_NO_SCHWA = /^[A-Za-zА-Яа-яЁёIİiÖöÜüĞğŞşÇç' -]{2,50}$/;

export function checkName(raw: string | undefined | null): MsgId | null {
  const v = (raw ?? '').trim();
  if (!v) return 'MSG-1';
  const re = bug('BUG-ACC-01') ? NAME_RE_NO_SCHWA : NAME_RE;
  return re.test(v) ? null : 'MSG-2';
}

const OPERATORS = '(10|50|51|55|60|70|77|99)';
const PHONE_FORMATS = [new RegExp(`^\\+994 ${OPERATORS} \\d{3} \\d{2} \\d{2}$`), new RegExp(`^\\+994${OPERATORS}\\d{7}$`), new RegExp(`^0${OPERATORS}\\d{7}$`)];

/**
 * ACC-4: +994 50 123 45 67 | +994501234567 | 0501234567 → "+994501234567"; null when invalid.
 * `context` = 'checkout' for the recipient phone (DLV-3 must use the same rule).
 */
export function normalizePhone(raw: string | undefined | null, context: 'account' | 'checkout' = 'account'): string | null {
  const v = (raw ?? '').trim();
  if (context === 'checkout' && bug('BUG-DLV-03')) {
    // BUG-DLV-03: checkout has its own regex instead of the shared validator — only +994XXXXXXXXX passes.
    return /^\+994\d{9}$/.test(v) ? v : null;
  }
  if (context === 'account' && bug('BUG-ACC-03')) {
    // BUG-ACC-03: the regex runs on the raw value BEFORE normalization and does not allow spaces.
    if (!PHONE_FORMATS[1].test(v) && !PHONE_FORMATS[2].test(v)) return null;
  } else if (!PHONE_FORMATS.some((re) => re.test(v))) {
    return null;
  }
  const digits = v.replace(/\D/g, '');
  return digits.startsWith('994') ? `+${digits}` : `+994${digits.slice(1)}`;
}

/** ACC-5: 8–64 characters inclusive, at least one letter and one digit; spaces allowed. */
export function checkPassword(pwd: string | undefined | null): MsgId | null {
  const p = pwd ?? '';
  if (!p) return 'MSG-1';
  // BUG-ACC-04: off-by-one on the upper bound (length < 64 instead of <= 64).
  const maxOk = bug('BUG-ACC-04') ? p.length < 64 : p.length <= 64;
  if (p.length < 8 || !maxOk) return 'MSG-7';
  // BUG-ACC-05: only the length is checked; /\p{L}/u and /\d/ are never called.
  if (!bug('BUG-ACC-05') && (!/\p{L}/u.test(p) || !/\d/.test(p))) return 'MSG-7';
  return null;
}

/** ACC-3: name@domain.zone, ≤ 254 characters. */
export function checkEmail(raw: string | undefined | null): MsgId | null {
  const v = (raw ?? '').trim();
  if (!v) return 'MSG-1';
  return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? null : 'MSG-3';
}

/** ACC-7: 16 full years by the Baku calendar date (16th birthday today is enough); future / > 120 years → MSG-10. */
export function checkBirthDate(raw: string | undefined | null, now: Date): MsgId | null {
  const v = (raw ?? '').trim();
  if (!v) return 'MSG-1';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) return 'MSG-10';
  let today = bakuDate(now);
  // BUG-ACC-09 (the fix of BUG-ACC-06 in 1.2): "today" is taken in UTC — new Date().toISOString().slice(0, 10).
  if (bug('BUG-ACC-09')) today = now.toISOString().slice(0, 10);
  if (v > today) return 'MSG-10';
  // BUG-ACC-06: the comparison is strict — whoever turns 16 today is still "15".
  const age = ageOn(v, today, !bug('BUG-ACC-06'));
  if (age > 120) return 'MSG-10';
  return age >= 16 ? null : 'MSG-9';
}
