import mongoose, { ClientSession } from 'mongoose';
import { getLogger } from './logger.js';

let supportsTransactionsCache: boolean | null = null;

export async function connectDatabase(uri: string): Promise<typeof mongoose> {
  const logger = getLogger();
  mongoose.set('strictQuery', true);

  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
    minPoolSize: 2,
  });

  supportsTransactionsCache = await detectTransactionSupport();
  logger.info(
    {
      host: mongoose.connection.host,
      db: mongoose.connection.name,
      transactionsSupported: supportsTransactionsCache,
    },
    'MongoDB connected',
  );

  return mongoose;
}

async function detectTransactionSupport(): Promise<boolean> {
  try {
    const db = mongoose.connection.db;
    if (!db) return false;
    const hello = await db.admin().command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

export async function withOptionalTransaction<T>(
  work: (session: ClientSession | undefined) => Promise<T>,
): Promise<T> {
  if (supportsTransactionsCache === null) {
    supportsTransactionsCache = await detectTransactionSupport();
  }
  if (!supportsTransactionsCache) {
    return work(undefined);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export async function pingDatabase(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const started = Date.now();
  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      return { ok: false, error: 'Database not connected' };
    }
    await mongoose.connection.db.admin().ping();
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Ping failed' };
  }
}

export async function disconnectDatabase(): Promise<void> {
  supportsTransactionsCache = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
