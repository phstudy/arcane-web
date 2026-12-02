import { describe, expect, test } from "vitest";
import { App, Session, type Screen } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import type { Connection } from "../../src/net/connection";

function fakes() {
  const log: string[] = [];
  const session = (name: string) =>
    new Session({ close: () => log.push(`${name} conn closed`) } as unknown as Connection, { close: () => log.push(`${name} assets closed`) } as unknown as Assets, new Loc(new Map()));
  const screen = (name: string): Screen => ({ el: { name, remove() {} } as unknown as HTMLElement, dispose: () => log.push(`${name} disposed`) });
  const shown: unknown[] = [];
  const app = new App({ replaceChildren: (el: unknown) => shown.push(el), append: (el: unknown) => shown.push(el) } as unknown as HTMLElement);
  return { log, session, screen, shown, app };
}

describe("App and Session", () => {
  test("the app owns one session: starting another, or ending it, closes its connection and asset worker", () => {
    const { log, session, app } = fakes();
    expect(() => app.session).toThrow(/no session/);
    const one = session("one");
    app.begin(one);
    expect(app.session).toBe(one);
    app.begin(session("two"));
    expect(log).toEqual(["one conn closed", "one assets closed"]);
    app.end();
    expect(log).toEqual(["one conn closed", "one assets closed", "two conn closed", "two assets closed"]);
    expect(() => app.session).toThrow(/no session/);
    app.end(); // nothing left to close
    expect(log).toHaveLength(4);
  });

  test("disposing the app disposes the screen, then the session", () => {
    const { log, session, screen, app, shown } = fakes();
    app.begin(session("s"));
    app.show(screen("home"));
    expect(shown).toHaveLength(1);
    app.show(screen("other"));
    expect(log).toEqual(["home disposed"]);
    app.dispose();
    expect(log).toEqual(["home disposed", "other disposed", "s conn closed", "s assets closed"]);
  });

  test("a dialog closes wherever it is among the screens shown (another cover may have come over it)", () => {
    const { log, screen, app } = fakes();
    const dialog = screen("dialog");
    app.show(screen("home"));
    app.cover(dialog);
    app.cover(screen("popup"));
    app.uncoverScreen(dialog);
    expect(log).toEqual(["dialog disposed"]);
    expect(app.shownScreens().map((s) => (s.el as unknown as { name: string }).name)).toEqual(["home", "popup"]);
    app.uncoverScreen(dialog); // gone already
    expect(log).toHaveLength(1);
  });
});
