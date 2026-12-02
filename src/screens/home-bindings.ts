// What the home screen shows from the player's data: node paths of the home view and the currency header (HUD) view,
// mapped to fields and the placeholders hidden at run time. Fixed labels come with the view (its localized-fields
// list, applied when it loads: ui/localize.ts); only dynamic texts are bound here. Paths start below each prefab's root
// and were read from the v29 prefabs (the opt-in real views test applies this table to them, so a path that does not
// exist fails there).
import type { Player } from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { abbreviated, fraction } from "../ui/number-format";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { HudTally, tallyParams } from "../motion/hud-tally";
import type { Tween } from "../motion/tween";
import type { Hidden } from "./bind";
import { bindLockableFeatures } from "./lockable-features";
import { applyHomeAdventureTile } from "./home-raids";
import type { BoundHud, HudEntry } from "./hud-config";
import { answerPointAt } from "./guide-targets";

export const HOME_VIEW = "ui_view_homeview";
/** the header with the currencies and the back / home / settings buttons, shown above every main screen */
export const HUD_VIEW = "ui_view_hudview";

/**
 * Item ids of the two header currencies. They come from the server's `player` response (Player.item_inventory, the
 * same ids arcane-server's inventory.GOLD and loot.GEMS use); the content set's gamedata names them in inventoryItem
 * (13: CURRENCY_GRIND, 31: CURRENCY_PREMIUM) with the icons below.
 */
export const GOLD = 13;
export const GEMS = 31;
const XP = "Overlay Canvas/PlayerXpContainer Container/PlayerXpContainer";
/**
 * Two ways the prefab shows the player at the top left: "PLAYER LEVEL 27" across the whole row (active in the prefab),
 * or the bare level number in the row's left fifth with the name beside it (both inactive). The original home screen
 * shows the first (measured on the device: portrait, "PLAYER LEVEL n", XP bar; no name), so the pair stays hidden;
 * its labels are still filled.
 */
export const LEVEL_PATH = `${XP}/text container/Player level (long)`;
export const SHORT_LEVEL_PATH = `${XP}/text container/Player level`;
export const NAME_PATH = `${XP}/text container/Player name`;

const WORLD = "Overlay Canvas/World Props Canvas/World Scroll View/Viewport/World Icons";
const LEFT = "Overlay Canvas/Left column";
/** the COLLECTION button at the left: opens the roster */
export const HOME_COLLECTION = `${LEFT}/Inventory`;
/** BATTLE at the bottom right: opens the battle mode selection (ADVENTURES, PVP MODES, FRIENDLY BRAWLS). */
export const HOME_BATTLE = "Overlay Canvas/Battle Button";


/** Placeholders of the home view the original code fills or hides at run time, hidden until their feature is wired. */
export const HOME_HIDDEN: readonly Hidden[] = [
  // world icons' unlocked parts: shown with their data once it answers (their locks: the view's lockable features)
  { path: `${WORLD}/Challenges/Unlocked`, why: "summoner challenge progress (\"10 / 10\") needs the daily challenges" },
  { path: `${WORLD}/Event/Event Title`, why: "event title and description need the event schedule" },
  { path: `${WORLD}/Event/Event Desc`, why: "event title and description need the event schedule" },
  { path: `${WORLD}/Event/Unlocked`, why: "the event timer and badge need the event schedule" },
  { path: `${WORLD}/Tower/Unlocked`, why: "tower progress (\"10 / 10\") needs the tower event" },
  { path: `${WORLD}/Koth/Unlocked`, why: "shown with the tournament's rank, battles and cooldown once home_koth answers (home-koth.ts)" },
  { path: `${WORLD}/Club War/Unlocked`, why: "the club war phase needs the club war state" },
  // buttons and widgets of features not wired yet
  { path: "Overlay Canvas/Vip Container", why: "shown by the VIP feature's lock and the player's VIP time (home-hud.ts)" },
  { path: `${LEFT}/Store/Indicator Banner Things`, why: "the store's FREE and offer wall banners: the game turns both off as home loads and never on" },
  { path: `${LEFT}/Passport Canvas`, why: "the passholder season is not loaded yet" },
  { path: "Overlay Canvas/Passport Season Widget", why: "the passholder season is not loaded yet (an empty frame without it)" },
  { path: "Overlay Canvas/Club Support", why: "shown with the club's requests the player can fulfil (home-club-support.ts)" },
  { path: "Overlay Canvas/Battle Button Bonus Loot Container", why: "the bonus loot timer: the game sets it with no time as home loads (hidden) and never again" },
  { path: "Overlay Canvas/Battle Button Limited Time Arena Container", why: "shown with a running arena's timer once the arenas answer (home-lta.ts)" },
];

