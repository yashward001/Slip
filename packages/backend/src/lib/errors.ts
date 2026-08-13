import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiError } from '@slip/shared';

/** Build the uniform `ApiError` body every non-2xx response uses. */
export function apiError(code: string, message: string): ApiError {
  return { error: { code, message } };
}

export function errorResponse(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
) {
  return c.json(apiError(code, message), status);
}

export function badRequest(c: Context, code: string, message: string) {
  return errorResponse(c, 400, code, message);
}

export function notFound(c: Context, code: string, message: string) {
  return errorResponse(c, 404, code, message);
}

export function notImplemented(c: Context, code: string, message: string) {
  return errorResponse(c, 501, code, message);
}
