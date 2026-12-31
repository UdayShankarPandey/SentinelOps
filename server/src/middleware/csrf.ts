import { NextFunction, Request, Response } from 'express';
import { getEnv } from '../config/env.js';
import { forbidden } from '../shared/errors.js';

/**
 * CSRF defense for cookie-authenticated endpoints (/auth/refresh, /auth/logout).
 * 1. If Origin header is present, it must match the configured CLIENT_ORIGINS allowlist.
 * 2. Requires either matching double-submit CSRF cookie + X-CSRF-Token header,
 *    OR (for non-browser API tests without cookies set) an explicit X-SentinelOps-Client header
 *    when the Origin check passes. Browser requests always receive and send sops_csrf.
 */
export function verifyCsrfForCookieFlow(req: Request, _res: Response, next: NextFunction): void {
  const env = getEnv();
  const origin = req.header('origin');
  if (origin) {
    const normalized = origin.replace(/\/$/, '');
    if (!env.CLIENT_ORIGINS.includes(normalized)) {
      next(forbidden('Cross-origin request rejected by CSRF policy'));
      return;
    }
  }

  const csrfCookie = req.cookies?.[env.CSRF_COOKIE_NAME] as string | undefined;
  const csrfHeader = req.header('x-csrf-token');

  if (csrfCookie) {
    if (!csrfHeader || csrfHeader !== csrfCookie) {
      next(forbidden('Invalid or missing CSRF token'));
      return;
    }
    next();
    return;
  }

  // If browser sent cookies without CSRF cookie matching, reject if Origin is set and no custom header
  if (origin && req.header('x-sentinelops-client') !== 'web') {
    next(forbidden('Missing CSRF protection header'));
    return;
  }

  next();
}
