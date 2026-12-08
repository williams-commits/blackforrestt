import { getRedis } from "../redis";

const NEXT_SLOT_KEY = "blackforest:finnhub:v1:next-slot";
const BACKOFF_KEY = "blackforest:finnhub:v1:backoff-until";
const RESERVE_SLOT_SCRIPT = `
local now = tonumber(ARGV[1])
local interval = tonumber(ARGV[2])
local nextSlot = tonumber(redis.call("GET", KEYS[1])) or now
local backoffUntil = tonumber(redis.call("GET", KEYS[2])) or now
local slot = math.max(now, nextSlot, backoffUntil)
redis.call("SET", KEYS[1], slot + interval, "PX", math.max(interval * 4, 60000))
return slot - now
`;
const SET_BACKOFF_SCRIPT = `
local current = tonumber(redis.call("GET", KEYS[1])) or 0
local requested = tonumber(ARGV[1])
if requested > current then
  redis.call("SET", KEYS[1], requested, "PX", requested - tonumber(ARGV[2]) + 60000)
end
return 1
`;

const DEFAULT_MIN_INTERVAL_MS = 1_100;
const MAX_RETRY_DELAY_MS = 30_000;
const MAX_RETRIES = 2;
const CIRCUIT_FAILURE_LIMIT = 5;
const CIRCUIT_OPEN_MS = 30_000;

export interface FinnhubRequestDependencies {
  fetch: typeof fetch;
  reserveSlot: () => Promise<void>;
  setBackoff: (delayMs: number) => Promise<void>;
  sleep: (delayMs: number) => Promise<void>;
  random: () => number;
  now: () => number;
}

export interface FinnhubRequestOptions {
  maxRetries?: number;
  timeoutMs?: number;
  circuitKey?: string;
}

export interface FinnhubRequestMetrics {
  requests: number;
  successes: number;
  failures: number;
  rateLimitErrors: number;
  retries: number;
  circuitOpenCount: number;
  totalLatencyMs: number;
}

export function parseRetryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

export function retryDelayMs(attempt: number, random = Math.random): number {
  const base = Math.min(500 * 2 ** attempt, MAX_RETRY_DELAY_MS);
  return Math.min(MAX_RETRY_DELAY_MS, Math.floor(base * (0.75 + random() * 0.5)));
}

export function createFinnhubFetcher(
  dependencies: FinnhubRequestDependencies,
  metrics: FinnhubRequestMetrics,
) {
  const failuresByCircuit = new Map<string, number>();
  const circuitUntil = new Map<string, number>();

  return async function fetchFinnhub(
    input: RequestInfo | URL,
    init: RequestInit = {},
    options: FinnhubRequestOptions = {},
  ): Promise<Response> {
    const circuitKey = options.circuitKey ?? "default";
    const openUntil = circuitUntil.get(circuitKey) ?? 0;
    if (openUntil > dependencies.now()) {
      metrics.circuitOpenCount += 1;
      throw new Error(`Finnhub circuit open for ${circuitKey}.`);
    }

    const maxRetries = options.maxRetries ?? MAX_RETRIES;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      await dependencies.reserveSlot();
      const startedAt = dependencies.now();
      metrics.requests += 1;
      let response: Response;
      try {
        const requestInit = options.timeoutMs
          ? { ...init, signal: AbortSignal.timeout(options.timeoutMs) }
          : init;
        response = await dependencies.fetch(input, requestInit);
      } catch (error) {
        metrics.totalLatencyMs += Math.max(0, dependencies.now() - startedAt);
        failuresByCircuit.set(circuitKey, (failuresByCircuit.get(circuitKey) ?? 0) + 1);
        if (attempt === maxRetries) {
          metrics.failures += 1;
          if ((failuresByCircuit.get(circuitKey) ?? 0) >= CIRCUIT_FAILURE_LIMIT) {
            circuitUntil.set(circuitKey, dependencies.now() + CIRCUIT_OPEN_MS);
          }
          throw error;
        }
        metrics.retries += 1;
        await dependencies.sleep(retryDelayMs(attempt, dependencies.random));
        continue;
      }

      metrics.totalLatencyMs += Math.max(0, dependencies.now() - startedAt);

      if (response.status === 429) {
        metrics.rateLimitErrors += 1;
        failuresByCircuit.set(circuitKey, (failuresByCircuit.get(circuitKey) ?? 0) + 1);
        const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"), dependencies.now());
        const delay = Math.max(retryAfter ?? 0, retryDelayMs(attempt, dependencies.random));
        await dependencies.setBackoff(delay);
        if (attempt === maxRetries) {
          metrics.failures += 1;
          if ((failuresByCircuit.get(circuitKey) ?? 0) >= CIRCUIT_FAILURE_LIMIT) {
            circuitUntil.set(circuitKey, dependencies.now() + CIRCUIT_OPEN_MS);
          }
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`Finnhub returned HTTP 429 after ${attempt + 1} attempts.`);
        }
        metrics.retries += 1;
        await response.body?.cancel().catch(() => undefined);
        await dependencies.sleep(delay);
        continue;
      }

      if (response.status >= 500) {
        failuresByCircuit.set(circuitKey, (failuresByCircuit.get(circuitKey) ?? 0) + 1);
        if (attempt === maxRetries) {
          metrics.failures += 1;
          if ((failuresByCircuit.get(circuitKey) ?? 0) >= CIRCUIT_FAILURE_LIMIT) {
            circuitUntil.set(circuitKey, dependencies.now() + CIRCUIT_OPEN_MS);
          }
          return response;
        }
        metrics.retries += 1;
        await response.body?.cancel().catch(() => undefined);
        await dependencies.sleep(retryDelayMs(attempt, dependencies.random));
        continue;
      }

      if (response.ok) {
        metrics.successes += 1;
        failuresByCircuit.set(circuitKey, 0);
        circuitUntil.delete(circuitKey);
      } else {
        metrics.failures += 1;
      }
      return response;
    }
    throw new Error("Finnhub request retry loop exited unexpectedly.");
  };
}

