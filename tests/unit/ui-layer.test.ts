import { describe, expect, it } from "vitest";
import { bufferSize } from "../../src/ui/gl/layer";

describe("the UI layer's drawing buffer", () => {
  it("grows to the largest canvas drawn and never shrinks for a smaller one", () => {
    let b = { width: 1, height: 1 };
    b = bufferSize(b, 2400, 1080);
    expect(b).toEqual({ width: 2400, height: 1080 });
    // a smaller canvas in the same frame draws in the buffer's corner: no reallocation
    expect(bufferSize(b, 512, 512)).toEqual({ width: 2400, height: 1080 });
    expect(bufferSize(b, 1000, 2000)).toEqual({ width: 2400, height: 2000 });
  });
});
