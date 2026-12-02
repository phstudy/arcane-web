// A pack opening as a player skips it: SKIP ALL until the summary shows (the pack plays its cards on its 3D stage first,
// group by group; the summary lists what came, with CONTINUE). For the tests that buy or claim a pack on the way.
import { expect, type Page } from "@playwright/test";
import { PACK } from "../../src/screens/store-bindings";

/** Taps SKIP ALL while it shows until the pack's summary is up; returns what the summary lists. */
export async function packSummary(page: Page): Promise<string[]> {
  await expect
    .poll(
      async () => {
        if (await page.evaluate(() => window.__arcanePack?.summary ?? false)) return true;
        const skip = await page.evaluate((p) => window.__arcaneLocate?.(0, p) ?? null, PACK.fastForward);
        if (skip?.onScreen && skip.alpha > 0) await page.mouse.click(skip.x, skip.y);
        return false;
      },
      { message: "the pack opening's summary", timeout: 120_000 },
    )
    .toBe(true);
  return page.evaluate(() => window.__arcanePack!.granted);
}
