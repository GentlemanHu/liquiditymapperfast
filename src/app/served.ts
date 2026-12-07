/** A host that only serves files (GitHub Pages, Cloudflare Pages): no server answers there, so it is not asked (a round trip of every start, ~0.2 s). */
export const fileHost = (): boolean => /(?:\.github\.io|\.pages\.dev|(?:^|\.)liquiditymapper\.com)$/.test(location.hostname);

/** What a local server's `/api/health` names itself (src/server/http.mts). */
export const LOCAL_SERVICE = 'liquidity-mapper-fast-local';

/**
 * Whether this page comes from a local LiquidityMapperFast server, on any coin and any port: its own `/api/health` names the service. Not the
 * data source (a page on another coin reads the exchanges itself wherever it is served from), and never asked on a file host.
 */
export async function fromLocalServer(): Promise<boolean> {
  if (fileHost()) return false;
  try {
    const response = await fetch('api/health', { signal: AbortSignal.timeout(1_500), cache: 'no-store' });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === true && (body as { service?: unknown }).service === LOCAL_SERVICE;
  } catch { return false; }
}
