/**
 * Uniform API error. Every error response of the stand has the shape
 *   { "error": { "code": "PROMO_EXPIRED", "message": "…", "field": "code" }, "requestId": "req_…" }
 */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const badRequest = (code: string, message: string, field?: string) => new ApiError(400, code, message, field);
export const unauthorized = (message = 'Authentication required') => new ApiError(401, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) => new ApiError(403, code, message);
export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (code: string, message: string, field?: string) => new ApiError(409, code, message, field);
export const unprocessable = (code: string, message: string, field?: string) => new ApiError(422, code, message, field);
