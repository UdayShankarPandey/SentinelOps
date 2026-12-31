import { Request, Response } from 'express';

export interface ResponseMeta {
  requestId?: string;
  timestamp: string;
  nextCursor?: string | null;
  hasMore?: boolean;
  total?: number;
  [key: string]: unknown;
}

export function sendSuccess<T>(
  req: Request,
  res: Response,
  data: T,
  statusCode = 200,
  extraMeta?: Record<string, unknown>,
): void {
  const meta: ResponseMeta = {
    requestId: req.requestId,
    timestamp: new Date().toISOString(),
    ...extraMeta,
  };
  res.status(statusCode).json({ data, meta });
}

export function sendCreated<T>(req: Request, res: Response, data: T): void {
  sendSuccess(req, res, data, 201);
}

export function sendNoContent(res: Response): void {
  res.status(204).send();
}
