import dns from 'node:dns';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import type { HealthErrorCode } from './constants.js';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type DnsResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface SsrfValidationOptions {
  allowPrivateNetworks?: boolean;
  dnsResolver?: DnsResolver;
}

export interface SsrfValidationResult {
  url: URL;
  pinnedAddress: ResolvedAddress;
}

export class SsrfBlockedError extends Error {
  public readonly code: HealthErrorCode = 'SSRF_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.internal',
  'metadata',
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function inIpv4Cidr(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split('/');
  const bits = Number.parseInt(bitsStr, 10);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const PRIVATE_IPV4_CIDRS = [
  '0.0.0.0/8', // Unspecified / current network
  '10.0.0.0/8', // RFC 1918 private
  '100.64.0.0/10', // CGNAT (incl. Alibaba metadata 100.100.100.200)
  '127.0.0.0/8', // Loopback
  '169.254.0.0/16', // Link-local (incl. AWS/GCP/Azure metadata 169.254.169.254)
  '172.16.0.0/12', // RFC 1918 private
  '192.0.0.0/24', // IETF protocol assignments
  '192.0.2.0/24', // TEST-NET-1
  '192.88.99.0/24', // 6to4 relay
  '192.168.0.0/16', // RFC 1918 private
  '198.18.0.0/15', // Benchmarking
  '198.51.100.0/24', // TEST-NET-2
  '203.0.113.0/24', // TEST-NET-3
  '224.0.0.0/4', // Multicast
  '240.0.0.0/4', // Reserved / broadcast
];

function extractMappedIpv4(ipv6: string): string | null {
  const lower = ipv6.toLowerCase();
  if (!lower.startsWith('::ffff:')) return null;
  const suffix = lower.slice(7);
  if (net.isIPv4(suffix)) return suffix;
  // Hex form e.g. ::ffff:7f00:1
  const parts = suffix.split(':');
  if (parts.length === 2 && /^[0-9a-f]{1,4}$/.test(parts[0]) && /^[0-9a-f]{1,4}$/.test(parts[1])) {
    const hi = Number.parseInt(parts[0], 16);
    const lo = Number.parseInt(parts[1], 16);
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
  }
  return null;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  // Strip IPv6 zone ID if present (e.g. fe80::1%eth0)
  const ip = rawIp.split('%')[0].toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    return PRIVATE_IPV4_CIDRS.some((cidr) => inIpv4Cidr(ip, cidr));
  }
  if (version === 6) {
    const mapped = extractMappedIpv4(ip);
    if (mapped) {
      return isPrivateOrReservedIp(mapped);
    }
    if (ip === '::' || ip === '0:0:0:0:0:0:0:0' || ip === '::1' || ip === '0:0:0:0:0:0:0:1') {
      return true;
    }
    const firstHextet = Number.parseInt(ip.split(':')[0] || '0', 16);
    // fc00::/7 (unique local)
    if ((firstHextet & 0xfe00) === 0xfc00) return true;
    // fe80::/10 (link-local)
    if ((firstHextet & 0xffc0) === 0xfe80) return true;
    // ff00::/8 (multicast)
    if ((firstHextet & 0xff00) === 0xff00) return true;
    // 2001:db8::/32 (documentation)
    if (ip.startsWith('2001:db8:') || ip.startsWith('2001:0db8:')) return true;
    // 64:ff9b::/96 (NAT64)
    if (ip.startsWith('64:ff9b::')) return true;
    // ::/96 deprecated IPv4-compatible
    if (/^::\d+\.\d+\.\d+\.\d+$/.test(ip)) return true;
    return false;
  }
  return true; // Unparseable IP treated as blocked
}

export const defaultDnsResolver: DnsResolver = async (hostname: string) => {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
};

export function parseAndCheckUrlSyntax(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError('Invalid URL format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(`Protocol "${parsed.protocol}" is not allowed; use http or https`);
  }
  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('Embedded URL credentials are not permitted');
  }
  if (!parsed.hostname) {
    throw new SsrfBlockedError('URL hostname is required');
  }
  return parsed;
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {},
): Promise<SsrfValidationResult> {
  const parsed = parseAndCheckUrlSyntax(rawUrl);
  const allowPrivate = Boolean(options.allowPrivateNetworks);
  const resolver = options.dnsResolver ?? defaultDnsResolver;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();

  if (!allowPrivate) {
    if (
      BLOCKED_HOSTNAMES.has(hostname) ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal')
    ) {
      throw new SsrfBlockedError(`Hostname "${hostname}" is blocked by SSRF policy`);
    }
  }

  let addresses: ResolvedAddress[];
  if (net.isIP(hostname) !== 0) {
    addresses = [{ address: hostname, family: net.isIP(hostname) === 6 ? 6 : 4 }];
  } else {
    try {
      addresses = await resolver(hostname);
    } catch {
      throw Object.assign(new Error(`DNS resolution failed for ${hostname}`), {
        code: 'DNS_ERROR' as HealthErrorCode,
      });
    }
  }

  if (!addresses.length) {
    throw Object.assign(new Error(`No DNS records found for ${hostname}`), {
      code: 'DNS_ERROR' as HealthErrorCode,
    });
  }

  if (!allowPrivate) {
    for (const addr of addresses) {
      if (isPrivateOrReservedIp(addr.address)) {
        throw new SsrfBlockedError(
          `Resolved address "${addr.address}" for "${hostname}" is private or reserved`,
        );
      }
    }
  }

  return {
    url: parsed,
    pinnedAddress: addresses[0],
  };
}

