import { z } from "zod";
import { COMPONENTS, componentOf, type ComponentSim } from "@/data/components";
import { MOMENTS } from "@/data/moments";
import { SIM_BEHAVIORS } from "@/data/sim-behaviors";
import { COMPONENT_DEMOS, PROMPT_DEMOS, type DemoExpression } from "@/data/demo-recipes";
import { FACE_AUTO, FACE_NAMES } from "@/data/face-videos";
import { SUGGESTED_PROMPTS, type SuggestedPromptId } from "@/data/prompts";
import { GENERATOR_SOUND_CUES } from "@/data/sound-cues";
import { OLLAMA_MODEL, OLLAMA_VISION_MODEL } from "../env";
import { LlmError, type LlmClient } from "./client";
import { DESCRIBE_SYSTEM, GENERATION_SYSTEM, MOMENTS_SYSTEM, freeMotionSystem, languageSystem, generationUser, type GenerationPromptInput } from "./prompts";
import { chatValidated } from "./retry";
import { generateDirectClip, type DirectClipOutput } from "./direct-clip";
import type { Structure } from "../models";
import { compileLines, readLine } from "../expression/language";
import { MOVE, MOVE_LIMITS, type DraftStep } from "../expression/moves";

const ids = <T extends { id: string }>(xs: readonly T[]) => xs.map((x) => x.id) as [string, ...string[]];
const BehaviorEnum = z.enum(ids(SIM_BEHAVIORS));
const FaceEnum = z.enum(FACE_NAMES as unknown as [string, ...string[]]);
const CueEnum = z.enum(ids(GENERATOR_SOUND_CUES));

/** One item too many is cut off, not a reason to throw the whole plan away and ask again. */
const atMost = <T extends z.ZodType>(item: T, max: number, min = 0) => z.preprocess((v) => (Array.isArray(v) ? v.slice(0, max) : v), z.array(item).min(min).max(max));

/**
 * What the model returns (PRD §6 rule 6, Tier 1 recipe). Only names are enforced here;
 * numeric ranges are clamped by lib/expression validation (STEP 8), not rejected.
 */
export const GenerationOutputSchema = z.object({
  name: z.string().min(1),
  currentStatus: z.string().min(1),
  reasoning: z.string().min(1),
  motion: z.object({
    steps: atMost(z.object({ behavior: BehaviorEnum, speed: z.number(), amplitude: z.number(), repeat: z.number(), face: FaceEnum.optional() }), 6, 1),
  }),
  face: z.object({ preset: FaceEnum }),
  sound: z.object({ cues: atMost(z.object({ preset: CueEnum, t: z.number() }), 4) }),
  // Guideline component spec (§7-2); lib/expression/guide.ts fills in what is missing.
  component: z.enum(ids(COMPONENTS)).optional().catch(undefined),
  valence: z.enum(["positive", "neutral", "negative"]).optional().catch(undefined),
  trigger: z.string().optional().catch(undefined),
  forbidWhen: z.string().optional().catch(undefined),
});
type BaseOutput = z.infer<typeof GenerationOutputSchema>;
/** Steps may carry a model-written move (flag freeMotion); without the flag the schema never lets one through. */
export type GenerationOutput = Omit<BaseOutput, "motion"> & { motion: { steps: (BaseOutput["motion"]["steps"][number] & Pick<DraftStep, "joints" | "seconds" | "hold">)[] } };

/** Flag freeMotion: behavior "move" + joint targets. Numbers are clamped by lib/expression/moves.ts. */
export function freeMotionSchema(structure: Structure): z.ZodType<GenerationOutput> {
  const joint = z.enum(structure.joints.map((j) => j.id) as [string, ...string[]]);
  const step = z.object({
    behavior: z.enum([MOVE, ...ids(SIM_BEHAVIORS)]),
    joints: z.array(z.object({ joint, angle: z.number() })).optional(),
    seconds: z.number().optional(),
    hold: z.number().optional(),
    // A move doesn't need these and the model often leaves them out: asking again doubled the wait.
    speed: z.number().catch(1),
    amplitude: z.number().catch(1),
    repeat: z.number().catch(1),
    face: FaceEnum.optional().catch(undefined),
  });
  return GenerationOutputSchema.extend({
    motion: z.object({ steps: atMost(step, MOVE_LIMITS.steps, 1) }),
    face: GenerationOutputSchema.shape.face.catch({ preset: FACE_AUTO }),
    sound: GenerationOutputSchema.shape.sound.catch({ cues: [] }),
  });
}

