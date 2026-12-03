import fs from "node:fs/promises";
import { PURE_DEFAULT_SIGNATURE } from "@/data/signature";
import { MOMENTS } from "@/data/moments";
import { STRINGS, fmt } from "@/data/strings";
import { buildExpression, type BuiltExpression } from "../expression/build";
import { clipFromDirect } from "../expression/direct";
import { FLAGS } from "../env";
import { LlmError } from "../llm/client";
import type { Issue } from "../expression/validate";
import { demoToOutput, type GenerationClient, type GenerationOutput, type GenerationResult } from "../llm/generation";
import { applyAskedTurns, readIntent } from "../expression/intent";
import { compose, type Selection } from "./compose";
import { guideNotes } from "../expression/guide";
import { applyAskedAngles, applyAskedPause, askedAngles, foldPauses } from "../expression/moves";
import { propsToParams } from "../expression/props";
import { baseOutput, baseText, refineByWords, refineProps } from "../expression/refine";
import { sampleRecipe } from "../expression/sample";
import type { Clip, MotionProps, Reference } from "../models";
import { robotForSource } from "../sim/robots";
import { UPLOADS_DIR, resolveUpload } from "../paths";
import type { Repo } from "../repo";
import { matchScripted, pause } from "./scripted";

export interface GenerateInput {
  projectId: string;
  prompt: string;
  currentStatus?: string;
  components?: string[];
  pattern?: string;
  references?: Reference[];
  /** Regenerate into this expression (previous version kept in history) */
  expressionId?: string;
  /** "@motion" edit: version of expressionId (current or in its history) to change instead of starting over */
  baseVersion?: number;
  props?: MotionProps;
}

export interface GenerateResult {
  expressionId: string;
  source: "ollama" | "demo";
  fallbackReason?: string;
  reasoning: string;
  referenceSummary?: string;
  issues: Issue[];
  ms: number;
  /** Flag motionLanguage: the lines of guideline words the model wrote */
  script?: string[];
  /** Flag motionLoop: the candidates and why one was chosen */
  selection?: Selection;
  /** STEP 12: present when the directClip flag tried Tier 2 */
  directClip?: { used: boolean; reason?: string; ms: number; issues: number };
}

export const GENERATE_STEPS = STRINGS.editor.genSteps;
const MAX_IMAGES = 8;

/** Reference frames (or the image itself) as base64 for the vision model. Failed references are skipped. */
export async function referenceImages(refs: Reference[], root = UPLOADS_DIR): Promise<string[]> {
  const files = refs.filter((r) => r.status === "ok").flatMap((r) => (r.frames?.length ? r.frames : r.kind === "image" ? [r.path] : []));
  const out: string[] = [];
  for (const rel of files.slice(0, MAX_IMAGES)) {
    const abs = resolveUpload(rel, root);
    if (!abs) continue;
    try {
      out.push((await fs.readFile(abs)).toString("base64"));
    } catch {
      // missing frame: generate without it
    }
  }
  return out;
}

/**
 * W02D generation: prompt + context + structure + signature → validated expression, saved.
 * The client already falls back to the demo on any failure except cancel.
 */
