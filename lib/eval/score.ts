import { BEHAVIOR_FACES, FACE_AUTO } from "@/data/face-videos";
import type { EvalCase } from "@/data/eval-commands";
import type { Expression } from "../models";
import { propsToParams } from "../expression/props";

// Scores one generated expression (PURE Desk) against its hand-written expectation.

interface Event {
  play?: string;
  /** Absolute heading parts this step set, degrees (left +) */
  yaw?: number;
  pan?: number;
  lean?: boolean;
  raise?: boolean;
  own?: boolean;
  seconds: number;
  /** Absolute shoulder angle this step set */
  shoulder?: number;
  hold: number;
}

function events(e: Pick<Expression, "motion" | "signatureSnapshot">): Event[] {
  const amp = propsToParams(e.motion.props, e.signatureSnapshot.axes).params.amplitude;
  const pose: Record<string, number> = {};
  const out: Event[] = [];
  for (const s of e.motion.recipe.steps) {
    if (!s.move) {
      out.push({ play: s.behavior, hold: 0, seconds: 0 });
      continue;
    }
    const changed: Record<string, number> = {};
    for (const [id, v] of Object.entries(s.move.joints)) {
      const to = v * s.amplitude * amp;
      if (Math.abs(to - (pose[id] ?? 0)) >= 1) changed[id] = to - (pose[id] ?? 0);
      pose[id] = to;
    }
    // A step that stays in the same pose is a pause of the one before.
    const last = out[out.length - 1];
    if (!Object.keys(changed).length && last && !last.play) {
      last.hold += s.move.seconds + s.move.hold;
      continue;
    }
    // Toward the pose and past rest: coming back from a raise is not a lean.
    const to = (id: string, dir: 1 | -1) => (changed[id] ?? 0) * dir > 2 && pose[id] * dir > 2;
    out.push({
      ...("base_yaw" in changed ? { yaw: pose.base_yaw } : {}),
      ...("head_pan" in changed ? { pan: pose.head_pan } : {}),
      lean: to("shoulder_pitch", 1) || to("elbow_pitch", 1),
      raise: to("elbow_pitch", -1) || to("head_tilt", 1) || to("shoulder_pitch", -1),
      own: Object.values(changed).some((v) => Math.abs(v) > 3),
      hold: s.move.hold,
      seconds: s.move.seconds,
      ...("shoulder_pitch" in changed ? { shoulder: pose.shoulder_pitch } : {}),
    });
  }
  return out;
}

const sameTurn = (a: Event, b: Event) =>
  (!!a.yaw && a.pan === undefined && b.yaw === undefined && a.yaw * (b.pan ?? 0) > 0) || (!!a.pan && a.yaw === undefined && b.pan === undefined && a.pan * (b.yaw ?? 0) > 0);
const sideways = (ev: Event) => Math.abs(ev.yaw ?? 0) > 1 || Math.abs(ev.pan ?? 0) > 1;

/** 4+ left/right reversals and no beat over 1 s (travel + hold), the end pose aside. */
function dances(evs: Event[]): boolean {
  const own = evs.filter((ev) => !ev.play);
  const sides = own.map((ev) => ev.yaw ?? ev.pan ?? 0).filter((v) => Math.abs(v) >= 8).map(Math.sign);
  return sides.filter((v, i) => i > 0 && v !== sides[i - 1]).length >= 4 && own.slice(0, -1).every((ev) => ev.seconds + ev.hold <= 1);
}

/** Failed expectations; empty = pass. */
export function score(c: Pick<EvalCase, "expect">, e: Pick<Expression, "motion" | "face" | "signatureSnapshot">, said = ""): string[] {
  const evs = events(e);
  const failed: string[] = [];
  const items = c.expect.split(";").map((x) => x.trim());
  let at = -1;
  let turns = 0;
  for (const item of items) {
    const [kind, arg = ""] = item.split(/ (.*)/);
    const options = arg.split("|");
    if (kind === "only") {
      if (evs.some((ev) => ev.play === "look_around" || ev.play === "sweep")) failed.push("a scanning behavior was added");
      // Head and body going to the same side one after the other are one turn.
      const n = evs.filter((ev, i) => sideways(ev) && !(i > 0 && sameTurn(evs[i - 1], ev))).length;
      if (n !== turns) failed.push(`${n} sideways moves, expected ${turns}`);
      continue;
    }
    if (kind === "not") {
      if (!score({ expect: arg }, e).length) failed.push(item);
      continue;
    }
    if (kind === "dance") {
      if (!dances(evs)) failed.push(item);
      continue;
    }
    if (kind === "says") {
      if (!/can['’]t(?! wait)|cannot|can not|\bno (arms|legs|voice)|stays on the spot/i.test(said)) failed.push(item);
      continue;
    }
    if (kind === "bigger") {
      const [part, min] = arg.split(" ");
      // pan: swings to both sides; shoulder: forward
      const at = evs.map((ev) => (part === "pan" ? ev.pan : ev.shoulder) ?? 0);
      if (!(Math.max(...at) >= Number(min) && (part !== "pan" || Math.min(...at) <= -Number(min)))) failed.push(item);
      continue;
    }
    if (kind === "closer") {
      const lean = evs.map((ev) => ev.shoulder ?? 0);
      if (!(Math.max(...lean) >= 10 && Math.max(...lean) > -Math.min(...lean))) failed.push(item);
      continue;
    }
    if (kind === "own") {
      if (!evs.some((ev) => ev.own)) failed.push("no move of its own");
      continue;
    }
    if (kind === "face") {
      const shown = new Set([e.face.preset, ...(e.face.keys ?? []).map((k) => k.preset), ...e.motion.recipe.steps.map((s) => s.face ?? "")]);
      if (e.face.preset === FACE_AUTO) for (const s of e.motion.recipe.steps) shown.add(BEHAVIOR_FACES[s.behavior] ?? "");
      if (!options.some((o) => shown.has(o))) failed.push(item);
      continue;
    }
    if (kind === "hold") {
      if (Math.abs((evs[at]?.hold ?? 0) - Number(arg)) > 0.1) failed.push(`${item}, got ${evs[at]?.hold ?? 0}`);
      continue;
    }
    const ok = (ev: Event): boolean => {
      if (kind === "play") return !!ev.play && options.includes(ev.play);
      if (kind === "lean") return !!ev.lean;
      if (kind === "raise") return !!ev.raise;
      if (kind === "turn") {
        const [lo, hi] = arg.split("..").map(Number);
        const heading = Math.abs(ev.yaw ?? 0) > 1 ? ev.yaw! : ev.pan ?? 0;
        return sideways(ev) && heading >= lo && heading <= hi;
      }
      if (kind === "pan" && Math.abs(ev.yaw ?? 0) > 1) return false;
      const v = kind === "yaw" ? ev.yaw : ev.pan;
      return v !== undefined && options.some((o) => Math.abs(v - Number(o)) <= 1.5);
    };
    if (["yaw", "pan", "turn"].includes(kind)) turns++;
    const next = evs.findIndex((ev, i) => i > at && ok(ev));
    if (next < 0) failed.push(item);
    else at = next;
  }
  return failed;
}
