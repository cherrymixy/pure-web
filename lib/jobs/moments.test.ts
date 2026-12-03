import { Memory } from "lowdb";
import { expect, it } from "vitest";
import { seedDb } from "@/data/seed";
import { FakeClient } from "../llm/fake";
import { OllamaGeneration } from "../llm/generation";
import type { Db } from "../models";
import { LowRepo } from "../repo-lowdb";
import { runGeneration } from "./generate";

const step = { behavior: "move", joints: [{ joint: "shoulder_pitch", angle: 26 }], seconds: 1, hold: 1, speed: 1, amplitude: 1, repeat: 1, face: "sad" };
const plan = { name: "hug", currentStatus: "I want a hug.", reasoning: "I lean in.", motion: { steps: [step] }, face: { preset: "sad" }, sound: { cues: [0, 1, 2, 3, 4, 5].map((t) => ({ preset: "excited", t })) } };

async function run(prompt: string, first: string, answer: object = plan) {
  const repo = new LowRepo(new Memory<Db>(), { seed: seedDb });
  await repo.settings.update({ freeMotion: true });
  const fake = new FakeClient([first, JSON.stringify(answer)]);
  const res = await runGeneration({ repo, client: new OllamaGeneration(fake), input: { projectId: "p-test-01", prompt } });
  return { res, fake, e: await repo.expressions.get(res.expressionId) };
}

it("a known meaning gives the plan its direction, its face and what the robot can't do", async () => {
  const { res, fake, e } = await run("꼭 껴안아줄래?", '{"moments":["hug","nonsense"]}');
  expect(fake.calls).toHaveLength(2); // six cues are cut, not sent back
  expect(fake.calls[1].user).toContain("TOWARD them");
  expect(e.face.preset).toBe("heart");
  expect(JSON.stringify(e.face.keys ?? [])).not.toContain("sad");
  expect(res.reasoning).toContain("no arms");
});

it("a plan without speed, face or sound is completed, not sent back", async () => {
  const { fake, res } = await run("비 오는 창밖", '{"moments":[]}', { ...plan, motion: { steps: [{ behavior: "move", joints: step.joints }] }, face: undefined, sound: undefined });
  expect(fake.calls).toHaveLength(2);
  expect(res.source).toBe("ollama");
});

it("a dance is never silent or blank", async () => {
  const { e } = await run("춤춰줘", '{"moments":["dance"]}', { ...plan, motion: { steps: [{ ...step, face: undefined }] }, face: undefined, sound: undefined });
  expect(e.face.preset).toBe("smile");
  expect(e.sound.cues.map((c) => c.sound)).toEqual(["excited"]);
});

it("no meaning, or an unusable first answer, leaves the plan as it is", async () => {
  const none = await run("비 오는 창밖", '{"moments":[]}');
  expect(none.fake.calls[1].user).not.toContain("How this robot plays it");
  expect(none.e.face.preset).toBe("sad");
  expect(none.res.reasoning).not.toContain("no arms");
});

it("keeps a planned change of faces, the demo's own face and a warm face for a lonely request", async () => {
  const faces = { ...plan, motion: { steps: [{ ...step, face: "smile" }, { ...step, joints: [{ joint: "head_pan", angle: 20 }], face: "surprise" }] } };
  expect(JSON.stringify((await run("활짝 웃다가 화내줘", '{"moments":["anger"]}', faces)).e.face)).toContain("smile");
  expect((await run("나 너무 외로워 안아줘", '{"moments":["hug"]}', { ...plan, valence: "negative", component: "sad" })).e.face.preset).toBe("heart");
  const demo = await run("화내봐", '{"moments":["anger"]}', {});
  expect(demo.res.source).toBe("demo");
  expect(demo.e.face.preset).not.toBe("surprise");
});
