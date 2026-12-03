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
/** Which way a beat leans: 1 left, −1 right, 0 neither */
const side = (b: Beat): number => {
  const w = b.words.find((x) => /left|right/.test(x.word));
  return !w ? 0 : w.word.endsWith("left") ? 1 : -1;
};

const LEVELS: Word[] = ["rise", "approach", "sink", "retreat"];
/** No two beats of a phrase alike: one the model repeated gets a new height or distance. */
const vary = (phrase: Beat[]): Beat[] => {
  const key = (b: Beat) => b.words.map((w) => w.word).sort().join();
  return phrase.reduce<Beat[]>((out, b) => {
    if (!out.some((o) => key(o) === key(b))) return [...out, b];
    const level = LEVELS.find((l) => !b.words.some((w) => w.word === l) && !out.some((o) => o.words.some((w) => w.word === l))) ?? LEVELS[out.length % LEVELS.length];
    return [...out, { ...b, words: [...b.words.filter((w) => !LEVELS.includes(w.word)), { word: level, size: 1 }] }];
  }, []);
};

/** One phrase of beats → phrase, answer, last pose, so the model only has to invent the phrase. */
function develop(beats: Beat[]): Beat[] {
  const phrase = vary(beats.slice(0, PULSE.phrase));
  const last = beats[PULSE.phrase] ?? { ...phrase[0], words: [{ word: "rise" as Word, size: 1 as const }] };
  // The mirrored phrase would start on the side the first one ended on: then keep the sides and swap high and low.
  const turned = side(phrase[phrase.length - 1]) === -side(phrase[0]) && side(phrase[0]) ? phrase.map(answer) : phrase.map(mirror);
  return [...phrase, ...turned, last];
}

/** Lines → steps in this robot's joints. Every line is a whole pose: joints its words don't use go back to rest. */
export function compileLines(lines: string[], structure: Structure, rhythm: "free" | "pulse" = "free"): DraftStep[] {
  const body = BODIES[robotForSource(structure.source).id === "pure-rover" ? "pure-rover" : "pure-desk"];
  const have = new Set(structure.joints.map((j) => j.id));
  const turn = Object.keys(body["rotate.left"])[0];
  /** Joints that carry left and right: on a beat they swing at most half a beat's travel each way, so every beat crosses over. */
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
  return plan.map((b): DraftStep => {
    if (b.signal) return { behavior: b.signal, speed: 1, amplitude: 1, repeat: 1 };
    const next: Record<string, number> = {};
    for (const { word, size } of b.words) for (const [id, v] of Object.entries(body[word])) if (have.has(id)) next[id] = (next[id] ?? 0) + v[size];
    const end = ++n === moves;
    // The body keeps the beat also when the line only says high or low.
    if (pulse && !side(b) && !end && have.has(turn)) next[turn] = n % 2 ? PULSE.sway : -PULSE.sway;
    for (const id of Object.keys(pose)) next[id] ??= 0;
    for (const id of Object.keys(next)) {
      const [lo, hi] = rangeOf(structure, id);
      next[id] = Math.min(Math.max(next[id], lo * 0.7), hi * 0.7);
      if (pulse && sides.has(id)) next[id] = Math.min(Math.max(next[id], -PULSE.maxDelta / 2), PULSE.maxDelta / 2);
      if (pulse) next[id] = Math.min(Math.max(next[id], (pose[id] ?? 0) - PULSE.maxDelta), (pose[id] ?? 0) + PULSE.maxDelta);
      next[id] = Math.round(next[id] * 10) / 10;
    }
    pose = next;
    return { behavior: MOVE, speed: 1, amplitude: 1, repeat: 1, joints: Object.entries(next).map(([joint, angle]) => ({ joint, angle })), seconds: pulse ? PULSE.seconds : b.seconds, hold: pulse ? (end ? Math.max(b.hold, 0.6) : 0) : b.hold };
  });
}
