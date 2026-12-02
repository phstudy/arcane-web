import { describe, expect, test } from "vitest";
import { celebrationField, unitSide } from "../../src/screens/unit-sounds";

const gd = { single: () => ({ heroUnitCategory: 11, villainUnitCategory: 22 }) } as never;

describe("unit celebration sounds", () => {
  test("by the unit's side: hero first, villain, none", () => {
    expect(unitSide(gd, { categories: [5, 11] })).toBe("hero");
    expect(unitSide(gd, { categories: [22, 11] })).toBe("hero");
    expect(unitSide(gd, { categories: [22] })).toBe("villain");
    expect(unitSide(gd, { categories: [5] })).toBeNull();
  });
  test("each upgrade's field; EQUIP ALL plays the tier-up sound", () => {
    const hero = { categories: [11] };
    const villain = { categories: [22] };
    expect(celebrationField(gd, hero, "promote")).toBe("PromoteAudioHero");
    expect(celebrationField(gd, villain, "train")).toBe("TrainAudioVillain");
    expect(celebrationField(gd, villain, "equipAll")).toBe("GearTierUpAudioVillain");
    expect(celebrationField(gd, hero, "unlock")).toBe("CelebrationSfxAudioHero");
    expect(celebrationField(gd, { categories: [] }, "promote")).toBeNull();
  });
});
