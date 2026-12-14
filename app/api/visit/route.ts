import { cookies, headers } from "next/headers";
import { z } from "zod";
import { body, handle } from "@/lib/api";
import { DEVICE_COOKIE } from "@/lib/quota";
import { isBot, logVisit } from "@/lib/visits";

/** POST { path, ref }: one page view for the admin page. Uses the same device cookie as the daily quota. */
export function POST(req: Request) {
  return handle(async () => {
    const input = await body(req, z.object({ path: z.string().max(300), ref: z.string().max(300).optional() }));
    const jar = await cookies();
    let device = jar.get(DEVICE_COOKIE)?.value;
    if (!device) {
      device = crypto.randomUUID();
      jar.set(DEVICE_COOKIE, device, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    const h = await headers();
    const city = h.get("x-vercel-ip-city");
    const visit = {
      t: new Date().toISOString(),
      path: input.path,
      device,
      ref: input.ref || undefined,
      country: h.get("x-vercel-ip-country") ?? undefined,
      city: city ? decodeURIComponent(city) : undefined,
      ua: h.get("user-agent")?.slice(0, 200) ?? undefined,
    };
    if (!isBot(visit)) await logVisit(visit);
    return { ok: true };
  });
}
