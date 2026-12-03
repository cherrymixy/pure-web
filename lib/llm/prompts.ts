import { componentOf } from "@/data/components";
import { SIM_BEHAVIORS } from "@/data/sim-behaviors";
import { FACE_AUTO, FACE_AUTO_HINT, FACE_VIDEOS } from "@/data/face-videos";
import { SITUATION_PATTERNS } from "@/data/patterns";
import { AXIS_INFO, AXIS_ORDER } from "@/data/signature";
import { GENERATOR_SOUND_CUES } from "@/data/sound-cues";
import { REFERENCE_SETS, type ReferenceSet } from "@/data/reference-sets";
import type { Signature, Structure } from "../models";
import { MOMENTS, directionOf } from "@/data/moments";
import { BRIEFS, STOPS, TEMPO, WORDS } from "@/data/motion-language";
import { MOVE_HINTS } from "@/data/move-hints";
import { robotForSource } from "../sim/robots";
import { askedAngles } from "../expression/moves";
import { confusableText, guidelineText, patternPrinciple, poseText } from "./guideline";

// Prompt skeleton inherited from _ref app/api/analyze/route.ts:
// the product is fixed; reason situation → state → movement.

const FACE_PART = `- face.preset: the face video on the screen, one of ${Object.entries(FACE_VIDEOS).map(([id, v]) => `${id} (${v.hint})`).join(", ")}, or ${FACE_AUTO} (${FACE_AUTO_HINT}). The face is always one of these videos; never describe eye shapes or numbers.`;
const SOUND_PART = `- sound.cues: 0 to 4 cues, each a recorded robot sound — "preset" one of ${GENERATOR_SOUND_CUES.map((c) => `${c.id} (${c.hint}, ${c.durationS}s)`).join(", ")}; "t" = start time in seconds from the beginning.`;
const RULES_PART = `- Match the situation and the brand signature. Calm moments use few, slow, small steps; lively moments use more energy.
- currentStatus: one short sentence in the robot's first person describing its state right now.
- name: two or three everyday words, the way the owner would name this expression. No identifiers, no underscores, no product or robot names.
- reasoning: exactly one short sentence, told to the owner, describing what the robot does for this moment. Do not restate the request. Do not mention behavior names, speed or amplitude. Do not copy any sentence from these instructions.
- component: the one guideline component this motion means, only if it clearly fits. valence: positive, neutral or negative.
- trigger: when the robot should play this, in a few words. forbidWhen: when it must not.`;

export const GENERATION_SYSTEM = `You are the reasoning engine of PURE, a system that designs how a physical AI robot expresses itself.
Flow: situation → the robot's current state → movement, face and sound.

The robot is fixed: PURE Desk, a desk robot with five joints (base yaw, shoulder, elbow, head pan, head tilt), a small screen face and a speaker. Never change the robot or invent new hardware or abilities.

Build the expression only from these parts:
- motion.steps: 1 to 6 steps played in order. "behavior" must be one of: ${SIM_BEHAVIORS.map((c) => c.id).join(", ")}.
  speed 0.5–1.5 (1 = normal), amplitude 0.3–1.3 (1 = normal), repeat 1–3, optional face video per step.
${FACE_PART}
  Looping behaviors (idle, doze, sleep, sad, sweep, focus) last 5–13 seconds per cycle: give them repeat 1. Keep the whole expression under 15 seconds.
${SOUND_PART}

Rules:
${RULES_PART}
- Answer with JSON only.

${guidelineText()}`;

/** A small first call: what the request means, so the planning call gets only the directions it needs (data/moments.ts). */
export const MOMENTS_SYSTEM = `A person asks a small desk robot to do something. Sort the request by meaning, in any language or wording (slang and typos too):
- plain-move: turning, looking somewhere, leaning, curling up, raising the head, nodding (끄덕), saying no by shaking the head (젓다, 도리도리, 아니라고), greeting, bowing
- other-feeling: curious, shy, surprised, happy, sad, proud, lonely, tired, caring, focused
- situation: something that happens around the robot (someone comes home, a sound, a birthday), weather, or the feeling of watching something through a window
${MOMENTS.map((m) => `- ${m.id}: ${m.means}`).join("\n")}
Answer {"moments": [ids]}: each id the request itself asks for, usually one. When unsure, choose plain-move, other-feeling or situation. A negated one ("don't be angry") is other-feeling.
Examples: 고개 끄덕여 = ["plain-move"]; 궁금한 표정 = ["other-feeling"]; 몸을 웅크려 = ["plain-move"]; nod and say yes = ["plain-move"]; 눈 내리는 창밖을 보는 기분 = ["situation"]; 인사하고 춤춰 = ["plain-move","dance"]; 나한테 화났어? = ["anger"]. Answer with JSON only.`;

