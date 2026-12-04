import type { Fetcher } from './history.ts';

/**
 * Which of Binance's hosts a browser reads, for a visitor Binance refuses on its usual ones (used by shared/venues.ts and `webGet`).
 *
 * Binance answers some countries with HTTP 451 on its usual hosts. From the United States (measured 2026-12-03) api.binance.com,
 * stream.binance.com:9443 and fapi.binance.com refuse, while these serve: data-api.binance.vision (spot REST, the same paths),
 * data-stream.binance.vision (spot streams, the same paths, on port 443, which a firewall that stops 9443 lets through), fstream.binance.com
 * (the futures streams, which the page reads anyway) and ws-fapi.binance.com (the futures WebSocket API, whose `depth` method answers the
 * same order-book snapshot as fapi.binance.com, with the same `lastUpdateId`). The rest of the futures REST has no host that serves there:
 * such a visitor still gets no Binance perpetual candles, funding, open interest or long/short ratios from Binance.
 *
 * A `Route` makes that choice for one kind of request, in each realm on its own (the page and its worker share no state): the usual host
 * until it refuses before it has ever answered in this realm, then the other one. A refusal is a socket that ends before it opens (Binance
 * refuses the upgrade), or a request the browser rejects with no answer it may read (a 451 without CORS headers looks like that, and so
 * does a network that is down) or that answers 451. A timeout or a rate limit (403, 418, 429) is no refusal, and a host that has answered
 * once keeps the route through any later outage, so a visitor Binance serves never leaves the usual hosts (and one whose usual host
 * answers after all, a request begun before the route moved, takes it back). Until one host has answered, a refused one hands the route to
 * the other, so a page opened while the network was down settles on whichever answers first, and it stays there for the page's life.
 *
 * Off until a browser turns it on (`useBinanceRoutes`, called by the page and by its worker): the local server, which shares these
 * modules, reads the usual hosts exactly as before.
 */

export type Host = 'usual' | 'other';

let enabled = false;
/** Lets the routes move. The page and its worker turn them on; the server never does. */
export function useBinanceRoutes(on = true): void { enabled = on; }

/** One kind of request's choice of host (see the module's header). */
export class Route {
  #on: Host = 'usual';
  #answered: Record<Host, boolean> = { usual: false, other: false };
  /** The host to ask now: always the usual one while routes are off. */
  get on(): Host { return enabled ? this.#on : 'usual'; }
  /**
   * A request or socket on `host` answered: that host serves this visitor. The usual host takes the route back whenever it answers (a
   * request begun before the route moved can show that the move was a passing failure); the other takes it only from a host that never did.
   */
  answered(host: Host): void {
    if (!enabled) return;
    this.#answered[host] = true;
    if (host === 'usual' || !this.#answered[this.#on]) this.#on = host;
  }
  /** A request or socket on `host` was refused: the route moves to the other host, unless it has moved already or `host` once answered. */
  refused(host: Host): void {
    if (!enabled || host !== this.#on || this.#answered[host]) return;
    this.#on = host === 'usual' ? 'other' : 'usual';
  }
  /** Back to the usual host with nothing learnt (tests). */
  reset(): void { this.#on = 'usual'; this.#answered = { usual: false, other: false }; }
}

/** This realm's routes: the spot streams, the spot REST, and where the perpetual's book snapshot is read. */
export const BINANCE_ROUTES = { spotStream: new Route(), spotRest: new Route(), perpSnapshot: new Route() } as const;

/** Binance spot's stream and REST bases on each host: the same paths and answers on both. */
export const SPOT_STREAM: Readonly<Record<Host, string>> = { usual: 'wss://stream.binance.com:9443', other: 'wss://data-stream.binance.vision' };
export const SPOT_REST: Readonly<Record<Host, string>> = { usual: 'https://api.binance.com', other: 'https://data-api.binance.vision' };
/** Binance USD-M futures' WebSocket API (its `depth` method needs no key; request weight 20 at 1000 levels, as the REST snapshot's). */
export const PERP_SOCKET_API = 'wss://ws-fapi.binance.com/ws-fapi/v1';

/** The host a Binance spot address is on. */
export const spotHostOf = (url: string): Host => url.startsWith(SPOT_STREAM.other) || url.startsWith(SPOT_REST.other) ? 'other' : 'usual';

/** Whether a failed request says its host refuses this visitor: a 451, or a rejection with no answer at all (see the module's header). */
export function refusal(error: unknown): boolean {
  const status = error !== null && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
  if (typeof status === 'number') return status === 451;
  return error instanceof TypeError;
}

/**
 * One request on a route: asked of the host the route is on, and once more of the other host when that one refuses and the route moves,
 * so the first refusal costs no reconnect. Any other failure, and a refusal that leaves the route where it was, reaches the caller as it came.
 */
export async function onRoute<T>(route: Route, ask: (host: Host) => Promise<T>): Promise<T> {
  const first = route.on;
  try {
    const answer = await ask(first);
    route.answered(first);
    return answer;
  } catch (error) {
    if (!refusal(error)) throw error;
    route.refused(first);
    const second = route.on;
    if (second === first) throw error;
    try {
      const answer = await ask(second);
      route.answered(second);
      return answer;
    } catch (again) {
      // Refused there too (a network that is down): the route goes back, and the next request starts where this one did.
      if (refusal(again)) route.refused(second);
      throw again;
    }
  }
}

/** `get` with Binance spot's REST (`https://api.binance.com/...`) asked by its route; every other address as it is. */
export const spotRouted = (get: Fetcher): Fetcher => (url, init) => {
  if (!url.startsWith(`${SPOT_REST.usual}/`)) return get(url, init);
  const path = url.slice(SPOT_REST.usual.length);
  return onRoute(BINANCE_ROUTES.spotRest, host => get(`${SPOT_REST[host]}${path}`, init));
};
