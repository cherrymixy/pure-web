// What each joint's sign looks like, for the model's own moves (lib/llm/prompts.ts freeMotionSystem).
// Desk signs are the measured ones (data/real-robot.ts).
export const MOVE_HINTS: Record<string, string> = {
  base_yaw: "turns the whole body. LEFT (왼쪽) is POSITIVE, RIGHT (오른쪽) is NEGATIVE",
  shoulder_pitch: "POSITIVE leans the body forward / down (숙여), NEGATIVE leans back",
  elbow_pitch: "NEGATIVE raises the head up (들어), POSITIVE folds it forward / down",
  head_pan: "turns only the head. LEFT (왼쪽) is POSITIVE, RIGHT (오른쪽) is NEGATIVE",
  head_tilt: "POSITIVE looks up, NEGATIVE looks down (very little)",
  body_yaw: "turns the whole body. LEFT (왼쪽) is POSITIVE, RIGHT (오른쪽) is NEGATIVE",
  drive: "POSITIVE drives forward, NEGATIVE drives back",
  rock: "POSITIVE leans forward, NEGATIVE leans back",
  roll: "leans to one side",
  nod: "POSITIVE looks up, NEGATIVE looks down",
};