/** Flag motionLanguage: lines of guideline words instead of steps. */
const LanguageSchema = GenerationOutputSchema.omit({ motion: true }).extend({
  idea: z.string().optional().catch(undefined),
  rhythm: z.enum(["free", "pulse"]).catch("free"),
  lines: atMost(z.string(), MOVE_LIMITS.steps, 1).refine((ls) => (ls as string[]).some((l) => readLine(l)), "no line uses words of the motion language"),
  face: GenerationOutputSchema.shape.face.catch({ preset: FACE_AUTO }),
  sound: GenerationOutputSchema.shape.sound.catch({ cues: [] }),
});

const MomentsSchema = z.object({ moments: z.array(z.string()) });
const DescribeSchema = z.object({ summary: z.string().min(1) });

export interface GenerationRequest extends GenerationPromptInput {
  /** Reference images or video frames (data URLs / base64). Summarized by the vision model first. */
  images?: string[];
  /** Flag freeMotion: the model may write its own joint moves (needs `structure`) */
  freeMotion?: boolean;
}

export interface GenerationResult {
  output: GenerationOutput;
  source: "ollama" | "demo";
  fallbackReason?: string;
  raw?: string;
  ms: number;
  model?: string;
  retried?: boolean;
  referenceSummary?: string;
  describeMs?: number;
  /** Flag motionLanguage: the lines the model wrote */
  script?: string[];
}

export interface GenerateOptions {
  signal?: AbortSignal;
  onDelay?: () => void;
}

export interface GenerationClient {
  generate(req: GenerationRequest, opts?: GenerateOptions): Promise<GenerationResult>;
  /** STEP 12 Tier 2 (flag directClip): recipe + keyframes from reference frames. Throws on any failure. */
  directClip?(req: GenerationRequest & { images: string[]; structure: Structure }, opts?: GenerateOptions): Promise<{ output: DirectClipOutput; ms: number; model?: string }>;
  /** What the request means (data/moments.ts ids); [] when the model can't say */
  moments?(request: string, opts?: GenerateOptions): Promise<string[]>;
  /** Vision step on its own (cached per reference by callers). */
  describe(images: string[], opts?: GenerateOptions): Promise<{ summary: string; ms: number }>;
}

// ---------------------------------------------------------------- demo

export function demoToOutput(demo: DemoExpression): GenerationOutput {
  return {
    name: demo.name,
    currentStatus: demo.currentStatus,
    reasoning: demo.reasoning,
    motion: {
      steps: demo.motion.recipe.steps.map(({ behavior, speed, amplitude, repeat, face }) => ({ behavior, speed, amplitude, repeat, ...(face ? { face } : {}) })),
    },
    face: { preset: demo.face.preset },
    sound: { cues: demo.sound.cues.map((c) => ({ preset: c.sound, t: c.t })) },
  };
}

