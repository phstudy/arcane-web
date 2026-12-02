import { describe, expect, test } from "vitest";
import { Guide, type GuideHost } from "../../src/screens/guide";
import type { GuideGroup, GuideMessage } from "../../src/screens/guide-data";

const msg = (views: string[], extra: Partial<GuideMessage> = {}): GuideMessage => ({
  type: "SIMPLE_MESSAGE",
  viewTriggers: views,
  viewHiddenTriggers: [],
  pointAtId: "",
  tapAnywhere: false,
  body: "B",
  title: "",
  deepLink: "NONE",
  deepLinkSub: "",
  ...extra,
});
const group = (id: bigint, priority: number, messages: GuideMessage[], extra: Partial<GuideGroup> = {}): GuideGroup => ({ id, priority, condition: "NONE", conditionContent: 0n, resets: false, messages, ...extra });

function host(groups: GuideGroup[], unlocked: bigint[]) {
  const dismissed: bigint[] = [];
  const links: string[] = [];
  let pass = (_g: GuideGroup) => true;
  const resolvers: (() => void)[] = [];
  const h: GuideHost = {
    groups: new Map(groups.map((g) => [g.id, g])),
    unlocked: () => unlocked,
    passes: (g) => pass(g),
    dismiss: (g) => {
      dismissed.push(g.id);
      unlocked.splice(unlocked.indexOf(g.id), 1);
      return new Promise<void>((r) => resolvers.push(r));
    },
    deepLink: (m) => links.push(`${m.deepLink}:${m.deepLinkSub}`),
  };
  return { h, dismissed, links, resolve: async () => (resolvers.shift()?.(), await Promise.resolve(), await Promise.resolve()), setPass: (f: (g: GuideGroup) => boolean) => (pass = f) };
}

describe("the guide", () => {
  test("a view coming on screen starts the lowest-priority group whose first message names it", () => {
    const { h } = host([group(1n, 20, [msg(["HomeView"])]), group(2n, 10, [msg(["HomeView"])]), group(3n, 5, [msg(["StoreView"])])], [1n, 2n, 3n]);
    const g = new Guide(h);
    g.setViews(["HomeView"]);
    expect(g.step?.group.id).toBe(2n);
    expect(g.step?.view).toBe("HomeView");
  });

  test("a tie keeps the group the server lists first; a group failing its display condition is passed over", () => {
    const t = host([group(1n, 10, [msg(["HomeView"])]), group(2n, 10, [msg(["HomeView"])]), group(3n, 1, [msg(["HomeView"])])], [3n, 1n, 2n]);
    t.setPass((g) => g.id !== 3n);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    expect(g.step?.group.id).toBe(1n);
  });

  test("going on shows the next message over its own view, waiting until that view is on screen", () => {
    const { h } = host([group(1n, 1, [msg(["HomeView"]), msg(["StoreView"], { type: "POINT_AT", pointAtId: "Buy" })])], [1n]);
    const g = new Guide(h);
    g.setViews(["HomeView"]);
    g.next();
    expect(g.step).toBeNull();
    g.setViews(["StoreView"]);
    expect(g.step?.index).toBe(1);
    expect(g.step?.message.pointAtId).toBe("Buy");
  });

  test("after the last message the group is dismissed once on the server, then the next group starts", async () => {
    const t = host([group(1n, 1, [msg(["HomeView"])]), group(2n, 5, [msg(["HomeView"])])], [1n, 2n]);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    g.next();
    g.next();
    expect(t.dismissed).toEqual([1n]);
    expect(g.step).toBeNull();
    await t.resolve();
    expect(g.step?.group.id).toBe(2n);
  });

  test("a group that starts over until the server completes it begins again; the server's completion ends it", () => {
    const unlocked = [1n];
    const t = host([group(1n, 1, [msg(["HomeView"]), msg(["HomeView"])], { resets: true })], unlocked);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    g.next();
    g.next();
    expect(t.dismissed).toEqual([]);
    expect(g.step?.index).toBe(0);
    unlocked.length = 0;
    g.pushesApplied();
    expect(g.step).toBeNull();
    expect(g.activeGroup).toBe(0n);
  });

  test("a group the server unlocks starts over a view already on screen", () => {
    const unlocked: bigint[] = [];
    const t = host([group(7n, 1, [msg(["HomeView"])])], unlocked);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    expect(g.step).toBeNull();
    unlocked.push(7n);
    g.pushesApplied();
    expect(g.step?.group.id).toBe(7n);
  });

  test("a message waiting for a view to leave shows when it leaves", () => {
    const { h } = host([group(1n, 1, [msg(["HomeView"], { viewHiddenTriggers: ["LevelUpView"] })])], [1n]);
    const g = new Guide(h);
    g.setViews(["HomeView", "LevelUpView"]);
    expect(g.step).toBeNull();
    g.setViews(["HomeView"]);
    expect(g.step?.view).toBe("HomeView");
  });

  test("a bubble's OK follows its deep link before going on; a pointer's tap does not", () => {
    const t = host([group(1n, 1, [msg(["HomeView"], { deepLink: "STORE_TAB", deepLinkSub: "42" }), msg(["HomeView"], { type: "POINT_AT", deepLink: "STORE" })])], [1n]);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    g.next();
    g.next();
    expect(t.links).toEqual(["STORE_TAB:42"]);
  });

  test("the view of the message on screen leaving hides it; it shows again when the view returns", () => {
    const { h } = host([group(1n, 1, [msg(["HomeView"])])], [1n]);
    const g = new Guide(h);
    g.setViews(["HomeView"]);
    g.setViews(["StoreView"]);
    expect(g.step).toBeNull();
    g.setViews(["HomeView"]);
    expect(g.step?.index).toBe(0);
  });

  test("a two-button dialog's cancel ends the whole group", () => {
    const t = host([group(1n, 1, [msg(["HomeView"], { type: "DIALOG_TWO_BUTTON" }), msg(["HomeView"])])], [1n]);
    const g = new Guide(t.h);
    g.setViews(["HomeView"]);
    g.cancel();
    expect(t.dismissed).toEqual([1n]);
  });
});
