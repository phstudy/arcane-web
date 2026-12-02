import { describe, expect, test } from "vitest";
import { BACKGROUND, dragThreshold, isDrag } from "../../src/screens/view-canvas";
import { readFileSync } from "node:fs";
import { join } from "node:path";

describe("a press becomes a drag", () => {
  test("after 10 density-independent pixels, never under 10 device pixels", () => {
    expect(dragThreshold(1)).toBe(10);
    expect(dragThreshold(3)).toBe(10);
    expect(dragThreshold(0.5)).toBe(20);
  });
  test("measured as the distance from the press", () => {
    expect(isDrag(9, 0, 1)).toBe(false);
    expect(isDrag(10, 0, 2)).toBe(true);
    expect(isDrag(8, 8, 1)).toBe(true); // 11.3 px away, though under 10 on each axis
    expect(isDrag(6, 7, 1)).toBe(false);
  });
});

describe("the screens' colour without the app package", () => {
  test("is the backdrop view's default pattern background, on the page too", () => {
    expect(BACKGROUND).toBe("#1a1628");
    expect(readFileSync(join(import.meta.dirname, "../../src/style.css"), "utf8")).toContain(`background: ${BACKGROUND};`);
  });
});
