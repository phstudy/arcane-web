import { describe, expect, test } from "vitest";
import { readEmotesMuted, writeEmotesMuted } from "../../src/screens/emote-mute";

// The emote mute is the account's: muting on one account leaves another's unmuted.

function store(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) } as Storage;
}

describe("emote mute", () => {
  test("kept per account", () => {
    const s = store();
    expect(readEmotesMuted(7n, s)).toBe(false);
    writeEmotesMuted(7n, true, s);
    expect(readEmotesMuted(7n, s)).toBe(true);
    expect(readEmotesMuted(8n, s)).toBe(false);
    writeEmotesMuted(7n, false, s);
    expect(readEmotesMuted(7n, s)).toBe(false);
  });

  test("a storage that throws keeps nothing: not muted", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    expect(readEmotesMuted(7n, broken)).toBe(false);
    expect(() => writeEmotesMuted(7n, true, broken)).not.toThrow();
  });
});
