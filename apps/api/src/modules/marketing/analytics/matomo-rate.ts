import { setTimeout as wait } from "node:timers/promises";
import Redis from "ioredis";
import { DomainError, hash } from "../../../shared.ts";

let limiter: Redis | undefined;
export async function takeMatomoSlot(baseUrl: string) {
  if (!limiter) {
    limiter = new Redis(process.env.REDIS_URL!, {
      lazyConnect: true,
      connectTimeout: 1500,
      commandTimeout: 2000,
      maxRetriesPerRequest: 1,
    });
    limiter.on("error", () => undefined);
  }
  const host = new URL(baseUrl).hostname.toLowerCase().replace(/\.$/, "");
  const key = `orbit:${process.env.QUEUE_NAMESPACE ?? "local"}:matomo-rate:${hash(host)}`;
  for (let attempt = 0; attempt < 10; attempt++) {
    const result = await limiter.set(key, "1", "PX", 400, "NX").catch(() => {
      throw new DomainError("MATOMO_RATE_GATE_UNAVAILABLE", 503);
    });
    if (result === "OK") return;
    await wait(200 + Math.floor(Math.random() * 200));
  }
  throw new DomainError("MATOMO_RATE_LIMITED", 429);
}
