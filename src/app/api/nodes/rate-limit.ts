/**
 * A basic limit on how often one client may ask the node status API (/api/nodes and
 * /api/nodes/:name).
 *
 * The client is the address in the one header the reverse proxy sets on every request
 * (TRUSTED_IP_HEADER, default X-Client-IP). X-Forwarded-For and X-Real-IP are not read: a client
 * can send those itself. A request without a valid address in that header is from a client that
 * is not known, and all such requests are counted together.
 */
import { isIP } from 'node:net';

const WINDOW_MS = 60_000;

/** Requests a minute for one client. A page view is one request and one more per node. */
export const CLIENT_LIMIT = 120;

/**
 * Requests a minute for all the clients without a known address together. Behind a reverse
 * proxy that does not pass the address this is every visitor at once, so it is larger than one
 * client's limit.
 */
export const UNKNOWN_CLIENTS_LIMIT = 600;

/** Counters kept at most, so that made-up addresses cannot fill the memory. */
export const MAX_CLIENTS = 10_000;

export const DEFAULT_TRUSTED_IP_HEADER = 'x-client-ip';

const UNKNOWN = 'unknown';

/** The client's address from the trusted header; null when it is missing or not an address. */
export function clientIp(
  request: Request,
  env: Record<string, string | undefined> = process.env
): string | null {
  const header = env.TRUSTED_IP_HEADER?.trim() || DEFAULT_TRUSTED_IP_HEADER;
  let value: string;
  try {
    value = request.headers.get(header)?.trim() ?? '';
  } catch {
    return null; // TRUSTED_IP_HEADER is not a header name
  }
  // an IPv6 address may come in brackets
  const address = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
  return isIP(address) ? address.toLowerCase() : null;
}

interface Counter {
  count: number;
  resetAt: number;
}

/** Counts requests per key in windows of a minute. */
export function createRateLimiter(now: () => number = () => Date.now()) {
  const counters = new Map<string, Counter>();

  /**
   * Makes room: the windows that are over go, and if that is not enough the oldest tenth of
   * the rest (a tenth, so that a flood of made-up addresses does not prune on every request).
   */
  const prune = (time: number) => {
    for (const [key, counter] of counters) {
      if (counter.resetAt <= time) counters.delete(key);
    }
    for (const key of counters.keys()) {
      if (counters.size <= MAX_CLIENTS * 0.9) break;
      if (key !== UNKNOWN) counters.delete(key);
    }
  };

  return {
    /**
     * Counts one request of `key`. Returns 0 when it is within `limit`, else the seconds until
     * the key may ask again.
     */
    hit(key: string, limit: number): number {
      const time = now();
      let counter = counters.get(key);
      if (!counter || counter.resetAt <= time) {
        if (counter) counters.delete(key);
        else if (counters.size >= MAX_CLIENTS) prune(time);
        // set after the delete: the map stays in the order the windows began
        counter = { count: 0, resetAt: time + WINDOW_MS };
        counters.set(key, counter);
      }
      counter.count += 1;
      if (counter.count <= limit) return 0;
      if (counter.count === limit + 1) {
        // once per client and minute, not once per refused request
        console.warn(`Rate limit exceeded by ${key}: more than ${limit} requests a minute`);
      }
      return Math.max(1, Math.ceil((counter.resetAt - time) / 1000));
    },
    /** The number of keys that are being counted. */
    size: () => counters.size,
    reset: () => counters.clear(),
  };
}

const limiter = createRateLimiter();

/** The answer for a client that is over the limit; null when the request may go on. */
export function limitRequest(request: Request): Response | null {
  const ip = clientIp(request);
  const retryAfter = ip
    ? limiter.hit(ip, CLIENT_LIMIT)
    : limiter.hit(UNKNOWN, UNKNOWN_CLIENTS_LIMIT);
  if (retryAfter === 0) return null;
  return Response.json(
    { error: 'Too many requests' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } }
  );
}

/** Forgets every counter (for the tests). */
export function resetRateLimits(): void {
  limiter.reset();
}
