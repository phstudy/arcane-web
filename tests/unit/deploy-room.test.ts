import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { UnitSchema } from "../../src/gen/serverproto_pb";
import { autoFill, deployOrder, potential, toggleUnit, type DeployState } from "../../src/screens/deploy-room";
import { unitCollectionScore } from "../../src/screens/collection-score";

const unit = (id: number, power: number) => create(UnitSchema, { definitionId: BigInt(id), powerRating: BigInt(power) });
const state = (gains: [number, number][], extra: Partial<DeployState> = {}): DeployState => ({
  target: 100,
  score: 0,
  maxUnits: 0,
  before: 0,
  gain: new Map(gains.map(([id, g]) => [BigInt(id), g])),
  spent: new Set(),
  out: new Set(),
  units: gains.map(([id, g]) => unit(id, g)),
  picked: [],
  ...extra,
});

describe("the beacon chamber's picks", () => {
  test("the list: by power, the spent ones then the kept-out ones last", () => {
    const units = [unit(1, 50), unit(2, 90), unit(3, 70), unit(4, 99)];
    expect(deployOrder(units, new Set([3n]), new Set([4n])).map((u) => u.definitionId)).toEqual([2n, 1n, 3n, 4n]);
  });

  test("a tap picks and unpicks; spent or kept out takes none; the room's limit and a chamber put out refuse", () => {
    const s = state([[1, 30], [2, 20], [3, 10]], { maxUnits: 3, before: 1, spent: new Set([3n]) });
    expect(toggleUnit(s, 1n)).toBeNull();
    expect(potential(s)).toBe(30);
    expect(toggleUnit(s, 3n)).toBeNull();
    expect(s.picked).toEqual([1n]);
    expect(toggleUnit(s, 2n)).toBeNull();
    expect(toggleUnit(s, 9n)).toBe("EXPEDITION_DEPLOY_ROOM_NO_MORE_UNITS");
    expect(toggleUnit(s, 2n)).toBeNull();
    expect(s.picked).toEqual([1n]);
    expect(toggleUnit(state([[1, 1]], { score: 100 }), 1n)).toBe("EXPEDITION_DEPLOY_ROOM_COMPLETED");
  });

  test("AUTO FILL: the weakest that alone reaches the rest, else the strongest, until the target", () => {
    const s = state([[1, 90], [2, 60], [3, 40], [4, 5]], { score: 50 });
    autoFill(s);
    expect(s.picked).toEqual([2n]); // 60 is the weakest that alone reaches the 50 left (40 does not)
    const t = state([[1, 30], [2, 20], [3, 10]]);
    autoFill(t);
    expect(t.picked).toEqual([1n, 2n, 3n]); // none reaches the target alone: the strongest each time
    const u = state([[1, 30], [2, 20]], { maxUnits: 1 });
    autoFill(u);
    expect(u.picked).toEqual([1n]);
    expect(autoFill(state([[1, 1]], { score: 100 }))).toBe("EXPEDITION_DEPLOY_ROOM_COMPLETED");
  });
});

describe("a unit's collection score", () => {
  const gd = {
    single: () => ({ collectionScore: { unitLevel: [0, 0, 1, 1], unitRarity: [0, 100, 150], unitRarityModifier: [{ unit: 10, value: 1.5 }], abilityLevel: [0, 5, 25], gearTier: [0, 1, 2, 4] } }),
    byId: () => new Map([[10, { useAbilityIds: true, abilities: [{ id: 1 }] }]]),
  } as never;
  test("level, rarity with its modifier, abilities (the unit's own ids), gear tiers", () => {
    const u = create(UnitSchema, { definitionId: 10n, level: 3n, rarity: 2n, abilityLevel: [2n, 1n], gearTier: 2n, gearSlotEquipped: [true, true, false] });
    // level 0+1+1, rarity (100+150)*1.5, ability index 1 only (5), tier 1 whole (6*1) + tier 2's two slots (2*2)
    expect(unitCollectionScore(u, gd)).toBe(2 + 375 + 5 + 6 + 4);
  });
});
