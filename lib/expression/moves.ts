import type { Clip, FaceSpec, Key, Recipe, RecipeStep, Structure } from "../models";
import { BEHAVIORS, HOME } from "../sim/behaviors";
import { JOINT_NAMES, type Pose } from "../sim/motion";
import type { PlaybackParams } from "../sim/params";
import { resolveParams } from "../sim/params";
import { GRAMMAR as G, OPERATORS, ROLES } from "@/data/generation-guide";
import { BEHAVIOR_FACES, FACE_AUTO } from "@/data/face-videos";
import { reduceTrack } from "./clip";
import { LEAD_IN, MAX_DEG_PER_S, jointIds, rangeOf, recipePlayer, robotOf, toJointPose, type JointPose } from "./sample";

// "move" steps: joint targets the model wrote itself, mixed with library behaviors in one recipe.
// The sealed sim only knows behaviors, so a recipe with moves always plays as the clip built here.

export const MOVE = "move";
export const MOVE_LIMITS = { steps: 10, seconds: [0.2, 6], hold: [0, 5], maxSeconds: 15 } as const;

/** Peak slope of ease_in_out (same value as EASE_PEAK in validate.ts, which imports clip.ts → here). */
const PEAK = Math.PI / 2;
/**
 * Travel nobody asked for (return to front, home, easing into a behavior); the same in every compile.
 * shortcut: above 1.5× playback it passes 120°/s, like recipes sped up live; re-check speed on slider commit if that matters.
 */
const QUIET_DPS = 80;
const FPS = 30;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export const hasMoves = (recipe: Pick<Recipe, "steps">): boolean => recipe.steps.some((s) => s.move);

export interface CompiledMoves {
  clip: Clip;
  /** Start time of each step */
  starts: number[];
  /** Travel time each move really takes (stretched to the velocity limit); 0 for behaviors */
  seconds: number[];
}

/**
 * Recipe with moves → clip on the playback clock (speed not applied).
 * - A move's angles are absolute from the rest pose; joints it doesn't name stay where they are.
 * - A behavior after a turn plays facing that way; "home" is a move back to the rest pose.
 * - With `recipe.grammar` every move is shaped by the guideline's operators: anticipation, gaze first, arc, overshoot,
 *   follow-through, micro motion in holds. They use fixed speeds, so every compile gives the same keys.
 * - The clip ends facing front (and at rest after a move), so the idle that follows doesn't snap.
 */
