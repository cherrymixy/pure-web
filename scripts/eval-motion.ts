// Motion generation test set. In-memory DB: nothing is saved and the deployed site is not touched.
//   npx vite-node --config vitest.config.ts scripts/eval-motion.ts -- --runs 2 --every 3 --set commands|visitors|unseen|fresh --loop --language --out docs/eval/x.json
// Uses OPENAI_API_KEY when set, else local Ollama.
import fs from "node:fs";
import { Memory } from "lowdb";
import { EVAL_CASES, FRESH_CASES, UNSEEN_CASES, VISITOR_CASES, type EvalCase } from "@/data/eval-commands";
import { seedDb } from "@/data/seed";
import { OPENAI_API_KEY, OPENAI_MODEL, OLLAMA_MODEL } from "@/lib/env";
import { score } from "@/lib/eval/score";
import { runGeneration } from "@/lib/jobs/generate";
import { OllamaGeneration } from "@/lib/llm/generation";
import { OllamaClient } from "@/lib/llm/ollama";
import { OpenAiClient } from "@/lib/llm/openai";
import type { Db } from "@/lib/models";
import { LowRepo } from "@/lib/repo-lowdb";

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1] ?? fallback;
};
const runs = Number(arg("runs", "1"));
const sets = { commands: EVAL_CASES, visitors: VISITOR_CASES, unseen: UNSEEN_CASES, fresh: FRESH_CASES };
const cases = sets[arg("set", "commands") as keyof typeof sets].filter((_, i) => i % Number(arg("every", "1")) === 0);
const loop = process.argv.includes("--loop");
const client = new OllamaGeneration(OPENAI_API_KEY ? new OpenAiClient() : new OllamaClient());

const rows: (EvalCase & { ms: number; failed: string[]; steps: string; face: string; said: string; script?: string[]; raw: unknown; fixed?: string[] })[] = [];
for (const c of cases) {
  for (let run = 0; run < runs; run++) {
    const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
    await repo.settings.update({ freeMotion: true, ...(loop ? { motionLoop: true } : {}), ...(process.argv.includes("--language") ? { motionLanguage: true } : {}) } as never);
    const started = Date.now();
    const res = await runGeneration({ repo, client, input: { projectId: "p-test-01", prompt: c.request } });
    const e = await repo.expressions.get(res.expressionId);
    const failed = res.source === "demo" ? [`demo: ${res.fallbackReason}`] : score(c, e, res.reasoning);
    const steps = e.motion.recipe.steps.map((s) => (s.move ? JSON.stringify(Object.fromEntries(Object.entries(s.move.joints).map(([k, v]) => [k, Math.round(v)]))) + `+${s.move.hold}s` : s.behavior)).join(" → ");
    rows.push({ ...c, ms: Date.now() - started, failed, steps, face: e.face.preset, said: res.reasoning, script: res.script, raw: { motion: { props: e.motion.props, recipe: e.motion.recipe }, face: e.face, signatureSnapshot: { axes: e.signatureSnapshot.axes } }, fixed: e.guide?.checks.filter((x) => x.status === "fixed").map((x) => x.id) });
    console.log(failed.length ? "✗" : "✓", c.group, c.request, "|", res.script?.join(" → ") ?? steps, failed.length ? `| ${failed.join(", ")}` : "");
  }
}
const groups = [...new Set(rows.map((r) => r.group))].map((g) => {
  const of = rows.filter((r) => r.group === g);
  return { group: g, pass: of.filter((r) => !r.failed.length).length, of: of.length };
});
const summary = { model: OPENAI_API_KEY ? OPENAI_MODEL : OLLAMA_MODEL, loop, runs, pass: rows.filter((r) => !r.failed.length).length, of: rows.length, medianMs: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)], groups };
console.log(JSON.stringify(summary, null, 1));
const out = arg("out", "");
if (out) fs.writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
