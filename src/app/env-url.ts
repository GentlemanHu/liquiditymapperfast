/**
 * Build-time service URL configuration helper for self-hosted static builds (`import.meta.env`).
 * Callers pass literal `import.meta.env.VITE_*` accesses so Vite statically replaces them at build time.
 * Runtime query-string overrides stay strictly loopback-only inside each caller (`history-url.ts`, `liq-url.ts`).
 */

/** Return true when `url` uses `https:`, or `http:` strictly on loopback (`localhost` / `127.0.0.1`). */
export function isAllowedServiceUrl(url: URL): boolean {
  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') return false;
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

/**
 * Resolve an optional build-time URL override:
 * - `undefined` keeps `fallback` (the default build);
 * - `''` or `'off'` disables the service (exchange-only static build);
 * - an `https://` URL (or loopback `http://`) without credentials, query, or fragment is accepted;
 * - any malformed or unsafe value resolves to `''` rather than silently falling back to another host.
 */
export function resolveConfiguredUrl(raw: unknown, fallback: string, options?: { stripTrailingSlash?: boolean }): string {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'off') return '';
  let parsed: URL;
  try { parsed = new URL(trimmed); } catch { return ''; }
  if (!isAllowedServiceUrl(parsed)) return '';
  return options?.stripTrailingSlash ? parsed.href.replace(/\/+$/, '') : parsed.href;
}