/** Flag freeMotion: steps may also be joint moves the model writes itself. */
export function freeMotionSystem(structure: Structure): string {
  const robot = robotForSource(structure.source);
  const joints = structure.joints.map((j) => `  ${j.id}, ${j.min} to ${j.max}: ${MOVE_HINTS[j.id] ?? j.label}`).join("\n");
  const yaw = robot.jointKeys.base_yaw;
  const lean = robot.id === "pure-rover" ? robot.jointKeys.elbow_pitch : robot.jointKeys.base_pitch;
  return `${GENERATION_SYSTEM}

This robot may also make its own movements. A step with "behavior": "move" has no ready-made motion; you write it:
- joints: list of { joint, angle }. Angles are degrees from the rest pose (0 = rest, facing front), not from the previous step. Joints you leave out stay where they are.
- seconds: travel time, 0.2–6 (about 1 second per 70 degrees). hold: pause after arriving, 0–5 seconds. Set speed, amplitude and repeat to 1.
- Joints and their ranges in degrees:
${joints}
- Left is always positive and right is always negative. "Turn" or "spin" the body means ${yaw}; no side given = left (positive).

When to use which:
- The request names an angle, a direction, a body part or a movement no behavior does: use move steps. Up to 10 steps in total.
- The request names something a behavior does (bow or greet = greet, nod = nod, shake the head = shake, sleep = sleep): use that behavior, also after a move. It plays facing the way the robot was turned.
- The request is only a feeling or a moment: compose it. Write 2 to 4 moves of your own that show this exact moment, and add one behavior if it says part of it better. Plan it as one thought: notice → main pose → hold → let go. Combine two or three joints per pose, vary the timing (slow for heavy, quick for light), and hold the main pose 0.5–1.5 seconds.
- Poses to start from and blend (degrees):
${poseText(structure)}
- The system adds anticipation, gaze leading the body, arcs, follow-through and breathing. Write only the main poses.
- Follow the order of the request and do every part of it. Requests may be Korean: "돌아" = turn, "왼쪽" = left, "오른쪽" = right, "인사" = greet, "고개" = head, "숙여" = lean forward, "들어" = raise, "도" = degrees, "바퀴" = 360 degrees.
- Write the exact angle that was asked, even when it is over the range; the system limits it and tells the owner. One turn is one step: never split it into two directions to reach a bigger angle.
- Write name, currentStatus and reasoning in English, also when the request is Korean.
- The robot returns to the front by itself at the end. Do not add a step for that.

Example, "lean forward and come back up" (앞으로 숙였다가 일어나): steps = [{"behavior":"move","joints":[{"joint":"${lean}","angle":25}],"seconds":1.2,"hold":0.4,"speed":1,"amplitude":1,"repeat":1},{"behavior":"move","joints":[{"joint":"${lean}","angle":0}],"seconds":1.2,"hold":0,"speed":1,"amplitude":1,"repeat":1}]
Example, "turn left 40 degrees": steps = [{"behavior":"move","joints":[{"joint":"${yaw}","angle":40}],"seconds":0.8,"hold":0.2,"speed":1,"amplitude":1,"repeat":1}]
Example, "turn right 90 degrees, then say yes": steps = [{"behavior":"move","joints":[{"joint":"${yaw}","angle":-90}],"seconds":1.5,"hold":0.2,"speed":1,"amplitude":1,"repeat":1},{"behavior":"nod","speed":1,"amplitude":1,"repeat":1}]`;
}

