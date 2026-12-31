import crypto from 'node:crypto';

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function randomToken(byteLength = 48): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function generateIngestionKey(environment: string): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const envTag = environment === 'production' ? 'live' : environment === 'demo' ? 'demo' : 'test';
  const secretPart = crypto.randomBytes(24).toString('base64url');
  const plaintext = `sops_${envTag}_${secretPart}`;
  const prefix = plaintext.slice(0, 16);
  const hash = sha256Hex(plaintext);
  return { plaintext, prefix, hash };
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
