import "server-only";
import { mkdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { JSONFile } from "lowdb/node";
import { SEED_PROFILE, addMissingSeedMotions, addMissingSeedProjects, seedDb } from "@/data/seed";
import type { Db } from "./models";
import { DATA_DIR, UPLOADS_DIR, DB_FILE } from "./paths";
import type { Repo } from "./repo";
import { LowRepo } from "./repo-lowdb";
import { RedisJson, redisEnv } from "./redis-adapter";
import { fitDbToRig } from "./robot/rig";
import { migrateDbFaces } from "./expression/face";
import { migrateDbSounds } from "./expression/sound";
import { migrateDbContext } from "./expression/context";

// One repo per server process. Route bundles can load this module more than once in dev,
// so the instance lives on globalThis.
const g = globalThis as typeof globalThis & { __pureRepo?: Repo };

export function getRepo(): Repo {
  if (!g.__pureRepo) mkdirSync(DATA_DIR, { recursive: true });
  // Deployed with Redis connected: one shared DB for all instances. Otherwise the local data/db.json.
  const redis = redisEnv();
  g.__pureRepo ??= new LowRepo(redis ? new RedisJson<Db>(redis.url, redis.token, "pure:db") : new JSONFile<Db>(DB_FILE), {
    shared: Boolean(redis),
    readTtlMs: 1500, // reads within 1.5 s reuse the last copy: cuts Redis bandwidth (each read is the whole DB)
    seed: seedDb,
    migrate: (db) => {
      fitDbToRig(db);
      migrateDbFaces(db);
      migrateDbSounds(db);
      migrateDbContext(db);
      addMissingSeedMotions(db);
      addMissingSeedProjects(db);
      // Profile email and team are read-only in the UI (simulation site): always the seed values.
      db.profile.email = SEED_PROFILE.email;
      db.profile.team = structuredClone(SEED_PROFILE.team);
    },
    removeUploads: (projectId) => fs.rm(path.join(UPLOADS_DIR, projectId), { recursive: true, force: true }),
    clearUploads: async () => {
      await fs.rm(UPLOADS_DIR, { recursive: true, force: true });
      await fs.mkdir(UPLOADS_DIR, { recursive: true });
    },
  });
  return g.__pureRepo;
}
