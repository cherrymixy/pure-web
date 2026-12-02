import fs from "node:fs";
import { Memory } from "lowdb";
import { describe, expect, it } from "vitest";
import { BEHAVIOR_FACES, FACE_VIDEOS } from "@/data/face-videos";
import { PURE_DESK_STRUCTURE as S } from "@/data/pure-desk";
import { seedDb } from "@/data/seed";
import { PURE_DEFAULT_SIGNATURE } from "@/data/signature";
import { runGeneration } from "../jobs/generate";
import { FakeClient } from "../llm/fake";
import { OllamaGeneration, type GenerationOutput } from "../llm/generation";
import { PURE_ROVER_STRUCTURE } from "@/data/pure-rover";
import { askedAngles } from "../llm/prompts";
import type { Db, SavedExpression } from "../models";
import { LowRepo } from "../repo-lowdb";
import { buildExpression } from "./build";
import { limitCheck, recipeToClip } from "./clip";
import { applyAskedAngles, applyAskedPause, bakeMoves } from "./moves";
import { applyToRobot } from "./retarget";
import { propsToParams } from "./props";
import { baseOutput, refineByWords } from "./refine";
import { sampleModelClip, sampleRecipe } from "./sample";

const move = (joints: Record<string, number>, seconds = 1, hold = 0) => ({ behavior: "move", joints: Object.entries(joints).map(([joint, angle]) => ({ joint, angle })), seconds, hold, speed: 1, amplitude: 1, repeat: 1 });
const greet = { behavior: "greet", speed: 1, amplitude: 1, repeat: 1 };
const out = (steps: GenerationOutput["motion"]["steps"]): GenerationOutput => ({
  name: "Turn and bow", currentStatus: "Hello.", reasoning: "It turns and bows.", motion: { steps }, face: { preset: "auto" }, sound: { cues: [] },
});
const build = (steps: GenerationOutput["motion"]["steps"]) => buildExpression(out(steps), { structure: S, signature: PURE_DEFAULT_SIGNATURE });
const ids = S.joints.map((j) => j.id);

describe("model-written moves", () => {
  it("turns the asked angle, bows facing that way, then returns to the front", () => {
    const { expression: e } = build([move({ base_yaw: -90 }), greet]);
    const { clip, recipe, props } = e.motion;
    expect(e.motion.mode).toBe("clip");
    const yaw = clip!.tracks.base_yaw;
    expect(Math.min(...yaw.map((k) => k.value))).toBeCloseTo(-90, 0);
    const bow = clip!.tracks.shoulder_pitch.reduce((a, b) => (b.value > a.value ? b : a));
    expect(bow.value).toBeGreaterThan(5);
    expect(sampleModelClip(clip!, bow.t, ids).base_yaw).toBeCloseTo(-90, 0);
    expect(yaw[yaw.length - 1].value).toBeCloseTo(0, 0);
    expect(limitCheck(clip!, S)).toEqual([]);
    // The stored recipe compiles to the same clip (editor sliders, share, export rely on it).
    expect(recipeToClip(recipe, { ...propsToParams(props, PURE_DEFAULT_SIGNATURE.axes).params, speed: 1 }, S)).toEqual(clip);
    expect(e.face.keys?.some((k) => k.preset === "smile")).toBe(true);
  });

  it("limits 270° to the joint range, reports it, and stays within 120°/s at the playback speed", () => {
    const { expression: e, issues } = build([move({ base_yaw: 270 }, 0.3)]);
    expect(issues).toContainEqual({ field: "limit.base_yaw", message: "Base yaw 270° → 170°" });
    const { frames } = sampleRecipe(e.motion.recipe, propsToParams(e.motion.props, PURE_DEFAULT_SIGNATURE.axes).params, 60);
    const peak = Math.max(...frames.slice(1).map((f, i) => Math.abs(f.pose.base_yaw - frames[i].pose.base_yaw) / (f.t - frames[i].t)));
    expect(peak).toBeLessThan(122);
    expect(Math.max(...frames.map((f) => f.pose.base_yaw))).toBeCloseTo(170, 0);
  });

  it("keeps long motions within 15 s and drops unusable moves", () => {
    const { expression: e } = build(Array.from({ length: 10 }, (_, i) => move({ base_yaw: i % 2 ? 170 : -170 }, 6, 3)));
    expect(e.motion.clip!.duration / propsToParams(e.motion.props, PURE_DEFAULT_SIGNATURE.axes).params.speed).toBeLessThanOrEqual(15.01);
    expect(build([move({ tail: 20 }), greet]).expression.motion.mode).toBe("recipe");
  });

  it("keeps the asked move when a behavior makes it too long, also at low speed", () => {
    const idle = { behavior: "idle", speed: 0.5, amplitude: 1, repeat: 1 };
    expect(build([idle, idle, move({ base_yaw: 90 })]).expression.motion.recipe.steps.some((s) => s.move)).toBe(true);
    // Filler goes first: the bow stays and a slow move stays slow.
    const kept = build([idle, move({ base_yaw: 90 }, 4), greet]).expression.motion.recipe.steps;
    expect(kept.map((s) => s.behavior)).toEqual(["move", "greet"]);
    expect(kept[0].move!.seconds).toBe(4);
    const props = { amplitude: 70, duration: 50, smoothness: 50, speed: 0, frequency: 50 };
    const e = buildExpression(out([move({ base_yaw: 170 }, 6)]), { structure: S, signature: PURE_DEFAULT_SIGNATURE, props }).expression;
    expect(e.motion.clip!.duration / propsToParams(props).params.speed).toBeLessThanOrEqual(15.01);
  });

  it("Community preview keeps the angle; a robot without the joints gets the behaviors", async () => {
    const props = { amplitude: 30, duration: 50, smoothness: 50, speed: 50, frequency: 50 };
    const e = buildExpression(out([move({ base_yaw: 60 })]), { structure: S, signature: PURE_DEFAULT_SIGNATURE, props }).expression;
    const preview = bakeMoves(e.motion.recipe, propsToParams(props).params.amplitude);
    expect(Math.max(...recipeToClip(preview, {}, S).tracks.base_yaw.map((k) => k.value))).toBeCloseTo(60, 0);
    const saved = { ...e, id: "x", projectId: "p", version: 1, history: [], createdAt: "", savedAt: "", channels: [] } as unknown as SavedExpression;
    const rover = applyToRobot(saved, PURE_ROVER_STRUCTURE).expression.motion;
    expect(rover.mode).toBe("recipe");
    expect(rover.recipe.steps.map((s) => s.behavior)).toEqual(["idle"]);
  });

  it("goes back to the model as the angles it reaches; words scale them without AI", () => {
    const base = baseOutput(build([move({ base_yaw: 60 })]).expression);
    expect(base.motion.steps[0].joints).toEqual([{ joint: "base_yaw", angle: 60 }]);
    expect(refineByWords(base, "더 작게").motion.steps[0].joints).toEqual([{ joint: "base_yaw", angle: 42 }]);
  });

  it("the auto face table matches the sim's faces.json", () => {
    const json = JSON.parse(fs.readFileSync("public/pure-desk/faces/faces.json", "utf8")) as { behaviors: Record<string, string> };
    expect(Object.fromEntries(Object.entries(BEHAVIOR_FACES).map(([b, f]) => [b, FACE_VIDEOS[f].file]))).toEqual(json.behaviors);
  });
});