export async function runGeneration(opts: {
  repo: Repo;
  client: GenerationClient;
  input: GenerateInput;
  signal?: AbortSignal;
  report?: (p: { progress: number; step: number; stepLabel: string }) => Promise<void>;
  root?: string;
}): Promise<GenerateResult> {
  const { repo, client, input, signal } = opts;
  const report = (step: number, progress: number) => opts.report?.({ step, progress, stepLabel: GENERATE_STEPS[step] }) ?? Promise.resolve();

  await report(0, 5);
  const project = await repo.projects.get(input.projectId);
  if (!project.structure) throw Object.assign(new Error("Confirm the robot structure first"), { code: "NO_STRUCTURE" });
  const signature = (await repo.signatures.current(input.projectId)) ?? PURE_DEFAULT_SIGNATURE;

  await report(1, 15);
  const refs = input.references ?? [];
  const based = await baseOf(repo, input);
  const base = based?.output ?? null;
  const scripted = base ? null : await matchScripted(refs, opts.root);
  if (scripted) {
    // Exhibition script (data/scripted-references.ts): this video always gives the same expression.
    const started = Date.now();
    const beat = scripted.minMs / 3;
    await pause(beat, signal);
    await report(2, 30);
    await pause(beat, signal);
    await report(3, 85);
    const props = input.props ?? scripted.expression.motion.props;
    const built = buildExpression(demoToOutput(scripted.expression), {
      structure: project.structure,
      signature,
      components: scripted.components,
      pattern: input.pattern,
      references: input.references,
      props,
    });
    // The script's own sound plays as recorded: no signature pitch shift or density cap.
    const { duration } = sampleRecipe(built.expression.motion.recipe, propsToParams(props, signature.axes).params, 10);
    const expression: BuiltExpression = { ...built.expression, sound: { cues: scripted.expression.sound.cues.filter((c) => c.t < duration) } };
    await pause(beat, signal);
    await report(4, 95);
    const saved = await save(repo, input, expression);
    return {
      expressionId: saved.id,
      source: "ollama",
      reasoning: scripted.expression.reasoning,
      referenceSummary: scripted.summary,
      issues: built.issues.filter((i) => !i.field.startsWith("sound.")),
      ms: Date.now() - started,
    };
  }
  // Summaries made at upload time stand in for the frames; only refs without one need the vision step.
  const visual = refs.filter((r) => r.status === "ok" && (r.kind === "image" || r.kind === "video"));
  const cached = visual.length > 0 && visual.every((r) => r.summary);
  const images = cached ? [] : await referenceImages(refs, opts.root);
  const motionRefs = await userDataSummary(repo, refs);
  const textRefs = [cached ? visual.map((r) => r.summary).join(" ") : undefined, motionRefs].filter(Boolean).join("; ") || undefined;

  await report(2, 30);
  const settings = await repo.settings.get();
  const freeMotion = settings.freeMotion || FLAGS.freeMotion || !!base?.motion.steps.some((s) => s.joints);
  // A request that is only turns says everything itself.
  const asks = freeMotion && !base && robotForSource(project.structure.source).id === "pure-desk" && !readIntent(input.prompt).turns;
  const request = {
    moments: asks ? await client.moments?.(input.prompt, { signal }) : undefined,
    // A command with a side or an angle is said best in angles; everything else in the guideline's words.
    language: (settings.motionLanguage || FLAGS.motionLanguage) && freeMotion && !base && !readIntent(input.prompt).command,
    prompt: input.prompt,
    currentStatus: input.currentStatus,
    components: input.components,
    pattern: input.pattern,
    structure: project.structure,
    signature,
    images: images.length ? images : undefined,
    // No images to describe: cached summaries and User Data motions go in as text.
    referenceSummary: images.length ? undefined : textRefs,
    base: base ? baseText(base) : undefined,
    // A motion that already has moves stays editable with the flag off.
    freeMotion,
  };

  // Tier 2 (flag): the vision model writes keyframes + recipe in one answer; unusable keyframes → its recipe.
  let output: GenerationOutput | null = null;
  let clip: Clip | null = null;
  let direct: GenerateResult["directClip"];
  const directImages = cached ? await referenceImages(refs, opts.root) : images;
  if ((settings.directClip || FLAGS.directClip) && directImages.length && client.directClip) {
    const started = Date.now();
    try {
      const d = await client.directClip({ ...request, images: directImages, structure: project.structure }, { signal });
      const checked = clipFromDirect(d.output.clip, project.structure);
      output = d.output;
      clip = checked.clip;
      direct = { used: !!clip, reason: checked.reason, ms: d.ms, issues: checked.issues.length };
    } catch (err) {
      if (err instanceof LlmError && err.kind === "canceled") throw err;
      direct = { used: false, reason: err instanceof Error ? err.message : String(err), ms: Date.now() - started, issues: 0 };
    }
  }
  const asked = askedAngles(input.prompt);
  const moments = MOMENTS.filter((m) => request.moments?.includes(m.id));
  const faces = moments.flatMap((m) => m.face ?? []);
  /** Model answer → checked expression. In an "@motion" edit a number may be relative ("10도 더"), so the model's angles stay. */
  const toExpression = (o: GenerationOutput, props = input.props ?? based?.props, demo = false) => {
    const plan = foldPauses(o.motion.steps);
    const literal = base ? plan : applyAskedAngles(applyAskedTurns(plan, readIntent(input.prompt)), asked, input.prompt);
    // One moment with a known face: the model can't contradict it, unless it planned a change of faces ("smile, then get angry").
    const face = !demo && faces.length === 1 && new Set(literal.flatMap((s) => s.face ?? [])).size < 2 ? faces[0] : null;
    const steps = applyAskedPause(face ? literal.map((s) => ({ ...s, face: undefined })) : literal, input.prompt);
    const voice = !demo && !o.sound.cues.length && moments.find((m) => m.sound)?.sound;
    // A lonely hug is still a warm one: the guide must not swap the face for a sad one.
    const warm = face === "heart" || face === "smile" ? { valence: "positive" as const, component: o.component === "sad" || o.component === "fear" ? undefined : o.component } : {};
    return buildExpression({ ...o, ...warm, ...(face ? { face: { preset: face } } : {}), ...(voice ? { sound: { cues: [{ preset: voice, t: 0 }] } } : {}), motion: { steps } }, {
      structure: project.structure!,
      signature,
      components: input.components,
      pattern: input.pattern,
      references: input.references,
      props,
      guide: { request: input.prompt, asked, base: base ?? undefined, dance: moments.some((m) => m.id === "dance") },
    });
  };
  let selection: Selection | undefined;
  const looped = async (): Promise<GenerationResult> => {
    const c = await compose({ client, request, structure: project.structure!, build: (r) => toExpression(r.output).expression, signal });
    selection = c.selection;
    return c.result;
  };
  const generated = output
    ? { output, source: "ollama" as const, fallbackReason: undefined, referenceSummary: undefined, ms: direct?.ms ?? 0 }
    : // A known meaning already has its direction: three takes of it scored the same (docs/motion-generation.md §7).
      (settings.motionLoop || FLAGS.motionLoop) && request.freeMotion && !base && !moments.length
      ? await looped()
      : await client.generate(request, { signal });
  // No AI for an "@motion" edit: change the base by the request's words, not an unrelated demo.
  const fallback = base && generated.source === "demo";
  const result = fallback ? { ...generated, output: refineByWords(base, input.prompt) } : generated;
  // An edit keeps the base's dials (not the signature defaults); without AI the words move them too.
  const props = input.props ?? (based ? (fallback ? refineProps(based.props, input.prompt) : based.props) : undefined);

  await report(3, 85);
  const built = toExpression(result.output, props, result.source === "demo");
  const { issues } = built;
  const notes = built.expression.guide ? guideNotes(built.expression.guide) : [];
  const limits = [...new Set(issues.filter((i) => i.field.startsWith("limit.")).map((i) => i.message))];
  const expression: BuiltExpression = clip ? { ...built.expression, motion: { ...built.expression.motion, mode: "clip", clip } } : built.expression;

  // Stop keeps the previous result, even when the fallback finished instantly.
  await report(4, 95);
  if (signal?.aborted) throw Object.assign(new Error("canceled"), { code: "CANCELED" });
  const saved = await save(repo, input, expression);
  return {
    expressionId: saved.id,
    source: result.source,
    fallbackReason: result.fallbackReason,
    reasoning: [
      result.output.reasoning,
      ...(result.source === "demo" ? [] : moments).flatMap((m) => m.cannot ?? []),
      ...(limits.length ? [fmt(STRINGS.editor.moveLimited, { limits: limits.join(", ") })] : []),
      ...(notes.length ? [fmt(STRINGS.editor.guideFixed, { notes: notes.join("; ") })] : []),
    ].join(" "),
    referenceSummary: result.referenceSummary,
    issues,
    ms: result.ms,
    ...(result.script ? { script: result.script } : {}),
    ...(selection ? { selection } : {}),
    ...(direct ? { directClip: direct } : {}),
  };
}

