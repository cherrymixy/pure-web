import { redisEnv } from "./redis-adapter";

// Page views for the admin page: a capped Redis list (newest first), separate from the main DB so a
// visit never rewrites the big `pure:db` value.

export type Visit = { t: string; path: string; device: string; ref?: string; country?: string; city?: string; ua?: string };

const KEY = "pure:visits";
const VIEWS = "pure:stats:views"; // all-time counters: the list above is capped, these are not
const DEVICES = "pure:stats:devices"; // HyperLogLog of device ids
export const VISITS_MAX = 5000;

/** Headless browsers (Vercel deploy checks show up as "San Jose, US"), crawlers and scripts. */
export const isBot = (v: Pick<Visit, "ua" | "path">) =>
  /bot|crawl|spider|headless|curl|python|lighthouse|vercel/i.test(v.ua ?? "") || v.path.startsWith("/_");

const g = globalThis as typeof globalThis & { __pureVisits?: Visit[] };
const memory = () => (g.__pureVisits ??= []);

async function redis(commands: unknown[][]): Promise<unknown[]> {
  const env = redisEnv()!;
  const res = await fetch(`${env.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.token}` },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  const out = (await res.json()) as { result?: unknown; error?: string }[];
  if (!res.ok || !Array.isArray(out) || out.some((o) => o.error)) throw new Error(`Redis visits failed: ${res.status}`);
  return out.map((o) => o.result);
}

export async function logVisit(v: Visit): Promise<void> {
  if (!redisEnv()) {
    memory().unshift(v);
    memory().length = Math.min(memory().length, VISITS_MAX);
    return;
  }
  await redis([["LPUSH", KEY, JSON.stringify(v)], ["LTRIM", KEY, 0, VISITS_MAX - 1], ["INCR", VIEWS], ["PFADD", DEVICES, v.device]]);
}

/** All-time page views and unique devices (bots excluded). */
export async function visitTotals(): Promise<{ views: number; devices: number }> {
  if (!redisEnv()) {
    const all = memory().filter((v) => !isBot(v));
    return { views: all.length, devices: new Set(all.map((v) => v.device)).size };
  }
  const [views] = await redis([["GET", VIEWS]]);
  if (views == null) {
    // First read after the counters shipped: start them from the visits already in the list.
    const old = (await listVisits()).filter((v) => !isBot(v));
    await redis([["SET", VIEWS, old.length, "NX"], ...(old.length ? [["PFADD", DEVICES, ...new Set(old.map((v) => v.device))]] : [])]);
  }
  const [v, d] = await redis([["GET", VIEWS], ["PFCOUNT", DEVICES]]);
  return { views: Number(v ?? 0), devices: Number(d ?? 0) };
}

export async function listVisits(limit = VISITS_MAX): Promise<Visit[]> {
  if (!redisEnv()) return memory().slice(0, limit);
  const [rows] = await redis([["LRANGE", KEY, 0, limit - 1]]);
  return (rows as string[]).map((r) => JSON.parse(r) as Visit);
}
