// Taps on the battle HUD's buttons the way a player can: only while the HUD shows. The HUD leaves while a cinematic
// plays (an encounter's intro, a boss's) and slides back in after it, so a button is tapped once the HUD is shown, no
// cinematic plays and the button stands still (its slide in over); a tap the battle did not take (a cinematic started
// meanwhile) is tried again.
import { expect, type Page } from "@playwright/test";

type Rect = { x: number; y: number; w: number; h: number };
type Control = "auto" | "menu" | "speed";

/** where `which` is once it can be tapped (the HUD shown, no cinematic, the button still two frames apart); null: not yet */
export async function battleControl(page: Page, which: Control): Promise<Rect | null> {
  return page.evaluate(
    (w) =>
      new Promise<Rect | null>((done) => {
        const read = () => {
          const b = window.__arcaneBattle;
          return b && b.hudShown && !b.cinematic ? (b.taps[w] ?? null) : null;
        };
        const a = read();
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const b = read();
            done(a && b && a.x === b.x && a.y === b.y ? b : null);
          }),
        );
      }),
    which,
  );
}

/** taps `which` once it can be tapped */
export async function tapBattleControl(page: Page, which: Control): Promise<void> {
  let at: Rect | null = null;
  await expect.poll(async () => (at = await battleControl(page, which)), { timeout: 300_000, intervals: [200], message: `battle ${which} tappable` }).not.toBeNull();
  const r = at!;
  await page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
}

/** turns auto battle on (or finds the battle over): taps AUTO when it can be tapped until the battle says it is on */
export async function turnAutoOn(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const b = await page.evaluate(() => (window.__arcaneBattle ? { auto: window.__arcaneBattle.auto, phase: window.__arcaneBattle.phase } : null));
        if (!b || b.auto || (b.phase !== "battle" && b.phase !== "loading")) return true;
        const r = await battleControl(page, "auto");
        if (r) await page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
        return false;
      },
      { timeout: 300_000, intervals: [1_000], message: "auto battle on" },
    )
    .toBe(true);
}
