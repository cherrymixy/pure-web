import { GUIDELINE } from "@/data/guideline";
import { componentOf, type ComponentId } from "@/data/components";
import { BEHAVIORS } from "../sim/behaviors";
import { retargetMotion, robotForSource } from "../sim/robots";
import type { Structure } from "../models";

// The guideline pages as prompt text: the model plans from the same source people read (server only).

const entry = (section: string, slug: string) => GUIDELINE.find((s) => s.id === section)?.entries.find((e) => e.slug === slug);

/** Rows of an entry's table (by title) */
export function tableRows(section: string, slug: string, title: string): string[][] {
  for (const b of entry(section, slug)?.body ?? []) if (b.kind === "table" && b.title === title) return b.rows;
  return [];
}

const TOKENS = ["tilt", "rotate", "pause", "hold", "pulse"];

/** §3-2 guardrails, §6 sizes, §7 components */
export function guidelineText(): string {
  const rules = tableRows("principles", "guardrails", "MUST guardrails").map(([id, rule]) => `- ${id}: ${rule}`);
  const tokens = TOKENS.map((t) => `- ${t}: ${tableRows("primitive-tokens", t, "Sizes").map(([size, value, use]) => `${size} ${value} (${use})`).join(", ")}`);
  const components = (GUIDELINE.find((s) => s.id === "behavior")?.entries ?? []).flatMap((e) => {
    const c = componentOf(e.slug.replace(/-/g, "_"));
    return c ? [`- ${c.id} (play as: ${c.sim.behavior}): ${e.summary}`] : [];
  });
  return `PURE guideline. Plan from it.
MUST rules (the system checks and corrects them):
${rules.join("\n")}
Sizes to use when the request gives no number:
${tokens.join("\n")}
Components (what a motion can mean):
${components.join("\n")}`;
}

/** The situation's principle from its guideline page */
export const patternPrinciple = (id: string): string | undefined => tableRows("situation", id, "Spec").find(([k]) => k === "principle")?.[1];

/** Confusable pairs of the chosen components: "Nod ↔ Bow: …" */
export function confusableText(ids: string[]): string[] {
  const labels = ids.map((id) => componentOf(id as ComponentId)?.label).filter(Boolean) as string[];
  return tableRows("behavior", "component-spec", "Confusable pairs").filter(([pair]) => labels.some((l) => pair.includes(l))).map(([pair, by]) => `${pair}: ${by}`);
}

/** Key poses of the tuned library, in this robot's own joints: a vocabulary for the model's moves. */
const POSES: [string, string, number][] = [
  ["attentive, lifted", "alert", 1],
  ["bowed", "greet", 1],
  ["curious lean", "curious", 1],
  ["low, strength gone", "sad", 1],
  ["curled in, resting", "sleep", 0],
  ["stretched up tall", "wake", 2],
];
export function poseText(structure: Structure): string {
  const robot = robotForSource(structure.source);
  const ids = new Set(structure.joints.map((j) => j.id));
  return POSES.map(([label, behavior, i]) => {
    const pose = retargetMotion(robot, BEHAVIORS.find((b) => b.name === behavior)!).keyframes[i].pose;
    const joints = Object.entries(pose).flatMap(([ch, v]) => {
      const id = robot.jointKeys[ch as keyof typeof robot.jointKeys];
      return ids.has(id) && Math.abs(v) >= 1 ? [`${id} ${Math.round(v)}`] : [];
    });
    return `- ${label}: ${joints.join(", ")}`;
  }).join("\n");
}
