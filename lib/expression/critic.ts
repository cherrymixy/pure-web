import { CRITIC as C } from "@/data/critic";
import type { Structure } from "../models";
import type { BuiltExpression } from "./build";
import { readIntent, turnsOf, type Intent } from "./intent";
import { MOVE } from "./moves";
import { propsToParams } from "./props";
import { LEAD_IN, jointIds, rangeOf, robotOf, sampleModelClip, sampleRecipe, type JointPose } from "./sample";

// Judges the finished joint trajectory, not the model's text.

export interface Measures {
  /** Seconds until the body visibly moves */
  response: number;
  /** Peak joint acceleration, °/s² */
  acceleration: number;
  /** Largest share of a joint's range */
  size: number;
  /** Fast, uneven swings */
  tremor: boolean;
}

type Judged = Pick<BuiltExpression, "motion" | "face" | "signatureSnapshot">;

/** Measured at playback speed, 60 fps. */
export function measure(e: Judged, structure: Structure): Measures {
  const { params } = propsToParams(e.motion.props, e.signatureSnapshot.axes);
  const ids = jointIds(structure);
  const clip = e.motion.mode === "clip" ? e.motion.clip : undefined;
  const dt = 1 / 60;
  const frames: JointPose[] = clip
    ? Array.from({ length: Math.ceil(clip.duration / params.speed / dt) + 1 }, (_, i) => sampleModelClip(clip, Math.min(i * dt * params.speed, clip.duration), ids))
    : sampleRecipe(e.motion.recipe, params, 60 / params.speed, robotOf(structure)).frames.map((f) => f.pose);
  const at = (i: number, id: string) => frames[i][id] ?? 0;
  const start = frames.findIndex((_, i) => ids.some((id) => Math.abs(at(i, id) - at(0, id)) > 1));
  let acceleration = 0;
  let size = 0;
  let tremor = false;
  for (const id of ids) {
    const [lo, hi] = rangeOf(structure, id);
    const turns: number[] = [];
    let [edge, dir] = [at(0, id), 0];
    for (let i = 0; i < frames.length; i++) {
      const v = at(i, id);
      size = Math.max(size, Math.abs(v) / Math.max(v < 0 ? -lo : hi, 5));
      // 3-frame steps: keys are piecewise curves, a single-frame difference measures their corners.
      if (i >= 6) acceleration = Math.max(acceleration, Math.abs(v - 2 * at(i - 3, id) + at(i - 6, id)) / (3 * dt) ** 2);
      if (dir >= 0 ? v > edge : v < edge) edge = v;
      if (Math.abs(v - edge) > C.swing || !dir) {
        const next = Math.sign(v - edge) || dir;
        if (dir && next !== dir) turns.push(i * dt);
        if (next !== dir && Math.abs(v - edge) > C.swing) [dir, edge] = [next, v];
        else if (!dir && Math.abs(v - at(0, id)) > C.swing) dir = Math.sign(v - at(0, id));
      }
    }
    const gaps = turns.slice(1).map((t, i) => t - turns[i]);
    if (gaps.length >= 3) {
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const cv = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length) / mean;
      if (mean < C.tremorSeconds && cv > C.tremorCv) tremor = true;
    }
  }
  return { response: start < 0 ? Infinity : start * dt, acceleration, size: Math.min(size, 1), tremor };
}

/** A library behavior starts with the sequence player's lead-in. */
export const responseLimit = (e: Judged): number => C.responseSeconds + (e.motion.recipe.steps[0]?.move ? 0 : LEAD_IN);

const fall = (v: number, [good, bad]: readonly [number, number]) => 1 - Math.min(1, Math.max(0, (v - good) / (bad - good)));

/** Commanded sides and signals that are missing or out of order */
function missed(e: Judged, intent: Intent): string[] {
  const steps = e.motion.recipe.steps.map((s) => ({ behavior: s.behavior, joints: Object.entries(s.move?.joints ?? {}).map(([joint, angle]) => ({ joint, angle })) }));
  const found = turnsOf(steps, intent);
  const played = steps.flatMap((s, i): (string | number)[] => (s.behavior === MOVE ? found.filter((t) => t.at[0] === i).map((t) => t.side) : [s.behavior]));
  const out: string[] = [];
  let at = 0;
  for (const want of intent.order) {
    const i = played.indexOf(want, at);
    if (i < 0) out.push(typeof want === "number" ? `the turn to the ${want > 0 ? "left (positive)" : "right (negative)"} is missing or out of order` : `"${want}" is missing or out of order`);
    else at = i + 1;
  }
  const turns = found.length;
  if (intent.turns !== null && turns !== intent.turns && !out.length) out.push(`${turns} left/right moves, the request names ${intent.turns}`);
  return out;
}

export interface Critique {
  score: number;
  parts: { command: number; calm: number; response: number; presence: number };
  measures: Measures;
  /** What to fix, for the model */
  problems: string[];
}

export function critique(e: Judged, request: string, structure: Structure): Critique {
  const intent = readIntent(request);
  const m = measure(e, structure);
  const problems = missed(e, intent);
  const command = intent.command ? Math.max(0, 1 - problems.length / Math.max(1, intent.order.length, intent.turns ?? 0)) : 1;

  const moves = e.motion.recipe.steps.flatMap((s) => (s.move ? [s.move] : []));
  const joints = new Set(moves.flatMap((x) => Object.entries(x.joints).filter(([, v]) => Math.abs(v) > 3).map(([id]) => id)));
  const presence = [moves.length > 0, moves.length > 1, joints.size > 1, joints.size > 2, moves.some((x) => x.hold >= 0.5), new Set(moves.map((x) => Math.round(x.seconds * 2))).size > 1].filter(Boolean).length / 6;
  const limit = responseLimit(e);
  // Library behaviors are tuned and tested; their own snaps are not the model's to fix.
  const library = e.motion.recipe.steps.some((s) => !s.move);
  const calm = library ? 0.9 : m.tremor ? 0 : (fall(m.acceleration, C.acceleration) + (intent.command ? 1 : fall(m.size, C.size))) / 2;
  const response = m.response <= limit ? 1 : 0;

  if (!library && m.tremor) problems.push("fast uneven swings look like a malfunction: fewer, even beats");
  if (!library && m.acceleration > C.acceleration[1]) problems.push("a sudden jerk: give the move more seconds");
  if (!response) problems.push("nothing happens in the first second");
  if (!intent.command) {
    if (!moves.length) problems.push("only ready-made behaviors: write your own poses for this moment");
    else if (joints.size < 2) problems.push("only one joint speaks: combine two or three");
    if (moves.length && !moves.some((x) => x.hold >= 0.5)) problems.push("no hold: the main pose needs 0.5–1.5 seconds to be read");
  }
  const parts = { command, calm, response, presence };
  const w = C.weights[intent.command ? "command" : "free"];
  const score = (Object.keys(parts) as (keyof typeof parts)[]).reduce((sum, k) => sum + w[k] * parts[k], 0);
  return { score: Math.round(score * 1000) / 1000, parts, measures: m, problems };
}
