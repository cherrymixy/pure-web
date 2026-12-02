// The motion critic (lib/expression/critic.ts). Thresholds follow the guideline's findings on what reads as broken
// (SP-2: irregular tremor, oversized motion, sudden acceleration). The weights are set by hand, not learned from ratings.
export const CRITIC = {
  weights: {
    command: { command: 0.6, calm: 0.3, response: 0.1, presence: 0 },
    free: { command: 0, calm: 0.35, response: 0.1, presence: 0.55 },
  },
  /** °/s²: fine below, broken-looking above */
  acceleration: [700, 2500],
  /** Share of the joint range */
  size: [0.4, 1],
  /** A swing counts from this many degrees; faster than this (s) and uneven beyond cv = tremor */
  swing: 2,
  tremorSeconds: 0.4,
  tremorCv: 0.1,
  responseSeconds: 1,
  /** Accept at once / ask for a rewrite below */
  good: 0.9,
} as const;

/** Directions for the parallel takes of a feeling or a moment */
export const TAKES = [
  "Play it restrained: few poses, long holds, the smallest change that still says it.",
  "Play it openly: clear contrast between a build-up and one main pose, the whole body agrees.",
  "Find the unexpected detail: what would this robot notice first in this exact moment? Show that, not the usual gesture.",
];
