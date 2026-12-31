import { pino, type Logger } from 'pino';
import { getEnv } from './env.js';

const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-ingestion-key"]',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'accessToken',
  'refreshToken',
  'token',
  'tokenHash',
  'apiKey',
  'secret',
  'key',
  '*.password',
  '*.passwordHash',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
  '*.apiKey',
  '*.secret',
  '*.keyHash',
  'metadata.password',
  'metadata.token',
  'metadata.secret',
  'metadata.apiKey',
];

let loggerInstance: Logger | null = null;

export function getLogger(): Logger {
  if (!loggerInstance) {
    let level = 'info';
    let envName = 'development';
    try {
      const env = getEnv();
      level = env.LOG_LEVEL;
      envName = env.NODE_ENV;
    } catch {
      level = process.env.LOG_LEVEL || 'info';
      envName = process.env.NODE_ENV || 'development';
    }
    loggerInstance = pino({
      level: envName === 'test' && !process.env.LOG_LEVEL ? 'silent' : level,
      base: {
        service: 'sentinelops-server',
        env: envName,
      },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
      },
    });
  }
  return loggerInstance;
}

export function sanitizeForLog(input: Record<string, unknown>): Record<string, unknown> {
  const sensitiveKeys = new Set([
    'password',
    'passwordhash',
    'currentpassword',
    'newpassword',
    'accesstoken',
    'refreshtoken',
    'token',
    'tokenhash',
    'apikey',
    'key',
    'keyhash',
    'secret',
    'authorization',
    'cookie',
    'set-cookie',
    'x-ingestion-key',
  ]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (sensitiveKeys.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      out[k] = sanitizeForLog(v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}
