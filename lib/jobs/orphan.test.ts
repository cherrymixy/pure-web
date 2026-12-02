import { expect, it } from "vitest";
import { isOrphan } from "./orphan";

it("a new serverless instance leaves another instance's running job alone", () => {
  const now = Date.parse("2026-12-03T00:10:00Z");
  expect(isOrphan({ updatedAt: "2026-12-03T00:09:57Z" }, now, true)).toBe(false);
  expect(isOrphan({ updatedAt: "2026-12-03T00:04:00Z" }, now, true)).toBe(true);
  expect(isOrphan({ updatedAt: "2026-12-03T00:09:57Z" }, now, false)).toBe(true);
});
