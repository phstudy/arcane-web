import { describe, expect, test } from "vitest";
import { addedCapacity, listSort } from "../../src/dotnet-sort";

/** sorts the indexes 0..n-1 by their keys; the expected orders are the runtime's own sort of the same input */
const order = (keys: number[]) => listSort(keys.map((k, i) => ({ k, i })), (a, b) => Math.sign(a.k - b.k)).map((x) => x.i);

describe("the runtime's list sort", () => {
  test("equal keys come out in the runtime's order (not the input's)", () => {
    expect(order(Array(20).fill(0))).toEqual([0, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 18, 19]);
    expect(order([1, 0, 1, 0, 2, 1, 0, 2, 2, 1, 0, 0, 1, 2, 0, 1, 2, 0, 1, 1, 0, 2, 1, 0, 0])).toEqual([24, 1, 3, 20, 6, 17, 10, 11, 23, 14, 22, 19, 18, 15, 12, 9, 5, 2, 0, 16, 8, 7, 4, 21, 13]);
    const many = Array(41).fill(0);
    for (const i of [2, 3, 9, 17]) many[i] = 1;
    many[6] = 2;
    expect(order(many)).toEqual([0, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 21, 39, 20, 18, 1, 4, 5, 7, 8, 19, 10, 40, 12, 13, 14, 15, 16, 11, 3, 2, 17, 9, 6]);
    expect(order([1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 1, 0, 0])).toEqual([8, 13, 11, 15, 7, 16, 3, 2, 5, 6, 4, 9, 10, 12, 1, 14, 0]);
  });

  test("16 or fewer items: an insertion sort, which keeps equal items in order", () => {
    expect(order([2, 1, 0])).toEqual([2, 1, 0]);
    expect(order([1, 0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0])).toEqual([1, 3, 4, 7, 9, 10, 12, 15, 0, 2, 5, 6, 8, 11, 13, 14]);
  });

  test("a list filled one item at a time holds 4, then twice as many", () => {
    expect([0, 1, 4, 5, 8, 9, 17].map(addedCapacity)).toEqual([0, 4, 4, 8, 8, 16, 32]);
  });
});
