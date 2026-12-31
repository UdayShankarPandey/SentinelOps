import { Router, Response } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { authenticate } from '../../middleware/authenticate.js';
import { verifyCsrfForCookieFlow } from '../../middleware/csrf.js';
import { validate } from '../../middleware/validate.js';
import { sendCreated, sendSuccess } from '../../shared/responses.js';
import { UserModel } from './user.model.js';
import {
  changePassword,
  getUserOrganizations,
  loginUser,
  registerUser,
  revokeAllUserSessions,
  revokeRefreshSession,
  rotateRefreshSession,
} from './auth.service.js';

const REFRESH_COOKIE_NAME = 'sops_refresh';

const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  displayName: z.string().min(2).max(120),
});

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
});

function setSessionCookies(res: Response, refreshToken: string, csrfToken: string): void {
  const env = getEnv();
  const maxAge = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
    maxAge,
  });

  // Readable CSRF double-submit cookie paired with X-CSRF-Token header
  res.cookie(env.CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
    maxAge,
  });
}

function clearSessionCookies(res: Response): void {
  const env = getEnv();
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/api/v1/auth',
  });
  res.clearCookie(env.CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
  });
}

export const authRouter = Router();

authRouter.post('/register', validate({ body: registerSchema }), async (req, res, next) => {
  try {
    const session = await registerUser({
      email: req.body.email,
      password: req.body.password,
      displayName: req.body.displayName,
      deviceInfo: req.header('user-agent') ?? null,
      ipAddress: req.ip ?? null,
    });
    setSessionCookies(res, session.refreshToken, session.csrfToken);
    sendCreated(req, res, {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      csrfToken: session.csrfToken,
      user: session.user,
      organizations: session.organizations,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', validate({ body: loginSchema }), async (req, res, next) => {
  try {
    const session = await loginUser({
      email: req.body.email,
      password: req.body.password,
      deviceInfo: req.header('user-agent') ?? null,
      ipAddress: req.ip ?? null,
    });
    setSessionCookies(res, session.refreshToken, session.csrfToken);
    sendSuccess(req, res, {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      csrfToken: session.csrfToken,
      user: session.user,
      organizations: session.organizations,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', verifyCsrfForCookieFlow, async (req, res, next) => {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    const session = await rotateRefreshSession({
      refreshToken: rawRefresh ?? '',
      deviceInfo: req.header('user-agent') ?? null,
      ipAddress: req.ip ?? null,
      requestId: req.requestId,
    });
    setSessionCookies(res, session.refreshToken, session.csrfToken);
    sendSuccess(req, res, {
      accessToken: session.accessToken,
      expiresInSeconds: session.expiresInSeconds,
      csrfToken: session.csrfToken,
      user: session.user,
      organizations: session.organizations,
    });
  } catch (err) {
    clearSessionCookies(res);
    next(err);
  }
});

authRouter.post('/logout', verifyCsrfForCookieFlow, async (req, res, next) => {
  try {
    const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    await revokeRefreshSession(rawRefresh);
    clearSessionCookies(res);
    sendSuccess(req, res, { loggedOut: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout-all', authenticate, async (req, res, next) => {
  try {
    await revokeAllUserSessions(req.auth!.userId, 'logout_all');
    clearSessionCookies(res);
    sendSuccess(req, res, { loggedOutAll: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await UserModel.findById(req.auth!.userId)
      .select('_id emailNormalized displayName status createdAt')
      .lean();
    const organizations = await getUserOrganizations(req.auth!.userId);
    sendSuccess(req, res, {
      user: user
        ? {
            id: user._id.toString(),
            email: user.emailNormalized,
            displayName: user.displayName,
            status: user.status,
            createdAt: user.createdAt.toISOString(),
          }
        : null,
      organizations,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post(
  '/change-password',
  authenticate,
  validate({ body: changePasswordSchema }),
  async (req, res, next) => {
    try {
      await changePassword({
        userId: req.auth!.userId,
        currentPassword: req.body.currentPassword,
        newPassword: req.body.newPassword,
      });
      clearSessionCookies(res);
      sendSuccess(req, res, { changed: true, reauthenticationRequired: true });
    } catch (err) {
      next(err);
    }
  },
);