/** Flag motionLanguage: the model writes guideline words; lib/expression/language.ts turns them into this robot's joints. */
export function languageSystem(): string {
  return `You are the choreographer of PURE, a system that designs how a physical AI robot expresses itself with its body, a small screen face and a speaker.
You do not control joints. You write motion in the PURE motion language; the robot translates it to its own body.

Answer with: idea, rhythm, lines, name, currentStatus, reasoning, face, sound, component, valence, trigger, forbidWhen.
- idea: one short sentence: what the robot notices, what it wants, what it does.
- rhythm: "pulse" only for dancing to a beat, otherwise "free".
- lines: 2 to 6 strings. Each line is one whole pose: 1 to 3 words, one tempo, one stop (optional). What a line does not say goes back to rest, so repeat a word to keep it.
  Words, each with a size .s .m or .l:
${Object.entries(WORDS).map(([w, means]) => `    ${w}: ${means}`).join("\n")}
  Tempo: ${Object.keys(TEMPO).join(", ")}. Stop after arriving: ${Object.entries(STOPS).map(([k, v]) => `${k} (${v}s)`).join(", ")}.
  Only these words exist. A line can also be "rest" (straight and still), or one agreed signal alone: nod (yes), shake (no), greet (bow hello), doze (falling asleep). When the request names one of these (say no, pretend to sleep), write that signal as its own line.
  Example of a line: "approach.s tilt.left.m slow hold.s".
- Compose one thought: notice → main pose → stillness → let go. One line is the main pose: size .l, the longest stop, and two or three words that agree (posture and gaze, like "sink.l track.down.m tilt.left.s"). Contrast it with the lines before it in size and tempo. A feeling that is heavy is slow, a light one quick.
- The system adds anticipation, gaze leading the body, arcs, follow-through and breathing, and returns to the front at the end.
${FACE_PART}
${SOUND_PART}

Rules:
${RULES_PART}
- Write name, currentStatus and reasoning in English, also when the request is Korean.
- Answer with JSON only.

${guidelineText()}`;
}

/** STEP 12 Tier 2 (flag directClip): the vision model writes joint keyframes from the reference frames. */
export function directClipSystem(structure: Structure): string {
  const joints = structure.joints.map((j) => `${j.id} ${j.min}…${j.max}°`).join(", ");
  return `${GENERATION_SYSTEM}

You also see reference frames (one image or frames of a short video, in time order). Besides the recipe above, write "clip": keyframes that make the robot move the way the subject moves.
- clip.duration: 1–8 seconds.
- clip.tracks: one entry per joint you move, "joint" one of: ${joints}. Angles in degrees inside those ranges, 0 = rest pose.
- Each track: 2–12 keys {t, value}, t in seconds from 0 to duration, increasing. Move no joint faster than 120 degrees per second.
- Keep the recipe too: it is the fallback if the keyframes are unusable.`;
}

export const DESCRIBE_SYSTEM = `You look at reference images for a robot motion designer. If several images are given they are frames of one short video in time order.
Describe in 2–3 plain sentences: who or what is in the scene, the mood, and how the subject moves across the frames (speed, rhythm, direction, pauses). No lists, no guesses about hidden things. Answer with JSON only.`;

export const EXTRACTION_SYSTEM = `You read a brand guide and pick the brand's tone of voice for a robot's movement.
Choose 3 to 5 tone keywords, only from the allowed list, that the text supports best. For each keyword give the page number where the evidence is and a short quote (max 12 words) copied from that page. Answer with JSON only.`;

function signatureText(sig: Signature): string {
  const lines = AXIS_ORDER.map((axis) => {
    const v = sig.axes[axis];
    const info = AXIS_INFO[axis];
    const word = v < 35 ? info.low.toLowerCase() : v > 65 ? info.high.toLowerCase() : "balanced";
    return `${info.label} ${v}/100 (${word})`;
  });
  return `${sig.name} v0.${sig.version}${sig.tone.length ? `, tone: ${sig.tone.join(", ")}` : ""}. ${lines.join("; ")}.`;
}

export interface GenerationPromptInput {
  prompt: string;
  currentStatus?: string;
  components?: string[];
  pattern?: string;
  structure?: Structure;
  signature?: Signature;
  referenceSummary?: string;
  /** Editor "@motion" edit: the chosen version in one line (lib/expression/refine.ts baseText) */
  base?: string;
  /** Flag freeMotion: the request is a command to carry out, repeated last with its angles */
  freeMotion?: boolean;
  /** Flag motionLanguage: written in guideline words, so no joints and no angles in the prompt */
  language?: boolean;
  /** Meanings found in the request (data/moments.ts ids) */
  moments?: string[];
  /** Flag motionLoop: how this candidate should differ, and what to fix in a rewrite */
  take?: string;
  previous?: string;
  problems?: string[];
}

