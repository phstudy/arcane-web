import { describe, expect, test } from "vitest";
import { graphicsHeight, readPrefs, renderRatio, writePrefs } from "../../src/prefs";

class Mem implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe("prefs", () => {
  test("defaults, then each change kept on its own", () => {
    const s = new Mem();
    expect(readPrefs(s)).toMatchObject({ music: true, sfx: true, graphics: "high" });
    writePrefs({ music: false }, s);
    writePrefs({ language: "French", graphics: "low" }, s);
    expect(readPrefs(s)).toMatchObject({ music: false, sfx: true, language: "French", graphics: "low" });
  });

  test("the battle's damage numbers and ability cameras start on and are kept", () => {
    const s = new Mem();
    expect(readPrefs(s)).toMatchObject({ damageNumbers: true, abilityCameras: true });
    writePrefs({ damageNumbers: false }, s);
    expect(readPrefs(s)).toMatchObject({ damageNumbers: false, abilityCameras: true });
  });

  test("garbage or a throwing storage gives the defaults", () => {
    const s = new Mem();
    s.setItem("arcane.prefs", "{not json");
    expect(readPrefs(s).graphics).toBe("high");
    const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    expect(readPrefs(throwing).sfx).toBe(true);
    expect(writePrefs({ sfx: false }, throwing).sfx).toBe(false);
  });

  test("the graphics level sets the screen's height: high at most 900 lines, the others 0.8 of a short screen, 720 lines of a tall one", () => {
    expect(graphicsHeight("high", 1080)).toBe(900);
    expect(graphicsHeight("high", 720)).toBe(720);
    expect(graphicsHeight("medium", 1080)).toBe(720);
    expect(graphicsHeight("low", 750)).toBe(600);
    // a page 540 CSS pixels high on a display of ratio 2: 1080 lines, drawn at 900 (high) or 720
    expect(renderRatio(2, { graphics: "high" }, 540)).toBeCloseTo(2 * (900 / 1080));
    expect(renderRatio(2, { graphics: "low" }, 540)).toBeCloseTo(2 * (720 / 1080));
    expect(renderRatio(1, { graphics: "high" }, 600)).toBe(1);
    expect(renderRatio(2, { graphics: "high" }, 0)).toBe(2);
  });
});
