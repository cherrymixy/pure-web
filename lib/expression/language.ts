import { BODIES, PULSE, SIGNALS, SIZES, STOPS, TEMPO, WORDS, type Word } from "@/data/motion-language";
import type { Structure } from "../models";
import { robotForSource } from "../sim/robots";
import { MOVE, MOVE_LIMITS, type DraftStep } from "./moves";
import { rangeOf } from "./sample";

// Flag motionLanguage: lines of guideline words → steps for one robot's body. The guide, the motion grammar and the
// limits then work on them as on any other plan. Words outside the dictionary are dropped (rule 11).

export interface Beat {
  signal?: (typeof SIGNALS)[number];
  words: { word: Word; size: 0 | 1 | 2 }[];
  seconds: number;
  hold: number;
}

const isWord = (w: string): w is Word => Object.hasOwn(WORDS, w);

/** "approach.m tilt.left.s slow hold.m" → one pose; null when nothing in it is in the dictionary. */
export function readLine(line: string): Beat | null {
  const beat: Beat = { words: [], seconds: TEMPO.even, hold: 0 };
  let rest = false;
  for (const token of line.toLowerCase().split(/[\s,|+]+/)) {
    if (Object.hasOwn(TEMPO, token)) beat.seconds = TEMPO[token as keyof typeof TEMPO];
    else if (Object.hasOwn(STOPS, token)) beat.hold = STOPS[token as keyof typeof STOPS];
    else if ((SIGNALS as readonly string[]).includes(token.replace(/\.[sml]$/, ""))) beat.signal = token.replace(/\.[sml]$/, "") as Beat["signal"];
    else if (/^rest\b|\.(center|front)\b/.test(token)) rest = true;
    else {
      const sized = token.match(/^(.+)\.(s|m|l)$/);
      const word = sized ? sized[1] : token;
      if (isWord(word) && !beat.words.some((w) => w.word === word)) beat.words.push({ word, size: sized ? (SIZES.indexOf(sized[2] as "s") as 0 | 1 | 2) : 1 });
    }
  }
  return beat.signal || beat.words.length || rest ? beat : null;
}

const SWAP: Partial<Record<string, string>> = { left: "right", right: "left" };
const mirror = (b: Beat): Beat => ({ ...b, words: b.words.map((w) => ({ ...w, word: w.word.replace(/left|right/, (s) => SWAP[s]!) as Word })) });
const ANSWER: Partial<Record<Word, Word>> = { approach: "retreat", retreat: "approach", rise: "sink", sink: "rise" };
const answer = (b: Beat): Beat => ({ ...b, words: b.words.map((w) => ({ ...w, word: ANSWER[w.word] ?? w.word })) });
const key = (b: Beat) => b.words.map((w) => `${w.word}.${w.size}`).sort().join();
/** Which way a beat leans: 1 left, −1 right, 0 neither */
const side = (b: Beat): number => {
  const w = b.words.find((x) => /left|right/.test(x.word));
  return !w ? 0 : w.word.endsWith("left") ? 1 : -1;
};

/** A 2-beat move: the second beat answers the first; the model's two equal beats would be a held pose, not a move. */
const move = (one: Beat, two = one): Beat[] => [one, key(two) !== key(one) ? two : side(one) ? mirror(one) : answer(one)];

/** Dancing is repetition: move A twice, move B twice on an even beat (8 counts), then the last pose. */
function develop(beats: Beat[]): Beat[] {
  const a = move(beats[0], beats[1]);
  const b = beats.length >= 4 ? move(beats[2], beats[3]) : a;
  const last = beats[4] ?? { ...beats[0], words: [{ word: "rise" as Word, size: 1 as const }] };
  return [...a, ...a, ...b, ...b, last];
}