export function compileMoves(recipe: Recipe, params: PlaybackParams, structure: Structure, maxDps = MAX_DEG_PER_S): CompiledMoves {
  const robot = robotOf(structure);
  const ids = jointIds(structure);
  const yaw = robot.jointKeys.base_yaw;
  const p = { ...resolveParams(params), speed: 1 };
  const clamp = (id: string, v: number) => {
    const [lo, hi] = rangeOf(structure, id);
    return Math.min(Math.max(v, lo), hi);
  };
  const rest = toJointPose(HOME, robot);
  let pose: JointPose = Object.fromEntries(ids.map((id) => [id, rest[id] ?? 0]));
  const g = recipe.grammar;
  const role = ROLES[robot.id === "pure-rover" ? "pure-rover" : "pure-desk"];
  /** final = default + w × ρ × (style − default), style 0…1 spanning the operator's range */
  const op = (name: keyof typeof OPERATORS, style: number) => {
    const [base, lo, hi] = OPERATORS[name];
    const wanted = style < 0.5 ? lo + (base - lo) * style * 2 : base + (hi - base) * (style - 0.5) * 2;
    return base + G.strength * (g?.rho ?? 0) * (wanted - base);
  };
  // Sound leads, then the face, then the body.
  let t = g ? 2 * G.order : 0;
  let facing = 0;
  const starts: number[] = [];
  const seconds: number[] = [];
  const tracks: Record<string, Key[]> = Object.fromEntries(ids.map((id) => [id, [{ t: 0, value: pose[id], easing: "linear" }]]));
  const push = (id: string, at: number, value: number, easing: Key["easing"]) => {
    const keys = tracks[id];
    const key = { t: round3(at), value: round3(value), easing };
    if (keys[keys.length - 1].t >= key.t) keys[keys.length - 1] = key;
    else keys.push(key);
  };
  /** One eased segment of a track */
  const ease = (id: string, from: number, a: number, to: number, b: number) => {
    push(id, from, a, "ease_in_out");
    push(id, to, b, "linear");
  };
  /** Biggest added travel that stays quiet within `seconds` */
  const quiet = (deg: number, seconds: number) => Math.min(deg, (QUIET_DPS * seconds) / PEAK);
  const moveTo = (target: JointPose, wanted: number, hold: number, dps = QUIET_DPS, first = false) => {
    const from = pose;
    const delta = (id: string) => target[id] - from[id];
    const moving = ids.filter((id) => Math.abs(delta(id)) >= 1e-6);
    pose = target;
    if (!g || !moving.length) {
      const d = Math.max(wanted, (Math.max(...ids.map((id) => Math.abs(delta(id)))) * PEAK) / dps);
      for (const id of moving) ease(id, t, from[id], t + d, target[id]);
      t += d + hold;
      return d;
    }
    const main = moving.reduce((a, b) => (Math.abs(delta(b)) > Math.abs(delta(a)) ? b : a));
    const turn = role.turn in from ? delta(role.turn) : 0;
    const gaze = role.gaze && role.gaze in from ? role.gaze : null;

    // op.antic: a small move the other way, only before a large first motion (H4)
    if (first && Math.abs(delta(main)) >= G.largeTurn) {
      const s = op("anticSeconds", g.antic);
      const size = quiet(main === role.turn ? op("anticTurn", g.antic) : op("anticShare", g.antic) * Math.abs(delta(main)), s);
      const back = clamp(main, from[main] - Math.sign(delta(main)) * size);
      ease(main, t, from[main], t + s, back);
      // The main segment starts from here, so its travel time below counts this too.
      from[main] = back;
      t += s;
    }

    // op.over: past the target and back, once; never on the rest pose, small next to a large motion (H1)
    const peak = (id: string) => {
      const [lo, hi] = rangeOf(structure, id);
      if (Math.abs(target[id]) < 1 || Math.abs(delta(id)) < 10) return target[id];
      const large = Math.abs(target[id]) > G.ampDefault * (target[id] < 0 ? -lo : hi);
      return clamp(id, target[id] + delta(id) * Math.min(op("over", 1 - p.settle), large ? 0.03 : 1));
    };
    const d = Math.max(wanted, (Math.max(...moving.map((id) => Math.abs(peak(id) - from[id]))) * PEAK) / dps);

    // ch.body: gaze first, body 0.1–0.2 s later. Without a turn the parts nearer the tip settle later (op.follow lag).
    const turning = Math.abs(turn) >= 10 && !!gaze;
    let end = t + d;
    const arrive: Record<string, number> = {};
    moving.forEach((id, i) => {
      const delay = turning ? (id === gaze ? 0 : G.bodyDelay) : Math.min(i, 2) * G.lag;
      arrive[id] = t + delay + d;
      const top = peak(id);
      ease(id, t + delay, from[id], arrive[id], top);
      end = Math.max(end, arrive[id]);
      if (Math.abs(top - target[id]) > 0.05) {
        const back = Math.max(0.2, (Math.abs(top - target[id]) * PEAK) / QUIET_DPS);
        ease(id, arrive[id], top, arrive[id] + back, target[id]);
        end = Math.max(end, arrive[id] + back);
      }
    });
    if (turning && !moving.includes(gaze)) {
      // The head looks where the body is going, comes back as it arrives, and sways once (op.follow).
      const lead = clamp(gaze, from[gaze] + Math.sign(turn) * quiet(Math.min(12, Math.abs(turn) * 0.25), d * 0.4));
      const sway = clamp(gaze, from[gaze] - Math.sign(turn) * op("sway", 1 - p.settle));
      const settled = arrive[role.turn] + G.lag;
      ease(gaze, t, from[gaze], t + d * 0.4, lead);
      ease(gaze, t + d * 0.5, lead, settled, sway);
      ease(gaze, settled, sway, settled + 0.25, target[gaze]);
      end = Math.max(end, settled + 0.25);
    }
    // op.arc: lift and come down on a curve, peak at half of the turn
    if (Math.abs(turn) >= G.largeTurn && role.lift in from && !moving.includes(role.lift)) {
      const start = arrive[role.turn] - d;
      ease(role.lift, start, from[role.lift], start + d / 2, clamp(role.lift, from[role.lift] + role.up * quiet(G.arc, d / 2)));
      ease(role.lift, start + d / 2, tracks[role.lift][tracks[role.lift].length - 1].value, start + d, target[role.lift]);
    }
    // ch.body: ±0.5° during a hold, a fully frozen pose feels like a camera
    if (hold >= 0.6 && role.lift in from) {
      const n = Math.max(1, Math.round((hold * 2) / G.driftPeriod));
      let [at, v] = [end, target[role.lift]];
      for (let i = 0; i <= n; i++) {
        const next = i === n ? target[role.lift] : clamp(role.lift, target[role.lift] + (i % 2 ? -1 : 1) * role.up * G.drift);
        const to = i === n ? end + hold : end + (hold * (i + 0.5)) / n;
        ease(role.lift, at, v, to, next);
        [at, v] = [to, next];
      }
    }
    t = end + hold;
    return d;
  };

  for (let i = 0; i < recipe.steps.length; ) {
    const step = recipe.steps[i];
    if (step.move || step.behavior === "home") {
      starts.push(t);
      const target = step.move ? { ...pose } : { ...rest };
      for (const [id, v] of Object.entries(step.move?.joints ?? {})) if (id in pose) target[id] = clamp(id, v * p.amplitude * step.amplitude);
      for (const id of ids) target[id] ??= 0;
      if (!step.move || yaw in step.move.joints) facing = target[yaw] ?? 0;
      seconds.push(moveTo(target, step.move?.seconds ?? 0.8, step.move?.hold ?? 0, step.move ? maxDps : QUIET_DPS, i === 0));
      i++;
      continue;
    }
    // Consecutive behaviors play as the sequence player joins them, from the pose the last move left.
    let end = i;
    while (end < recipe.steps.length && !recipe.steps[end].move && recipe.steps[end].behavior !== "home") end++;
    const run = recipe.steps.slice(i, end);
    const start = Object.fromEntries(JOINT_NAMES.map((n) => [n, (pose[robot.jointKeys[n]] ?? 0) - (n === "base_yaw" ? facing : 0)])) as Pose;
    const lead = Math.max(LEAD_IN, (Math.max(...Object.values(start).map(Math.abs)) * PEAK) / QUIET_DPS);
    // Anticipation belongs to the very front only (H4), never to agreed signals.
    const player = recipePlayer({ steps: run }, g ? { ...p, antic: 0 } : p, robot, start, lead);
    const n = Math.max(1, Math.ceil(player.duration * FPS));
    const points: Record<string, { t: number; v: number }[]> = Object.fromEntries(ids.map((id) => [id, []]));
    let seen = -1;
    for (let f = 0; f <= n; f++) {
      const tp = Math.min(f / FPS, player.duration);
      const at = toJointPose(player.target(tp), robot);
      for (const id of ids) points[id].push({ t: t + tp, v: clamp(id, (at[id] ?? 0) + (id === yaw ? facing : 0)) });
      for (const s = player.stepAt(tp); seen < s; seen++) {
        starts.push(t + tp);
        seconds.push(0);
      }
    }
    for (const id of ids) for (const k of reduceTrack(points[id])) push(id, k.t, k.value, "linear");
    pose = Object.fromEntries(ids.map((id) => [id, points[id][n].v]));
    t += player.duration;
    i = end;
  }

  if (recipe.steps[recipe.steps.length - 1]?.move) moveTo(Object.fromEntries(ids.map((id) => [id, rest[id] ?? 0])), 0.8, 0);
  else if (Math.abs(facing) > 1) moveTo({ ...pose, [yaw]: clamp(yaw, pose[yaw] - facing) }, 0.8, 0);
  return { clip: { format: "lelamp.clip/1", duration: round3(Math.max(t, 0.1)), tracks, ...(recipe.loop !== undefined ? { loop: recipe.loop } : {}) }, starts, seconds };
}

