import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../shared/errors.js';
import { getLogger } from '../config/logger.js';

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
    },
    requestId: req.requestId ?? 'unknown',
  });
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const logger = getLogger();
  const requestId = req.requestId ?? 'unknown';

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ requestId, code: err.code, msg: err.message }, 'Application error');
    }
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details && err.details.length > 0 ? { details: err.details } : {}),
      },
      requestId,
    });
    return;
  }

  // Malformed JSON body
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
      requestId,
    });
    return;
  }

  // MongoDB duplicate key
  const mongoErr = err as { code?: number; keyPattern?: Record<string, unknown> };
  if (mongoErr && mongoErr.code === 11000) {
    const fields = mongoErr.keyPattern ? Object.keys(mongoErr.keyPattern) : [];
    res.status(409).json({
      error: {
        code: 'CONFLICT',
        message: 'A record with the same unique key already exists',
        ...(fields.length
          ? { details: fields.map((field) => ({ field, message: 'Must be unique' })) }
          : {}),
      },
      requestId,
    });
    return;
  }

  // Mongoose cast / validation error
  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      error: {
        code: 'INVALID_IDENTIFIER',
        message: 'Invalid identifier format',
      },
      requestId,
    });
    return;
  }
  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    res.status(422).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Data validation failed',
        details,
      },
      requestId,
    });
    return;
  }

  logger.error(
    {
      requestId,
      errName: err instanceof Error ? err.name : 'UnknownError',
      errMsg: err instanceof Error ? err.message : String(err),
    },
    'Unhandled server error',
  );

  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
    },
    requestId,
  });
}
