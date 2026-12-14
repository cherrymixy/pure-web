import { Memory } from "lowdb";
import { describe, expect, it } from "vitest";
import { PURE_DESK_STRUCTURE } from "@/data/pure-desk";
import { PURE_ROVER_STRUCTURE } from "@/data/pure-rover";
import { seedDb } from "@/data/seed";
import { BODIES, BRIEFS, WORDS } from "@/data/motion-language";
import { MOMENTS } from "@/data/moments";
import { runGeneration } from "../jobs/generate";
import { FakeClient } from "../llm/fake";
import { OllamaGeneration } from "../llm/generation";
import type { Db } from "../models";
import { LowRepo } from "../repo-lowdb";
import { compileLines, readLine } from "./language";

const at = (s: { joints?: { joint: string; angle: number }[] }, id: string) => s.joints?.find((j) => j.joint === id)?.angle;

describe("motion language", () => {
  it("reads words, drops the ones outside the dictionary", () => {
    expect(readLine("approach.m slow hold.m")).toEqual({ words: [{ word: "approach", size: 1 }], seconds: 1.5, hold: 1.5 });
    expect(readLine("moonwalk.l constructor toString")).toBeNull();
    expect(readLine("nod.s pause.m")?.signal).toBe("nod");
    expect(compileLines(["approach.m", "smile hold.l"], PURE_DESK_STRUCTURE)).toMatchObject([{ hold: 2.5 }]);
  });
  it("plays the same line on both bodies, with their own joints", () => {
    const [desk] = compileLines(["approach.m"], PURE_DESK_STRUCTURE);
    const [rover] = compileLines(["approach.m"], PURE_ROVER_STRUCTURE);
    expect(at(desk, "shoulder_pitch")).toBe(18);
    expect(at(rover, "drive")).toBe(8);
  });
  it("every word has joints the robot really has, every meaning a brief", () => {
    for (const [id, s] of [["pure-desk", PURE_DESK_STRUCTURE], ["pure-rover", PURE_ROVER_STRUCTURE]] as const)
      for (const word of Object.keys(WORDS) as (keyof typeof WORDS)[])
        for (const j of Object.keys(BODIES[id][word])) expect(s.joints.map((x) => x.id)).toContain(j);
    for (const m of MOMENTS) expect(BRIEFS[m.id], m.id).toBeTruthy();
  });
  it("words on one joint don't stack into a full stretch", () => {
    const [up] = compileLines(["rise.l track.up.l"], PURE_DESK_STRUCTURE);
    expect(at(up, "elbow_pitch")).toBe(-50);
  });
  it("a line is a whole pose: what it doesn't say goes back to rest", () => {
    const steps = compileLines(["tilt.left.m", "approach.s"], PURE_DESK_STRUCTURE);
    expect(at(steps[1], "head_pan")).toBe(0);
  });
  it("develops a phrase into an even dance that keeps changing side", () => {
    const steps = compileLines(["rotate.left.s rise.s", "rotate.right.s", "rotate.left.s sink.s", "rotate.right.s rise.m", "rise.l hold.s"], PURE_DESK_STRUCTURE, "pulse");
    expect(steps).toHaveLength(9);
    expect(new Set(steps.map((s) => s.seconds)).size).toBe(1);
    const sides = steps.slice(0, 8).map((s) => Math.sign(at(s, "base_yaw")!));
    expect(sides).toEqual([1, -1, 1, -1, 1, -1, 1, -1]);
  });
});

it("a wide phrase still crosses over on every beat", () => {
  const steps = compileLines(["rotate.left.l rise.s", "rotate.right.l rise.s", "rotate.left.l rise.s", "rotate.right.l rise.s", "rise.l"], PURE_DESK_STRUCTURE, "pulse");
  expect(steps.slice(0, 8).map((s) => Math.sign(at(s, "base_yaw")!))).toEqual([1, -1, 1, -1, 1, -1, 1, -1]);
});

it("a greeting and a nod around a dance both stay", () => {
  const steps = compileLines(["greet", "rotate.left.s", "rotate.right.s", "rotate.left.s rise.s", "rotate.right.s sink.s", "rise.l", "nod"], PURE_DESK_STRUCTURE, "pulse");
  expect(steps).toHaveLength(10);
  expect([steps[0].behavior, steps[9].behavior]).toEqual(["greet", "nod"]);
});

