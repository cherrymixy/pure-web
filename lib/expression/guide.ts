import { COMPONENTS, componentForSim, componentOf, type ComponentId } from "@/data/components";
import { BEHAVIOR_FACES, FACE_AUTO } from "@/data/face-videos";
import { BEHAVIOR_PLAYS, COMPONENT_RHO, CONFUSABLE, DEFAULT_FORBID, SIGNAL_WORDS, GRAMMAR, GUARDRAILS, NEGATIVE_FACE, RHO, SYMBOLIC, type GuardrailId } from "@/data/generation-guide";
import { DEFAULT_AXES } from "@/data/signature";
import type { GenerationOutput } from "../llm/generation";
import type { GuideReport, Signature, SoundCue, Structure } from "../models";
import { signatureToParams } from "../signature/axes";
import { MOVE } from "./moves";
import { rangeOf } from "./sample";

// Guideline §3-2 "check → correct → notify": every generated plan passes the 8 MUST guardrails before it is compiled.
// How the body then moves (anticipation, gaze first, arcs …) is the motion grammar in moves.ts.

type Step = GenerationOutput["motion"]["steps"][number];

export interface GuideContext {
  structure: Structure;
  signature: Signature;
  /** Component chips the designer picked */
  components?: string[];
  request: string;
  /** Angles written in the request: carried out as asked, also above 70% ROM */
  asked?: number[];
  /** A dance was asked for: repeating a move on the beat is the point, so its moves are not cut at two */
  dance?: boolean;
  /** "@motion" edit: sizes it already had stay */
  base?: GenerationOutput;
}

const FULL = /최대한|끝까지|완전히|\b(fully|all the way|as far as)\b/i;
const POSITIVE_FACES = ["smile", "heart", "neutral", "blink"];
const round1 = (v: number) => Math.round(v * 10) / 10;

/** `b` says `a` again: same behavior, or the same joints to about the same place or a fading one. Going further ("30°, 60°, 90°") is not a repeat. */
function again(a: Step, b: Step, asked: (angle: number) => boolean): boolean {
  if (a.behavior !== b.behavior) return false;
  if (a.behavior !== MOVE) return true;
  const was = new Map((a.joints ?? []).map((j) => [j.joint, j.angle]));
  return was.size === (b.joints ?? []).length && b.joints!.every(({ joint, angle }) => {
    const from = was.get(joint);
    if (from === undefined || Math.sign(from) !== Math.sign(angle)) return false;
    const [x, y] = [Math.abs(from), Math.abs(angle)];
    return asked(from) || asked(angle) ? x === y : y <= x * 1.1 + 1 && y >= x * 0.6 - 1;
  });
}

/** Repeats of 1–3 steps: at most two, evenly timed, the second 30% smaller unless it was asked for by number or is an edit of a saved motion. */
function limitRepeats(steps: Step[], asked: (angle: number) => boolean, edit: boolean): { steps: Step[]; cut: number } {
  let out = [...steps];
  let cut = 0;
  for (let i = 0; i < out.length; i++) {
    for (let k = 1; k <= 3; k++) {
      let n = k;
      while (i + n < out.length && again(out[i + n - k], out[i + n], asked)) n++;
      if (n < 2 * k) continue;
      const run = out.slice(i, i + n);
      if (k === 1) {
        if (out[i].behavior === MOVE) continue;
        const max = playsOf(out[i]);
        const plays = run.reduce((sum, s) => sum + s.repeat, 0);
        if (plays > max) {
          cut += plays - max;
          out = [...out.slice(0, i), { ...out[i], repeat: max }, ...out.slice(i + n)];
        } else i += n - 1;
        break;
      }
      // One pose written several times in a row is a pause, not a rhythm.
      if (run.slice(1, k).every((s) => again(run[0], s, asked))) continue;
      const kept = run.slice(0, GRAMMAR.maxRepeat * k);
      cut += n - kept.length;
      const even = kept.map((s, m) => {
        // The run still ends with the pause it was written with.
        const hold = Math.max(s.hold ?? 0, (m === kept.length - 1 ? run[n - 1].hold : kept[m % k].hold) ?? 0);
        if (s.behavior !== MOVE || m < k || edit) return s;
        const joints = s.joints?.map((x) => (asked(x.angle) ? x : { ...x, angle: round1((kept[m - k].joints?.find((y) => y.joint === x.joint)?.angle ?? x.angle) * GRAMMAR.repeatScale) }));
        return { ...s, joints, seconds: kept[m - k].seconds, hold };
      });
      out = [...out.slice(0, i), ...even, ...out.slice(i + n)];
      i += even.length - 1;
      break;
    }
  }
  return { steps: out, cut };
}

