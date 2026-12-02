import { describe, expect, test } from "vitest";
import { packCards } from "../../src/screens/pack-deal";

const it = (itemId: number, count: number) => ({ itemId: BigInt(itemId), count: BigInt(count) });
/** a fixed sequence of draws */
const draws = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};

describe("pack deal", () => {
  test("one card per granted item, the same item twice dealt twice; the order shuffled by the draws", () => {
    const granted = [it(13, 500), it(7, 3), it(13, 500)];
    // draws that keep every card in place (j = i each step)
    expect(packCards(granted, [], draws(0.999)).map((c) => [Number(c.itemId), Number(c.count)])).toEqual([[13, 500], [7, 3], [13, 500]]);
    // the first step swaps the last card with the first, the next keeps the middle one
    expect(packCards(granted, [], draws(0, 0.999)).map((c) => Number(c.itemId))).toEqual([13, 7, 13]);
    const order = packCards([it(1, 1), it(2, 1), it(3, 1)], [], draws(0, 0)).map((c) => Number(c.itemId));
    expect(order).toEqual([2, 3, 1]);
  });

  test("an item a conversion produced is dealt as what was converted, each conversion used once", () => {
    const shop = 50;
    const granted = [it(shop, 30), it(13, 500), it(shop, 30), it(shop, 20)];
    const conversions = [
      { from: it(7, 3), to: it(shop, 30) },
      { from: it(7, 2), to: it(shop, 20) },
    ];
    const cards = packCards(granted, conversions, draws(0.999));
    expect(cards.map((c) => [Number(c.itemId), Number(c.count), c.converted])).toEqual([
      [7, 3, true],
      [13, 500, false],
      [shop, 30, false], // the conversion of 3 was taken by the first entry
      [7, 2, true],
    ]);
  });
});
