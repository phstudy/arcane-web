// The title over the first screen, as a player passes it. With the app package imported the title stands over the
// screens after every Connect: its intro plays first (until the browser has seen it once), SKIP jumps to its end, and
// once the first screen is ready TAP TO CONTINUE opens its case and the title goes (src/screens/title.ts). Without the
// app package there is no title and nothing here does anything.
//
// The end-to-end browsers pass it on their own (profile.ts registers passTitleWhenShown on every page they open), so a
// spec's next wait or action after Connect finds the first screen uncovered; the verification CLI and the e2e
// driver (tests/e2e/drive.ts) call passTitle where the first screen is ready.
import type { Locator, Page } from "@playwright/test";

/** how long the title may stand: its intro skipped, the first screen loading behind it, its case opening */
const PASS_TIMEOUT = 180_000;

/** the title's view (on the page while the title shows) */
export const titleOf = (page: Page): Locator => page.locator(".screen.title");

type Offer = "gone" | { button: "skip" | "tap"; x: number; y: number };

/** the button the title offers now (SKIP during its intro, TAP TO CONTINUE once the first screen is ready), or its going */
function nextOffer(page: Page): Promise<Offer> {
  return page
    .waitForFunction(
      () => {
        if (!document.querySelector(".screen.title")) return "gone";
        const t = window.__arcaneTitle?.();
        if (t?.skip?.onScreen) return { button: "skip", x: t.skip.x, y: t.skip.y };
        if (t?.tap?.onScreen) return { button: "tap", x: t.tap.x, y: t.tap.y };
        return null;
      },
      null,
      { timeout: PASS_TIMEOUT },
    )
    .then((h) => h.jsonValue() as Promise<Offer>);
}

/**
 * Passes the title as a player does: SKIP while its intro plays, then TAP TO CONTINUE once it offers that; returns when
 * the title has gone (at once when none shows). Each tap is followed by waiting for the title to stop offering that
 * button, so nothing is tapped twice.
 */
export async function passTitle(page: Page): Promise<void> {
  for (;;) {
    const offer = await nextOffer(page);
    if (offer === "gone") return;
    await page.mouse.click(offer.x, offer.y);
    await page.waitForFunction(
      (button) => !document.querySelector(".screen.title") || !window.__arcaneTitle?.()?.[button]?.onScreen,
      offer.button,
      { timeout: PASS_TIMEOUT },
    );
  }
}

/**
 * Passes the title whenever it shows on `page`, before the page's next locator action or auto-waiting assertion
 * (Playwright's locator handler; it waits for the title to go before going on). A spec of the title itself opens its
 * browser without it (launchProfile's `passTitle: false`).
 */
export function passTitleWhenShown(page: Page): Promise<void> {
  return page.addLocatorHandler(titleOf(page), () => passTitle(page));
}
