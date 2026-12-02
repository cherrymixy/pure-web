import type { ComponentId } from "./components";
import type { SimBehaviorId } from "./sim-behaviors";

// Numbers the generator enforces, from the PURE guideline v3. Kept apart from data/guideline so the editor bundle
// doesn't carry the pages; lib/expression/guide.test.ts fails when the two disagree.

/** [default, lowest, highest]: op.* (§4) and tok.* (§6). Degrees, seconds, or a share of the main motion. */
export const OPERATORS = {
  /** op.antic: applies from tok.body.rotate.m (30°) up, once, at the very front (H4) */
  anticTurn: [2.5, 2, 3],
  anticShare: [0.07, 0, 0.4],
  anticSeconds: [0.12, 0.08, 0.4],
  /** op.over: never on the rest pose; 3% next to a large motion (H1) */
  over: [0.04, 0, 0.08],
  /** op.follow: one residual sway of the end part, degrees */
  sway: [1, 0.3, 2],
} as const satisfies Record<string, readonly [number, number, number]>;

export const GRAMMAR = {
  /** rotate.m */
  largeTurn: 30,
  /** op.arc: 4–8° lift, peak at 50% of the turn */
  arc: 6,
  /** ch.body: the gaze part leads, the body follows 0.1–0.2 s later */
  bodyDelay: 0.15,
  /** op.follow: end lag 0.06–0.12 s */
  lag: 0.06,
  /** ch.common: sound → face → body, 0.1 s apart */
  order: 0.1,
  /** ch.body: ±0.5° micro motion during a hold; tok.time.drift period 3–5 s */
  drift: 0.5,
  driftPeriod: 4,
  /** op.amp: default and upper bound, share of the joint's range to that side */
  ampDefault: 0.4,
  ampMax: 0.7,
  /** tok.time.pulse: 30% smaller with each repeat */
  repeatScale: 0.7,
  maxRepeat: 2,
  endHold: 0.3,
  /** ch.sound: at most 2 per 10 s, at least 0.8 s apart */
  soundGap: 0.8,
  soundsPer10s: 2,
  /** Style strength w (§10: strength_default) */
  strength: 0.7,
} as const;

/** Style acceptance per component (§7-1): high / medium / low */
export const RHO = { high: 0.9, mid: 0.55, low: 0.25 } as const;
export const COMPONENT_RHO: Record<ComponentId, keyof typeof RHO> = {
  nod: "low", shake: "low", point: "low", bow: "high", doze: "high", joy: "high", laugh: "high", sad: "high", curious: "high", stretch: "high", rub: "high",
  surprise: "mid", fear: "mid", approach: "mid", keep_distance: "mid", close: "mid",
};

/** Library behaviors already repeat inside one play (nod nods twice): how often each may play in a row. */
export const BEHAVIOR_PLAYS: Partial<Record<SimBehaviorId, number>> = { nod: 1, shake: 1, happy: 1, curious: 1, look_around: 1, sad: 1, alert: 1, wake: 1 };

/** Confusable pairs (§7-3) a designer's chip settles: the other one's behavior is never played for it. */
export const CONFUSABLE: readonly (readonly [ComponentId, ComponentId])[] = [["nod", "bow"], ["curious", "nod"], ["close", "doze"]];

/** A request that names the signal itself wins over the chip */
export const SIGNAL_WORDS = /끄덕|인사|갸웃|도리도리|졸|\b(nod|bow|greet|tilt|shake|doze)/i;

/** Symbolic signals (S1) carry an agreed meaning, not an emotion */
export const SYMBOLIC: readonly ComponentId[] = ["nod", "shake", "bow", "doze"];
export const NEGATIVE_FACE: Partial<Record<ComponentId, "sad" | "surprise">> = { sad: "sad", fear: "surprise" };

/** Roles (§6-1) on each simulated robot: joint ids, and which way the lift joint goes up */
export const ROLES = {
  "pure-desk": { turn: "base_yaw", gaze: "head_pan", lift: "elbow_pitch", up: -1 },
  "pure-rover": { turn: "body_yaw", gaze: null, lift: "nod", up: 1 },
} as const;

/** Trigger and forbid conditions (gr.trigger) when the model gives none */
export const DEFAULT_FORBID = "While the robot is carried, in an error, or someone is still speaking";

export const GUARDRAILS = ["gr.trigger", "gr.no_irregular_tremor", "gr.amp_limit", "gr.one_meaning", "gr.negative_two_channels", "gr.end_hold", "gr.repeat_max_2", "gr.response_time"] as const;
export type GuardrailId = (typeof GUARDRAILS)[number];
