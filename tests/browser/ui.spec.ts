import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { Pixel } from "./ui";

// uGUI drawing on a test page: a hand-built tree with a 9-sliced sprite, a tint, a canvas group and a mask, checked
// pixel by pixel. Opt-in: real views rendered from the content set (ARCANE_CONTENT_DIR, served by the dev server's
// test route) and saved under test-results/ for a person to compare with the original.

async function open(page: Page) {
  await page.goto("/tests/browser/ui.html");
  await expect(page).toHaveTitle("ready");
}

const near = (got: Pixel, want: Pixel, tolerance = 3) => got.every((v, i) => Math.abs(v - want[i]!) <= tolerance);

test("9-slice, tint, canvas group alpha, mask clipping and text land on the expected pixels", async ({ page }) => {
  await open(page);
  const { px, rich } = await page.evaluate(() => window.ui.synthetic());
  const RED: Pixel = [255, 0, 0, 255];
  const GREEN: Pixel = [0, 255, 0, 255];
  const BLUE: Pixel = [0, 0, 255, 255];
  const BG: Pixel = [0, 0, 0, 255];
  const check = (name: string, want: Pixel) => expect(near(px[name]!, want), `${name}: ${px[name]} vs ${want}`).toBe(true);
  // the frame: 200 × 100 at (10, 10), sprite 6 × 6 with a 2 px border drawn 4 px wide (ppu 50 against 100)
  check("frame corner", RED);
  check("frame corner inner", RED);
  check("frame top edge", GREEN);
  check("frame left edge", GREEN);
  check("frame centre", BLUE);
  check("frame bottom right", RED);
  check("outside frame", BG);
  // tinted (multiplied) by (1, 0.5, 0) at half alpha in a canvas group
  check("tinted", [128, 64, 0, 255]);
  check("tinted frame centre", [255, 128, 0, 255]);
  check("tinted frame corner", [255, 128, 0, 255]);
  // a red box twice the width of its RectMask2D parent: clipped at the mask's edge
  check("masked inside", RED);
  check("masked outside", BG);
  // a white label: some of its pixels are lit, none outside its rect
  expect(px["text lit"]![0]).toBeGreaterThan(0);
  check("text outside", BG);
  // colour tags: each run in its colour (a nested tag's own, back to the label's after the last </color>)
  expect(rich.red.n).toBeGreaterThan(50);
  expect(rich.green.n).toBeGreaterThan(50);
  expect(rich.white.n).toBeGreaterThan(50);
  expect(rich.red.x).toBeLessThan(rich.green.x);
  expect(rich.green.x).toBeLessThan(rich.white.x);
  // no blue run: the nested tag's colour wins (the rest are glyph edges blended with the background)
  expect(rich.blue.n).toBe(0);
  // the label's alpha applies once: a white label at half alpha peaks at half
  check("half lit", [128, 128, 128, 255]);
});

test("real views render from the content set", async ({ page, browserName }) => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(180_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  const views = [
    // the unit list with 18 copies of its list item, as the view fills it
    { bundle: "ui_view_unitlistview", list: { content: "Overlay Canvas/Scroll View Canvas/Scroll View/Viewport/Content", ref: "_listItem", count: 18 } },
    { bundle: "ui_view_homeview" },
    // list grids whose cells take their item's size (the item prefab's own rect)
    { bundle: "ui_view_battlevictoryview", list: { content: "Overlay Canvas/Scroll View Canvas/Scroll View/Viewport/Content", ref: "_listItem", count: 4 } },
    { bundle: "ui_view_battledefeatview" },
    { bundle: "ui_view_abilityupgradeview" }, // its lists keep their item inline
  ];
  for (const { bundle, list } of views) {
    const out = await page.evaluate(([b, l]) => window.ui.real(b, 2400, 1080, l), [bundle, list] as const);
    expect(out.nodes).toBeGreaterThan(10);
    expect(out.images).toBeGreaterThan(5);
    writeFileSync(`test-results/${bundle}.png`, Buffer.from(out.png.split(",")[1]!, "base64"));
  }
});

test("the home screen binds the player to the real views", async ({ page, browserName }) => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(180_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  // applying the binding table throws if any of its paths is missing from the real prefabs
  const { png, texts } = await page.evaluate(() => window.ui.home(2400, 1080));
  writeFileSync("test-results/home_bound.png", Buffer.from(png.split(",")[1]!, "base64"));
  // the fixed labels come from the view's localized-fields list: their Loc texts, no editor placeholder left
  expect(texts).toEqual(expect.arrayContaining(["COLLECTION", "STORE", "EXCHANGE", "SOCIAL", "CLUB CONQUEST", "BATTLE", "DAILY QUESTS", "PLAYER LEVEL 27", "JOIN NOW"]));
  // the header: the campaign energy (count / its cap at level 27) ahead of the currencies; the chat preview's line
  expect(texts.some((t) => /^61 \/ \d+$/.test(t))).toBe(true);
  expect(texts.some((t) => t.includes("[Ann]") && t.includes("hello"))).toBe(true);
  expect(texts.filter((t) => /MORE TEXT|TXT|PLACEHOLDER|LOREM/i.test(t))).toEqual([]);
});

