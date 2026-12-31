import { NextFunction, Request, Response } from 'express';
import { sha256Hex } from '../shared/crypto.js';
import { forbidden, unauthorized } from '../shared/errors.js';
import { IngestionKeyModel } from '../modules/metrics/ingestionKey.model.js';

export async function authenticateIngestionKey(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawKey = req.header('x-ingestion-key');
    if (!rawKey || rawKey.length < 16) {
      next(unauthorized('Valid X-Ingestion-Key header is required'));
      return;
    }

    const keyHash = sha256Hex(rawKey.trim());
    const keyDoc = await IngestionKeyModel.findOne({ keyHash, status: 'active' }).lean();
    if (!keyDoc) {
      next(unauthorized('Invalid or revoked ingestion key'));
      return;
    }
    if (keyDoc.expiresAt && keyDoc.expiresAt.getTime() < Date.now()) {
      next(unauthorized('Ingestion key has expired'));
      return;
    }
    if (!keyDoc.scopes.includes('metrics:write')) {
      next(forbidden('Ingestion key lacks metrics:write scope'));
      return;
    }

    req.ingestion = {
      keyId: keyDoc._id.toString(),
      organizationId: keyDoc.organizationId.toString(),
      serviceId: keyDoc.serviceId.toString(),
      scopes: keyDoc.scopes,
    };

    // Fire-and-forget update of lastUsedAt so ingestion stays snappy
    void IngestionKeyModel.updateOne(
      { _id: keyDoc._id },
      { $set: { lastUsedAt: new Date() } },
    ).catch(() => undefined);

    next();
  } catch (err) {
    next(err);
  }
}
