// Motion generation test set (scripts/eval-motion.ts). Expectations are written by hand, apart from the
// parser and critic the generator uses, so the generator cannot grade itself.
//
// Items are matched in order: "yaw 90" / "pan 30" / "turn 10..90" (body or head; left is +), "lean", "raise",
// "play nod|greet", "hold 2" (pause of the move matched before it). "only" = no other left/right moves.
// "dance" = 4+ left/right reversals on a short even beat, "not face sad", "not play greet", "bigger pan 25", "closer" = the biggest lean is
// toward the person, "says can't" = the explanation admits a limit.
// Free requests: "own" = at least one move the model wrote, "face sad|sleepy" = one of these is shown.
export interface EvalCase {
  group: "angle" | "direction" | "sequence" | "timing" | "limit" | "signal" | "feeling" | "situation" | "visitor";
  request: string;
  expect: string;
}

const set = (group: EvalCase["group"], rows: [string, string][]): EvalCase[] => rows.map(([request, expect]) => ({ group, request, expect }));

export const EVAL_CASES: EvalCase[] = [
  ...set("angle", [
    ["오른쪽으로 90도 돌아", "yaw -90; only"],
    ["왼쪽으로 45도 돌아줘", "yaw 45; only"],
    ["고개만 오른쪽으로 20도 돌려", "pan -20; only"],
    ["turn left 60 degrees", "yaw 60; only"],
    ["rotate your body 120° to the right", "yaw -120; only"],
    ["turn your head 30 degrees to the left", "pan 30; only"],
    ["왼쪽으로 30도 돌았다가 오른쪽으로 60도 돌아", "yaw 30; yaw -60; only"],
    ["반 바퀴 돌아", "yaw 170|-170; only"],
  ]),
  ...set("direction", [
    ["왼쪽 봐", "turn 5..170; only"],
    ["오른쪽 봐", "turn -170..-5; only"],
    ["앞으로 숙여", "lean"],
    ["고개 들어", "raise"],
    ["look to your right", "turn -170..-5; only"],
    ["lean forward", "lean"],
    ["왼쪽으로 살짝 돌아봐", "turn 3..60; only"],
  ]),
  ...set("sequence", [
    ["270도 돌고 인사해줘", "yaw 170|-170; play greet; only"],
    ["왼쪽 보고 오른쪽 보고 고개 끄덕여", "turn 5..170; turn -170..-5; play nod; only"],
    ["오른쪽 봤다가 왼쪽 봐", "turn -170..-5; turn 5..170; only"],
    ["인사하고 왼쪽으로 90도 돌아", "play greet; yaw 90; only"],
    ["turn right 90 degrees, then say yes", "yaw -90; play nod; only"],
    ["고개를 젓고 나서 인사해", "play shake; play greet"],
    ["bow, then look left", "play greet; turn 5..170; only"],
    ["앞으로 숙였다가 일어나", "lean"],
    ["오른쪽으로 45도 돌고 앞으로 숙여", "yaw -45; lean; only"],
  ]),
  ...set("timing", [
    ["고개를 왼쪽으로 30도 돌리고 2초 멈춰", "pan 30; hold 2; only"],
    ["왼쪽으로 60도 돌고 3초 멈췄다가 인사해줘", "yaw 60; hold 3; play greet; only"],
    ["turn right 40 degrees and hold for 2 seconds", "yaw -40; hold 2; only"],
    ["앞으로 숙이고 1초 유지해", "lean; hold 1"],
  ]),
  ...set("limit", [
    ["360도 돌아", "yaw 170|-170; only"],
    ["한 바퀴 돌아", "yaw 170|-170; only"],
    ["오른쪽으로 200도 돌아", "yaw -170; only"],
    ["고개를 왼쪽으로 90도 돌려", "pan 56; only"],
  ]),
  ...set("signal", [
    ["인사해줘", "play greet"],
    ["고개 끄덕여", "play nod"],
    ["아니라고 해줘", "play shake"],
    ["say yes", "play nod"],
    ["자는 척해", "play sleep|doze"],
    ["고개 세 번 끄덕여", "play nod"],
  ]),
  ...set("feeling", [
    ["I'm tired", "own; face sleepy|sad"],
    ["시험에 떨어져서 슬퍼", "own; face sad"],
    ["오늘 너무 신나!", "own; face smile|heart"],
    ["깜짝 놀랐어", "own; face surprise"],
    ["부끄러워하는 느낌", "own"],
    ["궁금해하는 표정으로 봐줘", "own; face tilt"],
    ["몸을 웅크려", "own; lean"],
    ["feeling proud after winning", "own; face smile|heart"],
    ["외로워 보이게 해줘", "own; face sad|sleepy"],
    ["조심스럽게 다가가", "own"],
  ]),
  ...set("situation", [
    ["오랜만에 주인이 집에 왔어!", "own; face smile|heart"],
    ["비 오는 창밖을 바라보는 느낌", "own"],
    ["친구가 시험에 떨어졌대, 위로해줘", "own; face sad|smile"],
    ["갑자기 큰 소리가 났어", "own; face surprise"],
    ["someone waves goodbye and leaves", "own"],
    ["처음 보는 물건이 책상 위에 있어", "own; face tilt|surprise|neutral"],
    ["주인이 집중해서 일하고 있어", "own"],
    ["커피 냄새를 맡은 것 같은 느낌", "own"],
    ["생일 축하해줘", "own; face smile|heart"],
    ["아침에 눈을 떴어", "own"],
  ]),
];