/** Moves with the Amplitude they were saved at worked in, for players that only get the recipe (Community preview). */
export function bakeMoves(recipe: Recipe, amplitude: number): Recipe {
  if (!hasMoves(recipe)) return recipe;
  const bake = (s: RecipeStep): RecipeStep =>
    s.move ? { ...s, amplitude: 1, move: { ...s.move, joints: Object.fromEntries(Object.entries(s.move.joints).map(([id, v]) => [id, v * s.amplitude * amplitude])) } } : s;
  return { ...recipe, steps: recipe.steps.map(bake) };
}

/** Only the library behaviors, for a robot without the joints the moves were written for. */
export function withoutMoves(recipe: Recipe): Recipe {
  if (!hasMoves(recipe)) return recipe;
  const steps = recipe.steps.filter((s) => !s.move);
  return { ...recipe, steps: steps.length ? steps : [{ behavior: "idle", speed: 1, amplitude: 1, repeat: 1 }] };
}

/** What the model writes for one step (lib/llm/generation.ts). */
export type DraftStep = Partial<Omit<RecipeStep, "move">> & { joints?: { joint: string; angle: number }[]; seconds?: number; hold?: number };

export interface MoveIssue {
  field: string;
  message: string;
}

const within = (v: number | undefined, [lo, hi]: readonly [number, number], fallback: number) => Math.min(Math.max(Number.isFinite(v) ? v! : fallback, lo), hi);

