import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import sharp from "sharp";
import type { BoardRoom } from "../../src/three/expedition-board-world";

// Opt-in (ARCANE_CONTENT_DIR): the 3D worlds drawn alone over the real content set at the game's 2400×1080, saved for a person
// to look at (test-results/scenes/).

const save = async (name: string, png: Buffer) => {
  mkdirSync("test-results/scenes", { recursive: true });
  writeFileSync(`test-results/scenes/${name}.png`, png);
};

test.describe("3D worlds over the real content set", () => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(({ browserName }) => browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(240_000);
  test.use({ viewport: { width: 2400, height: 1080 } });

  test("a club expedition floor's board: the fog of war, the open rooms", async ({ page }) => {
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    // the first floor as the game shows it on entering: the deploy room and its open neighbours, the rest locked
    const rooms: BoardRoom[] = [
      { x: 0, y: 0, kind: "deploy", open: true },
      { x: 1, y: 0, kind: "battle", open: true },
      { x: 0, y: 1, kind: "empty", open: true },
      { x: -1, y: 0, kind: "battle", open: false },
      { x: 0, y: -1, kind: "chest", open: false },
      { x: 1, y: 1, kind: "battle", open: false },
      { x: 2, y: 0, kind: "boss", open: false },
      // a locked beacon chamber: its model in its first state's pose, with the fade material
      { x: 3, y: 0, kind: "deploy", open: false },
    ];
    await page.evaluate((r) => window.scenes.board(r, 3), rooms);
    const png = await page.locator("#world").screenshot();
    await save("board", png);
    // the purple nebula: the star and cloud systems draw over the dark blue fog of war (their sorting fudge), so the
    // picture is redder than it is green (the fog alone: about (44, 59, 107))
    const { channels } = await sharp(png).stats();
    expect(channels[0]!.mean).toBeGreaterThan(channels[1]!.mean);
  });

  test("the guide's flame: its sprites filmed into its render texture (the app package's sprite program)", async ({ page }) => {
    test.skip(!process.env.ARCANE_PLAYER_DIR, "needs ARCANE_PLAYER_DIR (the app package's player data unpacked: its files and types.json)");
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    const { opaque } = await page.evaluate(() => window.scenes.seeker(1));
    await save("seeker", await page.screenshot({ clip: { x: 0, y: 0, width: 512, height: 512 } }));
    // its tight sprite meshes keep no texture coordinates: mapped onto their texture they draw the flame (with none, it
    // sampled one transparent corner and filmed nothing)
    expect(opaque).toBeGreaterThan(5000);
  });

  test("the home screen's islands: no dark blots over them", async ({ page }) => {
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    await page.evaluate(() => window.scenes.home(2));
    const png = await page.locator("#world").screenshot();
    await save("home", png);
    // the large blurred debris drifts along the right and top edges (behind the passholder panel); orbiting the wrong
    // way it crossed the islands as dark blots: about 6 % of the left part of the picture nearly black (0.2 % without)
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let dark = 0, all = 0;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width * 0.62; x++) {
        const i = (y * info.width + x) * info.channels;
        all++;
        if (data[i]! + data[i + 1]! + data[i + 2]! < 75) dark++;
      }
    expect(dark / all).toBeLessThan(0.02);
  });

  test("a raid's chest: its fog fades in and out over each puff's life, so the chest's front shows through", async ({ page }) => {
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    const got = await page.evaluate(() => window.scenes.rewardChest("store_jafar_raid_chest/jafar_raid_chest", 3));
    const png = await page.locator("#world").screenshot();
    await save("reward_chest_jafar", png);
    expect(got.chest).toBe(true);
    // the chest's red front in the middle (the fog over it without its fade was an opaque pink: blue above red)
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = Math.round(info.height * 0.56); y < info.height * 0.63; y++)
      for (let x = Math.round(info.width * 0.46); x < info.width * 0.54; x++, n++) for (let c = 0; c < 3; c++) sum[c]! += data[(y * info.width + x) * info.channels + c]!;
    const [r, g, b] = sum.map((v) => v / n) as [number, number, number];
    expect(b).toBeLessThan(r);
    expect(g).toBeLessThan(150);
  });

  test("the club expedition's floor chest stands on the reward chest view's pedestal", async ({ page }) => {
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    const got = await page.evaluate(() => window.scenes.rewardChest("store_expedition_floor_chest/expedition_floor_chest", 1));
    const png = await page.locator("#world").screenshot();
    await save("reward_chest", png);
    expect(got.chest).toBe(true);
    // the chest's blue panels in the middle of the picture, over the pedestal; drawn at the world's origin instead (the
    // camera's place) it was a white band across the top fifth and nothing stood on the pedestal
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let band = 0, bandPixels = 0, blue = 0;
    for (let y = 0; y < info.height; y++)
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * info.channels;
        const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
        if (y > info.height * 0.2 && y < info.height * 0.3) {
          band += (r + g + b) / 3;
          bandPixels++;
        }
        if (x > info.width * 0.4 && x < info.width * 0.6 && y > info.height * 0.35 && y < info.height * 0.65 && b > r + 30 && b > g + 30) blue++;
      }
    expect(band / bandPixels).toBeLessThan(100);
    expect(blue).toBeGreaterThan(10_000);
  });

  test("the victory view's world: fireworks bursting into sparkles where the rockets die, its canvas's clouds", async ({ page }) => {
    await page.goto("/tests/browser/scenes.html");
    await expect(page).toHaveTitle("ready");
    await page.evaluate(() => window.scenes.victory(3));
    const png = await page.locator("#world").screenshot();
    await save("victory", png);
    // the sparkles (sub-emitters of the rockets, played where each rocket dies): many bright coloured dots over the
    // black of the world camera; the rockets alone (no sub-emitters) leave a few hundred
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let bright = 0;
    for (let i = 0; i < data.length; i += info.channels) if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > 150) bright++;
    expect(bright).toBeGreaterThan(3000);
    // the world canvas's clouds (particle systems under a screen space camera canvas, stood on the camera's view plane;
    // left where the prefab keeps the canvas, a zero scale, they stood nowhere): dark blue haze across the picture
    let haze = 0;
    for (let i = 0; i < data.length; i += info.channels * 2) if (data[i + 2]! >= 25 && data[i + 2]! > data[i]! + 8) haze++;
    expect(haze).toBeGreaterThan(40_000);
  });
});