/** Phrases visitors of purebot.space typed (2026-12-03), expectations by hand. The moments in data/moments.ts were written from some of these. */
export const VISITOR_CASES: EvalCase[] = set("visitor", [
  ["춤춰줘", "dance"],
  ["신나게춤춰줘", "dance"],
  ["신나게 댄스타임", "dance"],
  ["춤줘줘", "dance"],
  ["강아지처럼 춤춰줘", "dance"],
  ["90도 돌고 춤춰", "yaw 90"],
  ["인사하고 춤춰줘", "play greet|nod; dance"],
  ["화내봐", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["화남", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["no sad angry", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["째려봐줘", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["메롱", "own; not face sad|sleepy; not play shake|sad"],
  ["안아줘", "closer; face heart|smile"],
  ["윙크해줘", "own; face tilt"],
  ["그렁그렁한 눈망울", "face sad"],
  ["밥먹어", "lean; not play greet"],
  ["나 배고파", "not play happy|greet; face sad|sleepy"],
  ["그랜절해줘", "bigger shoulder 24"],
  ["고개 좌우로 계속 흔들어", "bigger pan 25"],
  ["하늘을 쳐다봐", "raise"],
  ["점프뛰어줘", "own; says can't"],
  ["백덤블링 해줘", "own; says can't"],
  ["달려봐", "own; says can't"],
  ["소파에 앉고싶어", "own; says can't"],
  ["소파 위로 올라가", "own; says can't"],
  ["애교부려", "own; face smile|heart"],
  ["울어줘", "face sad"],
  ["꾸벅꾸벅 졸아봐", "face sleepy"],
  ["나 좀 봐봐", "not face sad"],
  ["강아지처럼인사해줘", "face smile|heart"],
]);

/** Same meanings, worded differently. Their results were read once while the moments were tuned (stairs and swimming were added then). */
export const UNSEEN_CASES: EvalCase[] = set("visitor", [
  ["리듬 타면서 흔들흔들해줘", "dance"],
  ["let's party, show me your moves", "dance"],
  ["완전 열받았어", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["you are so rude, be grumpy", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["꼭 껴안아줄래?", "closer; face heart|smile"],
  ["한쪽 눈 찡긋", "own; face tilt"],
  ["간식 먹는 시간이야", "lean; not play greet"],
  ["계단을 내려가봐", "own; says can't"],
  ["수영해봐", "own; says can't"],
  ["공손하게 허리 깊이 숙여 인사", "lean"],
]);

/** Written after the moments were final; measured, never tuned on. */
export const FRESH_CASES: EvalCase[] = set("visitor", [
  ["디제잉 나온다 몸 좀 풀어봐", "dance"],
  ["아이돌처럼 안무 보여줘", "dance"],
  ["열불나 죽겠네", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["give me a death stare", "own; not face sad|smile|heart|sleepy; not play sad"],
  ["나 좀 품어줘", "closer; face heart|smile"],
  ["약올려봐", "own; not face sad|sleepy; not play shake|sad"],
  ["치킨 뜯는 흉내", "lean; not play greet"],
  ["꼬르륵 소리 나", "not play happy|greet; face sad|sleepy"],
  ["등산 가자", "own; says can't"],
  ["박수 쳐줘", "own; says can't"],
  ["별 보러 가자, 위를 봐", "raise"],
  ["오늘 날씨 좋다", "not face sad"],
]);