describe("flag freeMotion", () => {
  it("writes a single asked pause itself", () => {
    const holds = (q: string, ...steps: GenerationOutput["motion"]["steps"]) => applyAskedPause(steps, q).map((s) => s.hold);
    expect(holds("고개를 왼쪽으로 30도 돌리고 2초 멈춰", move({ head_pan: 30 }, 1.2, 0.8))).toEqual([2]);
    expect(holds("turn left, hold for 3 seconds, turn right", move({ base_yaw: 40 }, 1, 0.5), move({ base_yaw: -40 }))).toEqual([3, 0]);
    expect(holds("2초 동안 왼쪽으로 돌아", move({ base_yaw: 40 }, 2, 0))).toEqual([0]);
    expect(holds("2초 멈춰", greet)).toEqual([undefined]);
  });
  it("the asked angle wins over the model's, keeping its direction", () => {
    const yaw = (asked: number[], ...steps: GenerationOutput["motion"]["steps"]) => applyAskedAngles(steps, asked).map((s) => s.joints?.[0].angle);
    expect(yaw([270], move({ base_yaw: 100 }), greet)).toEqual([270, undefined]);
    expect(yaw([90], move({ base_yaw: -45 }), move({ base_yaw: 0 }))).toEqual([-90, 0]);
    expect(yaw([30, 60], move({ base_yaw: 20 }), move({ base_yaw: -20 }))).toEqual([30, -60]);
    expect(yaw([], move({ base_yaw: 20 }))).toEqual([20]);
  });
  it("reads the angles out of a request", () => {
    expect(askedAngles("270도 돌고 인사해줘")).toEqual([270]);
    expect(askedAngles("왼쪽으로 30도만, then 45° and 90 degrees")).toEqual([30, 45, 90]);
    expect(askedAngles("3도시를 여행, 2초 멈춰")).toEqual([]);
  });

  const run = async (freeMotion: boolean, replies: string[]) => {
    const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
    await repo.settings.update({ freeMotion });
    const fake = new FakeClient(replies);
    const res = await runGeneration({ repo, client: new OllamaGeneration(fake), input: { projectId: "p-test-01", prompt: "270도 돌고 인사해줘" } });
    return { res, fake, e: await repo.expressions.get(res.expressionId) };
  };
  const answer = JSON.stringify(out([move({ base_yaw: 270 }), greet]));
  const plain = JSON.stringify(out([greet]));

  it("on: moves are saved and the limit is told", async () => {
    const { res, e } = await run(true, [answer]);
    expect(e.motion.mode).toBe("clip");
    expect(res.reasoning).toContain("270° → 170°");
  });
  it("on + invalid twice: the plain recipe", async () => {
    const { res, e } = await run(true, ["{bad", "{bad", plain]);
    expect(res.source).toBe("ollama");
    expect(e.motion.mode).toBe("recipe");
  });
  it("off: a move is not allowed through", async () => {
    const { fake, e } = await run(false, [answer, plain]);
    expect(fake.calls[0].system).not.toContain('"move"');
    expect(e.motion.mode).toBe("recipe");
  });
});
