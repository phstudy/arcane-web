import { describe, expect, it } from "vitest";
import { cinematicViewed, setCinematicViewed } from "../../src/battle/cinematic-views";
import { readPrefs } from "../../src/prefs";

class MemoryStorage {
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

describe("cinematics seen once", () => {
  it("keeps the names per battle, comma separated, without the instance suffix; an asset counts by its prefab", () => {
    const store = new MemoryStorage() as unknown as Storage;
    expect(cinematicViewed("42", "cin_boss_x/boss_x", store)).toBe(false);
    setCinematicViewed("42", "boss_x(Clone)", store);
    setCinematicViewed("42", "intro_y", store);
    setCinematicViewed("42", "intro_y", store);
    expect(readPrefs(store).viewedCinematics).toEqual({ "42": "boss_x,intro_y" });
    expect(cinematicViewed("42", "cin_boss_x/boss_x", store)).toBe(true);
    expect(cinematicViewed("7", "cin_boss_x/boss_x", store)).toBe(false);
  });
});
