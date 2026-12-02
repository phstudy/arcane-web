// The currency header (HUD) of every screen: which buttons and items it shows, one declared entry per screen. Every
// screen that shows the header binds it from this table (applyHudBindings takes what `hudFor` resolves), so a screen
// without an entry does not compile, and tests/unit/hud-config.test.ts checks that every screen showing the header goes
// through it.
//
// How the original builds the header: a screen sets flags (the two currencies, the campaign energies, the elixir, a
// feature currency, the friend gift) and up to two items of its own (a campaign's energy, a store tab's cost item, a
// tower's ticket). The header then lays them out from the right in a fixed order: friend gift, elixir, gems, gold,
// grand-campaign coin, club-adventure coin, club coin, tower coin, arena token, mystery coin, VIP coin, campaign energy,
// grand campaign energy, the own items. The campaign energy shows only while a campaign that spends it is open (the
// villain or hero campaign), the grand campaign energy only while the grand campaign is open.
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";
import type { ImageRef } from "../ui/tree";

/** the feature currencies a header can show, by their key in the gamedata constants' currencyIds */
export type HudCurrency = "grind" | "premium" | "shardShop" | "social" | "pvp" | "tower" | "club" | "clubDungeon" | "grandCampaign";

/** What a screen's header shows. */
export interface HudConfig {
  /** the back button at the left (every screen but home) */
  readonly back: boolean;
  /** the button at the right: home, or settings on the home screen */
  readonly right: "home" | "settings";
  readonly currencies: readonly HudCurrency[];
  /** the campaign energy (while the villain or hero campaign is open) */
  readonly pveEnergy?: boolean;
  /** the grand campaign's energy (while the grand campaign is open) */
  readonly grandEnergy?: boolean;
  /** the elixir units train with */
  readonly trainingMaterial?: boolean;
  /** the friend gift coins against their cap */
  readonly friendGift?: boolean;
  /** the screen adds items of its own (`extra` of hudFor): energies, currencies or items for the state it shows */
  readonly own?: true;
}

/** the header a screen gets when it asks for none in particular: back, home, the campaign energy, gold, gems */
const STANDARD: HudConfig = { back: true, right: "home", currencies: ["grind", "premium"], pveEnergy: true };
/** a screen that shows only its own items */
const NONE: HudConfig = { back: true, right: "home", currencies: [] };

/** Every screen that shows the header, and what it shows there (behaviour spec: hud.md). */
export const HUD_SCREENS = {
  home: { ...STANDARD, back: false, right: "settings", grandEnergy: true },
  /** the collection's tabs: characters, spells, emotes, talismans */
  collection: { ...STANDARD, grandEnergy: true },
  /** unit details and its training (level up) */
  unitDetails: { back: true, right: "home", currencies: ["grind", "premium"], trainingMaterial: true },
  abilityUpgrade: STANDARD,
  unitGear: { ...STANDARD, grandEnergy: true },
  itemFind: { ...STANDARD, grandEnergy: true },
  sorcererStone: { back: true, right: "home", currencies: ["grind", "premium"] },
  inbox: STANDARD,
  profile: STANDARD,
  /** daily quests and the club quests tab */
  quests: { ...STANDARD, grandEnergy: true },
  passport: { ...STANDARD, grandEnergy: true },
  /** the social section: club list, chat */
  social: STANDARD,
  clubHub: { back: true, right: "home", currencies: ["grind", "premium", "club"] },
  friends: { back: true, right: "home", currencies: [], friendGift: true },
  /** summoner challenges and scheduled events */
  events: STANDARD,
  leaderboard: STANDARD,
  /** the campaign selector: the energies its listed campaigns spend (extra.energies) and gems */
  campaigns: { ...NONE, currencies: ["premium"], own: true },
  /** a campaign's map and its node details: the energies the campaign spends and its own items, gems */
  campaignMap: { ...NONE, currencies: ["premium"], own: true },
  /** squad select: gold, gems and the energy the battle costs (extra.energies) */
  squad: { ...STANDARD, pveEnergy: false, own: true },
  /** the arena and brawl mode selection */
  pvpModes: NONE,
  koth: { ...NONE, currencies: ["premium", "pvp"] },
  /** the store: gold, gems and the cost items of the selected tab's offers (extra.currencies) */
  store: { back: true, right: "home", currencies: ["grind", "premium"], own: true },
  /** the tower select and a tower: the tower currency; an event tower gems, its energy and the map's currency (extra) */
  towers: { ...NONE, own: true },
  /** a limited time arena: the squad header with the arena stamina (extra.items) */
  lta: { ...STANDARD, own: true },
  /**
   * club adventures (the club coin and the raids' start costs), a raid's tiers (the start cost), its details (its own
   * currency, then its tiers' start costs): the club's items against the club's totals (extra.items, extra.counts)
   */
  raids: { ...NONE, own: true },
  /** the club dungeon: the club coin its battles pay and its exchange spends */
  clubDungeon: { back: true, right: "home", currencies: ["club"] },
  /** the expedition: its energy against its cap, on the board also the expedition's XP item (extra.items) */
  expeditions: { ...NONE, own: true },
  clubWar: NONE,
  /** the news page: back and home only */
  news: NONE,
} as const satisfies Record<string, HudConfig>;

