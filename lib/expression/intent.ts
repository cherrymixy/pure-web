import { ROLES } from "@/data/generation-guide";
import { MOVE, askedAngles, type DraftStep } from "./moves";

// What a request literally commands, read by code: sides, number of turns, agreed signals, in order.

export interface Intent {
  /** A command to carry out; otherwise a feeling or a moment to express */
  command: boolean;
  /** Sides in the order they are named: 1 left, −1 right */
  sides: (1 | -1)[];
  /** Left / right moves the request names; null unless the code read the whole request */
  turns: number | null;
  /** Sides and signals in order */
  order: (1 | -1 | "greet" | "nod" | "shake")[];
}

// The code touches the model's turns only when it can read the WHOLE request: any word outside this small grammar
// (dance, 반대쪽, "he waved and left") means something it doesn't understand, and the plan stands.
const SIGNALS = /(인사(?=해|하|$)|\bbow\b|\bgreet\b)|(끄덕\S*|\bnod\b(?! off)|\bsay yes\b)|(고개를?\s*(?:저어|젓)\S*|도리도리|\bshake (?:your|the) head\b|\bsay no\b)/gi;
const SIDE = /(왼쪽|\bleft\b)|(오른쪽|\bright\b)/gi;
const TURN = /(?:돌아|돌려|돌고|돌리고|돌았다가|돌렸다가|돌다가)(?:\s?(?:봐|보고|봤다가))?|봐|보고|봤다가|보다가|\b(?:turn|look|rotate|spin)\b/gi;
const ANGLE = /\d+(?:\.\d+)?\s*(?:도(?:만|쯤|정도)?(?![가-힣])|°|deg(?:rees?)?\b)|(?:반|한)\s*바퀴|\b(?:half a|a half|a full) (?:turn|spin)\b/gi;
const PAUSE = /\d+(?:\.\d+)?\s*초\s*(?:간|동안|정도|만)?\s*(?:멈춰|멈추고|멈췄다가|정지|유지|대기|기다려|기다렸다가)(?:\s?(?:해|하고|했다가))?|\b(?:hold|pause|wait|stop)(?: for)? \d+(?:\.\d+)? ?(?:s|sec|seconds?)\b/gi;
const FILLER = /(?<![가-힣])(?:고개|머리|몸|몸통)(?:를|을|만)?(?![가-힣])|(?<![가-힣])(?:으로|을|를|도)(?![가-힣])|(?<![가-힣])(?:살짝|조금|크게|천천히|빨리|그리고|나서|해|하고|해줘|줘|주세요|해주세요|요)(?![가-힣])|\b(?:your|the|body|head|to|and|then|slightly|slowly|please)\b|[\s.,!~]/gi;
/** Looser: the request is a command to carry out, even if the code can't read all of it */
const COMMAND = /(?:왼쪽|오른쪽)(?:으로|을)?\s*(?:돌|봐|봤|보고(?! 싶))|\b(?:turn|look|rotate)(?: (?:your|the|body|head|to))* (?:left|right)\b(?! at| behind| up| down| here| now)|앞으로\s*숙|고개를?\s*(?:들어|숙여|숙이)|\blean (?:forward|back)/i;

export function readIntent(request: string): Intent {
  let rest = request.replace(/^\s*(?:all )?right\s*(?:[,.!]|(?=turn|look|rotate|spin))/i, " ? "); // "Right, turn left": not a side
  const take = (re: RegExp) => {
    const found = rest.match(re)?.length ?? 0;
    rest = rest.replace(re, " ");
    return found;
  };
  take(PAUSE);
  const angles = take(ANGLE);
  take(SIGNALS);
  const verbs = take(TURN) + (request.match(/\b(?:then|and)(?: to (?:the|your))? (?:left|right)\b/gi)?.length ?? 0);
  const named = take(SIDE);
  take(FILLER);
  const literal = !rest.trim() && verbs + angles > 0;

  const found: { at: number; what: Intent["order"][number] }[] = [];
  for (const m of request.matchAll(SIGNALS)) found.push({ at: m.index, what: m[1] ? "greet" : m[2] ? "nod" : "shake" });
  if (literal) for (const m of request.matchAll(SIDE)) found.push({ at: m.index, what: m[1] ? 1 : -1 });
  const order = found.sort((a, b) => a.at - b.at).map((f) => f.what);
  // "270도 돌고" has no side, "왼쪽 봐" no angle; anything else must add up, or a turn may be missing from the count.
  const count = named || angles;
  // "고개를 왼쪽으로, 몸을 오른쪽으로": which joint goes where is the model's to say.
  const apart = /고개|머리|\bhead\b/i.test(request) && /몸|\bbody\b/i.test(request);
  const clear = literal && !apart && count > 0 && count >= Math.max(angles, verbs);
  return {
    command: literal || askedAngles(request).length > 0 || order.length > 0 || COMMAND.test(request),
    sides: order.filter((o): o is 1 | -1 => typeof o === "number"),
    // The model may write a head shake as its own left / right moves, so then the number stays open.
    turns: clear && !order.includes("shake") ? count : null,
    order,
  };
}

