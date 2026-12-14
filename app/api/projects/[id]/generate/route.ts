import { cookies, headers } from "next/headers";
import { z } from "zod";
import { body, handle, type Ctx } from "@/lib/api";
import { DEVICE_COOKIE, memoryCounter, redisCounter, takeGeneration, type Counter } from "@/lib/quota";
import { redisEnv } from "@/lib/redis-adapter";
import { startJob } from "@/lib/jobs";
import { MotionPropsSchema, ReferenceSchema } from "@/lib/models";
import { getRepo } from "@/lib/repo-server";

/** The job runs on after the response (several AI calls with motionLoop); lib/jobs/orphan.ts counts on 300 s. */
export const maxDuration = 300;

const InputSchema = z.object({
  prompt: z.string().trim().min(1).max(500),
  currentStatus: z.string().max(300).optional(),
  components: z.array(z.string()).max(15).optional(),
  pattern: z.string().optional(),
  references: z.array(ReferenceSchema).max(4).optional(),
  expressionId: z.string().optional(),
  baseVersion: z.number().int().min(1).optional(),
  props: MotionPropsSchema.optional(),
});

const g = globalThis as typeof globalThis & { __pureQuota?: Counter };
function counter(): Counter {
  const redis = redisEnv();
  return (g.__pureQuota ??= redis ? redisCounter(redis.url, redis.token) : memoryCounter());
}

/** POST: start a generate job (W02D). Stop = POST /api/jobs/[id]/cancel; the previous result stays. */
export function POST(req: Request, { params }: Ctx<{ id: string }>) {
  return handle(async () => {
    const projectId = (await params).id;
    const input = await body(req, InputSchema);
    await getRepo().projects.get(projectId);
    // Daily limit per device (cookie) and IP, checked before any AI call.
    const jar = await cookies();
    let device = jar.get(DEVICE_COOKIE)?.value;
    if (!device) {
      device = crypto.randomUUID();
      jar.set(DEVICE_COOKIE, device, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
    }
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip");
    await takeGeneration(counter(), device, ip);
    return startJob("generate", projectId, { ...input, projectId, device }); // device: admin page links prompts to visitors
  });
}
