// The battle's casting highlight: set again only when the aimed units change (it is asked every frame).
import { describe, expect, test } from "vitest";
import { sameHighlight } from "../../src/three/battle-scene";

describe("casting highlight", () => {
  test("the same units (in order), or none on both sides, is no change", () => {
    expect(sameHighlight(null, null)).toBe(true);
    expect(sameHighlight([1, 2], [1, 2])).toBe(true);
    expect(sameHighlight(null, [])).toBe(false);
    expect(sameHighlight([1, 2], [1])).toBe(false);
    expect(sameHighlight([1, 2], [2, 1])).toBe(false);
  });
});
