import { expect, test } from "vitest";
import { pickerOrder } from "../../src/screens/squad-select";

const card = (id: number, health?: number) => ({ definitionId: BigInt(id), ...(health === undefined ? {} : { health }) });

test("the picker lists the squad first in squad order, then units with health left before the fallen, else as given", () => {
  // given: the roster order (power, then name key)
  const given = [card(1), card(2, 0), card(3, 0.5), card(4), card(5, 0), card(6)];
  const ids = (cs: { definitionId: bigint }[]) => cs.map((c) => Number(c.definitionId));
  expect(ids(pickerOrder(given, [6n, 3n]))).toEqual([6, 3, 1, 4, 2, 5]);
  expect(ids(pickerOrder(given, []))).toEqual([1, 3, 4, 6, 2, 5]);
});

test("a spent unit (its cooldown) is listed after the available ones, as the game lists its ineligible units", () => {
  const spent = { definitionId: 2n, cooldownUntil: 100n };
  const ids = (cs: { definitionId: bigint }[]) => cs.map((c) => Number(c.definitionId));
  expect(ids(pickerOrder([card(1), spent, card(3)], []))).toEqual([1, 3, 2]);
  // in the squad it stays first (the squad select drops spent units from the squad before)
  expect(ids(pickerOrder([card(1), spent], [2n]))).toEqual([2, 1]);
});