export interface SafeHttpCheckOptions {
  url: string;
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  allowPrivateNetworks?: boolean;
  dnsResolver?: DnsResolver;
}

export interface SafeHttpCheckResult {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  responseSizeBytes: number;
  errorCode: HealthErrorCode | null;
  errorMessage: string | null;
  finalUrl: string;
}

function classifyNetworkError(err: unknown): { code: HealthErrorCode; message: string } {
  if (err instanceof SsrfBlockedError) {
    return { code: 'SSRF_BLOCKED', message: err.message };
  }
  const errorObj = err as { code?: string; message?: string };
  const code = errorObj?.code ?? '';
  const msg = errorObj?.message ?? 'Network request failed';

  if (code === 'DNS_ERROR' || code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { code: 'DNS_ERROR', message: 'DNS resolution failed' };
  }
  if (code === 'TIMEOUT' || code === 'ETIMEDOUT' || msg.includes('timed out')) {
    return { code: 'TIMEOUT', message: 'Request exceeded configured timeout' };
  }
  if (code === 'ECONNREFUSED') {
    return { code: 'CONNECTION_REFUSED', message: 'Target refused TCP connection' };
  }
  if (
    code.startsWith('CERT_') ||
    code.startsWith('UNABLE_TO_VERIFY') ||
    code.startsWith('ERR_TLS') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN'
  ) {
    return { code: 'TLS_ERROR', message: 'TLS certificate verification failed' };
  }
  if (code === 'RESPONSE_TOO_LARGE') {
    return { code: 'RESPONSE_TOO_LARGE', message: 'Response exceeded maximum allowed byte size' };
  }
  if (code === 'REDIRECT_LIMIT') {
    return { code: 'REDIRECT_LIMIT', message: 'Exceeded maximum allowed HTTP redirects' };
  }
  return { code: 'NETWORK_ERROR', message: msg.slice(0, 200) };
}

function singlePinnedRequest(
  target: URL,
  pinned: ResolvedAddress,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ statusCode: number; location?: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const client = target.protocol === 'https:' ? https : http;
    let settled = false;
    let sizeBytes = 0;

    const finish = (err?: unknown, value?: { statusCode: number; location?: string; sizeBytes: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(value!);
    };

    const req = client.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'SentinelOps-HealthChecker/1.0',
          Accept: '*/*',
          Connection: 'close',
        },
        servername: target.protocol === 'https:' ? target.hostname : undefined,
        lookup: (_hostname, _opts, cb) => {
          // Pin previously validated IP address to prevent DNS rebinding (TOCTOU)
          cb(null, pinned.address, pinned.family);
        },
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        const locationHeader = res.headers.location;

        res.on('data', (chunk: Buffer) => {
          sizeBytes += chunk.length;
          if (sizeBytes > maxBytes) {
            res.destroy();
            req.destroy();
            finish(
              Object.assign(new Error('Response exceeded maximum allowed size'), {
                code: 'RESPONSE_TOO_LARGE',
              }),
            );
          }
        });

        res.on('end', () => {
          finish(undefined, {
            statusCode,
            location: typeof locationHeader === 'string' ? locationHeader : undefined,
            sizeBytes,
          });
        });

        res.on('error', (err) => finish(err));
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      finish(Object.assign(new Error('Request timed out'), { code: 'TIMEOUT' }));
    }, timeoutMs);

    req.on('error', (err) => finish(err));
    req.end();
  });
}

export async function performSafeHttpCheck(
  options: SafeHttpCheckOptions,
): Promise<SafeHttpCheckResult> {
  const startedAt = Date.now();
  let currentUrl = options.url;
  let redirectsFollowed = 0;

  try {
    while (true) {
      const remainingMs = options.timeoutMs - (Date.now() - startedAt);
      if (remainingMs <= 0) {
        throw Object.assign(new Error('Request timed out'), { code: 'TIMEOUT' });
      }

      const validated = await validateOutboundUrl(currentUrl, {
        allowPrivateNetworks: options.allowPrivateNetworks,
        dnsResolver: options.dnsResolver,
      });

      const response = await singlePinnedRequest(
        validated.url,
        validated.pinnedAddress,
        remainingMs,
        options.maxBytes,
      );

      if (
        response.statusCode >= 300 &&
        response.statusCode < 400 &&
        response.location
      ) {
        if (redirectsFollowed >= options.maxRedirects) {
          throw Object.assign(new Error('Too many redirects'), { code: 'REDIRECT_LIMIT' });
        }
        redirectsFollowed += 1;
        currentUrl = new URL(response.location, validated.url).toString();
        continue;
      }

      return {
        ok: true,
        statusCode: response.statusCode,
        latencyMs: Math.max(0, Date.now() - startedAt),
        responseSizeBytes: response.sizeBytes,
        errorCode: null,
        errorMessage: null,
        finalUrl: validated.url.toString(),
      };
    }
  } catch (err) {
    const classified = classifyNetworkError(err);
    return {
      ok: false,
      statusCode: null,
      latencyMs: Math.max(0, Date.now() - startedAt),
      responseSizeBytes: 0,
      errorCode: classified.code,
      errorMessage: classified.message,
      finalUrl: currentUrl,
    };
  }
}