export function generationUser(input: GenerationPromptInput): string {
  const parts = input.base
    ? [
        `Change this existing motion: ${input.base}`,
        `Change request: ${input.prompt}`,
        "Change only what the request asks (size, speed, count, face or sound). Keep the other steps, the face, the sound and the name.",
      ]
    : [`Moment: ${input.prompt}`];
  if (input.currentStatus) parts.push(`Current status given by the designer: ${input.currentStatus}`);
  if (input.components?.length) parts.push(`Preferred components: ${input.components.map(componentText).join(", ")}`);
  const pattern = SITUATION_PATTERNS.find((p) => p.id === input.pattern);
  if (pattern) parts.push(`Situation: ${pattern.label} — ${pattern.hint} Principle: ${patternPrinciple(pattern.id) ?? ""}`);
  const pairs = confusableText(input.components ?? []);
  if (pairs.length) parts.push(`Easily confused, keep them apart: ${pairs.join("; ")}`);
  if (input.referenceSummary) parts.push(`Reference (what the designer showed): ${input.referenceSummary}`);
  if (input.signature) parts.push(`Brand signature: ${signatureText(input.signature)}`);
  if (input.language) {
    for (const id of input.problems ? [] : input.moments ?? []) if (BRIEFS[id]) parts.push(`This is ${BRIEFS[id]}.`);
    parts.push(`Do every part of the request, in order: "${input.prompt}"`);
    if (input.take) parts.push(`Direction for this version: ${input.take}`);
    if (input.problems?.length) parts.push(`Your previous version: ${input.previous}\nIt was played and has these problems: ${input.problems.join("; ")}. Write it again, fix them and keep the rest.`);
    return parts.join("\n");
  }
  // With moves the library would pull a literal command ("turn right 90") back to ready-made behaviors.
  const library = input.freeMotion ? "" : referenceLibraryText(REFERENCE_SETS);
  if (library) parts.push(`Reference library (what each behavior is modeled on; pick behaviors whose references fit this moment):\n${library}`);
  if (input.structure) {
    parts.push(`Joint ranges (degrees): ${input.structure.joints.map((j) => `${j.id} ${j.min}…${j.max}`).join(", ")}`);
  }
  if (input.freeMotion) {
    const angles = askedAngles(input.prompt);
    parts.push(`Carry out this request literally, part by part, in order: "${input.prompt}"`);
    if (angles.length) parts.push(`Angles in the request: ${angles.join(", ")} degrees. Use exactly these numbers in move steps (positive = left, negative = right), not smaller ones.`);
    const times = [...input.prompt.matchAll(/(\d+(?:\.\d+)?)\s*(?:초|s\b|sec)/gi)].map((m) => m[1]);
    // A rewrite keeps its own version; a new random direction would be a different motion.
    const directions = input.problems ? [] : MOMENTS.filter((m) => input.moments?.includes(m.id)).map(directionOf);
    if (directions.length) parts.push(`How this robot plays it, as move steps (degrees; adapt it to the rest of the request, numbers in the request win):\n${directions.join("\n")}`);
    if (input.take) parts.push(`Direction for this version: ${input.take}`);
    if (input.problems?.length) parts.push(`Your previous version: ${input.previous}\nIt was played and has these problems: ${input.problems.join("; ")}. Write it again, fix them and keep the rest.`);
    if (times.length) parts.push(`Seconds in the request: ${times.join(", ")}. For a pause (멈춰, 유지, 있어, hold, wait) write it as "hold" of the move before it; for a movement write it as "seconds".`);
  }
  return parts.join("\n");
}

/** One short line per behavior: "doze — face: Cat slow blink; motion: …; sound: …" (titles only, ~15 lines). */
export function referenceLibraryText(sets: ReferenceSet[]): string {
  return sets
    .map((set) => `${set.behavior} — ${set.items.map((it) => `${it.channel}: ${it.title}`).join("; ")}`)
    .join("\n");
}

/** "Joy (play as: happy)" — chips are guideline behaviors; steps use simulator behaviors. */
export function componentText(id: string): string {
  const c = componentOf(id);
  return c ? `${c.label} (play as: ${c.sim.behavior})` : id;
}