/**
 * One model-written move → safe step. Issues on `limit.<joint>` are angles the robot can't reach (told to the user).
 * The angle was asked for literally, so the step cancels the current Amplitude; moving the slider later still scales it.
 */
export function validateMove(s: DraftStep, i: number, structure: Structure, params: PlaybackParams): { step: RecipeStep | null; issues: MoveIssue[] } {
  const issues: MoveIssue[] = [];
  const joints: Record<string, number> = {};
  for (const { joint, angle } of s.joints ?? []) {
    const j = structure.joints.find((x) => x.id === joint);
    if (!j || !Number.isFinite(angle)) {
      issues.push({ field: `steps[${i}].joints`, message: `Dropped ${joint} ${angle}` });
      continue;
    }
    joints[joint] = Math.min(Math.max(angle, j.min), j.max);
    if (joints[joint] !== angle) issues.push({ field: `limit.${joint}`, message: `${j.label} ${Math.round(angle)}° → ${Math.round(joints[joint])}°` });
  }
  if (!Object.keys(joints).length) {
    issues.push({ field: `steps[${i}]`, message: "Dropped a move without joints" });
    return { step: null, issues };
  }
  const step: RecipeStep = {
    behavior: MOVE,
    speed: 1,
    amplitude: 1 / Math.max(resolveParams(params).amplitude, 0.1),
    repeat: 1,
    move: { joints, seconds: within(s.seconds, MOVE_LIMITS.seconds, 1), hold: within(s.hold, MOVE_LIMITS.hold, 0) },
    ...(s.face ? { face: s.face } : {}),
  };
  return { step, issues };
}

/** "270도 돌고", "turn 90 degrees", "45°" → [270] / [90] / [45]; "한 바퀴" / "full turn" → 360, "반 바퀴" → 180 */
export function askedAngles(text: string): number[] {
  const turns: Record<string, number> = { 반: 180, 한: 360, 두: 720, "half a": 180, "a half": 180, half: 180, "a full": 360, full: 360 };
  const re = /(\d+(?:\.\d+)?)\s*(?:도(?![가-힣])|도(?=로|만|씩|쯤|정도)|°|deg)|(반|한|두|\d+)\s*바퀴|\b(half a|a half|half|a full|full)\s+(?:turn|spin|circle|rotation)/gi;
  return [...text.matchAll(re)].map((m) => (m[1] ? Number(m[1]) : turns[(m[2] ?? m[3]).toLowerCase()] ?? Number(m[2]) * 360));
}

/**
 * The angles in the request win over the model's (it sometimes writes 100 for "270도"); direction and joint stay the model's.
 * Matched in order when there is one angle per move; a single angle goes to the first move, or the main turn when that is a glance before it. Anything else stays as written.
 */
