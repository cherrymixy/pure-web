import type { Job } from "../models";

/** Vercel ends a function after 300 s, so a job untouched for longer has no instance running it. */
export const ORPHAN_MS = 300_000;

/**
 * May this process pick up an active job it isn't running itself? One local server: always (it restarted).
 * Serverless: several instances share the DB, so a recently updated job is still running in another one.
 */
export const isOrphan = (job: Pick<Job, "updatedAt">, now: number, serverless: boolean): boolean => !serverless || now - Date.parse(job.updatedAt) > ORPHAN_MS;
