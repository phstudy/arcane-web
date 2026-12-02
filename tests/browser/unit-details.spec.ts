import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { LOADS as STILL_LOADS, stillAt, tapStill } from "../support/still-tap";

// Opt-in (ARCANE_CONTENT_DIR): the unit details over the real content set, driven the way a player does: the owned
// unit's view (name, level, abilities, gear), the stats popup, a level up through the level-up popup (one request,
// its result shown), the cycle to a unit not owned. Screenshots go to test-results/ for a person to compare.

async function open(page: Page, hold?: "icons") {
  await page.goto("/tests/browser/unit-details.html?e2e");
  await expect(page).toHaveTitle("ready");
  if (hold) await page.evaluate((h) => window.unitDetails.hold(h), hold);
  await page.evaluate(() => window.unitDetails.open());
  await expect(page.locator(".unit-details")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
  if (!hold) await shown(page);
}

const shown = (page: Page) => expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.model), { timeout: 120_000 }).toMatch(/^(shown|placeholder)$/);

/** a wait for what a tap loads first (a popup's prefab and images): seconds when warm, more on a busy machine */
const LOADS = { timeout: STILL_LOADS };

/** taps a node once it stands still (a popup scales in as it opens; its parent view may still move) */
const tap = tapStill;

const save = async (page: Page, name: string) => {
  mkdirSync("test-results", { recursive: true });
  writeFileSync(`test-results/${name}.png`, await page.screenshot());
};

/** the page's console errors as they come (a failure is logged, not shown) */
function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