const KEYWORDS: [RegExp, SuggestedPromptId][] = [
  [/tired|sleep|nod(ding)? off|yawn|exhaust/i, "tired"],
  [/startl|surpris|wow|shock|scare/i, "startled"],
  [/went well|great|proud|yay|success|happy|excit/i, "presentation"],
  [/hey|hello|\bhi\b|i'?m here|arriv|welcome/i, "here"],
];

const normalize = (s: string) => s.toLowerCase().replace(/[…!.?,]/g, "").replace(/\s+/g, " ").trim();

/** A chip's demo: the demo of the simulator behavior it plays as, with the chip's speed / amplitude. */
function componentDemo(sim: ComponentSim): DemoExpression {
  const demo = COMPONENT_DEMOS[sim.behavior];
  if (sim.speed === undefined && sim.amplitude === undefined) return demo;
  const steps = demo.motion.recipe.steps.map((s) => ({ ...s, speed: sim.speed ?? s.speed, amplitude: sim.amplitude ?? s.amplitude }));
  return { ...demo, motion: { ...demo.motion, recipe: { ...demo.motion.recipe, steps } } };
}

/** Pick the demo for a request: suggested prompt → component chip → keyword → greeting. */
export function pickDemo(req: Pick<GenerationRequest, "prompt" | "components">): DemoExpression {
  const text = normalize(req.prompt);
  const exact = SUGGESTED_PROMPTS.find((p) => normalize(p.text) === text || text.startsWith(normalize(p.text)));
  if (exact) return PROMPT_DEMOS[exact.id];
  const sim = req.components?.map((c) => componentOf(c)?.sim).find((s) => s && s.behavior in COMPONENT_DEMOS);
  if (sim) return componentDemo(sim);
  const hit = KEYWORDS.find(([re]) => re.test(req.prompt));
  return PROMPT_DEMOS[hit?.[1] ?? "here"];
}

export class DemoGeneration implements GenerationClient {
  constructor(private readonly reason = "Demo mode") {}

  async generate(req: GenerationRequest): Promise<GenerationResult> {
    return { output: demoToOutput(pickDemo(req)), source: "demo", fallbackReason: this.reason, ms: 0 };
  }

  async describe(): Promise<{ summary: string; ms: number }> {
    return { summary: "", ms: 0 };
  }
}

// ---------------------------------------------------------------- ollama

export class OllamaGeneration implements GenerationClient {
  constructor(
    private readonly client: LlmClient,
    private readonly model = OLLAMA_MODEL,
    private readonly visionModel = OLLAMA_VISION_MODEL,
  ) {}

  async directClip(req: GenerationRequest & { images: string[]; structure: Structure }, opts: GenerateOptions = {}) {
    if (!(await this.client.available())) throw new LlmError("network", "Ollama unreachable");
    return generateDirectClip(this.client, req, opts, this.visionModel);
  }

  async describe(images: string[], opts: GenerateOptions = {}) {
    const res = await chatValidated(this.client, DescribeSchema, {
      system: DESCRIBE_SYSTEM,
      user: images.length > 1 ? `${images.length} frames of one video, in time order.` : "One reference image.",
      images,
      model: this.visionModel,
      signal: opts.signal,
      temperature: 0.3,
    });
    return { summary: res.value.summary, ms: res.ms };
  }

  async moments(request: string, opts: GenerateOptions = {}) {
    try {
      if (!(await this.client.available())) return [];
      const res = await chatValidated(this.client, MomentsSchema, { system: MOMENTS_SYSTEM, user: request, model: this.model, signal: opts.signal, temperature: 0, timeoutMs: 5_000 });
      return res.value.moments.filter((id) => MOMENTS.some((m) => m.id === id));
    } catch (err) {
      if (err instanceof LlmError && err.kind === "canceled") throw err;
      return []; // a nicety: the plan works without it
    }
  }

  /**
   * Text model generates; with images, the vision model summarizes them first
   * (qwen3 is text-only). Any failure except cancel falls back to the demo.
   */
  async generate(req: GenerationRequest, opts: GenerateOptions = {}): Promise<GenerationResult> {
    let referenceSummary = req.referenceSummary;
    let describeMs: number | undefined;
    try {
      if (!(await this.client.available())) throw new LlmError("network", "Ollama unreachable");
      if (req.images?.length && !referenceSummary) {
        const d = await this.describe(req.images, opts);
        referenceSummary = d.summary;
        describeMs = d.ms;
      }
      const call = { user: generationUser({ ...req, referenceSummary }), model: this.model, signal: opts.signal, onDelay: opts.onDelay };
      const recipe = () => chatValidated<GenerationOutput>(this.client, GenerationOutputSchema, { ...call, system: GENERATION_SYSTEM });
      const { structure } = req;
      if (req.language && structure) {
        try {
          const r = await chatValidated(this.client, LanguageSchema, { ...call, system: languageSystem(), temperature: 0.7 });
          const { idea: _idea, rhythm, lines, ...rest } = r.value;
          const script = lines as string[];
          const output = { ...rest, motion: { steps: compileLines(script, structure, req.moments?.includes("dance") ? "pulse" : rhythm) } } as GenerationOutput;
          return { output, source: "ollama", raw: r.raw, ms: r.ms, model: r.model, retried: r.retried, referenceSummary, describeMs, script };
        } catch (err) {
          // Unusable words → joint angles; unreachable / timeout / cancel go on to the demo as before.
          if (!(err instanceof LlmError && err.kind === "invalid")) throw err;
          call.user = generationUser({ ...req, language: false, referenceSummary });
        }
      }
      const res =
        req.freeMotion && structure
          ? await chatValidated(this.client, freeMotionSchema(structure), { ...call, system: freeMotionSystem(structure), temperature: 0.3 }).catch((err) => {
              // Unusable moves → the plain recipe; unreachable / timeout / cancel go on to the demo as before.
              if (err instanceof LlmError && err.kind === "invalid") return recipe();
              throw err;
            })
          : await recipe();
      return { output: res.value, source: "ollama", raw: res.raw, ms: res.ms, model: res.model, retried: res.retried, referenceSummary, describeMs };
    } catch (err) {
      if (err instanceof LlmError && err.kind === "canceled") throw err;
      const reason = err instanceof Error ? err.message : String(err);
      const demo = await new DemoGeneration(reason).generate(req);
      return { ...demo, referenceSummary, describeMs };
    }
  }
}