/** Lines → steps in this robot's joints. Every line is a whole pose: joints its words don't use go back to rest. */
export function compileLines(lines: string[], structure: Structure, rhythm: "free" | "pulse" = "free"): DraftStep[] {
  const body = BODIES[robotForSource(structure.source).id === "pure-rover" ? "pure-rover" : "pure-desk"];
  const have = new Set(structure.joints.map((j) => j.id));
  const turn = Object.keys(body["rotate.left"])[0];
  /** Joints that carry left and right: on a beat they swing at most half a beat's travel each way, so every beat crosses over. */
  const gaze = Object.keys(body["track.left"])[0];
  const sides = new Set(["rotate.left", "track.left", "tilt.left"].flatMap((w) => Object.keys(body[w as Word])));
  const beats: Beat[] = [];
  for (const line of lines) {
    const beat = readLine(line);
    const last = beats[beats.length - 1];
    if (beat) beats.push(beat);
    // Only a stop (or a stop and words that don't exist): the pose before it stays longer.
    else if (last) last.hold = Math.max(last.hold, ...Object.entries(STOPS).map(([k, v]) => (line.includes(k) ? v : 0)));
  }
  const pulse = rhythm === "pulse" && beats.filter((b) => !b.signal).length >= 2;
  // A signal before or after the dance keeps its place.
  const first = beats.findIndex((b) => !b.signal);
  const plan = pulse ? [...beats.slice(0, first), ...develop(beats.filter((b) => !b.signal)), ...beats.slice(first).filter((b) => b.signal)] : beats;

  // Too long: the dance gives up beats before its last pose, the signals around it stay.
  while (plan.length > MOVE_LIMITS.steps) {
    const cut = plan.findLastIndex((b, i) => !b.signal && plan.slice(i + 1).some((x) => !x.signal));
    plan.splice(cut < 0 ? MOVE_LIMITS.steps : cut, cut < 0 ? Infinity : 1);
  }
  let pose: Record<string, number> = {};
  let n = 0;
  const moves = plan.filter((b) => !b.signal).length;
  const seen = new Map<Beat, DraftStep>();
  return plan.map((b): DraftStep => {
    if (b.signal) return { behavior: b.signal, speed: 1, amplitude: 1, repeat: 1 };
    // A repeated beat is the same pose exactly (fitMoves still keeps it under the speed limit).
    const again = seen.get(b);
    if (again) {
      n++;
      pose = Object.fromEntries(again.joints!.map((j) => [j.joint, j.angle]));
      return again;
    }
    const next: Record<string, number> = {};
    // A dance is seen from across the room: no small words in it.
    // A dance is seen from across the room: its left and right are never small, its up and down never large.
    const sized = (word: Word, size: number) => (!pulse ? size : /left|right/.test(word) ? Math.max(size, 1) : 0);
    for (const { word, size } of b.words)
      for (const [id, v] of Object.entries(body[word])) {
        if (!have.has(id)) continue;
        const a = v[sized(word, size)];
        // Two words on one joint the same way: the larger one, not the sum (rise.l + track.up.l was a full stretch).
        const was = next[id] ?? 0;
        next[id] = was * a > 0 ? (Math.abs(a) > Math.abs(was) ? a : was) : was + a;
      }
    const end = ++n === moves;
    // On a beat the whole body swings at least this much, toward the beat's side or else in turn.
    if (pulse && !end && have.has(turn) && Math.abs(next[turn] ?? 0) < PULSE.sway) next[turn] = (side(b) || (n % 2 ? 1 : -1)) * PULSE.sway;
    // The head swings with the body: each joint stays under its speed limit, the whole looks twice as wide.
    if (pulse && !end && gaze !== turn && have.has(gaze) && Math.sign(next[gaze] ?? 0) !== Math.sign(next[turn] ?? 0)) next[gaze] = Math.sign(next[turn] ?? 0) * PULSE.maxDelta / 2;
    for (const id of Object.keys(pose)) next[id] ??= 0;
    for (const id of Object.keys(next)) {
      const [lo, hi] = rangeOf(structure, id);
      next[id] = Math.min(Math.max(next[id], lo * 0.7), hi * 0.7);
      if (pulse && sides.has(id)) next[id] = Math.min(Math.max(next[id], -PULSE.maxDelta / 2), PULSE.maxDelta / 2);
      if (pulse) next[id] = Math.min(Math.max(next[id], (pose[id] ?? 0) - PULSE.maxDelta), (pose[id] ?? 0) + PULSE.maxDelta);
      next[id] = Math.round(next[id] * 10) / 10;
    }
    pose = next;
    const step: DraftStep = { behavior: MOVE, speed: 1, amplitude: 1, repeat: 1, joints: Object.entries(next).map(([joint, angle]) => ({ joint, angle })), seconds: pulse ? PULSE.seconds : b.seconds, hold: pulse ? (end ? Math.max(b.hold, 0.6) : 0) : b.hold };
    seen.set(b, step);
    return step;
  });
}