const requestMetrics: FinnhubRequestMetrics = {
  requests: 0,
  successes: 0,
  failures: 0,
  rateLimitErrors: 0,
  retries: 0,
  circuitOpenCount: 0,
  totalLatencyMs: 0,
};

let localNextSlotAt = 0;
let redisWarningLogged = false;

async function reserveDistributedSlot(): Promise<void> {
  const configured = Number(process.env.FINNHUB_REST_MIN_INTERVAL_MS ?? DEFAULT_MIN_INTERVAL_MS);
  const intervalMs = Number.isFinite(configured) ? Math.max(1_000, configured) : DEFAULT_MIN_INTERVAL_MS;
  let waitMs: number;

  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = await getRedis();
      const value = await redis.eval(RESERVE_SLOT_SCRIPT, {
        keys: [NEXT_SLOT_KEY, BACKOFF_KEY],
        arguments: [String(Date.now()), String(intervalMs)],
      });
      waitMs = Math.max(0, Number(value));
      redisWarningLogged = false;
    } catch (error) {
      if (!redisWarningLogged) {
        redisWarningLogged = true;
        console.error("Finnhub shared rate scheduler unavailable; using process-local scheduling.", error);
      }
      waitMs = reserveLocalSlot(intervalMs);
    }
  } else {
    waitMs = reserveLocalSlot(intervalMs);
  }
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

function reserveLocalSlot(intervalMs: number): number {
  const now = Date.now();
  const slot = Math.max(now, localNextSlotAt);
  localNextSlotAt = slot + intervalMs;
  return slot - now;
}

async function setDistributedBackoff(delayMs: number): Promise<void> {
  const until = Date.now() + delayMs;
  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = await getRedis();
      await redis.eval(SET_BACKOFF_SCRIPT, {
        keys: [BACKOFF_KEY],
        arguments: [String(until), String(Date.now())],
      });
      return;
    } catch (error) {
      console.error("Finnhub shared retry backoff could not be stored in Redis.", error);
    }
  }
  localNextSlotAt = Math.max(localNextSlotAt, until);
}

const fetchFinnhub = createFinnhubFetcher({
  fetch: (input, init) => globalThis.fetch(input, init),
  reserveSlot: reserveDistributedSlot,
  setBackoff: setDistributedBackoff,
  sleep: (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
  random: Math.random,
  now: Date.now,
}, requestMetrics);

export { fetchFinnhub };

export function finnhubRequestHealth() {
  return {
    ...requestMetrics,
    averageLatencyMs: requestMetrics.requests > 0
      ? Math.round(requestMetrics.totalLatencyMs / requestMetrics.requests)
      : 0,
  };
}
