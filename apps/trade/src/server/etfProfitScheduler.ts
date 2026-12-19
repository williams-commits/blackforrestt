import { randomUUID } from "node:crypto";
import { hub } from "./engine/hub";
import { getRedis } from "./redis";
import { runEtfProfitAccrualPass } from "./etfInvestments";

const INTERVAL_MS = 60_000;
const LOCK_KEY = "etf-profit:scheduler:leader";
const LOCK_LEASE_MS = 120_000;

const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

class EtfProfitScheduler {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopping = false;

  start(): void {
    if (this.timer) return;
    this.stopping = false;
    const startup = setTimeout(() => void this.runPass(), 10_000);
    startup.unref?.();
    this.timer = setInterval(() => void this.runPass(), INTERVAL_MS);
    this.timer.unref?.();
    console.info(`ETF profit scheduler started (interval ${INTERVAL_MS}ms).`);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.running) {
      await Promise.race([
        this.running,
        new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
      ]);
    }
  }

  private runPass(): Promise<void> {
    if (this.stopping) return Promise.resolve();
    if (this.running) return this.running;
    const pending = this.runWithLease()
      .catch((error) => {
        console.error("ETF profit scheduler pass failed:", error);
      })
      .finally(() => {
        if (this.running === pending) this.running = null;
      });
    this.running = pending;
    return pending;
  }

  private async runWithLease(): Promise<void> {
    let redis;
    try {
      redis = await getRedis();
    } catch (error) {
      console.error("ETF profit scheduler could not connect to Redis:", error);
      return;
    }

    const token = randomUUID();
    const acquired = await redis.set(LOCK_KEY, token, { NX: true, PX: LOCK_LEASE_MS });
    if (acquired !== "OK") return;

    let leaseLost = false;
    let renewing = false;
    const renewal = setInterval(() => {
      if (renewing || leaseLost) return;
      renewing = true;
      void redis
        .eval(RENEW_SCRIPT, { keys: [LOCK_KEY], arguments: [token, String(LOCK_LEASE_MS)] })
        .then((result) => {
          if (Number(result) !== 1) leaseLost = true;
        })
        .catch((error) => {
          leaseLost = true;
          console.error("ETF profit scheduler lease renewal failed:", error);
        })
        .finally(() => {
          renewing = false;
        });
    }, Math.floor(LOCK_LEASE_MS / 3));
    renewal.unref?.();

    try {
      const summary = await runEtfProfitAccrualPass();
      await Promise.all(summary.userIds.map(async (userId) => {
        try {
          await hub.publishAccountMetrics(userId);
        } catch (error) {
          console.error(`Unable to publish ETF profit balance for user ${userId}:`, error);
        }
      }));
      if (summary.failureCount > 0) {
        console.error("ETF profit accrual pass completed with failures.", {
          processedEnrollmentCount: summary.processedEnrollmentCount,
          failureCount: summary.failureCount,
        });
      }
      if (leaseLost) {
        throw new Error("ETF profit scheduler lost its distributed lease.");
      }
    } catch (error) {
      console.error("ETF profit scheduler pass failed:", error);
    } finally {
      clearInterval(renewal);
      try {
        await redis.eval(RELEASE_SCRIPT, { keys: [LOCK_KEY], arguments: [token] });
      } catch (error) {
        console.error("ETF profit scheduler could not release its lease:", error);
      }
    }
  }
}

const globalForScheduler = globalThis as unknown as {
  __blckforest_etf_profit_scheduler?: EtfProfitScheduler;
};
export const etfProfitScheduler =
  globalForScheduler.__blckforest_etf_profit_scheduler ?? new EtfProfitScheduler();
if (process.env.NODE_ENV !== "production") {
  globalForScheduler.__blckforest_etf_profit_scheduler = etfProfitScheduler;
}

