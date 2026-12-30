export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in.') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have access to that.') => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => new AppError(404, 'not_found', message);
export const conflict = (message: string) => new AppError(409, 'conflict', message);
export const tooMany = (message: string, retryAfterSec?: number) =>
  new AppError(429, 'rate_limited', message, retryAfterSec ? { retryAfter: retryAfterSec } : undefined);
export const unavailable = (message: string) => new AppError(503, 'unavailable', message);

/** An upstream (tidarr, Navidrome, Tidal, …) misbehaved. */
export class UpstreamError extends AppError {
  constructor(
    public service: string,
    public upstreamStatus: number,
    message: string,
    /** The service's own error code, when it gives one (Subsonic: 70 = not found). */
    public upstreamCode?: number,
  ) {
    super(502, 'upstream_error', message);
  }
}