const SIDES: string[] = Object.values(ROLES).flatMap((r) => [r.turn, r.gaze ?? ""]);
const BEND = /숙|들어|들고|기울|젖혀|내리|내려|굽|기대|위|아래|lean|raise|tilt|bend|lift|\bdown\b|\bup\b|\bbow\b/i;
export function applyAskedAngles<T extends DraftStep>(steps: T[], asked: number[], request = ""): T[] {
  const bend = BEND.test(request); // "왼쪽 보고 30도 숙여": the number may be the bend's
  // Angles are absolute: only joints a step really changes can carry the number, the others just keep their pose.
  const pose: Record<string, number> = {};
  const changed = steps.map((s) => {
    if (s.behavior !== MOVE) return [];
    const moved = (s.joints ?? []).filter((j) => Math.abs(j.angle - (pose[j.joint] ?? 0)) > 0.5);
    for (const j of moved) pose[j.joint] = j.angle;
    return moved.filter((j) => j.angle);
  });
  const moves = changed.flatMap((c, i) => (c.length ? [i] : []));
  if (!moves.length || (asked.length !== 1 && asked.length !== moves.length)) return steps;
  // Already there, maybe on a later step ("lean forward, then turn 90 degrees").
  if (asked.length === 1 && moves.some((i) => changed[i].some((j) => (bend || SIDES.includes(j.joint)) && Math.abs(j.angle) === asked[0]))) return steps;
  // One angle belongs to the main turn, not to a glance before it.
  const side = (i: number) => changed[i].filter((j) => SIDES.includes(j.joint)).reduce((a, j) => (Math.abs(j.angle) > Math.abs(a) ? j.angle : a), 0);
  const away = moves.findIndex((i) => side(i) * side(moves[0]) <= 0); // 0 when the first move doesn't turn
  const turn = bend ? [] : moves.slice(0, away < 0 ? undefined : away);
  const main = !turn.length ? moves[0] : turn.reduce((a, b) => (Math.abs(side(b)) > Math.abs(side(a)) ? b : a));
  const numberOf = (i: number) => (asked.length === 1 ? (i === main ? asked[0] : undefined) : asked[moves.indexOf(i)]);
  if (asked.length === 1 && moves.some((i) => Math.max(...changed[i].map((j) => Math.abs(j.angle))) === asked[0])) return steps;
  const fixed: Record<string, [from: number, to: number]> = {};
  return steps.map((s, i) => {
    if (s.behavior !== MOVE || !s.joints) return s;
    const n = numberOf(i);
    const has = n === undefined || changed[i].some((j) => Math.abs(j.angle) === n);
    const target = has ? undefined : changed[i].reduce((a, b) => (Math.abs(b.angle) > Math.abs(a.angle) ? b : a));
    return {
      ...s,
      joints: s.joints.map((j) => {
        if (j === target) {
          fixed[j.joint] = [j.angle, Math.sign(j.angle) * n!];
          return { ...j, angle: fixed[j.joint][1] };
        }
        const f = fixed[j.joint];
        if (f && Math.abs(j.angle - f[0]) <= 0.5) return { ...j, angle: f[1] }; // still held: follows the correction
        delete fixed[j.joint];
        return j;
      }),
    };
  });
}

/** Models also write a pause as a move without joints; it belongs to the pose before it, or it would be dropped as empty. */
export function foldPauses<T extends DraftStep>(steps: T[]): T[] {
  return steps.reduce<T[]>((out, s) => {
    const last = out[out.length - 1];
    if (s.behavior !== MOVE || s.joints?.length || last?.behavior !== MOVE) return [...out, s];
    return [...out.slice(0, -1), { ...last, hold: Math.max(last.hold ?? 0, s.seconds ?? 0, s.hold ?? 0) }];
  }, []);
}

/**
 * "2초 멈춰", "hold for 2 seconds": models split the number between travel and pause, so a single asked pause is written here.
 * It goes on the move the model paused at (longest hold), else the last move. Several pauses stay as the model wrote them.
 */
