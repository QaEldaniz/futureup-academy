import type { Lang } from './i18n.js';
import { msg, type MsgId } from './messages.js';

/** A message with an SRS id (MSG-n) is localized by the error handler (API-4: language of Accept-Language). */
export interface LocalizedText {
  msg: MsgId;
  vars?: Record<string, string | number>;
}

/**
 * Uniform API error. Every error response of the stand has the shape
 *   { "error": { "code": "PROMO_EXPIRED", "message": "…", "field": "code", "fields": { "code": "…" }, "requestId" }, "requestId" }
 */
export class ApiError extends Error {
  /** Localized message (MSG-n) — wins over `message` when present. */
  public text?: LocalizedText;
  /** Several invalid fields at once (API-4 `fields`). */
  public fields?: Record<string, LocalizedText | string>;

  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  withText(id: MsgId, vars?: Record<string, string | number>): this {
    this.text = { msg: id, vars };
    return this;
  }

  withFields(fields: Record<string, LocalizedText | string>): this {
    this.fields = fields;
    return this;
  }

  localizedMessage(lang: Lang): string {
    return this.text ? msg(this.text.msg, lang, this.text.vars) : this.message;
  }

  localizedFields(lang: Lang): Record<string, string> | undefined {
    if (!this.fields) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.fields)) out[k] = typeof v === 'string' ? v : msg(v.msg, lang, v.vars);
    return out;
  }
}

/** ApiError with an SRS message: the English text is the fallback for logs, the response is localized. */
export function msgError(status: number, code: string, id: MsgId, field?: string, vars?: Record<string, string | number>): ApiError {
  return new ApiError(status, code, msg(id, 'en', vars), field).withText(id, vars);
}

export const badRequest = (code: string, message: string, field?: string) => new ApiError(400, code, message, field);
export const unauthorized = (message = 'Authentication required') => new ApiError(401, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) => new ApiError(403, code, message);
export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (code: string, message: string, field?: string) => new ApiError(409, code, message, field);
export const unprocessable = (code: string, message: string, field?: string) => new ApiError(422, code, message, field);