export type HudScreen = keyof typeof HUD_SCREENS;

/** Items a screen adds for the state it shows (only for a screen whose entry says `own`). */
export interface HudExtra {
  /** energies: the campaign or grand campaign energy set their flag, any other is an own item with its cap */
  energies?: readonly number[];
  /** currencies: a known feature currency sets its flag, any other is an own item */
  currencies?: readonly number[];
  /** own items as they are */
  items?: readonly number[];
  /** counts the header shows in place of the player's (a club item: the club's inventory) */
  counts?: ReadonlyMap<number, bigint>;
}

/**
 * an item the header shows: its count, or its count of `max` (an energy and its cap); `buy`: the + button beside it;
 * `count`: the count shown in place of the player's (a club item's)
 */
export interface HudEntry {
  itemId: number;
  max?: number;
  buy?: boolean;
  count?: bigint;
}

/** what a header shows, resolved for the player */
export interface HudShown {
  back: boolean;
  right: "home" | "settings";
  /** left to right */
  items: HudEntry[];
  /** the energies a guide step may point at in the header, by their item ids (hudShown sets them) */
  energies?: { grandCampaign: number; expedition: number };
}

export const HUD_TABLES = ["constants", "energyConstants", "inventoryItem", "unitTrainingTable"];

type Row = Record<string, unknown>;
const OWN_MAX = 2;

/** The energy kinds by item id with their cap table id. */
function energyKinds(gd: Gamedata): Map<number, { kind: string; table: number }> {
  const ids = (gd.single("constants").energyIds ?? {}) as Record<string, { itemId?: number; energyConstants?: number }>;
  return new Map(Object.entries(ids).map(([kind, e]) => [Number(e.itemId ?? 0), { kind, table: Number(e.energyConstants ?? 0) }]));
}

/** An energy's cap at the player's level: its table's entry for the level, the last past its end; 0 when it has none. */
function energyCap(gd: Gamedata, itemId: number, level: number): number {
  const table = energyKinds(gd).get(itemId)?.table;
  const levels = gd.byId("energyConstants").get(table ?? 0)?.levelConstants as { generatedCap?: number }[] | undefined;
  return levels?.length ? Number(levels[Math.min(level, levels.length - 1)]?.generatedCap ?? 0) : 0;
}

function currencyId(gd: Gamedata, c: HudCurrency): number {
  return Number(((gd.single("constants").currencyIds ?? {}) as Record<string, unknown>)[c] ?? 0);
}

/**
 * The header's items for a screen, left to right, as the original lays them out from its configuration (see the top of
 * this file). Pure: the tests check it against the original's screens.
 */
