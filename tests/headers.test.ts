import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Every response (app, doctor view, landing) must refuse framing and sniffing.
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as {
  cleanUrls?: boolean;
  headers?: { source: string; headers: { key: string; value: string }[] }[];
};

describe('vercel.json security headers', () => {
  const all = config.headers?.find((h) => h.source === '/(.*)');
  const get = (k: string) => all?.headers.find((h) => h.key.toLowerCase() === k.toLowerCase())?.value;

  it('keeps cleanUrls', () => expect(config.cleanUrls).toBe(true));

  it('blocks cross-site framing (the landing frames its own /app demo), plugins and base hijack', () => {
    const csp = get('Content-Security-Policy') ?? '';
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    // script-src would break the landing's inline script until it moves to a file.
    expect(csp).not.toMatch(/script-src|default-src/);
    expect(get('X-Frame-Options')).toBe('SAMEORIGIN');
  });

  it('sets nosniff, referrer and permissions (mic only for self)', () => {
    expect(get('X-Content-Type-Options')).toBe('nosniff');
    expect(get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(get('Permissions-Policy')).toBe('microphone=(self), camera=(), geolocation=()');
  });
});
