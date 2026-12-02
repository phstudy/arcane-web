import { describe, expect, it } from "vitest";
import { RaidType } from "../../src/gen/serverproto_pb";
import { bundleOfName, cinematicDue, cinematicHeading, playable, startChain } from "../../src/screens/raid-cinematic-flow";

const t = (k: string) => ({ RAID_COMPLETE: "RAID COMPLETE", CLOCK_SEPARATOR: ":", RAID_X_NAME: "Dragon" })[k] ?? k;

describe("raid cinematic flow", () => {
  it("a chain starts with its first raid seen", () => {
    expect(startChain({ raidId: 7n })).toEqual([7n]);
  });
  it("a raid not yet in the chain plays and is marked, once", () => {
    const seen = startChain({ raidId: 7n });
    expect(cinematicDue({ raidId: 7n }, RaidType.STANDARD, seen)).toBe(false);
    expect(cinematicDue({ raidId: 8n }, RaidType.STANDARD, seen)).toBe(true);
    expect(cinematicDue({ raidId: 8n }, RaidType.STANDARD, seen)).toBe(false);
    expect(seen).toEqual([7n, 8n]);
  });
  it("a reward without a raid or of the non-sequential type has none", () => {
    const seen: bigint[] = [];
    expect(cinematicDue({ raidId: 0n }, RaidType.STANDARD, seen)).toBe(false);
    expect(cinematicDue({ raidId: 9n }, RaidType.NON_SEQUENTIAL, seen)).toBe(false);
    expect(seen).toEqual([]);
  });
  it("plays only when a scene and a cinematic are named", () => {
    expect(playable({ cinematicEnvironment: "env_a", cinematicAsset: "cin_b/c" })).toBe(true);
    expect(playable({ cinematicEnvironment: "env_a", cinematicAsset: "" })).toBe(false);
    expect(playable({ cinematicEnvironment: "", cinematicAsset: "cin_b/c" })).toBe(false);
  });
  it("names the heading and the scene's bundle", () => {
    expect(cinematicHeading(t, { raidTitleKey: "RAID_X_NAME" })).toBe("RAID COMPLETE: Dragon");
    expect(bundleOfName("env_a/scene")).toBe("env_a");
  });
});
