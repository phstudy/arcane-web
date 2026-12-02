import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { UnitSchema } from "../../src/gen/serverproto_pb";
import { leaderMark } from "../../src/screens/squad-select";
import type { Gamedata } from "../../src/content/gamedata";

const levels = [{}, {}, {}];
const units = new Map<number, Record<string, unknown>>([
  // a leader ability that works everywhere but in towers (6)
  [1, { abilities: [{ abilityType: "BASIC", levels }, { abilityType: "LEADER", levels, exclusionGameMode: ["GAME_MODE_TOWER"] }] }],
  [2, { abilities: [{ abilityType: "BASIC", levels }, { abilityType: "SPECIAL", levels }] }],
]);
const gd = { byId: () => units } as unknown as Gamedata;
const unit = (id: number, abilityLevel: number[]) => create(UnitSchema, { definitionId: BigInt(id), abilityLevel: abilityLevel.map(BigInt) });

test("a squad slot's leader mark: only a unit with an unlocked leader ability, disabled where the ability does not work", () => {
  expect(leaderMark(gd, unit(1, [1, 2]), 1)).toBe("active");
  expect(leaderMark(gd, unit(1, [1, 2]), 6)).toBe("excluded");
  expect(leaderMark(gd, unit(1, [1, 0]), 1)).toBe("none"); // the leader ability not unlocked yet
  expect(leaderMark(gd, unit(2, [1, 1]), 1)).toBe("none"); // no leader ability
  expect(leaderMark(gd, undefined, 1)).toBe("none");
});
