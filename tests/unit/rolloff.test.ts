import { describe, expect, it } from "vitest";
import { rolloffGain } from "../../src/audio/web-audio";

describe("rolloff", () => {
  it("is full up to the min distance, then min / d (logarithmic, and custom) or linear to silence at the max", () => {
    expect(rolloffGain(0, 2, 20, 1)).toBe(1);
    expect(rolloffGain(0, 2, 20, 8)).toBe(0.25);
    expect(rolloffGain(0, 2, 20, 40)).toBe(0.1); // no quieter past the max
    expect(rolloffGain(2, 2, 20, 8)).toBe(0.25);
    expect(rolloffGain(1, 2, 22, 12)).toBe(0.5);
    expect(rolloffGain(1, 2, 22, 30)).toBe(0);
  });
});
