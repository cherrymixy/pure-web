import type { Expression, MotionProps, Recipe, RecipeStep, Reference, Signature, Structure } from "../models";
import type { PlaybackParams } from "../sim/params";
import type { GenerationOutput } from "../llm/generation";
import { signatureToParams } from "../signature/axes";
import { paramsToProps, propsToParams } from "./props";
import { faceName } from "./face";
import { MOVE, MOVE_LIMITS, fitMoves, hasMoves, moveFace, validateMove, type CompiledMoves, type DraftStep } from "./moves";
import { applyGuide, spaceCues, type GuideContext } from "./guide";
import { measure, responseLimit } from "./critic";
import { sampleRecipe } from "./sample";
import { sanitizeName, validateFace, validateRecipe, validateSound, type Issue } from "./validate";

export interface BuildContext {
  structure: Structure;
  signature: Signature;
  components?: string[];
  pattern?: string;
  references?: Reference[];
  /** Motion Properties override; default = the signature's playback as slider positions */
  props?: MotionProps;
  /** Generation only: check and correct the plan by the guideline, and move by its grammar */
  guide?: Pick<GuideContext, "request" | "asked" | "base" | "dance">;
}

export type BuiltExpression = Omit<Expression, "id" | "projectId" | "version" | "history" | "createdAt">;

/** Steps with model-written moves: each behavior is checked as usual, each move against the joints, then the whole for speed and length. */
function buildMoves(drafts: DraftStep[], structure: Structure, params: PlaybackParams, rho?: number): { recipe: Recipe; compiled?: CompiledMoves; issues: Issue[] } {
  const issues: Issue[] = [];
  const steps: RecipeStep[] = [];
  drafts.slice(0, MOVE_LIMITS.steps).forEach((s, i) => {
    if (s.behavior !== MOVE) {
      const r = validateRecipe({ steps: [s] }, structure, params);
      steps.push(...r.recipe.steps);
      issues.push(...r.issues);
      return;
    }
    const face = s.face ? faceName(s.face) ?? undefined : undefined;
    const r = validateMove({ ...s, face }, i, structure, params);
    if (r.step) steps.push(r.step);
    issues.push(...r.issues);
  });
  // Every move was unusable: an ordinary behavior recipe is left.
  if (!hasMoves({ steps })) {
    const r = validateRecipe({ steps }, structure, params);
    return { recipe: r.recipe, issues: [...issues, ...r.issues] };
  }
  const fit = fitMoves({ steps, ...(rho === undefined ? {} : { grammar: { rho, antic: params.antic ?? 0 } }) }, params, structure);
  return { recipe: fit.recipe, compiled: fit.compiled, issues: [...issues, ...fit.issues] };
}

/** Generation output → validated expression ready for repo.expressions.create. */
export function buildExpression(draft: GenerationOutput, ctx: BuildContext): { expression: BuiltExpression; issues: Issue[] } {
  const guided = ctx.guide ? applyGuide(draft, { ...ctx.guide, structure: ctx.structure, signature: ctx.signature, components: ctx.components }) : null;
  const output = guided?.output ?? draft;
  const sig = signatureToParams(ctx.signature.axes);
  const props = ctx.props ?? paramsToProps(sig.playback);
  const { params } = propsToParams(props, ctx.signature.axes);
  const mixed = output.motion.steps.some((s) => s.behavior === MOVE) ? buildMoves(output.motion.steps, ctx.structure, params, guided?.rho) : null;
  const recipe = mixed ?? validateRecipe(output.motion, ctx.structure, params);
  const clip = mixed?.compiled?.clip;
  // Cue times run on the playback clock (the scheduler divides by speed), so clamp to the unscaled length.
  const duration = clip?.duration ?? sampleRecipe(recipe.recipe, { ...params, speed: 1 }, 10).duration;
  const face = validateFace(output.face);
  const sound = validateSound(output.sound.cues, { duration, maxCues: sig.sound.maxCues, pitchSt: sig.sound.pitchSt });
  const name = sanitizeName(output.name, output.currentStatus);
  const issues = [...recipe.issues, ...face.issues, ...sound.issues];
  if (name !== output.name) issues.push({ field: "name", message: `"${output.name}" → "${name}"` });
  const built = {
    expression: {
      name,
      currentStatus: output.currentStatus.trim(),
      components: ctx.components ?? [],
      pattern: ctx.pattern ?? "",
      references: ctx.references ?? [],
      motion: clip ? { mode: "clip", recipe: recipe.recipe, clip, props } : { mode: "recipe", recipe: recipe.recipe, props },
      face: mixed?.compiled ? moveFace(face.face, recipe.recipe, mixed.compiled.starts) : face.face,
      sound: { cues: guided ? spaceCues(sound.cues, mixed?.compiled?.starts) : sound.cues },
      // Always set, so regenerating never keeps an older version's report.
      guide: guided?.report,
      signatureSnapshot: ctx.signature,
    },
    issues,
  } satisfies { expression: BuiltExpression; issues: Issue[] };
  if (guided) {
    // These two can only be checked on the finished trajectory.
    const m = measure(built.expression, ctx.structure);
    const warn = (id: string, note: string) => {
      const c = guided.report.checks.find((x) => x.id === id);
      if (c?.status === "pass") Object.assign(c, { status: "warn", note });
    };
    if (m.tremor && built.expression.motion.recipe.steps.every((s) => s.move)) warn("gr.no_irregular_tremor", "fast uneven swings");
    if (Number.isFinite(m.response) && m.response > responseLimit(built.expression)) warn("gr.response_time", "first movement after 1 s");
  }
  return built;
}

/** "Make it softer": slower, smaller, softer landing, quieter. */
export function applySoftener<T extends Pick<Expression, "motion" | "face" | "sound">>(expr: T): T {
  const p = expr.motion.props;
  return {
    ...expr,
    motion: {
      ...expr.motion,
      props: { ...p, speed: Math.round(p.speed * 0.8), amplitude: Math.round(p.amplitude * 0.75), smoothness: Math.min(100, p.smoothness + 15) },
    },
    sound: { cues: expr.sound.cues.map((c) => ({ ...c, volumeDb: c.volumeDb - 4 })) },
  };
}
