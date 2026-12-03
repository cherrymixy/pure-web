import type { FaceVideoName } from "./face-videos";

// Meanings visitors keep asking for that the model plans badly on its own (docs/motion-generation.md §6).
// The model picks them by meaning, in any words or language; the direction is a brief, not a finished motion.
// PURE Desk only: the directions use its joints.

export interface Moment {
  id: string;
  /** What kind of request this is, for the model to pick by */
  means: string;
  /** How this robot plays it; of several, one is picked per request so the same words don't always give the same motion */
  say: string | string[];
  /** Face that carries it; set in code, so the model can't pick an opposite one */
  face?: FaceVideoName;
  /** Played at the start when the model gave no sound */
  sound?: string;
  /** What this robot can't do, told to the owner after the explanation */
  cannot?: string;
}

const DANCE =
  "Write all 9 beats below as 9 move steps, beats 1-8 seconds 0.4 and hold 0. Change side on every beat. Make it your own by changing angles a little, but never move a joint more than 36 degrees in one beat (it would miss the beat). Other parts of the request (a greet, a turn) are their own steps, in order, before or after the beats. After a turn, add its angle to every base_yaw. Never look_around. Face smile or heart, one excited sound at the start. ";

export const MOMENTS: Moment[] = [
  {
    id: "dance",
    means: "dancing, moving to a beat, party",
    say: [
      `${DANCE}1 base_yaw 18 head_pan -12; 2 base_yaw -18 head_pan 12; 3 base_yaw 18 shoulder_pitch 10 head_pan -12; 4 base_yaw -18 shoulder_pitch 0 head_pan 12; 5 base_yaw 16 elbow_pitch -30 head_pan 0; 6 base_yaw -18 elbow_pitch 0; 7 base_yaw 18 shoulder_pitch 16; 8 base_yaw -16 shoulder_pitch -8; 9 base_yaw 14 shoulder_pitch -12 elbow_pitch -34, hold 0.6.`,
      `${DANCE}1 base_yaw 16 shoulder_pitch 18; 2 base_yaw -16 shoulder_pitch -10 elbow_pitch -30; 3 base_yaw 16 shoulder_pitch 14 elbow_pitch 0; 4 base_yaw -16 shoulder_pitch -8 elbow_pitch -24; 5 base_yaw 8 head_pan 18; 6 base_yaw -8 head_pan -18; 7 base_yaw 24 head_pan 0; 8 base_yaw -10 elbow_pitch 0; 9 base_yaw 20 shoulder_pitch 16 head_pan -14, hold 0.6.`,
      `${DANCE}1 base_yaw 18 shoulder_pitch 12; 2 base_yaw -18 shoulder_pitch -8; 3 base_yaw 16 shoulder_pitch 12 elbow_pitch -20; 4 base_yaw -18 shoulder_pitch -8 elbow_pitch 0; 5 base_yaw 10 head_pan -18; 6 base_yaw -10 head_pan 18; 7 base_yaw 10 head_pan -18 elbow_pitch -25; 8 base_yaw -10 head_pan 18 elbow_pitch 0; 9 base_yaw 8 head_pan 0 shoulder_pitch -14 elbow_pitch -34 head_tilt 12, hold 0.6.`,
    ],
    face: "smile",
    sound: "excited",
  },
  {
    id: "sing",
    means: "singing, humming",
    say: "Singing: sway slowly from side to side (base_yaw 10, then -10) with the head lifted (elbow_pitch -30, head_tilt 10), then one long lifted note held 1 second. Put sound cues on it.",
    face: "smile",
    sound: "excited",
    cannot: "It has no singing voice, so it uses its robot sounds.",
  },
  {
    id: "anger",
    means: "anger, annoyance, glaring, being grumpy (not sadness)",
    say: "Anger, not sadness: never droop, never use sad, nod or greet. Push sharply toward the person (shoulder_pitch 22, elbow_pitch -20, seconds 0.4) and freeze there 0.8 seconds, jerk the head away to one side (head_pan 30, seconds 0.4, hold 0.4), then snap back to stare straight at them (head_pan 0, shoulder_pitch 26, seconds 0.4) and hold 1 second. valence negative.",
    face: "surprise",
  },
  {
    id: "tease",
    means: "teasing, mocking, sticking out the tongue",
    say: "Teasing: lean in close (shoulder_pitch 20, seconds 0.5, hold 0.3), then pull back quickly with the head cocked away (shoulder_pitch -14, head_pan 25, base_yaw 15, seconds 0.4, hold 0.6), then peek back once. Playful, valence positive. Never use shake or sad.",
    face: "tilt",
  },
  {
    id: "cute",
    means: "acting cute or charming, aegyo (애교)",
    say: "Cute: peek up from a small bow (shoulder_pitch 14, elbow_pitch -20), tip the head to one side (head_pan 20, base_yaw -10, hold 0.5), then to the other (head_pan -20, base_yaw 10, hold 0.5), then a small happy bounce (shoulder_pitch -8, then 6, seconds 0.4).",
    face: "smile",
  },
  {
    id: "hug",
    means: "hugging, cuddling, wanting to be held",
    say: "Hug: lift the head to look at the person, then lean slowly TOWARD them (shoulder_pitch 26, elbow_pitch -15, seconds 1.4), stay close for 2 seconds, then let go slowly. Never lean back.",
    face: "heart",
    cannot: "It has no arms, so it leans in close instead.",
  },
  {
    id: "wink",
    means: "winking, closing one eye",
    say: "Wink: look straight at the person, then cock the head quickly to one side with a small lean in (head_pan 20, shoulder_pitch 10, seconds 0.4), hold 0.7, and come back.",
    face: "tilt",
  },
  {
    id: "teary",
    means: "teary eyes, about to cry",
    say: "Teary eyes: the head sinks a little (shoulder_pitch 10, elbow_pitch 6, seconds 1.4), holds, then looks up at the person slowly (elbow_pitch -25, head_tilt 12, seconds 1.4) and stays 1.5 seconds. Small and slow.",
    face: "sad",
  },
  {
    id: "eat",
    means: "eating food, a snack or a meal",
    say: "Eating: look down at the plate (shoulder_pitch 22, elbow_pitch 6, seconds 0.7), two small bites (shoulder_pitch 12, then 24, seconds 0.4), then rise content (shoulder_pitch -8, elbow_pitch -25) and hold. Never use greet.",
    face: "smile",
    cannot: "It can't really eat, so it acts it out.",
  },
  {
    id: "hungry",
    means: "being hungry",
    say: "Hungry: strength slowly goes out (shoulder_pitch 18, elbow_pitch 6, seconds 1.6, hold 0.8), a slow look to each side for food (base_yaw 25, then -25, seconds 1), then a pleading look up at the person (elbow_pitch -30, head_tilt 12, hold 1). Never use happy.",
    face: "sad",
  },
  {
    id: "deep-bow",
    means: "a very deep, formal bow, 큰절 or 그랜절 (a greeting, 인사, also a cute or animal-like one, is not this)",
    say: "A deep, formal bow: one move all the way down (shoulder_pitch 28, elbow_pitch 7, seconds 1.8), hold 1.8, then rise slowly (seconds 1.6).",
  },
  {
    id: "head-shake",
    means: "headbanging, keeping on swinging the head side to side (계속 흔들어)",
    say: "Swing the head clearly from side to side, four times on an even beat: head_pan 32, -32, 32, -32, seconds 0.6, hold 0.",
  },
  {
    id: "sky",
    means: "told to look UP at the sky, stars or ceiling",
    say: "Look far up: elbow_pitch -70, head_tilt 14, shoulder_pitch -12, seconds 1.2, hold 1.5.",
  },
  {
    id: "jump",
    means: "jumping, hopping, flips",
    say: "A jump it can do: crouch (shoulder_pitch 26, elbow_pitch 7, seconds 0.5, hold 0.2), spring up tall (shoulder_pitch -18, elbow_pitch -60, head_tilt 12, seconds 0.6), land (shoulder_pitch 14, elbow_pitch 0, seconds 0.4) and settle proudly. Face surprise or smile.",
    cannot: "Its base stays on the spot, so it springs up instead of leaving the ground.",
  },
  {
    id: "run",
    means: "travelling: run, walk, fly, swim, stairs, escape, roll",
    say: "It can't travel: show the wish to go. Lean and reach far in one direction (base_yaw 60, shoulder_pitch 24, seconds 0.7, hold 0.4), pull, then stretch up and look to the distance (elbow_pitch -40, hold 0.8).",
    cannot: "Its base stays on the spot, so it only acts out going.",
  },
  {
    id: "furniture",
    means: "sitting, lying or climbing on furniture",
    say: "It can't move there: look toward the place (base_yaw 45, elbow_pitch -20, seconds 0.9, hold 0.5), then settle low and curl in as if resting on it (shoulder_pitch 26, elbow_pitch 7, seconds 1.6, hold 1.5).",
    cannot: "Its base stays on the spot, so it looks that way and settles down where it is.",
  },
  {
    id: "no-body",
    means: "needs hands, feet or words it does not have: clapping, waving a hand, holding or giving something, kicking, telling something in words (yes or no with the head is plain-move)",
    say: "Show the idea with the body it has: turn, lean, lift, look. Two or three clear poses.",
    cannot: "It has no arms, legs or voice, so it acts out the idea.",
  },
];

/** The direction for this request */
export const directionOf = ({ say }: Moment): string => (typeof say === "string" ? say : say[Math.floor(Math.random() * say.length)]);
