import { describe, expect, test } from "vitest";
import { BOSS_SLOT, FocusType, focusUnit, hiddenByFocus, type FocusCandidate } from "../../src/battle/cinematic-focus";

const me = { team: 0, player: 1 };
const u = (id: number, team: number, extra: Partial<FocusCandidate> = {}): FocusCandidate => ({ id, team, player: team === 0 ? 1 : 0, definitionId: BigInt(100 + id), boss: false, primary: false, ...extra });

describe("focus unit", () => {
  test("boss: the boss slot's enemy, the last primary one first, else the first enemy", () => {
    expect(focusUnit([u(1, 0), u(2, 1), u(3, 1, { boss: true }), u(4, 1, { boss: true, primary: true }), u(5, 1, { boss: true })], FocusType.Boss, [], me)?.id).toBe(4);
    expect(focusUnit([u(1, 0), u(2, 1), u(3, 1, { boss: true }), u(4, 1, { boss: true })], FocusType.Boss, [], me)?.id).toBe(4);
    expect(focusUnit([u(1, 0), u(2, 1), u(3, 1)], FocusType.Boss, [], me)?.id).toBe(2);
  });

  test("a primary unit outside the boss slot does not count", () => {
    expect(focusUnit([u(2, 1, { primary: true }), u(3, 1)], FocusType.Boss, [], me)?.id).toBe(2);
  });

  test("hide everyone picks the boss as well; no enemy: no focus", () => {
    expect(focusUnit([u(1, 0), u(3, 1, { boss: true })], FocusType.HideEveryone, [], me)?.id).toBe(3);
    expect(focusUnit([u(1, 0)], FocusType.HideEveryone, [], me)).toBeNull();
    expect(focusUnit([u(1, 0)], FocusType.Boss, [], me)).toBeNull();
  });

  test("enemy from definition id: the one earliest in the priority list", () => {
    const units = [u(1, 0, { definitionId: 7n }), u(2, 1, { definitionId: 8n }), u(3, 1, { definitionId: 9n })];
    expect(focusUnit(units, FocusType.EnemyFromDefId, ["9", "8"], me)?.id).toBe(3);
    expect(focusUnit(units, FocusType.EnemyFromDefId, ["7"], me)).toBeNull();
    expect(focusUnit(units, FocusType.EnemyFromDefId, [], me)).toBeNull();
  });

  test("computer ally: the last unit of another player on the local team, else the first of the local player's", () => {
    const ally = (id: number, player: number): FocusCandidate => ({ ...u(id, 0), player });
    expect(focusUnit([ally(1, 1), ally(2, 5), ally(3, 6), ally(4, 1)], FocusType.CpuAlly, [], me)?.id).toBe(3);
    expect(focusUnit([ally(1, 1), ally(2, 1)], FocusType.CpuAlly, [], me)?.id).toBe(1);
    expect(focusUnit([u(2, 1)], FocusType.CpuAlly, [], me)).toBeNull();
  });

  test("the boss slot constant is the bootstrap's", () => {
    expect(BOSS_SLOT).toBe(1);
  });
});

describe("units hidden by the focus", () => {
  test("hide everyone hides all, the focus too", () => {
    expect(hiddenByFocus([1, 2, 3], 2, FocusType.HideEveryone, false)).toEqual([1, 2, 3]);
  });
  test("hide all except focus keeps the focus", () => {
    expect(hiddenByFocus([1, 2, 3], 2, FocusType.Boss, true)).toEqual([1, 3]);
  });
  test("otherwise nothing is hidden", () => {
    expect(hiddenByFocus([1, 2, 3], 2, FocusType.Boss, false)).toEqual([]);
  });
});
