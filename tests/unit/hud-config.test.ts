import { create } from "@bufbuild/protobuf";
import { motion } from "../../src/motion/clock";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import { Loc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import { applyHudBindings, HUD_GRID, HUD_ITEM, HUD_ITEM_BUY, HUD_ITEM_UNUSED, refreshHudCounts } from "../../src/screens/home-bindings";
import { HUD_SCREENS, HUD_TABLES, hudShown, type HudScreen } from "../../src/screens/hud-config";
import { build, label, view } from "../support/ui-tree";

// The header of every screen comes from one table (hud-config.ts), laid out as the original lays it out.

const GOLD = 13;
const GEMS = 31;
const ELIXIR = 26;
const PVE = 900;
const GRAND = 901;
const ASCENSION = 902;
const INFERNO = 903;
const ARENA = 50;
const GRAND_COIN = 51;
const GIFT = 60;
const TOKEN = 70;
const CLUB_TICKET = 71;
const tables: Record<string, unknown> = {
  constants: [
    {
      currencyIds: { grind: GOLD, premium: GEMS, pvp: ARENA, grandCampaign: GRAND_COIN, club: 52, clubCurrencies: [{ itemId: CLUB_TICKET, maxClubTotal: 150000 }] },
      energyIds: {
        pve: { itemId: PVE, energyConstants: 1 },
        grandCampaign: { itemId: GRAND, energyConstants: 1 },
        ascension: { itemId: ASCENSION, energyConstants: 2 },
        inferno: { itemId: INFERNO, energyConstants: 2 },
      },
      socialFriendFreeGift: GIFT,
      itemCaps: [{ item: GIFT, cap: 100 }],
    },
  ],
  energyConstants: [
    { id: 1, levelConstants: [{ generatedCap: 61 }, { generatedCap: 150 }] },
    { id: 2, levelConstants: [{ generatedCap: 130 }] },
  ],
  inventoryItem: [
    { id: PVE, type: "ENERGY" },
    { id: GRAND, type: "ENERGY" },
    { id: ASCENSION, type: "ENERGY" },
    { id: INFERNO, type: "ENERGY" },
    { id: TOKEN, type: "CURRENCY" },
    { id: CLUB_TICKET, type: "CURRENCY" },
  ],
  unitTrainingTable: [{ id: 1, trainingMaterial: ELIXIR }],
};
const gd = () => Gamedata.load({ tables: async (names) => Object.fromEntries(names.map((n) => [n, tables[n]])) }, new Loc(new Map()), HUD_TABLES);
const player = (features: string[] = [], items: Record<number, number> = {}): Player =>
  create(PlayerSchema, {
    level: 1n,
    unlockedFeatures: features.map((f) => BigInt(featureId(f))),
    itemInventory: Object.entries(items).map(([id, count]) => create(InventoryItemSchema, { id: BigInt(id), count: BigInt(count) })),
  });
/** the items left to right as `id[/max][+]` */
const shown = async (screen: HudScreen, p: Player, extra?: Parameters<typeof hudShown>[3]) =>
  hudShown(screen, await gd(), p, extra).items.map((e) => `${e.itemId}${e.max ? `/${e.max}` : ""}${e.buy ? "+" : ""}`);

test("home: settings at the right, no back; the grand campaign energy (once open), gold, gems", async () => {
  const g = await gd();
  expect(hudShown("home", g, player()).back).toBe(false);
  expect(hudShown("home", g, player()).right).toBe("settings");
  expect(await shown("home", player())).toEqual(["13+", "31+"]);
  expect(await shown("home", player(["GRAND_CAMPAIGN"]))).toEqual(["901/150+", "13+", "31+"]);
  // the campaign energy needs the villain or hero campaign open; the grand campaign's sits left of it
  expect(await shown("home", player(["GRAND_CAMPAIGN", "HERO_CAMPAIGN"]))).toEqual(["901/150+", "900/150+", "13+", "31+"]);
});

test("the screens that show the standard header: back and home, gold and gems, the campaign energy once open", async () => {
  for (const s of ["inbox", "profile", "abilityUpgrade", "social", "events", "leaderboard"] as const) {
    expect(hudShown(s, await gd(), player()).right, s).toBe("home");
    expect(await shown(s, player(["GRAND_CAMPAIGN"])), s).toEqual(["13+", "31+"]);
    expect(await shown(s, player(["VILLAIN_CAMPAIGN"])), s).toEqual(["900/150+", "13+", "31+"]);
  }
  for (const s of ["collection", "quests", "passport", "unitGear", "itemFind"] as const) expect(await shown(s, player(["GRAND_CAMPAIGN"])), s).toEqual(["901/150+", "13+", "31+"]);
});

test("unit details: gold, gems and the elixir, no energy; the sorcerer stone gold and gems only", async () => {
  expect(await shown("unitDetails", player(["GRAND_CAMPAIGN", "HERO_CAMPAIGN"]))).toEqual(["13+", "31+", "26+"]);
  expect(await shown("sorcererStone", player(["GRAND_CAMPAIGN", "HERO_CAMPAIGN"]))).toEqual(["13+", "31+"]);
});

test("feature currencies have no +: the tournament's arena token and gems; the club hub's club coin; the friend gift against its cap", async () => {
  expect(await shown("koth", player(["GRAND_CAMPAIGN"]))).toEqual(["50", "31+"]);
  expect(await shown("clubHub", player())).toEqual(["52", "13+", "31+"]);
  expect(await shown("friends", player())).toEqual(["60/100"]);
  expect(await shown("pvpModes", player(["GRAND_CAMPAIGN"]))).toEqual([]);
});

test("campaigns: the energies the listed campaigns spend (own ones first, the last added leftmost), then gems", async () => {
  expect(await shown("campaigns", player(["GRAND_CAMPAIGN"]), { energies: [ASCENSION, INFERNO, GRAND] })).toEqual(["903/130+", "902/130+", "901/150+", "31+"]);
  // the grand energy only while the grand campaign is open
  expect(await shown("campaigns", player(), { energies: [GRAND] })).toEqual(["31+"]);
  // a campaign map: its own header item (the grand campaign coin) left of its energy
  expect(await shown("campaignMap", player(["GRAND_CAMPAIGN"]), { energies: [GRAND], items: [GRAND_COIN] })).toEqual([`${GRAND_COIN}`, "901/150+", "31+"]);
});

test("at most two own items; a store tab's cost items: known currencies by their place, others as own items", async () => {
  expect(await shown("campaigns", player(), { energies: [ASCENSION, INFERNO, 904] })).toEqual(["903/130+", "902/130+", "31+"]);
  expect(await shown("store", player(), { currencies: [GOLD, GRAND_COIN, TOKEN, GOLD] })).toEqual([`${TOKEN}`, `${GRAND_COIN}`, "13+", "31+"]);
  // a club item against the club's total
  expect(await shown("raids", player(), { items: [CLUB_TICKET] })).toEqual([`${CLUB_TICKET}/150000`]);
});

test("the own-item screens: a raid's currency then its tiers' start cost (shown right to left); an energy against its cap, no +", async () => {
  // a raid's details: its own currency, then its tiers' start cost: the start cost at the left
  expect(await shown("raids", player(), { items: [TOKEN, CLUB_TICKET, CLUB_TICKET] })).toEqual([`${CLUB_TICKET}/150000`, `${TOKEN}`]);
  // the expedition's energy: its count of its cap, no + (an item of the screen's own, not a campaign energy)
  expect(await shown("expeditions", player(), { items: [ASCENSION] })).toEqual(["902/130"]);
  // a tower event: gems, the tower event energy (its cap) and the map's currency at the left
  expect(await shown("towers", player(), { currencies: [GEMS], items: [INFERNO, TOKEN] })).toEqual([`${TOKEN}`, "903/130", "31+"]);
  // the standard tower: the tower currency
  expect(await shown("towers", player(), { currencies: [ARENA] })).toEqual([`${ARENA}`]);
});

test("squad select: gold, gems and the energy the battle costs", async () => {
  expect(await shown("squad", player(["GRAND_CAMPAIGN", "HERO_CAMPAIGN"]))).toEqual(["13+", "31+"]);
  expect(await shown("squad", player(["GRAND_CAMPAIGN"]), { energies: [GRAND] })).toEqual(["901/150+", "13+", "31+"]);
  expect(await shown("squad", player(), { energies: [ASCENSION] })).toEqual(["902/130+", "13+", "31+"]);
});

test("the bound header: counts (an energy against its cap), the + only where the item can be bought, refreshed in place", async () => {
  const hud = view(
    "ui_view_hudview",
    build("HudView", {
      [`${HUD_GRID}/${HUD_ITEM}/Label`]: [label("0")],
      [`${HUD_GRID}/${HUD_ITEM}/Icon`]: [],
      [`${HUD_GRID}/${HUD_ITEM}/${HUD_ITEM_BUY}`]: [],
      [`${HUD_GRID}/${HUD_ITEM}/Bonus Indicator`]: [],
      [`${HUD_GRID}/${HUD_ITEM_UNUSED}/Label`]: [],
      "Overlay Canvas/Back Button": [],
      "Overlay Canvas/Home Button": [],
      "Overlay Canvas/Settings Button": [],
      "Flyup Particle Canvas": [],
    }),
  );
  const p = player(["GRAND_CAMPAIGN"], { [GRAND]: 61, [ARENA]: 3, [GEMS]: 100 });
  applyHudBindings(hud, p, { shown: hudShown("koth", await gd(), p), icons: new Map() });
  const items = () => hud.root.find(HUD_GRID).children;
  const labels = () => items().map((c) => (c.find("Label").component("Text") as { text: string }).text);
  expect(labels()).toEqual(["3", "100"]);
  expect(items().map((c) => c.find(HUD_ITEM_BUY).active)).toEqual([false, true]);
  applyHudBindings(hud, p, { shown: hudShown("collection", await gd(), p), icons: new Map() });
  expect(labels()).toEqual(["61 / 150", "0", "100"]);
  refreshHudCounts(hud, player([], { [GRAND]: 62, [GOLD]: 21500, [GEMS]: 90 }), { play: (t) => t });
  motion.update(5); // a changed count counts to its new value
  expect(labels()).toEqual(["62 / 150", "21,500", "90"]);
  // a count of a cap abbreviated from thousands, a club item's count the club's (not the player's); a plain count from millions
  const club = player([], { [GOLD]: 27348, [CLUB_TICKET]: 5 });
  applyHudBindings(hud, club, { shown: hudShown("raids", await gd(), club, { items: [TOKEN, CLUB_TICKET], counts: new Map([[CLUB_TICKET, 20_729n]]) }), icons: new Map() });
  expect(labels()).toEqual(["20.72 K / 150 K", "0"]);
  refreshHudCounts(hud, club, { play: (t) => t });
  motion.update(5);
  expect(labels()).toEqual(["20.72 K / 150 K", "0"]);
  applyHudBindings(hud, club, { shown: { back: true, right: "home", items: [{ itemId: GOLD }, { itemId: GEMS }] }, icons: new Map() });
  expect(labels()).toEqual(["27,348", "0"]);
  applyHudBindings(hud, player([], { [GOLD]: 12_345_678 }), { shown: { back: true, right: "home", items: [{ itemId: GOLD }] }, icons: new Map() });
  expect(labels()).toEqual(["12.34 M"]);
});

// The check: every screen that shows the header resolves it from the table, and every entry is used.
test("every screen showing the header binds it through its entry of the table", () => {
  const dir = join(__dirname, "../../src/screens");
  const sources = readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => ({ f, src: readFileSync(join(dir, f), "utf8") }));
  const showing = sources.filter(({ f, src }) => f !== "home-bindings.ts" && /\bHUD_VIEW\b/.test(src));
  for (const { f, src } of showing) expect(/\bhudFor\(|\bloadSocialFrame\(/.test(src), `${f} shows the header: bind it with hudFor(…, "<screen>") (hud-config.ts)`).toBe(true);
  const keys = new Set<string>();
  for (const { f, src } of sources) for (const m of f === "hud-config.ts" ? [] : src.matchAll(/(?:hudFor\([^;]*?|loadSocialFrame\(session, "\w+", )"(\w+)"/g)) keys.add(m[1]!);
  expect([...keys].sort()).toEqual(Object.keys(HUD_SCREENS).sort());
});
