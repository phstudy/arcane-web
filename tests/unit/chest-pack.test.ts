import { describe, expect, test } from "vitest";
import { App, Session, type Screen } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import type { Connection } from "../../src/net/connection";
import { openClaimedChest } from "../../src/screens/chest-pack";
import { Nav } from "../../src/screens/nav";

function fakes() {
  const shown: string[] = [];
  const made: string[] = [];
  const el = (name: string) => ({ name, remove() {} }) as unknown as HTMLElement;
  const app = new App({
    replaceChildren: (e?: { name: string }) => void (e && shown.push(e.name)),
    append: (e: { name: string }) => void shown.push(e.name),
  } as unknown as HTMLElement);
  app.begin(new Session({ close() {} } as unknown as Connection, { close() {} } as unknown as Assets, new Loc(new Map())));
  const screen =
    (name: string) =>
    (): Screen => {
      made.push(name);
      return { el: el(name), dispose() {} };
    };
  return { shown, made, nav: new Nav(app), screen };
}

describe("a claimed chest opens as a pack", () => {
  test("with more chests waiting: the pack takes the chest's place, and leaving it shows the next chest (made only then)", () => {
    const { shown, made, nav, screen } = fakes();
    nav.start(screen("raid details"));
    nav.push(screen("chest 1"));
    openClaimedChest(nav, screen("pack"), screen("chest 2"));
    expect(shown.at(-1)).toBe("pack");
    expect(made).not.toContain("chest 2");
    nav.back();
    expect(shown.at(-1)).toBe("chest 2");
    expect(made.filter((m) => m === "chest 2")).toHaveLength(1);
    expect(nav.depth).toBe(2);
  });

  test("the last chest: leaving the pack goes back to where the chests were opened from, not to the opened chest", () => {
    const { shown, made, nav, screen } = fakes();
    nav.start(screen("raid details"));
    nav.push(screen("chest 1"));
    openClaimedChest(nav, screen("pack"), null);
    expect(shown.at(-1)).toBe("pack");
    nav.back();
    expect(shown.at(-1)).toBe("raid details");
    expect(made.filter((m) => m === "chest 1")).toHaveLength(1);
  });
});