const SIDE_JOINTS = new Set<string>(Object.values(ROLES).flatMap((r) => [r.turn, r.gaze ?? ""]));
/** Side joints each step really changes: angles are absolute, so a step may repeat the pose it keeps. */
function changedSides(steps: DraftStep[]): { joint: string; angle: number }[][] {
  const pose: Record<string, number> = {};
  return steps.map((s) => {
    if (s.behavior !== MOVE) return [];
    const changed = (s.joints ?? []).filter((j) => SIDE_JOINTS.has(j.joint) && Math.abs(j.angle - (pose[j.joint] ?? 0)) > 3);
    for (const j of changed) pose[j.joint] = j.angle;
    return changed;
  });
}

/**
 * Left / right moves as [step indexes]: the head and then the body going the same way are one turn.
 * When the request alternates sides, a turn that grows in stages (20, then 40) is one turn too.
 */
export function turnsOf(steps: DraftStep[], intent: Intent): { at: number[]; side: 1 | -1; joint: string; size: number }[] {
  const out: ReturnType<typeof turnsOf> = [];
  const staged = intent.sides.length > 0 && intent.sides.length === intent.turns && intent.sides.every((s, n) => s !== intent.sides[n - 1]);
  changedSides(steps).forEach((changed, i) => {
    const j = changed.filter((x) => Math.abs(x.angle) >= 5).sort((a, b) => Math.abs(b.angle) - Math.abs(a.angle))[0];
    if (!j) return;
    const side = j.angle > 0 ? 1 : -1;
    const last = out[out.length - 1];
    const together = last?.joint !== j.joint && last?.at[last.at.length - 1] === i - 1;
    if (last && last.side === side && (together || (staged && last.joint === j.joint && Math.abs(j.angle) > last.size))) {
      Object.assign(last, { joint: j.joint, size: Math.max(last.size, Math.abs(j.angle)) });
      last.at.push(i);
    } else out.push({ at: [i], side, joint: j.joint, size: Math.abs(j.angle) });
  });
  return out;
}

/** "오른쪽 봤다가 왼쪽 봐" written as right, then back to 0: the step to the front is the missing other side. */
function throughFront<T extends DraftStep>(steps: T[], intent: Intent): T[] {
  const turns = turnsOf(steps, intent);
  const changed = changedSides(steps);
  const back = changed.flatMap((c, i) => (c.length === 1 && Math.abs(c[0].angle) < 5 && turns.some((t) => t.at.includes(i - 1) && t.joint === c[0].joint) ? [i] : []));
  if (!back.length || intent.sides.length !== intent.turns || turns.length + back.length !== intent.turns) return steps;
  return steps.map((s, i) => {
    const before = turns.find((t) => t.at.includes(i - 1));
    return back.includes(i) && before ? { ...s, joints: s.joints!.map((j) => (j.joint === before.joint ? { ...j, angle: -before.side * before.size } : j)) } : s;
  });
}

/** Clear sides in the request win over the model's, and a smaller leftover turn behind the asked ones goes (the robot returns to the front by itself). */
export function applyAskedTurns<T extends DraftStep>(steps: T[], intent: Intent): T[] {
  if (intent.turns === null) return steps;
  steps = throughFront(steps, intent);
  const turns = turnsOf(steps, intent);
  const kept = turns.slice(0, intent.turns);
  const rest = turns.slice(intent.turns);
  const biggest = Math.max(0, ...kept.map((t) => t.size));
  const extra = new Set(rest.every((t) => t.size <= biggest) ? rest.flatMap((t) => t.at) : []);
  const flip = new Set(intent.sides.length === intent.turns && kept.length === intent.turns ? kept.flatMap((t, n) => (t.side === intent.sides[n] ? [] : t.at)) : []);
  if (!extra.size && !flip.size) return steps;
  const changed = changedSides(steps);
  const pose: Record<string, number> = {}; // after the fixes: a joint that was only held follows it
  return steps.flatMap((s, i) => {
    if (s.behavior !== MOVE || !s.joints) return [s];
    const joints = s.joints.flatMap((j) => {
      if (!SIDE_JOINTS.has(j.joint)) return [j];
      const moved = changed[i].some((c) => c.joint === j.joint);
      if (moved && extra.has(i)) return [];
      if (moved) pose[j.joint] = flip.has(i) ? -j.angle : j.angle;
      return [{ ...j, angle: pose[j.joint] ?? (moved ? j.angle : 0) }];
    });
    return joints.length ? [{ ...s, joints }] : [];
  });
}
