import { redisEnv } from "./redis-adapter";

// Page views for the admin page: a capped Redis list (newest first), separate from the main DB so a
// visit never rewrites the big `pure:db` value.

export type Visit = { t: string; path: string; device: string; ref?: string; country?: string; city?: string; ua?: string };

const KEY = "pure:visits";
export const VISITS_MAX = 5000;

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
  await redis([["LPUSH", KEY, JSON.stringify(v)], ["LTRIM", KEY, 0, VISITS_MAX - 1]]);
}

export async function listVisits(limit = VISITS_MAX): Promise<Visit[]> {
  if (!redisEnv()) return memory().slice(0, limit);
  const [rows] = await redis([["LRANGE", KEY, 0, limit - 1]]);
  return (rows as string[]).map((r) => JSON.parse(r) as Visit);
}
