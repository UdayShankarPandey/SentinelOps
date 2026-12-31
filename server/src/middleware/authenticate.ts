import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { getEnv } from '../config/env.js';
import { unauthorized } from '../shared/errors.js';
import { UserModel } from '../modules/auth/user.model.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  name: string;
  typ: 'access';
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const env = getEnv();
  const decoded = jwt.verify(token, env.ACCESS_TOKEN_SECRET, {
    algorithms: ['HS256'],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  }) as Partial<AccessTokenPayload>;

  if (decoded.typ !== 'access' || !decoded.sub || !mongoose.isValidObjectId(decoded.sub)) {
    throw unauthorized('Invalid access token');
  }
  return decoded as AccessTokenPayload;
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.header('authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(unauthorized('Missing Bearer access token'));
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      next(unauthorized('Empty Bearer access token'));
      return;
    }

    const payload = verifyAccessToken(token);
    const user = await UserModel.findById(payload.sub)
      .select('_id emailNormalized displayName status')
      .lean();
    if (!user || user.status !== 'active') {
      next(unauthorized('Account is unavailable or disabled'));
      return;
    }

    req.auth = {
      userId: user._id.toString(),
      email: user.emailNormalized,
      displayName: user.displayName,
    };
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      next(unauthorized('Access token has expired'));
      return;
    }
    if (err instanceof jwt.JsonWebTokenError) {
      next(unauthorized('Invalid access token'));
      return;
    }
    next(err);
  }
}
