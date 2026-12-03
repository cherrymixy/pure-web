import { CRITIC, TAKES } from "@/data/critic";
import type { BuiltExpression } from "../expression/build";
import { critique, type Critique } from "../expression/critic";
import { readIntent } from "../expression/intent";
import { baseOutput, baseText } from "../expression/refine";
import { LlmError } from "../llm/client";
import type { GenerationClient, GenerationRequest, GenerationResult } from "../llm/generation";
import type { Structure } from "../models";

// Flag motionLoop: imagine → perform → judge → rewrite → choose.
// A command is written once and rewritten only if the trajectory misses it; a feeling gets three different takes.

export interface Selection {
  candidates: { take: string; score: number; problems: string[] }[];
  chosen: number;
  critique: Critique;
}

export async function compose(opts: {
  client: GenerationClient;
  request: GenerationRequest;
  structure: Structure;
  build: (r: GenerationResult) => BuiltExpression;
  signal?: AbortSignal;
}): Promise<{ result: GenerationResult; selection?: Selection }> {
  const { client, structure, build, signal } = opts;
  const started = Date.now();
  let request = opts.request;
  if (request.images?.length && !request.referenceSummary) {
    // One look at the reference for all takes; if it fails, each take handles the images as usual.
    const seen = await client.describe(request.images, { signal }).catch((err) => {
      if (err instanceof LlmError && err.kind === "canceled") throw err;
      return null;
    });
    if (seen?.summary) request = { ...request, images: undefined, referenceSummary: seen.summary };
  }
  const tried: { take: string; result: GenerationResult; built: BuiltExpression; critique: Critique }[] = [];
  let demo: GenerationResult | undefined;
  const attempt = async (take: string, extra: Partial<GenerationRequest>) => {
    const result = await client.generate({ ...request, ...extra }, { signal });
    if (result.source === "demo") return void (demo = result);
    const built = build(result);
    tried.push({ take, result, built, critique: critique(built, request.prompt, structure) });
  };
  const best = () => tried.reduce((a, b) => (b.critique.score > a.critique.score ? b : a));

  if (readIntent(request.prompt).command) await attempt("as asked", {});
  else await Promise.all(TAKES.map((take) => attempt(take.split(":")[0], { take })));
  if (!tried.length) return { result: { ...demo!, referenceSummary: request.referenceSummary } };

  const top = best();
  if (top.critique.problems.length && top.critique.score < CRITIC.good) {
    await attempt("rewrite", { previous: top.result.script?.join(" → ") ?? baseText(baseOutput(top.built)), problems: top.critique.problems });
  }
  const chosen = best();
  return {
    result: { ...chosen.result, referenceSummary: request.referenceSummary ?? chosen.result.referenceSummary, ms: Date.now() - started },
    selection: { candidates: tried.map((t) => ({ take: t.take, score: t.critique.score, problems: t.critique.problems })), chosen: tried.indexOf(chosen), critique: chosen.critique },
  };
}
