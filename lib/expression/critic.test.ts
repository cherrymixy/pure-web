import { describe, expect, it } from "vitest";
import { Memory } from "lowdb";
import { PURE_DESK_STRUCTURE as S } from "@/data/pure-desk";
import { seedDb } from "@/data/seed";
import { PURE_DEFAULT_SIGNATURE } from "@/data/signature";
import { runGeneration } from "../jobs/generate";
import { FakeClient } from "../llm/fake";
import { OllamaGeneration, type GenerationOutput } from "../llm/generation";
import type { Db } from "../models";
import { LowRepo } from "../repo-lowdb";
import { buildExpression } from "./build";
import { critique, measure } from "./critic";
import { applyAskedTurns, readIntent } from "./intent";
import { applyAskedAngles, applyAskedPause, foldPauses } from "./moves";

type Step = GenerationOutput["motion"]["steps"][number];
const move = (joints: Record<string, number>, seconds = 1, hold = 0): Step => ({ behavior: "move", joints: Object.entries(joints).map(([joint, angle]) => ({ joint, angle })), seconds, hold, speed: 1, amplitude: 1, repeat: 1 });
const b = (behavior: string): Step => ({ behavior, speed: 1, amplitude: 1, repeat: 1 });
const out = (steps: Step[]): GenerationOutput => ({ name: "A move", currentStatus: "Here.", reasoning: "It moves.", motion: { steps }, face: { preset: "auto" }, sound: { cues: [] } });
const build = (steps: Step[]) => buildExpression(out(steps), { structure: S, signature: PURE_DEFAULT_SIGNATURE, guide: { request: "" } }).expression;