it("a dance repeats each move on the beat", () => {
  const steps = compileLines(["rotate.left.s sink.s", "rotate.right.s sink.s", "track.up.s", "track.down.s", "rise.l"], PURE_DESK_STRUCTURE, "pulse");
  const pose = (i: number) => JSON.stringify(steps[i].joints);
  expect([pose(0), pose(1)]).toEqual([pose(2), pose(3)]);
  expect([pose(4), pose(5)]).toEqual([pose(6), pose(7)]);
  expect(pose(4)).not.toBe(pose(0));
  // body and head swing the same way, as far as one beat allows
  expect(Math.sign(at(steps[0], "head_pan")!)).toBe(Math.sign(at(steps[0], "base_yaw")!));
  expect(Math.abs(at(steps[0], "base_yaw")!) + Math.abs(at(steps[0], "head_pan")!)).toBeGreaterThanOrEqual(32);
  // the second beat answers the first when the model wrote the same one twice
  expect(compileLines(["sink.s", "sink.s", "rise.l"], PURE_DESK_STRUCTURE, "pulse")[1].joints).not.toEqual(compileLines(["sink.s"], PURE_DESK_STRUCTURE, "pulse")[0].joints);
});

it("the guide lets a requested dance repeat", async () => {
  const dance = JSON.stringify({ idea: "dance", rhythm: "pulse", lines: ["rotate.left.s sink.s", "rotate.right.s sink.s", "track.up.s", "track.down.s", "rise.l"], name: "little dance", currentStatus: "I dance.", reasoning: "I dance.", face: { preset: "smile" }, sound: { cues: [] } });
  const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
  await repo.settings.update({ freeMotion: true, motionLanguage: true });
  const res = await runGeneration({ repo, client: new OllamaGeneration(new FakeClient(['{"moments":["dance"]}', dance])), input: { projectId: "p-test-01", prompt: "춤춰줘" } });
  const e = await repo.expressions.get(res.expressionId);
  expect(e.motion.recipe.steps).toHaveLength(9);
  expect(e.motion.recipe.steps[2].move!.joints).toEqual(e.motion.recipe.steps[0].move!.joints);
  expect(e.guide?.checks.find((c) => c.id === "gr.repeat_max_2")?.status).toBe("pass");
});

describe("flag motionLanguage", () => {
  const plan = { idea: "come close", rhythm: "free", lines: ["track.up.s slow", "approach.l slow hold.l", "rest slow"], name: "warm hug", currentStatus: "I want a hug.", reasoning: "I come close.", face: { preset: "heart" }, sound: { cues: [] } };
  const run = async (on: boolean, replies: string[], prompt = "안아줘") => {
    const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
    await repo.settings.update({ freeMotion: true, motionLanguage: on });
    const fake = new FakeClient(replies);
    const res = await runGeneration({ repo, client: new OllamaGeneration(fake), input: { projectId: "p-test-01", prompt } });
    return { res, fake, e: await repo.expressions.get(res.expressionId) };
  };
  it("on: the model writes words, the body moves", async () => {
    const { res, fake, e } = await run(true, ['{"moments":["hug"]}', JSON.stringify(plan)]);
    expect(fake.calls[1].system).toContain("approach");
    expect(fake.calls[1].user).not.toMatch(/shoulder_pitch/);
    expect(res.source).toBe("ollama");
    expect(res.script).toEqual(plan.lines);
    expect(e.motion.recipe.steps[1].move!.joints.shoulder_pitch).toBeGreaterThan(15);
  });
  it("on: a command with an angle is still written as angles", async () => {
    const { fake } = await run(true, ['{"moments":[]}', "{}", "{}", "{}", "{}"], "왼쪽으로 30도 돌고 하늘 봐");
    expect(fake.calls.every((c) => !c.system?.includes("PURE motion language"))).toBe(true);
  });
  it("on: unusable words fall back to angles", async () => {
    const bad = JSON.stringify({ ...plan, lines: ["moonwalk"] });
    const moves = JSON.stringify({ ...plan, motion: { steps: [{ behavior: "move", joints: [{ joint: "shoulder_pitch", angle: 20 }], seconds: 1, hold: 1 }] } });
    const { res } = await run(true, ['{"moments":["hug"]}', bad, bad, moves]);
    expect(res.source).toBe("ollama");
    expect(res.script).toBeUndefined();
  });
  it("off: the prompt is the one with joints", async () => {
    const { fake } = await run(false, ['{"moments":["hug"]}', "{}", "{}", "{}", "{}"]);
    expect(fake.calls[1].user).toContain("shoulder_pitch");
    expect(fake.calls.some((c) => c.system?.includes("PURE motion language"))).toBe(false);
  });
});
