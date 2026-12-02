// A particle system's scaling mode (content/arena.ts particleMatrix): local mode keeps only the object's own scale.
import { describe, expect, test } from "vitest";
import { particleMatrix } from "../../src/content/arena";

// a system turned 90° about y, at (1, 2, 3), under a parent scaled 19 times, its own scale 0.5
const world = Float64Array.from([0, 0, -19 * 0.5, 0, 0, 19 * 0.5, 0, 0, 19 * 0.5, 0, 0, 0, 1, 2, 3, 1]);

describe("particle scaling mode", () => {
  test("hierarchy (0) and shape (2) draw with the world matrix as it is", () => {
    expect(particleMatrix(world, 0, { x: 0.5, y: 0.5, z: 0.5 })).toBe(world);
    expect(particleMatrix(world, 2, { x: 0.5, y: 0.5, z: 0.5 })).toBe(world);
  });

  test("local (1) keeps the place and the turn, with the object's own scale only", () => {
    expect(Array.from(particleMatrix(world, 1, { x: 0.5, y: 0.5, z: 0.5 }))).toEqual([0, 0, -0.5, 0, 0, 0.5, 0, 0, 0.5, 0, 0, 0, 1, 2, 3, 1]);
  });
});
