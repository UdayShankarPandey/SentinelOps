import mongoose from 'mongoose';
import { validationError } from './errors.js';

export interface CursorPayload {
  t: string; // ISO UTC timestamp
  id: string; // ObjectId string
}

export function encodeCursor(timestamp: Date, id: string | mongoose.Types.ObjectId): string {
  const payload: CursorPayload = { t: timestamp.toISOString(), id: id.toString() };
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): { timestamp: Date; id: mongoose.Types.ObjectId } {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as Partial<CursorPayload>;
    if (!parsed.t || !parsed.id || !mongoose.isValidObjectId(parsed.id)) {
      throw new Error('Malformed cursor payload');
    }
    const timestamp = new Date(parsed.t);
    if (Number.isNaN(timestamp.getTime())) {
      throw new Error('Invalid cursor timestamp');
    }
    return { timestamp, id: new mongoose.Types.ObjectId(parsed.id) };
  } catch {
    throw validationError('Invalid pagination cursor', [
      { field: 'cursor', message: 'Cursor token is malformed' },
    ]);
  }
}

export function buildCursorQuery(
  field: string,
  cursor: string | undefined,
  direction: 'desc' | 'asc' = 'desc',
): Record<string, unknown> {
  if (!cursor) return {};
  const decoded = decodeCursor(cursor);
  const cmp = direction === 'desc' ? '$lt' : '$gt';
  return {
    $or: [
      { [field]: { [cmp]: decoded.timestamp } },
      { [field]: decoded.timestamp, _id: { [cmp]: decoded.id } },
    ],
  };
}

export function paginateLimit(raw: number | undefined, fallback = 25, max = 100): number {
  if (!raw || Number.isNaN(raw) || raw < 1) return fallback;
  return Math.min(Math.floor(raw), max);
}
