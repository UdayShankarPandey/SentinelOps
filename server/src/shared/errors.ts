export interface ErrorDetail {
  field: string;
  message: string;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ErrorDetail[];
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: ErrorDetail[],
    isOperational = true,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

export function badRequest(message: string, details?: ErrorDetail[]): AppError {
  return new AppError(400, 'BAD_REQUEST', message, details);
}

export function unauthorized(message = 'Authentication required'): AppError {
  return new AppError(401, 'UNAUTHORIZED', message);
}

export function forbidden(message = 'You do not have permission to perform this action'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function notFound(resource = 'Resource'): AppError {
  return new AppError(404, 'NOT_FOUND', `${resource} not found`);
}

export function conflict(message: string, code = 'CONFLICT'): AppError {
  return new AppError(409, code, message);
}

export function validationError(message: string, details?: ErrorDetail[]): AppError {
  return new AppError(422, 'VALIDATION_ERROR', message, details);
}

export function tooManyRequests(message = 'Too many requests; please retry later'): AppError {
  return new AppError(429, 'RATE_LIMITED', message);
}

export function serviceUnavailable(message = 'Service temporarily unavailable'): AppError {
  return new AppError(503, 'SERVICE_UNAVAILABLE', message);
}