describe("intent", () => {
  const fix = (q: string, ...steps: Step[]) => applyAskedTurns(steps, readIntent(q)).map((s) => s.joints?.[0]?.angle ?? s.behavior);
  it("sides and turns come from the request", () => {
    expect(fix("왼쪽 보고 오른쪽 보고 고개 끄덕여", move({ base_yaw: -30 }), move({ base_yaw: 30 }), b("nod"))).toEqual([30, -30, "nod"]);
    expect(fix("270도 돌고 인사해줘", move({ base_yaw: 170 }), move({ base_yaw: 92 }), b("greet"))).toEqual([170, "greet"]);
    expect(fix("왼쪽부터 둘러봐", move({ base_yaw: 40 }), move({ base_yaw: -40 }))).toEqual([40, -40]);
    expect(fix("왼쪽 봤다가 정면 봐", move({ base_yaw: 40 }), move({ base_yaw: 0 }))).toEqual([40, 0]);
    expect(fix("왼쪽으로 90도 돌아", move({ head_pan: 20 }), move({ base_yaw: 90 }))).toEqual([20, 90]);
    expect(fix("look left", move({ head_pan: 15 }), move({ base_yaw: 60 }))).toEqual([15, 60]);
    expect(fix("앞으로 숙이고 오른쪽 봐", move({ shoulder_pitch: 20, head_pan: 3 }), move({ base_yaw: -60 }))).toEqual([20, -60]);
    for (const q of ["왼쪽 봤다가 반대쪽 봐", "look left, then the other way"]) expect(fix(q, move({ base_yaw: 40 }), move({ base_yaw: -40 })), q).toEqual([40, -40]);
    for (const q of ["look left after looking right", "왼쪽 보기 전에 오른쪽을 먼저 봐"]) expect(fix(q, move({ base_yaw: -40 }), move({ base_yaw: 40 })), q).toEqual([-40, 40]);
    for (const q of ["my friend left, look sad", "look right at me", "왼쪽에 있던 친구가 보고 싶어", "친구가 left the room", "고개를 30도 숙이고 주변을 살펴"])
      expect(fix(q, move({ base_yaw: -30 }), move({ head_pan: 20 })), q).toEqual([-30, 20]);
    // Not fully readable, or more than turns is asked: the plan stands.
    for (const q of ["왼쪽 오른쪽 쳐다봐", "왼쪽으로 고개를 돌리고 오른쪽 바라봐", "왼쪽에서 오른쪽으로 천천히 돌아", "look left, glance right", "turn left and dance", "왼쪽으로 90도 돌고 신나게 춤춰",
      "turn left 90 degrees and look at me", "he waved and left", "Everyone said goodbye and left, so sad", "look right behind you", "look right up at the sky", "왼쪽 보고 고개 저어", "왼쪽 보고 인사이동 걱정해"])
      expect(fix(q, move({ base_yaw: 50 }), move({ head_pan: 20 }), move({ head_pan: -20 })), q).toEqual([50, 20, -20]);
    expect(fix("왼쪽, 오른쪽 봐", move({ base_yaw: 40 }), move({ base_yaw: -40 }))).toEqual([40, -40]);
    expect(fix("look left, right, then left", move({ base_yaw: 40 }), move({ base_yaw: -40 }), move({ base_yaw: 40 }))).toEqual([40, -40, 40]);
    expect(fix("왼쪽 보고 2초 멈추고 90도 돌아", move({ base_yaw: 40 }), move({ base_yaw: -90 }))).toEqual([40, -90]);
    expect(fix("왼쪽으로 60도 돌고 3초 멈췄다가 인사해줘", move({ base_yaw: 60 }), move({ base_yaw: -20 }), b("greet"))).toEqual([60, "greet"]);
    // Angles are absolute: a joint that only keeps its pose is not a new turn, and follows a fix before it.
    const full = (q: string, ...steps: Step[]) => applyAskedTurns(steps, readIntent(q)).map((s) => Object.fromEntries((s.joints ?? []).map((j) => [j.joint, j.angle])));
    const heldBody = [move({ base_yaw: 90 }), move({ base_yaw: 90, head_pan: -40 })];
    for (const q of ["turn left 90 degrees, then look right", "왼쪽으로 90도 돌고 오른쪽 봐"]) expect(full(q, ...heldBody), q).toEqual([{ base_yaw: 90 }, { base_yaw: 90, head_pan: -40 }]);
    expect(full("왼쪽 보고 오른쪽 봐", move({ base_yaw: -60 }), move({ base_yaw: -60, head_pan: 30 }))).toEqual([{ base_yaw: 60 }, { base_yaw: 60, head_pan: -30 }]);
    expect(fix("왼쪽 보고 2초 멈췄다가 오른쪽 봐", move({ base_yaw: 40 }), move({ base_yaw: 40 }, 1, 2), move({ base_yaw: -40 }))).toEqual([40, 40, -40]);
    expect(fix("270도 돌고 인사해줘", move({ base_yaw: 170 }), move({ base_yaw: 92 }), move({ base_yaw: 92 }, 1, 1), b("greet"))).toEqual([170, 170, "greet"]);
    expect(fix("turn 90 degrees and then left", move({ base_yaw: -90 }), move({ base_yaw: 40 }))).toEqual([-90, 40]);
    for (const q of ["고개 돌려", "보고해줘", "인사해 봐"]) expect(fix(q, move({ base_yaw: 30 }), move({ base_yaw: -30 })), q).toEqual([30, -30]);
    expect(fix("왼쪽 보고 오른쪽 봐", move({ base_yaw: 20 }), move({ base_yaw: 40 }, 1, 2), move({ base_yaw: -40 }))).toEqual([20, 40, -40]);
    expect(full("고개를 왼쪽으로, 몸을 오른쪽으로 돌려", move({ base_yaw: -40 }), move({ base_yaw: -40, head_pan: 30 }))).toEqual([{ base_yaw: -40 }, { base_yaw: -40, head_pan: 30 }]);
    expect(fix("오른쪽 봤다가 왼쪽 봐", move({ head_pan: 31 }), move({ head_pan: 0 }))).toEqual([-31, 31]);
    expect(fix("왼쪽 봐", move({ head_pan: 31 }), move({ head_pan: 0 }))).toEqual([31, 0]);
    expect(fix("Right, turn left 90 degrees", move({ base_yaw: 90 }), move({ base_yaw: 0 }))).toEqual([90, 0]);
    expect(fix("Right turn left 90 degrees", move({ base_yaw: 90 }), move({ base_yaw: 0 }))).toEqual([90, 0]);
    expect(readIntent("turn left, then right").sides).toEqual([1, -1]);
    expect(readIntent("look to your right").sides).toEqual([-1]);
    expect(readIntent("오른쪽으로 90도 돌아").sides).toEqual([-1]);
    for (const q of ["젓가락 떨어졌어", "커피를 젓는 느낌", "인사이동 났어", "Nodding off, so tired"]) expect(readIntent(q).order, q).toEqual([]);
  });
  it("one angle goes to the step that already has it", () => {
    const steps = [move({ shoulder_pitch: 20 }), move({ base_yaw: 90 })];
    expect(applyAskedAngles(steps, [90])).toEqual(steps);
    const bend = [move({ base_yaw: 40 }), move({ shoulder_pitch: 30 })];
    expect(applyAskedAngles(bend, [30], "왼쪽 보고 30도 숙여")).toEqual(bend);
    expect(applyAskedAngles([move({ head_pan: 20 }), move({ base_yaw: 80 })], [90]).map((s) => s.joints![0].angle)).toEqual([20, 90]);
    for (const [q, n] of [["look down 20 degrees, then look left", 20], ["고개를 20도 내리고 왼쪽 봐", 20], ["bow 20 degrees, then turn left", 20]] as const) {
      const plan = [move({ shoulder_pitch: n }), move({ base_yaw: 40 })];
      expect(applyAskedAngles(plan, [n]), q).toEqual(plan);
      expect(applyAskedAngles([move({ shoulder_pitch: 17 }), move({ base_yaw: 40 })], [n], q).map((s) => s.joints![0].angle), q).toEqual([n, 40]);
    }
    expect(applyAskedAngles([move({ base_yaw: 25 }), move({ base_yaw: -60 })], [30]).map((s) => s.joints![0].angle)).toEqual([30, -60]);
    // No turn anywhere, and bend words the code doesn't know.
    expect(applyAskedAngles([move({ shoulder_pitch: 25 })], [30], "앞으로 30도 숙여").map((s) => s.joints![0].angle)).toEqual([30]);
    expect(applyAskedAngles([move({ shoulder_pitch: 15 })], [20]).map((s) => s.joints![0].angle)).toEqual([20]);
    const bends = [move({ shoulder_pitch: 30 }), move({ elbow_pitch: -10 })];
    expect(applyAskedAngles(bends, [30, 10], "30도 숙이고 10도 들어")).toEqual(bends);
    expect(applyAskedAngles([move({ shoulder_pitch: 18 }), move({ base_yaw: 40 })], [20], "고개를 20도 떨구고 왼쪽 봐").map((s) => s.joints![0].angle)).toEqual([20, 40]);
    const pause: Step = { behavior: "move", joints: [], seconds: 0, hold: 1.5, speed: 1, amplitude: 1, repeat: 1 };
    expect(applyAskedPause(foldPauses([move({ head_pan: 30 }, 1.2, 0.3), pause]), "고개를 왼쪽으로 30도 돌리고 2초 멈춰").map((s) => s.hold)).toEqual([2]);
    expect(foldPauses([move({ head_pan: 30 }, 1, 0), { ...pause, seconds: 1.5 }, b("greet")]).map((s) => s.hold)).toEqual([1.5, undefined]);
    const held = [move({ base_yaw: 90 }), move({ base_yaw: 90, head_pan: -30 })];
    expect(applyAskedAngles(held, [90, 30])).toEqual(held);
    // A corrected angle stays corrected while the joint is held.
    expect(applyAskedAngles([move({ base_yaw: 100 }), move({ base_yaw: 100, head_tilt: 8 })], [270]).map((s) => s.joints![0].angle)).toEqual([270, 270]);
  });
  it("tells a command from a moment", () => {
    expect(readIntent("turn right 90 degrees").command).toBe(true);
    for (const q of ["앞으로 숙여", "고개 들어", "lean forward"]) expect(readIntent(q), q).toMatchObject({ command: true, turns: null });
    expect(readIntent("친구가 시험에 떨어졌대, 위로해줘").command).toBe(false);
    expect(readIntent("비 오는 창밖을 바라보는 느낌").command).toBe(false);
    expect(readIntent("all right, I'm tired").command).toBe(false);
  });
});

