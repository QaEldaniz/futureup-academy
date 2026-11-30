import { maskCard } from './log.js';

const SECRET_KEYS = /password|token|secret|authorization|^cvv$|^cvc$|^otp$/i;
const CARD_KEYS = /^(pan|card_?number)$/i;
const MAX = 2048;

/**
 * JSON of the request body for the M15 log with secrets replaced by "***" (LOG-4).
 * Card numbers (`cardNumber`, `pan`, `number` inside `card`) are masked as "4111 **** **** 1111".
 */
export function redactBody(body: unknown): string | null {
  if (body === undefined || body === null || body === '') return null;
  const clean = redact(body, '');
  let s: string;
  try {
    s = typeof clean === 'string' ? clean : JSON.stringify(clean);
  } catch {
    return null;
  }
  return s.length > MAX ? `${s.slice(0, MAX)}…` : s;
}

function redact(v: unknown, parentKey: string): unknown {
  if (Array.isArray(v)) return v.map((x) => redact(x, parentKey));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if ((CARD_KEYS.test(k) || (k === 'number' && parentKey === 'card')) && typeof val === 'string') {
        out[k] = maskCard(val);
      } else if (SECRET_KEYS.test(k)) {
        out[k] = '***';
      } else {
        out[k] = redact(val, k);
      }
    }
    return out;
  }
  return v;
}
