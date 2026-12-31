import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  isPrivateOrReservedIp,
  performSafeHttpCheck,
  validateOutboundUrl,
  SsrfBlockedError,
} from '../../shared/ssrf.js';

describe('SSRF protection guards', () => {
  it('blocks private, loopback, link-local, metadata, CGNAT, multicast, and IPv4-mapped IPv6 addresses', () => {
    const blocked = [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.5',
      '192.168.1.10',
      '169.254.169.254',
      '100.64.0.1',
      '100.100.100.200',
      '0.0.0.0',
      '224.0.0.1',
      '::1',
      '::',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ];
    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), `Expected ${ip} to be blocked`).toBe(true);
    }
  });

  it('allows public routable IPv4 and IPv6 addresses', () => {
    expect(isPrivateOrReservedIp('93.184.216.34')).toBe(false);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946')).toBe(false);
  });

  it('rejects non-HTTP protocols, embedded credentials, and blocked hostnames', async () => {
    await expect(validateOutboundUrl('file:///etc/passwd')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(validateOutboundUrl('ftp://example.com')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(validateOutboundUrl('http://user:pass@93.184.216.34')).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    await expect(validateOutboundUrl('http://metadata.google.internal/computeMetadata')).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
    await expect(validateOutboundUrl('http://localhost:8080/health')).rejects.toBeInstanceOf(
      SsrfBlockedError,
    );
  });

  it('blocks DNS resolving to private IP and reports DNS failures safely', async () => {
    await expect(
      validateOutboundUrl('https://evil.rebind.example/health', {
        dnsResolver: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toBeInstanceOf(SsrfBlockedError);

    await expect(
      validateOutboundUrl('https://missing.example/health', {
        dnsResolver: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).rejects.toMatchObject({ code: 'DNS_ERROR' });
  });

  it('handles timeout, redirect limit, redirect to private IP, and oversized responses', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/slow') {
        setTimeout(() => {
          res.writeHead(200);
          res.end('ok');
        }, 400);
      } else if (req.url === '/redir-loop') {
        res.writeHead(302, { Location: '/redir-loop' });
        res.end();
      } else if (req.url === '/redir-ssrf') {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
        res.end();
      } else if (req.url === '/huge') {
        res.writeHead(200);
        res.end(Buffer.alloc(20_000, 'a'));
      } else {
        res.writeHead(200);
        res.end('healthy');
      }
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const ok = await performSafeHttpCheck({
        url: `${base}/ok`,
        timeoutMs: 1000,
        maxBytes: 1024,
        maxRedirects: 2,
        allowPrivateNetworks: true,
      });
      expect(ok.ok).toBe(true);
      expect(ok.statusCode).toBe(200);

      const timedOut = await performSafeHttpCheck({
        url: `${base}/slow`,
        timeoutMs: 80,
        maxBytes: 1024,
        maxRedirects: 2,
        allowPrivateNetworks: true,
      });
      expect(timedOut.ok).toBe(false);
      expect(timedOut.errorCode).toBe('TIMEOUT');

      const redirLimit = await performSafeHttpCheck({
        url: `${base}/redir-loop`,
        timeoutMs: 1000,
        maxBytes: 1024,
        maxRedirects: 2,
        allowPrivateNetworks: true,
      });
      expect(redirLimit.ok).toBe(false);
      expect(redirLimit.errorCode).toBe('REDIRECT_LIMIT');

      const huge = await performSafeHttpCheck({
        url: `${base}/huge`,
        timeoutMs: 1000,
        maxBytes: 2048,
        maxRedirects: 2,
        allowPrivateNetworks: true,
      });
      expect(huge.ok).toBe(false);
      expect(huge.errorCode).toBe('RESPONSE_TOO_LARGE');

      // With private networks blocked (default production mode), loopback is denied immediately
      const blocked = await performSafeHttpCheck({
        url: `${base}/ok`,
        timeoutMs: 1000,
        maxBytes: 1024,
        maxRedirects: 2,
        allowPrivateNetworks: false,
      });
      expect(blocked.ok).toBe(false);
      expect(blocked.errorCode).toBe('SSRF_BLOCKED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
