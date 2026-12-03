import { expect, it } from "vitest";
import { EVAL_CASES } from "@/data/eval-commands";
import { PURE_DEFAULT_SIGNATURE } from "@/data/signature";
import type { Expression } from "../models";
import { score } from "./score";

const props = { amplitude: 70, duration: 50, smoothness: 50, speed: 50, frequency: 50 }; // amplitude ×1
const e = (steps: (string | [Record<string, number>, number?])[], preset = "auto") =>
  ({ motion: { mode: "clip", props, recipe: { steps: steps.map((s) => (typeof s === "string" ? { behavior: s, speed: 1, amplitude: 1, repeat: 1 } : { behavior: "move", speed: 1, amplitude: 1, repeat: 1, move: { joints: s[0], seconds: 1, hold: s[1] ?? 0 } })) } }, face: { preset }, signatureSnapshot: PURE_DEFAULT_SIGNATURE }) as unknown as Expression;

it("scores commands in order, with sides, pauses and extra moves", () => {
  const c = { expect: "turn 5..170; turn -170..-5; play nod; only" };
  expect(score(c, e([[{ base_yaw: 30 }], [{ base_yaw: -30 }], "nod"]))).toEqual([]);
  expect(score(c, e([[{ base_yaw: -30 }], [{ base_yaw: 30 }], "nod"]))).not.toEqual([]);
  expect(score({ expect: "yaw 170|-170; play greet; only" }, e([[{ base_yaw: 170 }], [{ base_yaw: 92 }], "greet"]))).toHaveLength(1);
  expect(score({ expect: "pan 30; hold 2" }, e([[{ head_pan: 30 }, 0.8]]))).toEqual(["hold 2, got 0.8"]);
  expect(score({ expect: "own; face sad" }, e(["sad"]))).toEqual(["no move of its own"]);
  expect(score({ expect: "pan -20; only" }, e([[{ base_yaw: -60, head_pan: -20 }]]))).not.toEqual([]);
  expect(score({ expect: "yaw 90; only" }, e([[{ base_yaw: 90 }], "look_around"]))).not.toEqual([]);
  expect(score({ expect: "lean" }, e([[{ elbow_pitch: -30 }], [{ elbow_pitch: 0 }]]))).toEqual(["lean"]);
  expect(score({ expect: "own" }, e([[{ base_yaw: 0 }]]))).not.toEqual([]);
  expect(score({ expect: "yaw 60; hold 3" }, e([[{ base_yaw: 60 }], [{ base_yaw: 60 }, 2]]))).toEqual([]);
  expect(score({ expect: "yaw -60; only" }, e([[{ base_yaw: -60 }], [{ base_yaw: -60, head_pan: -15 }]]))).toEqual([]);
  expect(score({ expect: "yaw -60; only" }, e([[{ head_pan: -15 }], [{ base_yaw: -60 }]]))).toEqual([]);
  expect(EVAL_CASES.length).toBeGreaterThanOrEqual(55);
});

it("scores dances, sizes, leaning closer and what must not show", () => {
  const beat = (yaw: number): [Record<string, number>, number?] => [{ base_yaw: yaw }];
  expect(score({ expect: "dance" }, e([beat(18), beat(-18), beat(18), beat(-18), beat(30)]))).toEqual([]);
  expect(score({ expect: "dance" }, e([beat(18), beat(-18)]))).toEqual(["dance"]);
  expect(score({ expect: "dance" }, e([beat(18), [{ base_yaw: -18 }, 0.5], beat(18), beat(-18), beat(30)]))).toEqual(["dance"]);
  expect(score({ expect: "not face sad|smile" }, e(["sad"]))).toHaveLength(1);
  expect(score({ expect: "not face sad|smile; not play shake" }, e(["alert"]))).toEqual([]);
  expect(score({ expect: "closer" }, e([[{ shoulder_pitch: -20 }], [{ shoulder_pitch: 12 }]]))).toEqual(["closer"]);
  expect(score({ expect: "closer; bigger shoulder 24" }, e([[{ shoulder_pitch: 26 }]]))).toEqual([]);
  expect(score({ expect: "says can't" }, e(["nod"]), "I spring up.")).toHaveLength(1);
});