/** the header's item list: the first template is copied once per currency, the second (inactive) one dropped */
export const HUD_GRID = "Overlay Canvas/Grid Container";
export const HUD_ITEM = "HudItemComponentV2";
export const HUD_ITEM_UNUSED = "HudItemComponent";
/** below each copied header item */
export const HUD_ITEM_HIDDEN: readonly Hidden[] = [{ path: "Bonus Indicator", why: "the bonus marker shows only while a currency bonus event runs" }];

export const HUD_BACK = "Overlay Canvas/Back Button";
export const HUD_HOME = "Overlay Canvas/Home Button";

export const HUD_SETTINGS = "Overlay Canvas/Settings Button";
/** the reward fly-up effect: plays only when items are granted */
export const HUD_FLYUP = "Flyup Particle Canvas";
/** below each header item: the + button, shown on items that can be bought */
export const HUD_ITEM_BUY = "PlusButton";


function count(player: Player, itemId: number): bigint {
  return player.itemInventory.filter((i) => i.id === BigInt(itemId)).reduce((n, i) => n + i.count, 0n);
}

/**
 * Fills the home view and the header from the player: level (and the hidden name label), gold and gems; hides the
 * placeholders listed above. The fixed labels were localized when the views loaded. `header`: the home entry of the
 * header table (hud-config.ts) resolved for the player.
 */
export function applyHomeBindings(
  views: { home: UiTree; hud: UiTree },
  player: Player,
  loc: Loc,
  header: BoundHud,
): void {
  const home = views.home.root;
  setText(home.find(LEVEL_PATH), loc.t("HOME_PLAYER_LEVEL", player.level));
  setActive(home.find(LEVEL_PATH), true);
  setText(home.find(SHORT_LEVEL_PATH), String(player.level));
  setText(home.find(NAME_PATH), player.username);
  setActive(home.find(SHORT_LEVEL_PATH), false);
  setActive(home.find(NAME_PATH), false);
  // the features' locks as the player has them (tiles, store, exchange, inbox, clubs), then the unlocked parts still
  // waiting for their data hidden
  bindLockableFeatures(views.home, player);
  for (const h of HOME_HIDDEN) setActive(home.find(h.path), false);
  applyHomeAdventureTile(views.home, player);
  applyHudBindings(views.hud, player, header);
}

/** the items each bound header shows, in order (a header not bound here: the currencies) */
const shownItems = new WeakMap<UiTree, readonly HudEntry[]>();
const entriesOf = (view: UiTree): readonly HudEntry[] => shownItems.get(view) ?? [];

/** The header's item showing inventory item `itemId` (its counter), if the bound header shows one. */
export function hudItemOf(view: UiTree, itemId: number): UiNode | undefined {
  const i = entriesOf(view).findIndex((e) => e.itemId === itemId);
  return i < 0 ? undefined : view.root.find(HUD_GRID).children[i];
}

/** Whether a tree of a scene is the currency header (a popup over a screen finds the header to fly rewards to). */
export const isHudTree = (tree: UiTree): boolean => tree.bundle === HUD_VIEW;

/** The inventory item of the header's item a tap hit (its counter or its + button), if any. */
export function hudItemAt(view: UiTree, on: readonly UiNode[]): number | null {
  const items = view.root.find(HUD_GRID).children;
  const i = items.findIndex((item) => item.active && on.some((n) => n === item || isBelow(n, item)));
  return i < 0 ? null : (entriesOf(view)[i]?.itemId ?? null);
}

const isBelow = (n: UiNode, root: UiNode): boolean => root.children.some((c) => c === n || isBelow(n, c));

/** An item's count as the header's label shows it: of its cap abbreviated from thousands ("20.72 K / 150 K"), else from millions ("4.75 M"). */
function countLabel(n: number | bigint, e: HudEntry): string {
  return e.max ? fraction(n, e.max, "thousands") : abbreviated(n);
}

/** each bound item's count on its label (by the item's node): a change counts from the shown count to the new one */
const tallies = new WeakMap<UiNode, HudTally>();

/** Shows 's count from the player on  (counting to it when it changed); the tweens that run for it. */
function showCount(item: UiNode, player: Player, e: HudEntry): Tween[] {
  let tally = tallies.get(item);
  if (!tally) {
    const label = item.find("Label");
    const c = item.components.find((x) => x.type === "HudItemComponent");
    tally = new HudTally(label, (n) => setText(label, countLabel(n, e)), tallyParams(c?.kind === "Other" ? c : undefined));
    tallies.set(item, tally);
  }
  tally.set(Number(e.count ?? count(player, e.itemId)));
  return tally.tweens;
}

