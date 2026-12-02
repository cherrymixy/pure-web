import { describe, expect, it } from "vitest";
import { COMPONENTS } from "@/data/components";
import { COMPONENT_RHO, GRAMMAR, GUARDRAILS, OPERATORS, RHO } from "@/data/generation-guide";
import { PURE_DESK_STRUCTURE as S } from "@/data/pure-desk";
import { PURE_ROVER_STRUCTURE } from "@/data/pure-rover";
import { PURE_DEFAULT_SIGNATURE } from "@/data/signature";
import type { GenerationOutput } from "../llm/generation";
import { confusableText, guidelineText, patternPrinciple, poseText, tableRows } from "../llm/guideline";
import type { Signature, Structure } from "../models";
import { buildExpression } from "./build";
import { limitCheck, recipeToClip } from "./clip";
import { guideNotes, spaceCues } from "./guide";
import { propsToParams } from "./props";
import { sampleModelClip } from "./sample";
import { EASE_PEAK } from "./validate";

type Step = GenerationOutput["motion"]["steps"][number];
const move = (joints: Record<string, number>, seconds = 1, hold = 0) => ({ behavior: "move", joints: Object.entries(joints).map(([joint, angle]) => ({ joint, angle })), seconds, hold, speed: 1, amplitude: 1, repeat: 1 });
const b = (behavior: string, repeat = 1) => ({ behavior, speed: 1, amplitude: 1, repeat });
const sig = (axes: Partial<Signature["axes"]> = {}): Signature => ({ ...PURE_DEFAULT_SIGNATURE, axes: { ...PURE_DEFAULT_SIGNATURE.axes, ...axes } as Signature["axes"] });
const build = (steps: Step[], o: Partial<GenerationOutput> & { request?: string; asked?: number[]; components?: string[]; signature?: Signature; structure?: Structure; base?: GenerationOutput } = {}) => {
  const { request = "", asked, components, signature = sig(), structure = S, base, ...rest } = o;
  const out: GenerationOutput = { name: "A move", currentStatus: "Here.", reasoning: "It moves.", motion: { steps }, face: { preset: "auto" }, sound: { cues: [] }, ...rest };
  return buildExpression(out, { structure, signature, components, guide: { request, asked, base } }).expression;
};
const angles = (e: ReturnType<typeof build>) => e.motion.recipe.steps.map((s) => Object.fromEntries(Object.entries(s.move?.joints ?? {}).map(([k, v]) => [k, Math.round(v)])));
const status = (e: ReturnType<typeof build>, id: string) => e.guide!.checks.find((c) => c.id === id)!.status;

describe("the enforced numbers are the guideline's", () => {
  const row = (entry: string, title: string, id: string) => tableRows("principles", entry, title).find((r) => r[0] === id)!.join(" | ");
  it("operators, guardrails and rho", () => {
    expect(tableRows("principles", "guardrails", "MUST guardrails").map((r) => r[0])).toEqual([...GUARDRAILS]);
    expect(row("guardrails", "MUST guardrails", "gr.amp_limit")).toContain(`${GRAMMAR.ampDefault * 100}% ROM by default, ${GRAMMAR.ampMax * 100}% at most`);
    expect(row("guardrails", "MUST guardrails", "gr.end_hold")).toContain(`hold ${GRAMMAR.endHold} to 0.5 s`);
    const antic = row("animation", "Operators", "op.antic");
    expect(antic).toContain(`${Math.round(OPERATORS.anticShare[0] * 100)}% of the main motion, ${OPERATORS.anticSeconds[0] * 1000} ms`);
    expect(antic).toContain(`${OPERATORS.anticSeconds[1] * 1000} to ${OPERATORS.anticSeconds[2] * 1000} ms`);
    expect(antic).toContain(`${OPERATORS.anticTurn[1]} to ${OPERATORS.anticTurn[2]}°`);
    expect(row("animation", "Operators", "op.over")).toContain(`3 to ${OPERATORS.over[2] * 100}%`);
    expect(row("animation", "Operators", "op.follow")).toContain(`${GRAMMAR.lag} to 0.12 s`);
    for (const c of COMPONENTS) {
      const [, text] = tableRows("behavior", c.id.replace(/_/g, "-"), "Spec").find((r) => r[0] === "rho")!;
      const [lo, hi] = text.match(/\d\.\d+/g)!.map(Number);
      expect(RHO[COMPONENT_RHO[c.id]], c.id).toBeGreaterThanOrEqual(lo);
      expect(RHO[COMPONENT_RHO[c.id]], c.id).toBeLessThanOrEqual(hi);
    }
  });
  it("the prompt carries the pages", () => {
    const text = guidelineText();
    for (const id of GUARDRAILS) expect(text).toContain(id);
    for (const c of COMPONENTS) expect(text).toContain(`- ${c.id} (play as: ${c.sim.behavior}): `);
    expect(text).toContain("tilt: s 6°");
    expect(text).not.toContain("undefined");
    expect(patternPrinciple("calling")).toBe("Within 1 s, with a lively turn.");
    expect(confusableText(["nod"])[0]).toContain("Nod ↔ Bow");
    expect(poseText(S)).toContain("elbow_pitch");
    expect(poseText(PURE_ROVER_STRUCTURE)).toContain("rock");
  });
});

