import "server-only";
import { after } from "next/server";
import type { Job, JobKind } from "../models";
import type { Repo } from "../repo";
import { getRepo } from "../repo-server";
import { isOrphan } from "./orphan";
import { RUNNERS } from "./runners";

/**
 * Background jobs (docs/conventions.md rule 12): analysis, extraction and generation run as jobs
 * that survive leaving the page. State lives in the DB; after a server restart, jobs
 * still marked queued/running are resumed from their current step.
 */

export interface JobContext {
  repo: Repo;
  job: Job;
  signal: AbortSignal;
  /** Persist progress; `step` is where a restarted runner resumes. */
  report(p: { progress: number; step: number; stepLabel?: string }): Promise<void>;
}

export type Runner = (ctx: JobContext) => Promise<unknown>;

type JobState = { controllers: Map<string, AbortController>; resumed: boolean };
const g = globalThis as typeof globalThis & { __pureJobs?: JobState };
const state = (g.__pureJobs ??= { controllers: new Map(), resumed: false });

function run(repo: Repo, job: Job): void {
  const runner = RUNNERS[job.kind];
  const controller = new AbortController();
  state.controllers.set(job.id, controller);
  const task = (async () => {
    try {
      if (!runner) throw new Error(`No runner for ${job.kind}`);
      let current = await repo.jobs.update(job.id, { status: "running" });
      const result = await runner({
        repo,
        job: current,
        signal: controller.signal,
        report: async (p) => {
          if (controller.signal.aborted) return;
          current = await repo.jobs.update(job.id, p);
          // Stop may have reached another server instance, which can't abort this one.
          if (current.status === "canceled") controller.abort();
        },
      });
      if (!controller.signal.aborted) await repo.jobs.update(job.id, { status: "done", progress: 100, result });
    } catch (err) {
      if (!controller.signal.aborted) {
        const code = (err as { code?: unknown }).code;
        // The job is gone when its project was deleted mid-run: nothing left to mark.
        await repo.jobs
          .update(job.id, {
            status: "failed",
            error: err instanceof Error ? err.message : String(err),
            ...(typeof code === "string" ? { errorCode: code } : {}),
          })
          .catch(() => {});
      }
    } finally {
      state.controllers.delete(job.id);
    }
  })().catch(console.error);
  // Serverless (Vercel) may freeze the instance once the response is sent; keep it alive until the job ends.
  after(task);
}

export async function startJob(kind: JobKind, projectId: string | null, input: unknown): Promise<Job> {
  await resumeJobs();
  const repo = getRepo();
  const job = await repo.jobs.create(kind, projectId, input);
  run(repo, job);
  return job;
}

export async function cancelJob(id: string): Promise<Job> {
  const repo = getRepo();
  const job = await repo.jobs.get(id);
  if (job.status !== "queued" && job.status !== "running") return job;
  state.controllers.get(id)?.abort();
  return repo.jobs.update(id, { status: "canceled" });
}

/** Pick up jobs a previous server left unfinished: once per process, again later while another instance may still be running some. */
export async function resumeJobs(): Promise<void> {
  if (state.resumed) return;
  state.resumed = true;
  const repo = getRepo();
  for (const job of await repo.jobs.list({ active: true })) {
    if (state.controllers.has(job.id)) continue;
    if (isOrphan(job, Date.now(), !!process.env.VERCEL)) run(repo, job);
    else state.resumed = false;
  }
}
