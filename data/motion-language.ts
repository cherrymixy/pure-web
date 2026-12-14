// The words the model writes motion in (flag motionLanguage), instead of joint angles.
// Spatial and time words are the guideline's tokens (tok.body.*, tok.time.*; data/guideline/primitive-tokens.ts).
// rise and sink are NOT in the dictionary yet: proposed here, so the guideline's 18 tokens stay as they are until the owner adds them.

export const SIZES = ["s", "m", "l"] as const;

/** word → what the model is told */
export const WORDS = {
  "rotate.left": "the whole body turns left (s glance, m look back, l large turn)",
  "rotate.right": "the whole body turns right",
  "track.left": "only the gaze goes left",
  "track.right": "only the gaze goes right",
  "track.up": "only the gaze goes up",
  "track.down": "only the gaze goes down",
  "tilt.left": "head cocked to the left: listening (s), friendly (m), curious (l)",
  "tilt.right": "head cocked to the right",
  approach: "leans or moves toward the person, at eye height: interest (s), meeting (m), welcome or closeness (l)",
  retreat: "draws back and lower: shy, wary, making room",
  rise: "straightens up a little, chin up: pride, hope, alert. Not for looking up (track.up)",
  sink: "loses height, head hangs: tired, sad, sorry, settling",
} as const;
export type Word = keyof typeof WORDS;

/** Each word on each body, joint → [s, m, l] in degrees from rest. The same line plays on any robot listed here. */
export const BODIES: Record<"pure-desk" | "pure-rover", Record<Word, Record<string, readonly [number, number, number]>>> = {
  "pure-desk": {
    "rotate.left": { base_yaw: [20, 45, 100] },
    "rotate.right": { base_yaw: [-20, -45, -100] },
    "track.left": { head_pan: [12, 20, 30] },
    "track.right": { head_pan: [-12, -20, -30] },
    "track.up": { elbow_pitch: [-10, -25, -50], head_tilt: [4, 8, 12] },
    "track.down": { shoulder_pitch: [6, 12, 18], elbow_pitch: [2, 4, 6] },
    // No roll joint: the head turns against the body, which reads as a cocked head.
    "tilt.left": { head_pan: [12, 20, 28], base_yaw: [-6, -10, -14] },
    "tilt.right": { head_pan: [-12, -20, -28], base_yaw: [6, 10, 14] },
    // No wheels: posture stands in for locomotion (§6-2), the elbow keeps the eyes level.
    approach: { shoulder_pitch: [10, 18, 26], elbow_pitch: [-8, -12, -16] },
    retreat: { shoulder_pitch: [-8, -14, -19], elbow_pitch: [2, 4, 6] },
    // Small on purpose: a large lift straightens the whole arm and reads as stretching or floating off the desk.
    rise: { shoulder_pitch: [-3, -5, -8], elbow_pitch: [-8, -15, -25], head_tilt: [3, 5, 8] },
    sink: { shoulder_pitch: [10, 18, 26], elbow_pitch: [3, 5, 7] },
  },
  "pure-rover": {
    "rotate.left": { body_yaw: [20, 45, 100] },
    "rotate.right": { body_yaw: [-20, -45, -100] },
    // No neck: the body stands in for the gaze.
    "track.left": { body_yaw: [12, 20, 30] },
    "track.right": { body_yaw: [-12, -20, -30] },
    "track.up": { nod: [4, 8, 12] },
    "track.down": { nod: [-4, -8, -12] },
    "tilt.left": { roll: [3, 5, 8] },
    "tilt.right": { roll: [-3, -5, -8] },
    approach: { drive: [4, 8, 14] },
    retreat: { drive: [-4, -8, -12], nod: [-2, -3, -4] },
    rise: { nod: [4, 8, 12], rock: [-3, -6, -9] },
    sink: { nod: [-4, -8, -12], rock: [3, 6, 9] },
  },
};

/** How fast a line travels, seconds */
export const TEMPO = { sharp: 0.4, quick: 0.6, even: 0.9, slow: 1.5, heavy: 2.1 } as const;
/** tok.time.pause and tok.time.hold, seconds */
export const STOPS = { "pause.s": 0.15, "pause.m": 0.3, "pause.l": 0.5, "hold.s": 0.5, "hold.m": 1.5, "hold.l": 2.5 } as const;
/** Agreed signals (S1): played as they are, never rebuilt from words */
export const SIGNALS = ["nod", "shake", "greet", "doze"] as const;

/** tok.time.pulse: about 110 per minute (120 allows only ±16° a joint at 120°/s). A dance is a 2-beat move A and a move B, each played twice in a row (8 counts), then a last pose. */
export const PULSE = { seconds: 0.55, phrase: 4, sway: 14, maxDelta: 36 } as const;

/** What a known meaning (data/moments.ts) is about, in plain words: the model composes the motion itself. */
export const BRIEFS: Record<string, string> = {
  dance: 'a dance. rhythm "pulse". Dancing is one move repeated on the beat. Write exactly 5 lines: move A as 2 lines (beat 1 and beat 2, answering each other: left then right, or down then up), move B as 2 lines (a different move), then the last pose. One or two words per line, sizes .m or .l. The robot repeats each move on the beat by itself',
  sing: "singing: swaying from side to side with the head lifted, then one long lifted note",
  anger: "anger, not sadness: big and sharp. It pushes at the person and freezes, jerks its gaze away, then snaps back even closer and stares for long. Never sinks, never retreats",
  tease: "teasing: comes close, escapes quickly with a cocked head, peeks back",
  cute: "being cute: peeks up, cocks the head one way, then the other, a little bounce",
  hug: "a hug: looks at the person, comes slowly TOWARD them, stays close for long, lets go slowly. Never retreats",
  wink: "a wink: looks straight, a quick cocked head while coming a little closer, a moment of stillness",
  teary: "teary eyes: slowly loses height, stops, then looks up at the person and stays. Small and slow",
  eat: "eating: looks down at the plate, small bites, then rises content",
  hungry: "hunger: strength goes out slowly, looks for food on both sides, a pleading look up",
  "deep-bow": "a very deep, formal bow: sink.l as far as it goes, slow, held, then rest, slow",
  "head-shake": "swinging the head: track.left.l and track.right.l in turn, four times, quick, no stops",
  sky: "looking far up: track.up.l, slow, held",
  jump: "a jump without leaving the ground: gathers low, springs up as tall as it can, lands low, settles proudly",
  run: "wanting to travel: leans far out to one side, eager, then looks up to the distance",
  furniture: "going to rest over there: looks at the place, then settles low and stays",
  "no-body": "an action it has no hands or words for: shows the idea with two or three clear poses",
};
