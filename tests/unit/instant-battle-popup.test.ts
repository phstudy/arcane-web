import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { InventoryDeltaSchema, PlayerLevelUpSchema } from "../../src/gen/serverproto_pb";
import { countDown, sumDeltas } from "../../src/screens/instant-battle-popup";

describe("an event run's grants", () => {
  test("each item's counts added up in the order first granted, the last level-up kept", () => {
    const up = create(PlayerLevelUpSchema, {});
    const a = create(InventoryDeltaSchema, { items: [{ id: 5n, count: 10n }, { id: 9n, count: -3n }] });
    const b = create(InventoryDeltaSchema, { items: [{ id: 7n, count: 1n }, { id: 5n, count: 4n }, { id: 9n, count: -3n }], playerLevelUp: up });
    const sum = sumDeltas([a, undefined, b]);
    expect(sum.items.map((i) => [i.id, i.count])).toEqual([[5n, 14n], [9n, -6n], [7n, 1n]]);
    expect(sum.playerLevelUp).toBe(up);
    // the answers themselves are left as they came
    expect(a.items[0]!.count).toBe(10n);
  });
});

describe("the cooldown's timer", () => {
  test("counts down each step to 0 and stays there (it does not go back to the buttons)", () => {
    let t = 100;
    const shown: number[] = [];
    const steps: (() => void)[] = [];
    countDown(102.5, () => t, (left) => (shown.push(left), true), (step) => void steps.push(step));
    while (steps.length) {
      t += 1;
      steps.shift()!();
    }
    expect(shown).toEqual([1.5, 0.5, 0]);
  });

  test("stops once the popup is gone", () => {
    const steps: (() => void)[] = [];
    let calls = 0;
    countDown(110, () => 100, () => (calls++, false), (step) => void steps.push(step));
    while (steps.length) steps.shift()!();
    expect(calls).toBe(1);
  });
});