test.describe("unit details over the real content set", () => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(({ browserName }) => browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(240_000);

  test("the owned unit: its view, the stats popup, a level up", async ({ page }) => {
    await open(page);
    const t = await page.evaluate(() => window.__arcaneUnitDetails!);
    expect(t).toMatchObject({ name: "ALADDIN", level: "LEVEL: 5", power: "1,234", gearTier: "GEAR TIER: 1", cycle: true, popup: null, model: "shown" });
    expect(t.abilities.length).toBe(5);
    expect(t.gear.length).toBe(6);
    await save(page, "unit_details_bound");

    await tap(page, 0, "Overlay Canvas/Right Container/Power Container/Stats/Stats Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.popup), LOADS).toBe("stats");
    await save(page, "unit_stats_bound");
    await tap(page, 2, "Overlay Canvas/Window/Close Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.popup), LOADS).toBe(null);

    await tap(page, 0, "Overlay Canvas/Right Container/Training Container/Train Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.popup), LOADS).toBe("training");
    await save(page, "unit_training_bound");
    // LEVEL UP twice while its request is out sends one request (the answer held: a fast answer showed the celebration
    // between the two clicks, and the second click landed on it)
    await page.evaluate(() => window.unitDetails.hold("train"));
    const train = await stillAt(page, 2, "Overlay Canvas/Right Container/Slider Container/Train Button");
    await page.mouse.click(train.x, train.y);
    await page.mouse.click(train.x, train.y);
    await expect.poll(() => page.evaluate(() => window.unitDetails.calls().filter((c) => c.rpc === "train_unit"))).toEqual([{ rpc: "train_unit", unitId: await page.evaluate(() => window.unitDetails.OWNED), level: "20" }]);
    await page.evaluate(() => window.unitDetails.release());
    await save(page, "unit_training_celebration");
    await tap(page, 2, "Overlay Canvas/Right Container/Celebration Container/Continue Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.level)).toBe("LEVEL: 20");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.power)).toBe("1,334");
  });

  test("a gear slot opens the gear view, an ability the ability upgrade view", async ({ page }) => {
    await open(page);
    await tap(page, 0, "Overlay Canvas/Gear Container/Gear Slot Container/#1");
    await expect(page.locator(".unit-gear")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitGear?.tier), LOADS).toBe("GEAR TIER: 1");
    const gear = await page.evaluate(() => window.__arcaneUnitGear!);
    expect(gear).toMatchObject({ slots: ["", "FIND", "FIND", "FIND", "FIND", "FIND"], equipAll: false, tierUp: false });
    expect(gear.owned).toBe("YOU OWN: 0");
    expect(gear.stats.length).toBeGreaterThan(0);
    await save(page, "unit_gear_bound");
    await tap(page, 2, "Overlay Canvas/Back Button");
    await expect(page.locator(".unit-details")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.model), { timeout: 120_000 }).toMatch(/^(shown|placeholder)$/);
    await tap(page, 0, "Overlay Canvas/Ability Scroll View Canvas/Scroll View/Viewport/Content/#1");
    await expect(page.locator(".ability-upgrade")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.currentLevel), LOADS).toBe("LVL 1");
    const ability = await page.evaluate(() => window.__arcaneAbilityUpgrade!);
    expect(ability.levels.length).toBe(5);
    // the next level needs gear tier 3 (the unit is at 1): neither UPGRADE nor FIND, the requirement shows
    expect(ability).toMatchObject({ button: null, find: false, requirements: ["GEAR TIER 3"] });
    await save(page, "ability_upgrade_bound");
  });

  test("next steps to the cycle's next unit (not owned: its unlock progress, no level or gear); prev wraps back", async ({ page }) => {
    await open(page);
    await tap(page, 0, "Overlay Canvas/Cycle Buttons/Cycle Right Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.level), { timeout: 120_000 }).toBe(null);
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.model), { timeout: 120_000 }).toMatch(/^(shown|placeholder)$/);
    const t = await page.evaluate(() => window.__arcaneUnitDetails!);
    expect(t).toMatchObject({ level: null, gearTier: null, promote: "locked-find", power: "0" });
    expect(t.name).not.toBe("ALADDIN");
    await save(page, "unit_details_locked");
    await tap(page, 0, "Overlay Canvas/Cycle Buttons/Cycle Left Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.name), { timeout: 120_000 }).toBe("ALADDIN");
    // the list's first unit, left again: wraps to its last
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.model), { timeout: 120_000 }).toMatch(/^(shown|placeholder)$/);
    await tap(page, 0, "Overlay Canvas/Cycle Buttons/Cycle Left Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.level), { timeout: 120_000 }).toBe(null);
  });

  test("left while it binds: the model it would have shown is not converted", async ({ page }) => {
    await open(page, "icons");
    await page.evaluate(() => window.unitDetails.leave());
    await expect(page.locator(".collection")).toBeVisible();
    await page.evaluate(() => window.unitDetails.release());
    await page.evaluate(() => window.unitDetails.reopen());
    await shown(page);
    expect(await page.evaluate(() => window.unitDetails.unitConversions())).toBe(1); // the reopened screen's only
  });

  test("a bind that fails is logged instead of loading for ever", async ({ page }) => {
    const errors = consoleErrors(page);
    await open(page, "icons");
    await page.evaluate(() => window.unitDetails.failLoc(true));
    await page.evaluate(() => window.unitDetails.release());
    await expect.poll(() => errors.join("\n"), { timeout: 120_000 }).toMatch(/no text for/);
    await expect(page.locator(".unit-details .notice")).toHaveCount(0); // logged, as the original logs a failure
  });

  test("LEVEL UP sent, the details left and opened again: no second request; the answer shows on the new screen", async ({ page }) => {
    // with the app package the loading scrim (its input blocker) takes every tap while the level up is out, as the
    // game's does: the details cannot be left then (the case is for a session without the scrims)
    test.skip(!!process.env.ARCANE_PLAYER_DIR, "the app package's loading scrim holds the screen while the request is out");
    await open(page);
    await tap(page, 0, "Overlay Canvas/Right Container/Training Container/Train Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.popup), LOADS).toBe("training");
    await page.evaluate(() => window.unitDetails.hold("train"));
    await tap(page, 2, "Overlay Canvas/Right Container/Slider Container/Train Button");
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.busy)).toBe(true);
    await tap(page, 1, "Overlay Canvas/Back Button"); // closes the popup
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.popup), LOADS).toBe(null);
    await tap(page, 1, "Overlay Canvas/Back Button"); // leaves
    await expect(page.locator(".collection")).toBeVisible();
    await page.evaluate(() => window.unitDetails.reopen());
    await expect(page.locator(".unit-details")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await shown(page);
    expect(await page.evaluate(() => window.__arcaneUnitDetails?.busy)).toBe(true);
    expect(await page.evaluate(() => window.__arcaneUnitDetails?.level)).toBe("LEVEL: 5");
    await tap(page, 0, "Overlay Canvas/Right Container/Training Container/Train Button"); // waits for the request out
    await page.evaluate(() => window.unitDetails.release());
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitDetails?.level)).toBe("LEVEL: 20");
    expect(await page.evaluate(() => window.__arcaneUnitDetails!)).toMatchObject({ busy: false, popup: null, power: "1,334" });
    expect(await page.evaluate(() => window.unitDetails.calls().filter((c) => c.rpc === "train_unit"))).toHaveLength(1);
  });

  test("a redraw that fails on a tap is logged: the gear view's slot, the ability view's level row", async ({ page }) => {
    const errors = consoleErrors(page);
    await open(page);
    await tap(page, 0, "Overlay Canvas/Gear Container/Gear Slot Container/#1");
    await expect(page.locator(".unit-gear")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneUnitGear?.tier), LOADS).toBe("GEAR TIER: 1");
    await page.evaluate(() => window.unitDetails.failLoc(true));
    await tap(page, 1, "Overlay Canvas/Main Scroll Container/Viewport/Content/Unit Model Container/Gear Slot Container/#2");
    await expect.poll(() => errors.join("\n")).toMatch(/no text for/);
    errors.length = 0;
    await page.evaluate(() => window.unitDetails.failLoc(false));
    await tap(page, 2, "Overlay Canvas/Back Button");
    await expect(page.locator(".unit-details")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await shown(page);
    await tap(page, 0, "Overlay Canvas/Ability Scroll View Canvas/Scroll View/Viewport/Content/#1");
    await expect(page.locator(".ability-upgrade")).toHaveAttribute("data-ready", "true", { timeout: 120_000 });
    await expect.poll(() => page.evaluate(() => window.__arcaneAbilityUpgrade?.currentLevel), LOADS).toBe("LVL 1");
    await page.evaluate(() => window.unitDetails.failLoc(true));
    await tap(page, 1, "Overlay Canvas/Cycle Right Button");
    await expect.poll(() => errors.join("\n")).toMatch(/no text for/);
  });
});
