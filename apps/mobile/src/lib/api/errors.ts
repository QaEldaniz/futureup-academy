/**
 * Single error type for every API failure. `code` is what screens switch on:
 * the server's own `code` when it sends one (EMPTY, INVALID_URL, ALREADY_GRADED,
 * INVALID_CURRENT_PASSWORD, PASSWORD_CHANGE_REQUIRED, FILE_TOO_LARGE, ...), a code derived
 * from a well-known message (ACCOUNT_LOCKED:<min>, ACCOUNT_PENDING_APPROVAL), or a generic
 * code by HTTP status. Transport problems are NETWORK / TIMEOUT.
 */
export type ApiErrorCode =
  | 'NETWORK'
  | 'TIMEOUT'
  | 'SESSION_EXPIRED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'LOCKED_CONTENT'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BAD_REQUEST'
  | 'RATE_LIMITED'
  | 'ACCOUNT_LOCKED'
  | 'ACCOUNT_PENDING_APPROVAL'
  | 'PASSWORD_CHANGE_REQUIRED'
  | 'FILE_TOO_LARGE'
  | 'FILE_TYPE_NOT_ALLOWED'
  | 'SERVER'
  | (string & {});

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly body: unknown;
  readonly meta: Record<string, unknown>;

  constructor(status: number, code: ApiErrorCode, message?: string, body?: unknown, meta: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
    this.meta = meta;
  }

  get isNetwork() {
    return this.code === 'NETWORK' || this.code === 'TIMEOUT';
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

const BY_STATUS: Record<number, ApiErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'FILE_TOO_LARGE',
  415: 'FILE_TYPE_NOT_ALLOWED',
  423: 'ACCOUNT_LOCKED',
  429: 'RATE_LIMITED',
};

/** Builds an ApiError from an HTTP status and the parsed JSON body (if any). */
export function parseApiError(status: number, body: unknown): ApiError {
  const b = (body && typeof body === 'object' ? body : {}) as { code?: unknown; message?: unknown; locked?: unknown };
  const message = typeof b.message === 'string' ? b.message : undefined;
  if (typeof b.code === 'string' && b.code) return new ApiError(status, b.code, message, body);
  if (message?.startsWith('ACCOUNT_LOCKED')) {
    const minutes = Number(message.split(':')[1]);
    return new ApiError(status, 'ACCOUNT_LOCKED', message, body, Number.isFinite(minutes) ? { minutes } : {});
  }
  if (message === 'ACCOUNT_PENDING_APPROVAL') return new ApiError(status, 'ACCOUNT_PENDING_APPROVAL', message, body);
  if (b.locked === true) return new ApiError(status, 'LOCKED_CONTENT', message, body);
  return new ApiError(status, BY_STATUS[status] ?? (status >= 500 ? 'SERVER' : `HTTP_${status}`), message, body);
}