describe("guardrails", () => {
  it("70% of the range for free sizes, never for asked angles", () => {
    expect(angles(build([move({ base_yaw: 160 })]))[0].base_yaw).toBe(119);
    expect(guideNotes(build([move({ base_yaw: 160 })]).guide!)).toHaveLength(1);
    expect(angles(build([move({ base_yaw: 160 })], { asked: [160] }))[0].base_yaw).toBe(160);
    expect(angles(build([move({ shoulder_pitch: 41 })], { request: "최대한 숙여" }))[0].shoulder_pitch).toBe(41);
  });
  it("two repeats at most, even and smaller; library behaviors that already repeat play once", () => {
    const e = build([1, 2, 3, 4].flatMap(() => [move({ head_pan: 20 }, 0.5), move({ head_pan: -20 }, 0.7)]));
    expect(angles(e).map((a) => a.head_pan)).toEqual([20, -20, 14, -14]);
    expect(status(e, "gr.repeat_max_2")).toBe("fixed");
    expect(build([b("nod", 3), b("nod")]).motion.recipe.steps).toMatchObject([{ behavior: "nod", repeat: 1 }]);
    expect(build([b("greet", 2)]).motion.recipe.steps[0].repeat).toBe(2);
    // Turning further the same way is not a repeat.
    expect(build([move({ base_yaw: 30 }), move({ base_yaw: 60 }), move({ base_yaw: 90 })]).motion.recipe.steps).toHaveLength(3);
  });
  it("going further is not a repeat", () => {
    const yaws = (e: ReturnType<typeof build>) => angles(e).flatMap((a) => a.base_yaw ?? []);
    const bows = [30, 60, 90].flatMap((a) => [move({ base_yaw: a }), b("nod")]);
    expect(yaws(build(bows))).toEqual([30, 60, 90]);
    expect(yaws(build(bows, { asked: [30, 60, 90] }))).toEqual([30, 60, 90]);
    expect(yaws(build([20, -20, 60, -60].map((a) => move({ base_yaw: a }))))).toEqual([20, -20, 60, -60]);
    expect(angles(build([1, 2, 3].flatMap(() => [move({ elbow_pitch: -30 }), move({ elbow_pitch: -10 })])))).toHaveLength(4);
    expect(build([b("greet", 2), b("greet", 2)]).motion.recipe.steps).toMatchObject([{ behavior: "greet", repeat: 2 }]);
  });
  it("a repeated motion keeps the pause it ends with", () => {
    const e = build([1, 2, 3].flatMap((n) => [move({ head_pan: 20 }, 0.5), move({ head_pan: -20 }, 0.5, n === 3 ? 2 : 0)]));
    expect(e.motion.recipe.steps.map((s) => s.move!.hold)).toEqual([0, 0, 0, 2]);
  });
  it("an edit keeps the sizes the motion had", () => {
    const base = (steps: Step[]) => ({ motion: { steps } }) as GenerationOutput;
    expect(angles(build([move({ base_yaw: 165 })], { base: base([move({ base_yaw: 160 })]) }))[0].base_yaw).toBe(160);
    const swing = [40, -40, 40, -40].map((a) => move({ base_yaw: a }));
    expect(angles(build(swing, { base: base(swing) })).map((a) => a.base_yaw)).toEqual([40, -40, 40, -40]);
  });
  it("an edit of one joint leaves the others; pauses inside a round and asked angles survive", () => {
    const base = { motion: { steps: [move({ base_yaw: 160 })] } } as GenerationOutput;
    expect(angles(build([move({ base_yaw: 160, head_tilt: 20 })], { base }))[0].base_yaw).toBe(160);
    const twice = build([move({ base_yaw: 40 }), move({ base_yaw: 0 }), move({ base_yaw: 40 }, 1, 2), move({ base_yaw: 0 })]);
    expect(twice.motion.recipe.steps[2].move!.hold).toBe(2);
    expect(angles(build([55, 28, 55, 28, 60].map((a) => move({ base_yaw: a })), { asked: [60] })).map((a) => a.base_yaw)).toContain(60);
    expect(angles(build([60, 75, 90].flatMap((a) => [move({ base_yaw: a }), b("greet")]))).flatMap((a) => a.base_yaw ?? [])).toEqual([60, 75, 90]);
  });
  it("mixed feelings keep their faces; a commanded angle survives without a face", () => {
    expect(build([b("sad"), b("happy")], { face: { preset: "heart" } }).face.preset).toBe("heart");
    const e = build([move({ base_yaw: 90 })], { asked: [90], valence: "negative", structure: { ...S, channels: ["motion"] } });
    expect(angles(e)[0].base_yaw).toBe(90);
  });
  it("negative feeling: the face agrees, or it is left out", () => {
    const slump = move({ shoulder_pitch: 15 });
    expect(build([slump], { valence: "negative", face: { preset: "smile" } }).face.preset).toBe("sad");
    expect(build([b("shake")], { valence: "negative", component: "shake", face: { preset: "neutral" } }).face.preset).toBe("neutral");
    const noFace: Structure = { ...S, channels: ["motion", "sound"] };
    expect(build([slump], { valence: "negative", structure: noFace }).sound.cues).toHaveLength(1);
    expect(build([slump], { valence: "negative", structure: { ...S, channels: ["motion"] } }).motion.recipe.steps.map((s) => s.behavior)).toEqual(["idle"]);
  });
  it("end hold, trigger and the designer's chip", () => {
    const e = build([move({ base_yaw: 40 })], { request: "look left" });
    expect(e.motion.recipe.steps[0].move!.hold).toBe(GRAMMAR.endHold);
    expect(e.guide).toMatchObject({ trigger: "look left" });
    expect(build([b("greet")], { components: ["nod"] }).motion.recipe.steps[0].behavior).toBe("nod");
    expect(build([b("nod")], { components: ["curious"], request: "고개 끄덕여" }).motion.recipe.steps[0].behavior).toBe("nod");
    expect(build([b("greet")], { component: "nod" }).motion.recipe.steps[0].behavior).toBe("greet");
  });
  it("sounds lead the step, 0.8 s apart, two per 10 s", () => {
    const cue = (t: number) => ({ id: `${t}`, t, sound: "yes", pitchSt: 0, volumeDb: 0 });
    expect(spaceCues([cue(0), cue(0.5), cue(2.1), cue(5), cue(12)], [0.2, 2.4]).map((c) => c.t)).toEqual([0, 2.2, 12]);
  });
});