describe("critic measures the trajectory", () => {
  it("response, tremor, acceleration", () => {
    const calm = build([move({ base_yaw: 60 }, 1.5, 0.5)]);
    expect(measure(calm, S)).toMatchObject({ tremor: false });
    expect(measure(calm, S).response).toBeLessThan(1);
    const raw = (keys: [number, number][]) => ({ ...calm, motion: { ...calm.motion, clip: { format: "lelamp.clip/1" as const, duration: keys[keys.length - 1][0], tracks: { base_yaw: keys.map(([t, value]) => ({ t, value, easing: "ease_in_out" as const })) } } } });
    expect(measure(raw([[0, 0], [1.6, 0], [2.5, 30]]), S).response).toBeGreaterThan(1);
    expect(measure(raw([[0, 0], [0.2, 8], [0.5, -8], [0.6, 8], [1.0, -8], [1.12, 8], [1.5, -8], [1.65, 0]]), S).tremor).toBe(true);
    expect(measure(raw([[0, 0], [0.3, 8], [0.6, -8], [0.9, 8], [1.2, -8], [1.5, 8], [1.8, 0]]), S).tremor).toBe(false);
  });
  it("prefers the motion that does what was asked", () => {
    const right = critique(build([move({ base_yaw: 40 }), b("nod")]), "왼쪽 보고 고개 끄덕여", S);
    const wrong = critique(build([b("nod"), move({ base_yaw: -40 })]), "왼쪽 보고 고개 끄덕여", S);
    expect(right.problems).toEqual([]);
    expect(right.score).toBeGreaterThan(wrong.score);
    expect(critique(build([b("idle")]), "I feel shy", S).problems[0]).toContain("your own poses");
  });
});