/**
 * Fills the currency header from the player as a screen's entry of the header table resolved it (hud-config.ts
 * hudFor): its buttons (back or none at the left, home or settings at the right) and its items left to right, each with
 * its icon, its count (an energy against its cap) and the + button only on items that can be bought.
 */
export function applyHudBindings(view: UiTree, player: Player, header: BoundHud): void {
  const hud = view.root;
  const { shown, icons } = header;
  setActive(hud.find(HUD_BACK), shown.back);
  setActive(hud.find(HUD_HOME), shown.right === "home");
  setActive(hud.find(HUD_SETTINGS), shown.right === "settings");
  setActive(hud.find(HUD_FLYUP), false);
  const grid = hud.find(HUD_GRID);
  const template = grid.find(HUD_ITEM); // the second, inactive template of the prefab is dropped below
  shownItems.set(view, shown.items);
  grid.children = shown.items.map((e) => {
    const item = template.clone();
    setActive(item, true);
    showCount(item, player, e);
    for (const h of HUD_ITEM_HIDDEN) setActive(item.find(h.path), false);
    setActive(item.find(HUD_ITEM_BUY), !!e.buy);
    const icon = item.find("Icon").component("RawImage");
    const ref = icons.get(e.itemId);
    if (icon && ref) icon.texture = { bundle: ref.bundle, pathId: ref.pathId };
    return item;
  });
  // a guide step points at the icon of the item showing the grand campaign's or the expedition's energy
  answerPointAt(view, "HudView", (t) => {
    const itemId = t.kind === "*grand_energy_icon" ? shown.energies?.grandCampaign : shown.energies?.expedition;
    const i = itemId ? shown.items.findIndex((e) => e.itemId === itemId) : -1;
    return i < 0 ? undefined : grid.children[i]?.find("Icon");
  });
}

/** Shows the player's current counts in a header already bound (after a claim or a purchase changed them): a changed
 *  count counts to its new value; the tweens that run for it. */
export function refreshHudCounts(view: UiTree, player: Player, screen: { play(t: Tween): Tween }): void {
  const items = view.root.find(HUD_GRID).children;
  entriesOf(view).forEach((e, i) => {
    const item = items[i];
    if (item) for (const t of showCount(item, player, e)) if (t.isPlaying) screen.play(t);
  });
}

/**
 * Keeps a screen's currency header (every tree of its scene that is the header view) on the player's counts from now
 * on: after every change the session applies to the player (a response, a conversion, a push) the counts are set again
 * and the screen draws, then `after` runs (a screen rebinds its own state there), until the returned function is
 * called. Every screen that shows the header follows it with this one binding.
 */
export function followHud(
  session: { onPlayerChange(fn: () => void): () => void; player(): Promise<Player> },
  view: { readonly scene?: { trees: readonly UiTree[] } | undefined; draw(): void; play?(t: Tween): Tween },
  after: () => void = () => {},
): () => void {
  let stopped = false;
  const stop = session.onPlayerChange(() => {
    void session
      .player()
      .then((p) => {
        const trees = view.scene?.trees.filter((t) => t.bundle === HUD_VIEW) ?? [];
        if (stopped || !trees.length) return;
        for (const t of trees) refreshHudCounts(t, p, view.play ? { play: (tw) => view.play!(tw) } : { play: (tw) => tw });
        view.draw();
        after();
      })
      .catch(() => {}); // no player: nothing to show
  });
  return () => {
    stopped = true;
    stop();
  };
}

/** The texts the bound views show for the player (name, level row, gold, gems): read back for the E2E test hook. */
export interface HomeTexts {
  name: string;
  level: string;
  gold: string;
  gems: string;
  /** the header's energies ("61 / 150"), when shown */
  energy?: string[];
}

export function homeTexts(views: { home: UiTree; hud: UiTree }): HomeTexts {
  const home = views.home.root;
  const items = views.hud.root.find(HUD_GRID).children;
  const entries = entriesOf(views.hud);
  const label = (itemId: number) => textOf(items[entries.findIndex((c) => c.itemId === itemId)]!.find("Label"));
  const energy = entries.flatMap((e, i) => (e.max && items[i] ? [textOf(items[i].find("Label"))] : []));
  return { name: textOf(home.find(NAME_PATH)), level: textOf(home.find(LEVEL_PATH)), gold: label(GOLD), gems: label(GEMS), ...(energy.length ? { energy } : {}) };
}