describe("motion grammar", () => {
  const ids = S.joints.map((j) => j.id);
  it("a turn: anticipation, gaze before body, arc, overshoot, then exactly the asked angle", () => {
    const clip = build([move({ base_yaw: 90 }, 1.5, 2)], { asked: [90] }).motion.clip!;
    const yaw = clip.tracks.base_yaw;
    expect(Math.min(...yaw.filter((k) => k.t < 1).map((k) => k.value))).toBeLessThan(-1.9);
    const at = (t: number) => sampleModelClip(clip, t, ids);
    const first = (id: string, v: number) => Array.from({ length: 300 }, (_, i) => i / 100).find((t) => Math.abs(at(t)[id]) > v)!;
    expect(first("head_pan", 3)).toBeLessThan(first("base_yaw", 4));
    expect(Math.min(...clip.tracks.elbow_pitch.map((k) => k.value))).toBeLessThan(-4);
    expect(Math.max(...yaw.map((k) => k.value))).toBeGreaterThan(91);
    expect(at(3.3).base_yaw).toBeCloseTo(90, 1);
    expect(at(3.3).elbow_pitch).not.toBe(0);
    expect(at(clip.duration).base_yaw).toBeCloseTo(0, 1);
  });
  it("the signature shapes it, damped by rho", () => {
    const top = (settle: number, component: "joy" | "nod") => Math.max(...build([move({ base_yaw: 60 })], { asked: [60], component, signature: sig({ settle }) }).motion.clip!.tracks.base_yaw.map((k) => k.value));
    expect(top(0, "joy")).toBeGreaterThan(top(100, "joy") + 1);
    expect(top(0, "joy") - top(100, "joy")).toBeGreaterThan(top(0, "nod") - top(100, "nod"));
  });
  it("500 random motions: in range, ≤ 120°/s, ≤ 15 s, same keys on recompile", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let clips = 0;
    for (let n = 0; n < 500; n++) {
      const structure = n % 2 ? S : PURE_ROVER_STRUCTURE;
      const steps: Step[] = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () =>
        move(Object.fromEntries(structure.joints.filter(() => rnd() < 0.5).map((j) => [j.id, Math.round((j.min + rnd() * (j.max - j.min)) * 1.2)])), 0.2 + rnd() * 2, rnd() * 3));
      const signature = sig({ settle: rnd() * 100, antic: rnd() * 100, amp: rnd() * 100, tempo: rnd() * 100 });
      const e = build(steps, { structure, signature });
      const clip = e.motion.clip;
      if (!clip) continue;
      clips++;
      const { params } = propsToParams(e.motion.props, signature.axes);
      expect(limitCheck(clip, structure), `${n}`).toEqual([]);
      expect(clip.duration / params.speed).toBeLessThanOrEqual(15.01);
      for (const [id, keys] of Object.entries(clip.tracks)) {
        for (let i = 1; i < keys.length; i++) {
          const v = ((Math.abs(keys[i].value - keys[i - 1].value) * EASE_PEAK[keys[i - 1].easing]) / (keys[i].t - keys[i - 1].t)) * params.speed;
          expect(v, `${n} ${id} ${keys[i].t}`).toBeLessThan(123);
        }
      }
      expect(recipeToClip(e.motion.recipe, { ...params, speed: 1 }, structure)).toEqual(clip);
    }
    expect(clips).toBeGreaterThan(400);
  });
});
