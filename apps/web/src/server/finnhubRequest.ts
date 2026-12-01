import { getRedis } from "@/server/redis";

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

const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 30_000;
const CIRCUIT_FAILURE_LIMIT = 5;
const CIRCUIT_OPEN_MS = 30_000;
const circuitFailures = new Map<string, number>();
const circuitUntil = new Map<string, number>();
let localNextSlotAt = 0;
let redisWarningLogged = false;

function sleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function retryDelay(attempt: number): number {
  const base = Math.min(500 * 2 ** attempt, MAX_RETRY_DELAY_MS);
  return Math.floor(base * (0.75 + Math.random() * 0.5));
}

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

async function reserveSlot(): Promise<void> {
  const configured = Number(process.env.FINNHUB_REST_MIN_INTERVAL_MS ?? 1_100);
  const intervalMs = Number.isFinite(configured) ? Math.max(1_000, configured) : 1_100;
  let waitMs = 0;
  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = await getRedis();
      waitMs = Math.max(0, Number(await redis.eval(RESERVE_SLOT_SCRIPT, {
        keys: [NEXT_SLOT_KEY, BACKOFF_KEY],
        arguments: [String(Date.now()), String(intervalMs)],
      })));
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
  if (waitMs > 0) await sleep(waitMs);
}

function reserveLocalSlot(intervalMs: number): number {
  const now = Date.now();
  const slot = Math.max(now, localNextSlotAt);
  localNextSlotAt = slot + intervalMs;
  return slot - now;
}

async function setBackoff(delayMs: number): Promise<void> {
  const now = Date.now();
  const until = now + delayMs;
  if (process.env.REDIS_URL?.trim()) {
    try {
      const redis = await getRedis();
      await redis.eval(SET_BACKOFF_SCRIPT, {
        keys: [BACKOFF_KEY],
        arguments: [String(until), String(now)],
      });
      return;
    } catch (error) {
      console.error("Finnhub shared retry backoff could not be stored in Redis.", error);
    }
  }
  localNextSlotAt = Math.max(localNextSlotAt, until);
}

export async function fetchFinnhub(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: { timeoutMs?: number; circuitKey?: string } = {},
): Promise<Response> {
  const circuitKey = options.circuitKey ?? "default";
  if ((circuitUntil.get(circuitKey) ?? 0) > Date.now()) {
    throw new Error(`Finnhub circuit open for ${circuitKey}.`);
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    await reserveSlot();
    try {
      const requestInit = options.timeoutMs
        ? { ...init, signal: AbortSignal.timeout(options.timeoutMs) }
        : init;
      const response = await fetch(input, requestInit);
      if (response.status === 429) {
        const delay = Math.max(retryAfterMs(response.headers.get("retry-after")) ?? 0, retryDelay(attempt));
        circuitFailures.set(circuitKey, (circuitFailures.get(circuitKey) ?? 0) + 1);
        await setBackoff(delay);
        if (attempt === MAX_RETRIES) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`Finnhub returned HTTP 429 after ${attempt + 1} attempts.`);
        }
        await response.body?.cancel().catch(() => undefined);
        await sleep(delay);
        continue;
      }
      if (response.status >= 500) {
        circuitFailures.set(circuitKey, (circuitFailures.get(circuitKey) ?? 0) + 1);
        if (attempt === MAX_RETRIES) {
          if ((circuitFailures.get(circuitKey) ?? 0) >= CIRCUIT_FAILURE_LIMIT) {
            circuitUntil.set(circuitKey, Date.now() + CIRCUIT_OPEN_MS);
          }
          return response;
        }
        await response.body?.cancel().catch(() => undefined);
        await sleep(retryDelay(attempt));
        continue;
      }
      if (response.ok) {
        circuitFailures.set(circuitKey, 0);
        circuitUntil.delete(circuitKey);
      }
      return response;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Finnhub returned HTTP 429")) throw error;
      circuitFailures.set(circuitKey, (circuitFailures.get(circuitKey) ?? 0) + 1);
      if (attempt === MAX_RETRIES) {
        if ((circuitFailures.get(circuitKey) ?? 0) >= CIRCUIT_FAILURE_LIMIT) {
          circuitUntil.set(circuitKey, Date.now() + CIRCUIT_OPEN_MS);
        }
        throw error;
      }
      await sleep(retryDelay(attempt));
    }
  }
  throw new Error("Finnhub request retry loop exited unexpectedly.");
}
