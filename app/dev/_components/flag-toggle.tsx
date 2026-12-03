"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const TEXT = {
  directClip: { env: "FLAG_DIRECT_CLIP", on: "image/video references try Tier 2 keyframes; Match timing uses flow", off: "recipe only (v0.1-logic)" },
  freeMotion: { env: "FLAG_FREE_MOTION", on: "the model may write its own joint moves", off: "library behaviors only" },
  motionLoop: { env: "FLAG_MOTION_LOOP", on: "several candidates, judged on the trajectory (needs freeMotion, up to 4 AI calls)", off: "one candidate" },
  motionLanguage: { env: "FLAG_MOTION_LANGUAGE", on: "feelings and moments are written in guideline words (needs freeMotion)", off: "joint angles" },
};

/** Experiment flags in settings (the env variable forces one on). */
export function FlagToggle({ flag, initial, forced }: { flag: keyof typeof TEXT; initial: boolean; forced: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState(initial);

  async function toggle() {
    const next = !on;
    setOn(next);
    const res = await fetch("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ [flag]: next }) });
    if (!res.ok) setOn(!next);
    router.refresh();
  }

  return (
    <label className="flex cursor-pointer items-center gap-3">
      <input type="checkbox" checked={on || forced} disabled={forced} onChange={toggle} className="h-4 w-4" />
      <span>
        {flag} {on || forced ? `ON — ${TEXT[flag].on}` : `OFF — ${TEXT[flag].off}`}
        {forced && <span className="text-neutral-500"> · forced by {TEXT[flag].env}=1</span>}
      </span>
    </label>
  );
}
