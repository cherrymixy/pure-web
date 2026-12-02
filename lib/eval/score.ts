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
  hold: number;
}

function events(e: Pick<Expression, "motion" | "signatureSnapshot">): Event[] {
  const amp = propsToParams(e.motion.props, e.signatureSnapshot.axes).params.amplitude;
  const pose: Record<string, number> = {};
  const out: Event[] = [];
  for (const s of e.motion.recipe.steps) {
    if (!s.move) {
      out.push({ play: s.behavior, hold: 0 });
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
    });
  }
  return out;
}

const sameTurn = (a: Event, b: Event) =>
  (!!a.yaw && a.pan === undefined && b.yaw === undefined && a.yaw * (b.pan ?? 0) > 0) || (!!a.pan && a.yaw === undefined && b.pan === undefined && a.pan * (b.yaw ?? 0) > 0);
const sideways = (ev: Event) => Math.abs(ev.yaw ?? 0) > 1 || Math.abs(ev.pan ?? 0) > 1;

/** Failed expectations; empty = pass. */
export function score(c: Pick<EvalCase, "expect">, e: Pick<Expression, "motion" | "face" | "signatureSnapshot">): string[] {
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