describe("flag motionLoop", () => {
  const run = async (prompt: string, replies: Step[][], first: string[] = []) => {
    const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
    await repo.settings.update({ freeMotion: true, motionLoop: true });
    const fake = new FakeClient([...first, ...replies.map((r) => JSON.stringify(out(r)))]);
    const res = await runGeneration({ repo, client: new OllamaGeneration(fake), input: { projectId: "p-test-01", prompt } });
    return { res, fake, e: await repo.expressions.get(res.expressionId) };
  };
  it("a command done right costs one call; a missed one is rewritten", async () => {
    expect((await run("왼쪽 보고 인사해", [[move({ base_yaw: 40 }), b("greet")]])).fake.calls).toHaveLength(1);
    const { fake, e } = await run("왼쪽 보고 인사해", [[move({ base_yaw: 40 })], [move({ base_yaw: 40 }), b("greet")]]);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[1].user).toContain('"greet" is missing');
    expect(e.motion.recipe.steps.map((s) => s.behavior)).toEqual(["move", "greet"]);
  });
  it("a feeling: three takes, the best one is kept", async () => {
    const rich = [move({ shoulder_pitch: 14, elbow_pitch: 6, head_pan: -15 }, 2, 1), move({ shoulder_pitch: 4, head_pan: 10 }, 1, 0.5)];
    const { res, fake, e } = await run("I feel shy", [[b("idle")], rich, [b("curious")], rich], ['{"moments":[]}']);
    expect(fake.calls.length).toBeGreaterThanOrEqual(4);
    expect(new Set(fake.calls.slice(1, 4).map((c) => c.user)).size).toBe(3);
    expect(res.selection!.candidates.length).toBeGreaterThanOrEqual(3);
    expect(e.motion.recipe.steps.some((s) => s.move)).toBe(true);
  });
  it("a known meaning is written once", async () => {
    const { res, fake } = await run("안아줘", [[move({ shoulder_pitch: 26 }, 1, 1)]], ['{"moments":["hug"]}']);
    expect(fake.calls).toHaveLength(2);
    expect(res.selection).toBeUndefined();
  });
});