/** User Data references (`kind: "userData"`, path = motion id) → "Reference motion …" text. */
export async function userDataSummary(repo: Repo, refs: Reference[]): Promise<string | undefined> {
  const lines: string[] = [];
  for (const r of refs.filter((x) => x.kind === "userData" && x.status === "ok")) {
    const m = await repo.userData.get(r.path).catch(() => null);
    if (m) lines.push(`Reference motion "${m.name}" (${m.category}): ${m.preview.steps.map((s) => s.behavior).join(" → ")}`);
  }
  return lines.length ? lines.join("; ") : undefined;
}

/** The version an "@motion" edit starts from (the current one or one in its history), as generator output. */
async function baseOf(repo: Repo, input: GenerateInput) {
  if (!input.expressionId || input.baseVersion == null) return null;
  const e = await repo.expressions.get(input.expressionId).catch(() => null);
  if (!e || e.projectId !== input.projectId) return null;
  const v = e.version === input.baseVersion ? e : e.history.find((h) => h.version === input.baseVersion);
  return v ? { output: baseOutput(v), props: v.motion.props } : null;
}

async function save(repo: Repo, input: GenerateInput, built: BuiltExpression) {
  const expression = { ...built, prompt: input.prompt };
  if (input.expressionId) {
    const existing = await repo.expressions.get(input.expressionId).catch(() => null);
    if (existing && existing.projectId === input.projectId) return repo.expressions.update(input.expressionId, expression);
  }
  return repo.expressions.create(input.projectId, expression);
}