test("the collection binds every obtainable unit and the filter / sort popup to the real views", async ({ page, browserName }) => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(180_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  // applying the binding table throws if any of its paths is missing from the real prefabs
  const out = await page.evaluate(() => window.ui.roster(2400, 1080));
  expect(out.texts.header).toBe("CHARACTERS (12 / 182)");
  expect(out.texts.cards).toHaveLength(182);
  // the unit whose shards are on hand leads (not locked, its shards over the 50 it needs), then the owned ones
  expect(out.texts.cards[0]).toMatchObject({ level: "1", locked: false, label: "200 / 50" });
  expect(out.texts.cards[1]).toEqual({ level: "90", stars: 7, gearTier: "10", label: "MAXED", locked: false, badge: false, favorite: false });
  // then the rest by unlock rarity, highest first (5 stars: 10 + 15 + 25 + 30 + 65 shards)
  expect(out.texts.cards[13]).toMatchObject({ level: "1", gearTier: "", locked: true, label: "0 / 145", stars: 5 });
  writeFileSync("test-results/roster_bound.png", Buffer.from(out.png.split(",")[1]!, "base64"));
  const popup = await page.evaluate(() => window.ui.roster(2400, 1080, true));
  expect(popup.popup.filters.slice(0, 4)).toEqual(["ALL", "FAVORITES", "UNLOCKED", "LOCKED"]);
  expect(popup.popup.sorts).toEqual(["DEFAULT", "RARITY", "LEVEL", "GEAR TIER", "OFFENSE", "DEFENSE", "HEALTH", "RECOVERY", "CRIT CHANCE", "CRIT POWER", "SPEED", "POTENCY", "TENACITY", "PRECISION", "EVASION"]);
  expect([popup.popup.filter, popup.popup.sort]).toEqual([-1, 3]);
  expect(popup.titles).toEqual(["SELECT FILTER", "SELECT SORT"]);
  writeFileSync("test-results/roster_popup_bound.png", Buffer.from(popup.png.split(",")[1]!, "base64"));
});

test("the campaign selector, a campaign's map, a node's details and the squad select bind to the real views", async ({ page, browserName }) => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(240_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  const save = (name: string, png: string) => writeFileSync(`test-results/${name}.png`, Buffer.from(png.split(",")[1]!, "base64"));
  // applying the binding tables throws if any of their paths is missing from the real prefabs
  const selector = await page.evaluate(() => window.campaigns.selector(2400, 1080));
  save("campaigns_bound", selector.png);
  expect(selector.cards).toEqual([
    { name: "GRAND CAMPAIGN", stars: "0 / 231", locked: false },
    { name: "HEROES CAMPAIGN", stars: "15 / 213", locked: false },
    { name: "VILLAINS CAMPAIGN", stars: "0 / 231", locked: true },
    { name: "ASCENSION CAMPAIGN", stars: "0 / 105", locked: true },
    { name: "INFERNO CAMPAIGN", stars: "0 / 105", locked: true },
  ]);

  const map = await page.evaluate(() => window.campaigns.map(2400, 1080));
  save("campaign_map_bound", map.png);
  expect(map.texts.maps.slice(0, 3)).toEqual([
    { stage: "STAGE 1", stars: "15 / 18", locked: false },
    { stage: "STAGE 2", stars: "0 / 18", locked: false },
    { stage: "STAGE 3", stars: "0 / 27", locked: true },
  ]);
  expect(map.texts.tiles.slice(0, 7)).toEqual([
    { marker: "1-1", name: "1-A", stars: 3, locked: false },
    { marker: "1-2", name: "1-B", stars: 3, locked: false },
    { marker: "1-3", name: "1-C", stars: 2, locked: false },
    { marker: "1-4", name: "1-D", stars: 3, locked: false },
    { marker: "1-5", name: "1-E", stars: 1, locked: false },
    { marker: "1-6", name: "1-F", stars: 3, locked: false },
    { marker: "2-1", name: "2-A", stars: 0, locked: false },
  ]);

  const node = await page.evaluate(() => window.campaigns.node(2400, 1080));
  save("node_details_bound", node.png);
  expect(node.texts).toEqual({ title: "1-A", enemies: ["7", "7", "7", "7"], boss: "7", rewards: ["1ST 2", "1", "550", "10", "24", "6"], battle: "BATTLE", panel: null });

  const squad = await page.evaluate(() => window.campaigns.squad(2400, 1080));
  save("squad_bound", squad.png);
  expect(squad.texts).toMatchObject({ units: ["90", "90", "90", null, null], leader: 0, spells: ["4", null], battle: "BATTLE", cost: "6" });
  // the hero campaign asks a full squad of heroes: a full squad and categories alone are no requirements the panel
  // lists (it hides), as the game builds the panel
  expect(squad.texts.requirements).toBe("");
  save("squad_picker_bound", (await page.evaluate(() => window.campaigns.squad(2400, 1080, true))).png);
});

test("the event view binds a group, its events and an event's tiers to the real view", async ({ page, browserName }) => {
  test.skip(!process.env.ARCANE_CONTENT_DIR, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(240_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  const save = (name: string, png: string) => writeFileSync(`test-results/${name}.png`, Buffer.from(png.split(",")[1]!, "base64"));
  // the bindings throw if any of their paths is missing from the real prefab
  const groups = await page.evaluate(() => window.events.render("groups", 2400, 1080));
  save("events_groups_bound", groups.png);
  expect(groups.texts.title).toBe("EVENTS");
  expect(groups.texts.groups).toHaveLength(1);
  const list = await page.evaluate(() => window.events.render("events", 2400, 1080));
  save("events_list_bound", list.png);
  expect(list.texts.events).toEqual([{ name: expect.any(String), stars: "5 / 9" }]);
  const tiers = await page.evaluate(() => window.events.render("tiers", 2400, 1080));
  save("events_tiers_bound", tiers.png);
  expect(tiers.texts.tiers.map((t) => [t.stars, t.battle, t.chest ?? ""])).toEqual([
    [3, true, ""],
    [2, true, ""],
    [0, false, "claimable"],
    [0, false, ""],
  ]);
  expect(tiers.texts.completed).toBe("1 / 2");
});
