import { RepoError } from "./repo";

// Public site (after the exhibition): AI generations per device per day, so one visitor can't run up the OpenAI and
// Redis bill. A device is a cookie id; the IP cap catches cookie clearing / private windows.
// shortcut: cookie + IP is not tamper-proof (VPNs, many browsers); add sign-in if real abuse shows up.

export const DEVICE_DAILY = 5;
export const IP_DAILY = 15;
export const DEVICE_COOKIE = "pure_device";

/** Adds 1 to a counter that lives until the day ends, and returns the new count. */
export type Counter = (key: string) => Promise<number>;

/** Day in Korea time, so the count resets at midnight KST. */
export const kstDay = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** Counts one generation for this device and IP; throws QUOTA once either is over its daily limit. */
export async function takeGeneration(count: Counter, device: string, ip: string | null, now = new Date()): Promise<{ used: number; left: number }> {
  const day = kstDay(now);
  const used = await count(`dev:${device}:${day}`);
  const byIp = ip ? await count(`ip:${ip}:${day}`) : 0;
  if (used > DEVICE_DAILY || byIp > IP_DAILY) {
    throw new RepoError("QUOTA", `Daily limit reached: ${DEVICE_DAILY} generations per device. Try again tomorrow.`);
  }
  return { used, left: DEVICE_DAILY - used };
}

/** In-process counter (local dev, tests). */
export function memoryCounter(): Counter {
  const m = new Map<string, number>();
  return async (key) => {
    const n = (m.get(key) ?? 0) + 1;
    m.set(key, n);
    return n;
  };
}

/** Upstash Redis counter: INCR plus a 2-day expiry, so old days clean themselves up. */
export function redisCounter(url: string, token: string): Counter {
  return async (key) => {
    const res = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify([["INCR", `pure:quota:${key}`], ["EXPIRE", `pure:quota:${key}`, 172800]]),
      cache: "no-store",
    });
    const out = (await res.json()) as { result?: unknown; error?: string }[];
    if (!res.ok || !Array.isArray(out) || out[0]?.error) throw new Error(`Redis quota failed: ${out?.[0]?.error ?? res.status}`);
    return Number(out[0].result);
  };
}