export function hudShown(screen: HudScreen, gd: Gamedata, player: Player, extra: HudExtra = {}): HudShown {
  const config: HudConfig = HUD_SCREENS[screen];
  const level = Number(player.level);
  const kinds = energyKinds(gd);
  const idOf = (kind: string) => [...kinds].find(([, k]) => k.kind === kind)?.[0] ?? 0;
  const currencies = new Set<HudCurrency>(config.currencies);
  let pve = !!config.pveEnergy;
  let grand = !!config.grandEnergy;
  const own: HudEntry[] = [];
  const addOwn = (e: HudEntry) => {
    if (e.itemId && own.length < OWN_MAX && !own.some((o) => o.itemId === e.itemId)) own.push(e);
  };
  const items = gd.byId("inventoryItem");
  const clubMax = new Map(
    (((gd.single("constants").currencyIds as Row | undefined)?.clubCurrencies ?? []) as { itemId?: number; maxClubTotal?: number }[]).map((c) => [Number(c.itemId ?? 0), Number(c.maxClubTotal ?? 0)]),
  );
  /** an own item's cap: an energy's for the level, a club item's club total */
  const ownMax = (itemId: number): number => (items.get(itemId)?.type === "ENERGY" ? energyCap(gd, itemId, level) : (clubMax.get(itemId) ?? 0));
  if (config.own) {
    for (const id of extra.energies ?? []) {
      if (id === idOf("grandCampaign")) grand = true;
      else if (id === idOf("pve")) pve = true;
      else addOwn({ itemId: id, buy: true });
    }
    const known = new Map((["grind", "premium", "shardShop", "social", "pvp", "tower", "club", "clubDungeon", "grandCampaign"] as const).map((c) => [currencyId(gd, c), c]));
    for (const id of extra.currencies ?? []) {
      const c = known.get(id);
      if (c) currencies.add(c);
      else addOwn({ itemId: id });
    }
    for (const id of extra.items ?? []) addOwn({ itemId: id });
  }
  const open = (name: string) => featureUnlocked(player, featureId(name));
  const constants = gd.single("constants");
  const training = Number((gd.table("unitTrainingTable")[0] as Row | undefined)?.trainingMaterial ?? 0);
  const gift = Number(constants.socialFriendFreeGift ?? 0);
  // right to left, as the header fills its slots
  const fromRight: HudEntry[] = [];
  const add = (e: HudEntry | null | false) => {
    if (e && e.itemId && !fromRight.some((x) => x.itemId === e.itemId)) fromRight.push(e);
  };
  const giftCap = Number(((constants.itemCaps ?? []) as { item?: unknown; cap?: unknown }[]).find((c) => Number(c.item) === gift)?.cap ?? 0);
  if (config.friendGift) add({ itemId: gift, ...(giftCap ? { max: giftCap } : {}) });
  if (config.trainingMaterial) add({ itemId: training, buy: true });
  if (currencies.has("premium")) add({ itemId: currencyId(gd, "premium"), buy: true });
  if (currencies.has("grind")) add({ itemId: currencyId(gd, "grind"), buy: true });
  for (const c of ["grandCampaign", "clubDungeon", "club", "tower", "pvp", "shardShop", "social"] as const) if (currencies.has(c)) add({ itemId: currencyId(gd, c) });
  const capped = (itemId: number): HudEntry => {
    const max = energyCap(gd, itemId, level);
    return { itemId, buy: true, ...(max ? { max } : {}) };
  };
  if (pve && (open("HERO_CAMPAIGN") || open("VILLAIN_CAMPAIGN"))) add(capped(idOf("pve")));
  if (grand && open("GRAND_CAMPAIGN")) add(capped(idOf("grandCampaign")));
  for (const o of own) {
    const max = ownMax(o.itemId);
    add({ ...o, ...(max ? { max } : {}) });
  }
  const shown = fromRight.reverse().map((e) => {
    const count = extra.counts?.get(e.itemId);
    return count === undefined ? e : { ...e, count };
  });
  return { back: config.back, right: config.right, items: shown, energies: { grandCampaign: idOf("grandCampaign"), expedition: idOf("expedition") } };
}

/** a resolved header with the icons of its items */
export interface BoundHud {
  shown: HudShown;
  icons: ReadonlyMap<number, ImageRef>;
}

/** The icons of a header's items (gamedata inventoryItem.icon, "<bundle>/<asset>"); one not located is left out. */
export async function hudIcons(assets: Pick<Assets, "named">, gd: Gamedata, items: readonly HudEntry[]): Promise<Map<number, ImageRef>> {
  const rows = gd.byId("inventoryItem");
  const icons = new Map<number, ImageRef>();
  await Promise.all(
    items.map(async ({ itemId }) => {
      const icon = String(rows.get(itemId)?.icon ?? "");
      const [bundle, name] = icon.split("/");
      if (!bundle || !name) return;
      try {
        icons.set(itemId, await assets.named(bundle, name));
      } catch (e) {
        console.warn(`header icon ${icon}:`, e);
      }
    }),
  );
  return icons;
}

/** A screen's header for the player: what it shows and the icons (the header's tables are loaded into `gd` first). */
export async function hudFor(assets: Pick<Assets, "named">, gd: Gamedata, player: Player, screen: HudScreen, extra?: HudExtra): Promise<BoundHud> {
  await gd.use(...HUD_TABLES);
  const shown = hudShown(screen, gd, player, extra);
  return { shown, icons: await hudIcons(assets, gd, shown.items) };
}
