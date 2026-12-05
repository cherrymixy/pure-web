import { describe, expect, it } from "vitest";
import { DEVICE_DAILY, IP_DAILY, kstDay, memoryCounter, takeGeneration } from "./quota";

describe("daily generation quota", () => {
  const noon = new Date("2026-12-05T03:00:00Z"); // 12:00 KST

  it("allows DEVICE_DAILY per device, then QUOTA", async () => {
    const c = memoryCounter();
    for (let i = 1; i <= DEVICE_DAILY; i++) expect((await takeGeneration(c, "d1", "1.1.1.1", noon)).left).toBe(DEVICE_DAILY - i);
    await expect(takeGeneration(c, "d1", "1.1.1.1", noon)).rejects.toMatchObject({ code: "QUOTA" });
  });

  it("a new KST day resets the count", async () => {
    const c = memoryCounter();
    for (let i = 0; i < DEVICE_DAILY; i++) await takeGeneration(c, "d1", null, noon);
    const nextDay = new Date("2026-12-05T15:30:00Z"); // 00:30 KST on 12-06
    expect(kstDay(nextDay)).toBe("2026-12-06");
    await expect(takeGeneration(c, "d1", null, nextDay)).resolves.toMatchObject({ used: 1 });
  });

  it("the IP cap stops new cookies from the same network", async () => {
    const c = memoryCounter();
    for (let i = 0; i < IP_DAILY; i++) await takeGeneration(c, `d${i}`, "2.2.2.2", noon);
    await expect(takeGeneration(c, "fresh", "2.2.2.2", noon)).rejects.toMatchObject({ code: "QUOTA" });
  });
});