export function applyAskedPause<T extends DraftStep>(steps: T[], request: string): T[] {
  const ko = [...request.matchAll(/(\d+(?:\.\d+)?)\s*초\s*(?:간|동안|정도|만)?\s*(?:멈|정지|유지|대기|기다|쉬|쉬었|가만)/g)];
  const en = [...request.matchAll(/\b(?:hold|pause|wait|stop|stay)\b[^.,\d]{0,20}(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\b/gi)];
  const asked = [...ko, ...en].map((m) => Number(m[1]));
  const moves = steps.flatMap((s, i) => (s.behavior === MOVE ? [i] : []));
  if (asked.length !== 1 || !moves.length) return steps;
  const longest = moves.reduce((best, i) => ((steps[i].hold ?? 0) > (steps[best].hold ?? 0) ? i : best));
  const at = (steps[longest].hold ?? 0) > 0 ? longest : moves[moves.length - 1];
  return steps.map((s, i) => (i === at ? { ...s, hold: asked[0] } : s));
}

/** Stretch moves to the velocity limit at this playback speed and keep the whole motion ≤ 15 s (holds go first, then the last steps). */
export function fitMoves(recipe: Recipe, params: PlaybackParams, structure: Structure): { recipe: Recipe; compiled: CompiledMoves; issues: MoveIssue[] } {
  const issues: MoveIssue[] = [];
  const speed = resolveParams(params).speed;
  const compile = (r: Recipe) => compileMoves(r, params, structure, MAX_DEG_PER_S / Math.max(speed, 1));
  let out = recipe;
  const over = () => compile(out).clip.duration / speed > MOVE_LIMITS.maxSeconds;
  // The guideline's end hold stays.
  const least = out.grammar ? G.endHold : 0;
  if (over() && out.steps.some((s) => (s.move?.hold ?? 0) > least)) {
    issues.push({ field: "steps", message: `Removed holds (motion over ${MOVE_LIMITS.maxSeconds}s)` });
    out = { ...out, steps: out.steps.map((s) => (s.move ? { ...s, move: { ...s.move, hold: Math.min(s.move.hold, least) } } : s)) };
  }
  const drop = (i: number) => {
    issues.push({ field: "steps", message: `Dropped "${out.steps[i].behavior}" (motion over ${MOVE_LIMITS.maxSeconds}s)` });
    out = { ...out, steps: out.steps.filter((_, j) => j !== i) };
  };
  // Looping behaviors (idle, sweep …) are 5–13 s of filler next to a move: they go before anything asked for is rushed.
  for (let i = out.steps.length - 1; i >= 0 && over(); i--) {
    if (!out.steps[i].move && out.steps.length > 1 && BEHAVIORS.find((b) => b.name === out.steps[i].behavior)?.loop) drop(i);
  }
  // Then faster moves (compile still holds the velocity limit), then the last behavior, then the last move: what was asked goes last.
  const min = MOVE_LIMITS.seconds[0];
  if (over()) issues.push({ field: "steps", message: `Shortened moves (motion over ${MOVE_LIMITS.maxSeconds}s)` });
  while (over() && out.steps.some((s) => s.move && s.move.seconds > min)) {
    out = { ...out, steps: out.steps.map((s) => (s.move ? { ...s, move: { ...s.move, seconds: Math.max(min, s.move.seconds * 0.8) } } : s)) };
  }
  while (over() && out.steps.length > 1) {
    const behavior = out.steps.findLastIndex((s) => !s.move);
    drop(behavior >= 0 ? behavior : out.steps.length - 1);
  }
  const { seconds } = compile(out);
  // Stored stretched, so later compiles (slider edits, export) keep the same timing.
  out = { ...out, steps: out.steps.map((s, i) => (s.move ? { ...s, move: { ...s.move, seconds: Math.ceil(Math.max(s.move.seconds, seconds[i]) * 1000) / 1000 } } : s)) };
  return { recipe: out, compiled: compile(out), issues };
}

/** Clips have no per-step face in the sim: write the step faces (or each behavior's own video) as timeline keys. */
export function moveFace(face: FaceSpec, recipe: Recipe, starts: number[]): FaceSpec {
  const keys: { t: number; preset: string }[] = [];
  recipe.steps.forEach((s, i) => {
    const preset = s.face && s.face !== FACE_AUTO ? s.face : face.preset !== FACE_AUTO ? face.preset : BEHAVIOR_FACES[s.behavior] ?? keys[keys.length - 1]?.preset ?? "neutral";
    // The face leads the body by 0.1 s.
    const t = !keys.length ? 0 : round3(Math.max(0, starts[i] - (recipe.grammar ? G.order : 0)));
    if (keys[keys.length - 1]?.preset !== preset) keys.push({ t, preset });
  });
  return { ...face, keys };
}
