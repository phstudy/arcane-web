import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";

// Opt-in (ARCANE_CONTENT_DIR): the club dungeon's door select over the real content set at the game's 2400×1080, its
// picture saved for a person to compare (test-results/scenes/doors.png).

const hook = (page: Page) => page.evaluate(() => (window.__arcaneClubDungeon?.texts ?? null) as Record<string, unknown> | null);

/** how many strongly red pixels (the fail effect's swipes) each door's column of the picture holds (`doorsX`: page x) */
async function redByDoor(page: Page, doorsX: number[]): Promise<number[]> {
  const png = await page.screenshot();
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const counts = doorsX.map(() => 0);
  const half = info.width * 0.03;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * info.channels;
      if (data[i]! < 180 || data[i + 1]! > 80 || data[i + 2]! > 80) continue;
      const door = doorsX.findIndex((d) => Math.abs(d * (info.width / 2400) - x) < half);
      if (door >= 0) counts[door]!++;
    }
  return counts;
}

test.describe("the club dungeon's door select over the real content set", () => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(({ browserName }) => browserName !== "chromium", "one browser is enough");
  test.setTimeout(240_000);
  test.use({ viewport: { width: 2400, height: 1080 } });

  test("the doors the club found wrong show their fail effect; a door beside them takes the tap", async ({ page }) => {
    await page.goto("/tests/browser/doors.html?e2e");
    await expect(page).toHaveTitle("ready");
    await page.evaluate(() => window.doors.open([0, 2, 3, 4], 1));
    await expect.poll(async () => ((await hook(page))?.doors as boolean[] | undefined)?.every(Boolean) ?? false, { timeout: 120_000 }).toBe(true);
    expect((await hook(page))!.fails).toEqual([true, false, true, true, true]);
    // the fail effect (red swipes over the door) on each wrong door, none on the one not tried yet
    const xs = await page.evaluate(() => [0, 1, 2, 3, 4].map((i) => window.__arcaneLocate!(i, "Button")!.x));
    await expect.poll(async () => (await redByDoor(page, xs)).map((n) => n > 200), { timeout: 30_000 }).toEqual([true, false, true, true, true]);
    mkdirSync("test-results/scenes", { recursive: true });
    writeFileSync("test-results/scenes/doors.png", await page.screenshot());
    // door 1 overlaps its wrong neighbours' canvases and fail effects: the tap still goes to it
    const at = (await page.evaluate(() => window.__arcaneLocate!(1, "Button")))!;
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => (await hook(page))?.chosen ?? null).toBe(1);
    expect(await page.evaluate(() => window.doors.selected)).toEqual([1]);
  });
});