const playsOf = (s: Step): number => (s.behavior === MOVE ? 1 : BEHAVIOR_PLAYS[s.behavior as keyof typeof BEHAVIOR_PLAYS] ?? GRAMMAR.maxRepeat);

export function applyGuide(output: GenerationOutput, ctx: GuideContext): { output: GenerationOutput; report: GuideReport; rho: number } {
  const { structure, signature, asked = [], base } = ctx;
  const fixed = new Map<GuardrailId, string>();
  let steps: Step[] = output.motion.steps.map((s) => ({ ...s }));
  let face = output.face;
  let cues = output.sound.cues;

  const chip = ctx.components?.find((c) => componentOf(c)) as ComponentId | undefined;
  const lead = steps.find((s) => s.behavior !== MOVE);
  const stated = chip ?? (output.component && componentOf(output.component) ? (output.component as ComponentId) : undefined);
  const component = stated ?? (lead && componentForSim(lead.behavior)?.id);
  const rho = RHO[component ? COMPONENT_RHO[component] : "mid"];

  // gr.one_meaning: the designer's chip decides between two signals people mix up
  const behaviorOf = (id: ComponentId) => COMPONENTS.find((c) => c.id === id)!.sim.behavior as Step["behavior"];
  if (chip && ctx.components?.length === 1 && !SIGNAL_WORDS.test(ctx.request)) {
    const own = behaviorOf(chip);
    const others = CONFUSABLE.flatMap(([a, b]) => (a === chip ? [behaviorOf(b)] : b === chip ? [behaviorOf(a)] : []));
    if (!steps.some((s) => s.behavior === own) && steps.some((s) => others.includes(s.behavior))) {
      steps = steps.map((s) => (others.includes(s.behavior) ? { ...s, behavior: own } : s));
      fixed.set("gr.one_meaning", `played as ${componentOf(chip)!.label}, which is easily confused`);
    }
  }

  // gr.amp_limit: the signature sizes what nobody asked for by number, then 70% of the joint's range is the line
  /** An edit may always go as far as the saved motion already did. */
  const had = (joint: string, angle: number) => Math.max(0, ...(base?.motion.steps ?? []).flatMap((s) => (s.joints ?? []).filter((j) => j.joint === joint && j.angle * angle > 0).map((j) => Math.abs(j.angle))));
  const literal = (angle: number) => asked.includes(Math.abs(angle)) || FULL.test(ctx.request);
  // Relative to a neutral signature: every axis at 50 leaves the plan as written.
  const reach = signatureToParams(signature.axes).playback.amplitude / signatureToParams(DEFAULT_AXES).playback.amplitude;
  const amp = base ? 1 : 1 + GRAMMAR.strength * rho * (reach - 1);
  steps = steps.map((s) => {
    if (s.behavior !== MOVE || !s.joints) return s;
    const free = (j: { joint: string; angle: number }) => !literal(j.angle);
    let scale = 1;
    const joints = s.joints.map((j) => {
      if (!free(j) || !Number.isFinite(j.angle)) return j;
      const [lo, hi] = rangeOf(structure, j.joint);
      const angle = Math.min(Math.max(j.angle * amp, lo), hi);
      const side = angle < 0 ? -lo : hi;
      const limit = Math.max(GRAMMAR.ampMax * side, had(j.joint, angle));
      if (!Number.isFinite(side) || side <= 0 || Math.abs(angle) <= limit) return { ...j, angle };
      fixed.set("gr.amp_limit", "movement kept within 70% of the joint range");
      // A new pose shrinks as a whole; an edit must not shrink the joints it didn't change.
      if (base) return { ...j, angle: Math.sign(angle) * limit };
      scale = Math.min(scale, limit / Math.abs(angle));
      return { ...j, angle };
    });
    return { ...s, joints: joints.map((j, i) => (free(s.joints![i]) ? { ...j, angle: round1(j.angle * scale) } : j)) };
  });

  // gr.repeat_max_2 + gr.no_irregular_tremor
  let over = 0;
  steps = steps.map((s) => {
    const max = playsOf(s);
    if (!(s.repeat > max)) return s;
    over++;
    return { ...s, repeat: max };
  });
  const repeats = ctx.dance ? { steps, cut: 0 } : limitRepeats(steps, (a) => asked.includes(Math.abs(a)), !!base);
  steps = repeats.steps;
  if (over + repeats.cut) fixed.set("gr.repeat_max_2", "repeats stop at two");

  // gr.negative_two_channels
  const negative = !(component && SYMBOLIC.includes(component)) && (output.valence === "negative" || stated === "sad" || stated === "fear" || (!output.valence && steps.some((s) => s.behavior === "sad") && steps.every((s) => s.behavior === "sad" || s.behavior === MOVE)));
  if (negative) {
    const mood = (component && NEGATIVE_FACE[component]) ?? "sad";
    if (structure.channels.includes("face")) {
      const auto = steps.some((s) => !POSITIVE_FACES.includes(BEHAVIOR_FACES[s.behavior] ?? "neutral"));
      const wrong = POSITIVE_FACES.includes(face.preset) || (face.preset === FACE_AUTO && !auto);
      if (wrong || steps.some((s) => s.face && POSITIVE_FACES.includes(s.face))) {
        if (wrong) face = { preset: mood };
        steps = steps.map((s) => (s.face && POSITIVE_FACES.includes(s.face) ? { ...s, face: undefined } : s));
        fixed.set("gr.negative_two_channels", "the face now carries the same feeling as the body");
      }
    } else if (structure.channels.includes("sound")) {
      if (!cues.length) {
        cues = [{ preset: "sad", t: 0 }];
        fixed.set("gr.negative_two_channels", "a sound was added, the body alone would be misread");
      }
    } else {
      // A commanded angle is not an emotion: it stays.
      const commanded = asked.length ? steps.filter((s) => s.behavior === MOVE) : [];
      steps = commanded.length ? commanded : [{ behavior: "idle", speed: 1, amplitude: 1, repeat: 1 }];
      fixed.set("gr.negative_two_channels", "the emotion is left out, this robot has no face or sound to carry it");
    }
  }

  // gr.end_hold: the last pose is held before the return, or it reads as "still going"
  const last = steps.findLastIndex((s) => s.behavior === MOVE && s.joints?.some((j) => j.angle));
  steps = steps.map((s, i) => {
    if (i !== last || (s.hold ?? 0) >= GRAMMAR.endHold) return s;
    fixed.set("gr.end_hold", "a short stop was added at the end point");
    return { ...s, hold: GRAMMAR.endHold };
  });

  return {
    output: { ...output, motion: { steps }, face, sound: { cues } },
    rho,
    report: {
      ...(component ? { component } : {}),
      trigger: output.trigger?.trim() || ctx.request,
      forbidWhen: output.forbidWhen?.trim() || DEFAULT_FORBID,
      checks: GUARDRAILS.map((id) => ({ id, status: fixed.has(id) ? ("fixed" as const) : ("pass" as const), ...(fixed.has(id) ? { note: fixed.get(id) } : {}) })),
    },
  };
}

/** Corrections worth telling (an end hold is too small to mention). */
export const guideNotes = (report: GuideReport): string[] => report.checks.flatMap((c) => (c.note && c.status === "fixed" && c.id !== "gr.end_hold" ? [c.note] : []));

/** ch.sound / ch.common: a cue near a step leads its body part, then ≥ 0.8 s apart and at most 2 per 10 s (seconds on the playback clock). */
export function spaceCues(cues: SoundCue[], starts: number[] = []): SoundCue[] {
  const out: SoundCue[] = [];
  const synced = cues.map((c) => {
    const near = starts.find((s) => Math.abs(s - c.t) <= 0.5);
    return near === undefined ? c : { ...c, t: Math.round(Math.max(0, near - 2 * GRAMMAR.order) * 100) / 100 };
  });
  for (const c of synced.sort((a, b) => a.t - b.t)) {
    if (out.length && c.t - out[out.length - 1].t < GRAMMAR.soundGap) continue;
    if (out.filter((o) => c.t - o.t < 10).length >= GRAMMAR.soundsPer10s) continue;
    out.push(c);
  }
  return out;
}
