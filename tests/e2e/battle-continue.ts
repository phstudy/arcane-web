// CONTINUE on a battle's result, as a player taps it: once the result's buttons stand still. The result's buttons come
// in after the result shows (its view's motion), so a tap at where the hook first placed CONTINUE can land beside it;
// a tap while they still come in can go unheard, so a player taps again until the result moves on.
import { expect, type Page } from "@playwright/test";

/**
 * Taps the battle result's CONTINUE once its place has held over two reads of the hook half a second apart, again
 * each second until the result moves on (its view changes, CONTINUE goes, the battle screen goes).
 */
export async function tapContinue(page: Page): Promise<void> {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = JSON.stringify((await page.evaluate(() => window.__arcaneBattle?.taps.continue)) ?? null);
        const still = now !== "null" && now === last;
        last = now;
        return still;
      },
      { message: "the battle result's CONTINUE stands still", intervals: [500], timeout: 30_000 },
    )
    .toBe(true);
  const at = JSON.parse(last) as { x: number; y: number; w: number; h: number };
  // the result's view, and whether it still has CONTINUE (not where: a press squishes the button)
  const state = () => page.evaluate(() => JSON.stringify([window.__arcaneBattle?.result?.view ?? null, !!window.__arcaneBattle?.taps.continue]));
  const before = await state();
  await page.mouse.click(at.x + at.w / 2, at.y + at.h / 2);
  let polls = 0;
  await expect
    .poll(
      async () => {
        const same = (await state()) === before;
        if (same && polls++ > 0) await page.mouse.click(at.x + at.w / 2, at.y + at.h / 2);
        return same;
      },
      { message: "the battle result moves on after CONTINUE", intervals: [1_000], timeout: 30_000 },
    )
    .toBe(false);
}
