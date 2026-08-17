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

/**
 * Turn a Zod failure into something that names what went wrong and where.
 *
 * The default message is the schema's point of view: "Invalid option: expected
 * one of adapter|llm-fallback|user-provided". That reached a user's side panel
 * verbatim. It says nothing about which field failed, nothing about what
 * arrived, and nothing about what they could do — and here the schema was the
 * thing that was wrong, so its expectations were actively misleading.
 *
 * Including the path costs nothing and turns it into a lead.
 */
export function describeValidationFailure(error: {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}): string {
  const issue = error.issues[0];
  if (!issue) return 'Invalid request body.';

  const path = issue.path.map(String).filter(Boolean).join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}
