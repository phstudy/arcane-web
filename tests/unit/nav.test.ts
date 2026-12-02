import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { App, Session, type Screen } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { PlayerResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { keepingContent, Nav, popupView, sectionScreen } from "../../src/screens/nav";
import type { ContentScreen, ContentUpdates } from "../../src/content-update";

function fakes() {
  const log: string[] = [];
  const shown: string[] = [];
  /** the page's screens now, bottom first */
  const page: string[] = [];
  const el = (name: string) => ({ name, remove: () => page.splice(page.lastIndexOf(name), 1) }) as unknown as HTMLElement;
  const app = new App({
    replaceChildren: (e?: { name: string }) => (page.splice(0), e && (page.push(e.name), shown.push(e.name))),
    append: (e: { name: string }) => (page.push(e.name), shown.push(e.name)),
  } as unknown as HTMLElement);
  const screen =
    (name: string) =>
    (nav: Nav): Screen => {
      log.push(`${name} made (session ${nav.session === app.session})`);
      return { el: el(name), dispose: () => log.push(`${name} disposed`) };
    };
  app.begin(new Session({ close() {} } as unknown as Connection, { close() {} } as unknown as Assets, new Loc(new Map())));
  return { log, shown, page, app, screen };
}

describe("Nav", () => {
  test("remember: the top screen stays as it is, and going back to it makes it from the factory it remembered", () => {
    const { log, shown, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(screen("tiers"));
    nav.remember(screen("tiers again"));
    expect(shown).toEqual(["home", "tiers"]);
    nav.push(screen("squad"));
    nav.back();
    expect(shown).toEqual(["home", "tiers", "squad", "tiers again"]);
    expect(log.filter((l) => l.startsWith("tiers"))).toEqual(["tiers made (session true)", "tiers disposed", "tiers again made (session true)"]);
  });

  test("push leaves (disposes) the screen below; back makes it again from its factory", () => {
    const { log, shown, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(screen("roster"));
    nav.push(screen("details"));
    expect(nav.depth).toBe(3);
    nav.back();
    expect(shown).toEqual(["home", "roster", "details", "roster"]);
    expect(log).toEqual([
      "home made (session true)",
      "home disposed",
      "roster made (session true)",
      "roster disposed",
      "details made (session true)",
      "details disposed",
      "roster made (session true)",
    ]);
  });

  test("back on the first screen does nothing; home returns to it from any depth", () => {
    const { shown, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.back();
    expect(shown).toEqual(["home"]);
    nav.push(screen("roster"));
    nav.push(screen("details"));
    nav.home();
    expect(shown).toEqual(["home", "roster", "details", "home"]);
    expect(nav.depth).toBe(1);
  });

  test("backTo: the nearest screen of the section (kept through remember) gives way to the one asked for; with none, from the first screen", () => {
    const { page, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(sectionScreen("social", screen("club")));
    nav.replace(sectionScreen("social", screen("friends")));
    nav.remember(screen("friends remembered"));
    nav.push(screen("lobby"));
    nav.push(screen("unit"));
    nav.backTo("social", sectionScreen("social", screen("brawls")));
    expect(page).toEqual(["brawls"]);
    expect(nav.depth).toBe(2);
    nav.back();
    expect(page).toEqual(["home"]);
    nav.push(screen("events"));
    nav.push(screen("lobby"));
    nav.backTo("social", sectionScreen("social", screen("brawls")));
    expect(nav.depth).toBe(2);
    nav.back();
    expect(page).toEqual(["home"]);
  });
});

describe("Nav: popup views over the screen below", () => {
  test("a popup view is drawn over the screen below, which stays alive and shown; back takes the popup off it", () => {
    const { log, page, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(popupView(screen("battle select")));
    expect(page).toEqual(["home", "battle select"]);
    expect(nav.depth).toBe(2);
    nav.back();
    expect(page).toEqual(["home"]);
    expect(log).toEqual(["home made (session true)", "battle select made (session true)", "battle select disposed"]);
  });

  test("a screen opened from a popup leaves both; back makes the screen below and the popup over it again", () => {
    const { log, page, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(popupView(screen("battle select")));
    nav.push(screen("campaigns"));
    expect(page).toEqual(["campaigns"]);
    expect(log.slice(2)).toEqual(["battle select disposed", "home disposed", "campaigns made (session true)"]);
    nav.back();
    expect(page).toEqual(["home", "battle select"]);
    nav.home();
    expect(page).toEqual(["home"]);
    expect(log.filter((l) => l.startsWith("home"))).toEqual(["home made (session true)", "home disposed", "home made (session true)"]);
  });

  test("popups stack; replacing the top popup keeps the screens below", () => {
    const { log, page, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("map"));
    nav.push(popupView(screen("node")));
    nav.push(popupView(screen("auto win")));
    expect(page).toEqual(["map", "node", "auto win"]);
    nav.replace(popupView(screen("auto win again")));
    expect(page).toEqual(["map", "node", "auto win again"]);
    nav.remember(screen("node remembered"));
    nav.back(2);
    expect(page).toEqual(["map"]);
    expect(log.filter((l) => l.startsWith("map"))).toEqual(["map made (session true)"]);
  });
});

test("remake makes the shown screens again, the one under the popup and the popup", () => {
  const { log, page, app, screen } = fakes();
  const nav = new Nav(app);
  nav.start(screen("home"));
  nav.push(popupView(screen("settings")));
  log.length = 0;
  nav.remake();
  expect(page).toEqual(["home", "settings"]);
  expect(log).toEqual(["settings disposed", "home disposed", "home made (session true)", "settings made (session true)"]);
});

describe("App: the screen under a popup view", () => {
  test("is told when a popup view goes over it and when the last one goes", () => {
    const told: string[] = [];
    const app = new App({ replaceChildren() {}, append() {} } as unknown as HTMLElement);
    const screen = (name: string) => ({ el: { remove() {} } as unknown as HTMLElement, dispose() {}, covered: (on: boolean) => told.push(`${name} ${on}`) });
    app.show(screen("map"));
    app.cover(screen("node"));
    app.cover(screen("auto win"));
    app.uncover(1);
    app.uncover(1);
    expect(told).toEqual(["map true", "node true", "node false", "map false"]);
  });
});

describe("Nav.replace and the battle hook", () => {
  test("back several screens at once, never past the first", () => {
    const { shown, log, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(screen("map"));
    nav.push(screen("node"));
    nav.push(screen("squad"));
    nav.push(screen("battle"));
    nav.back(3);
    expect(nav.depth).toBe(2);
    expect(shown.at(-1)).toBe("map");
    expect(log.at(-2)).toBe("battle disposed");
    nav.back(5);
    expect(nav.depth).toBe(1);
    expect(shown.at(-1)).toBe("home");
  });

  test("replace swaps the top screen (same depth): back returns below it", () => {
    const { shown, app, screen } = fakes();
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(screen("main campaigns"));
    nav.replace(screen("side campaigns"));
    expect(nav.depth).toBe(2);
    nav.back();
    expect(shown).toEqual(["home", "main campaigns", "side campaigns", "home"]);
  });

  test("the battle hook makes the screen a started battle opens", () => {
    const { app } = fakes();
    const nav = new Nav(app);
    const made: string[] = [];
    nav.battle = (start) => () => (made.push(start.ticket.battleId), { el: { name: "battle", remove() {} } as unknown as HTMLElement, dispose() {} });
    nav.start(nav.battle({ ticket: { battleServer: "b", battleId: "B1", playerToken: "t" }, response: {} as never }));
    expect(made).toEqual(["B1"]);
  });
});

describe("Session", () => {
  function session(responses: (() => unknown)[]) {
    const calls: string[] = [];
    const conn = {
      close() {},
      onPush: () => () => {},
      call: async (rpc: string) => {
        calls.push(rpc);
        return responses.shift()!();
      },
    } as unknown as Connection;
    const tables: string[][] = [];
    const assets = { close() {}, tables: async (names: string[]) => (tables.push(names), Object.fromEntries(names.map((n) => [n, [{ id: 1, n }]]))) } as unknown as Assets;
    return { s: new Session(conn, assets, new Loc(new Map())), calls, tables };
  }

  test("the player is fetched once and shared by the screens; a failed fetch is tried again", async () => {
    const player = create(PlayerSchema, { username: "P" });
    const { s, calls } = session([
      () => {
        throw new Error("lost");
      },
      () => create(PlayerResponseSchema, { player }),
    ]);
    await expect(s.player()).rejects.toThrow("lost");
    const got = await s.player();
    expect(got.username).toBe("P");
    expect(await s.player()).toBe(got);
    expect(calls).toEqual(["player", "player"]);
  });

  test("gamedata: one Gamedata per session, loading each table once", async () => {
    const { s, tables } = session([]);
    const a = await s.gamedata("unit", "constants");
    const b = await s.gamedata("unit", "inventoryItem");
    expect(a).toBe(b);
    expect(b.byId("inventoryItem").get(1)).toEqual({ id: 1, n: "inventoryItem" });
    expect(tables).toEqual([["unit", "constants"], ["inventoryItem"]]);
  });

  test("a change of screen with the content update due makes the next screen once the update has finished", async () => {
    const { log, shown, app, screen } = fakes();
    const nav = new Nav(app);
    const asked: boolean[] = [];
    let finish = () => {};
    nav.contentUpdates = {
      screenChanged: (to: ContentScreen) => {
        asked.push(!!to.keepsContent);
        if (to.keepsContent) return null;
        return new Promise<number>((done) => (finish = () => done(0)));
      },
    } as unknown as ContentUpdates;
    nav.start(screen("home"));
    expect(shown).toEqual([]); // the update runs first
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(shown).toEqual(["home"]);
    // a squad select keeps the content: made at once
    nav.push(keepingContent(screen("squad")));
    expect(shown).toEqual(["home", "squad"]);
    // a popup view over it: no update asked
    nav.push(popupView(screen("info")));
    expect(asked).toEqual([false, true]);
    // another change of screen while one waits for its update: only the latest is made
    nav.back(2);
    nav.push(screen("store"));
    const first = finish;
    nav.back();
    nav.push(screen("roster"));
    first();
    finish();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(shown.slice(3)).toEqual(["roster"]);
    expect(log.filter((l) => l.endsWith("made (session true)")).map((l) => l.split(" ")[0])).toEqual(["home", "squad", "info", "roster"]);
  });

  test("a screen that keeps the content opened from a factory that does not say so is reported", () => {
    const { app, screen } = fakes();
    const errors: unknown[] = [];
    app.log = (e) => errors.push(e);
    const nav = new Nav(app);
    nav.start((n) => ({ ...screen("squad")(n), keepsContent: true }));
    expect(String(errors[0])).toContain("keepingContent");
  });
});
