import { describe, expect, test, vi } from "vitest";
import { App, Session, type Screen } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import type { Connection } from "../../src/net/connection";
import { Nav } from "../../src/screens/nav";
import { namePromptScreen } from "../../src/screens/name-prompt";
import { filterUsername, validUsername } from "../../src/screens/username";
import { needsNamePrompt } from "../../src/player-change";
import { AgeGateStatus } from "../../src/gen/serverproto_pb";
import type * as NamePrompt from "../../src/screens/name-prompt";

vi.mock("../../src/screens/name-prompt", async (orig) => {
  const real = await orig<typeof NamePrompt>();
  const el = { name: "prompt", remove() {} } as unknown as HTMLElement;
  return { ...real, namePromptScreen: (): Screen => ({ el, dispose() {} }) };
});

describe("name prompt", () => {
  test("a name of 4 to 14 characters; typed text loses spaces, control characters and < > \\", () => {
    expect(validUsername("abc")).toBe(false);
    expect(validUsername("abcd")).toBe(true);
    expect(validUsername("a".repeat(14))).toBe(true);
    expect(validUsername("a".repeat(15))).toBe(false);
    expect(filterUsername(" a<b>c\\d\te f")).toBe("abcdef");
    expect(filterUsername("x".repeat(20))).toBe("x".repeat(14));
  });

  test("the server's age gate status asks for it", () => {
    expect(needsNamePrompt({ ageGateStatus: AgeGateStatus.NEEDS_TO_SEE_AGE_GATE })).toBe(true);
    expect(needsNamePrompt({ ageGateStatus: AgeGateStatus.PASSED_AGE_GATE })).toBe(false);
  });

  test("while it is due, the next change of screen opens it instead, home staying under it", () => {
    const shown: string[] = [];
    const app = new App({
      replaceChildren: (e?: { name: string }) => e && shown.push(e.name),
      append: (e: { name: string }) => shown.push(e.name),
    } as unknown as HTMLElement);
    const session = new Session({ close() {} } as unknown as Connection, { close() {} } as unknown as Assets, new Loc(new Map()));
    app.begin(session);
    const screen = (name: string) => (): Screen => ({ el: { name, remove() {} } as unknown as HTMLElement, dispose() {} });
    const nav = new Nav(app);
    nav.start(screen("home"));
    nav.push(screen("campaign"));
    session.namePromptDue = true;
    nav.push(screen("battle"));
    expect(shown).toEqual(["home", "campaign", "prompt"]);
    expect(nav.depth).toBe(3);
    nav.home();
    expect(shown.at(-1)).toBe("prompt"); // still due: home gives way too, above it
    session.namePromptDue = false;
    nav.home();
    expect(shown.at(-1)).toBe("home");
    expect(namePromptScreen).toBeTypeOf("function");
  });
});
