import type { BrowserContext, Page } from "@playwright/test";
import { TAB_SERVER_KEY } from "../../src/screens/connect";

/**
 * Connects as the player does: waits until this page's connect screen has decided whether it connects by itself
 * ("auto" when the page was opened with the connect flag or reloaded in a tab already playing on the server, "form"
 * otherwise; window.__arcaneConnect, kept after the screen is gone, as one that connects by itself soon is), and
 * presses Connect only on the form. Pressing it while the screen connects by itself would wait on a disabled button.
 */
export async function pressConnect(page: Page): Promise<void> {
  if ((await howConnects(page)) === "form") await page.getByRole("button", { name: "Connect" }).click();
}

/** the connect screen's decision on this page: kept on pages opened with ?e2e, else read off the screen while it shows */
async function howConnects(page: Page): Promise<"auto" | "form"> {
  const how = await page.waitForFunction(
    () => window.__arcaneConnect ?? (document.querySelector(".screen.connect[data-connect]")?.getAttribute("data-connect") as "auto" | "form" | undefined),
    undefined,
    { timeout: 60_000 },
  );
  return (await how.jsonValue())!;
}

/**
 * Reloads the page as a new tab of the game opens it: on the connect screen's form, not connected (the tab forgets
 * the server it was playing on). For a test that changes the account on the server (the protocol, the admin API,
 * skipTutorialFirst) before the page connects again; a plain reload of a playing tab goes back into the game at once.
 */
export async function reloadToForm(page: Page): Promise<void> {
  await formOnNextLoad(page);
  await page.reload();
}

/** the session storage mark that makes the tab's next page load forget its server (formOnNextLoad) */
const FORM_MARK = "arcane.e2e.formOnNextLoad";
const armed = new WeakSet<BrowserContext>();

/**
 * Makes the tab's next page load show the connect screen's form: a script that runs before the page's own on every
 * load forgets the tab's server when the mark is set, and the mark. Clearing the server from the page itself raced
 * the game: a page still online reloads by itself (its account logged in elsewhere, e.g. by the test's own protocol
 * connection) and connects again, keeping the server once more before the test's reload.
 */
async function formOnNextLoad(page: Page): Promise<void> {
  const context = page.context();
  if (!armed.has(context)) {
    armed.add(context);
    await context.addInitScript(
      ([key, mark]) => {
        try {
          if (sessionStorage.getItem(mark) === null) return;
          sessionStorage.removeItem(mark);
          sessionStorage.removeItem(key);
        } catch {
          // a document without storage (about:blank, an error page): nothing kept
        }
      },
      [TAB_SERVER_KEY, FORM_MARK] as const,
    );
  }
  await page.evaluate((mark) => sessionStorage.setItem(mark, "1"), FORM_MARK);
}

/** Fails when the page connects by itself: a test that prepares the account before Connect must reach the form first. */
export async function expectForm(page: Page, what: string): Promise<void> {
  if ((await howConnects(page)) === "auto")
    throw new Error(
      `${what} runs before Connect, but this page connects by itself (a reload of a tab already playing on the server), ` +
        "so the account changes while it is online. Reload with reloadToForm(page) from tests/support/connect.ts instead of page.reload().",
    );
}

/** Opens `href` in this tab as a new tab of the game opens it: on the connect screen's form (see reloadToForm). */
export async function gotoForm(page: Page, href: string): Promise<void> {
  // the tab keeps its server in the game origin's session storage, kept while the tab is elsewhere (about:blank for an
  // admin import) and back: the mark is set from a page of that origin (a path the server does not serve: a plain
  // error page, which neither runs the game nor connects)
  const origin = new URL(href).origin;
  if (!URL.canParse(page.url()) || new URL(page.url()).origin !== origin) await page.goto(`${origin}/e2e-no-such-page`);
  await formOnNextLoad(page);
  await page.goto(href);
}
