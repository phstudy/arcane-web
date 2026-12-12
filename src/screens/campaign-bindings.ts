// What the campaign selector and a campaign's map show (campaign-data.ts), bound onto the original prefabs: the
// selector view with its list items (campaign cards, group tabs), the campaign view (title, map buttons) and the
// campaign's world (cmp_<campaign>/world), whose scroll content holds one marker per battle, named "<map>-<node>"
// (1-based; "… H" for the Elite path, "<map>-Reward" for the map's chest). The original puts a tile prefab (the
// world's battle / boss archetype) on each marker of the normal path; the marker names were checked against the
// world's own map fields (CampaignWorld._mapFields[map].NormalPath.Nodes[node].BattleTileMarkers) for every v29
// campaign world. Paths start below each prefab's root and were read from the v29 prefabs (the opt-in real render
// applies them, so a path that does not exist fails there).
import type { Loc } from "../content/loc";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, prefabOf, setTexture, showTexture, type Hidden } from "./bind";
import { applyTabLook } from "./tab-look";
import type { CampaignCard, CampaignGroup, CampaignMap, Ident, StarTotal } from "./campaign-data";
import { applyChestTiles, isChestMarker, type Chest } from "./campaign-chests";
import { applyGlow, glowColors } from "./campaign-marker";

export const SELECTOR_VIEW = "ui_view_campaignselectorview";
export const CAMPAIGN_VIEW = "ui_view_campaignview";

const AREA = "Overlay Canvas/Content Area";
export const SELECTOR = {
  title: "Overlay Canvas/Title",
  /** the group tabs' scroll view (list item: CampaignGroupTab) */
  tabs: `${AREA}/Tabs Scroll View Canvas/Scroll View`,
  /** the campaign cards' scroll view (list item: CampaignSelectorListItem) */
  cards: `${AREA}/Campaign Scroll View Canvas/Scroll View`,
  /** the star counts: a background and four StarCountWidgets (Icon, Count) */
  stars: `${AREA}/Stars Display/Horizontal`,
} as const;
const CONTENT = "Viewport/Content";

const TIER = "Tier Container";
/** below each campaign card */
export const CARD = {
  image: `${TIER}/Image`,
  locked: `${TIER}/Locked`,
  /** the banner beside the lock, and its text (what the campaign needs) */
  lockBar: `${TIER}/Locked/GameObject`,
  lockText: `${TIER}/Locked/Locked Text`,
  starsLabel: `${TIER}/Stars/Locked Text`,
  starIcon: `${TIER}/Stars/Image`,
  /** four "Showcase Item"s, each with InventoryItemIconWidget/Icon */
  rewards: `${TIER}/Bottom Container/Rewards`,
  name: `${TIER}/Bottom Container/Name`,
  /** the bonus loot banners: the first on an open campaign, the second on one not open yet */
  bonusOpen: `${TIER}/Bonus Banner 1`,
  bonusLocked: `${TIER}/Bonus Banner 2`,
} as const;
export const CARD_HIDDEN: readonly Hidden[] = [
  { path: `${TIER}/Locked/Locked Timer`, why: "the unlock countdown is for campaigns that open at a set time; none of the v29 campaigns is timed" },
  { path: `${TIER}/Energy Cost`, why: "the energy pips show an event campaign's entry cost; campaigns charge per battle" },
  { path: `${TIER}/Preview`, why: "the preview countdown is for campaigns shown before they start" },
  { path: "New Marker", why: "the new marker needs the seen-campaigns state the original keeps on the device" },
];
/** below each showcase reward of a card */
export const SHOWCASE_HIDDEN: readonly Hidden[] = [
  { path: "InventoryItemIconWidget/Overlay 1", why: "the icon widget's overlays are set per item kind at run time; empty they draw white" },
  { path: "InventoryItemIconWidget/Overlay 2", why: "the icon widget's overlays are set per item kind at run time; empty they draw white" },
];
export const TAB = { title: "Text Layout/Title", icon: "Text Layout/Small Icon" } as const;

export interface SelectorData {
  groups: readonly CampaignGroup[];
  /** the selected group's campaigns */
  cards: readonly CampaignCard[];
  totals: readonly StarTotal[];
  /** the star icon a card shows (its star type's item icon) */
  starIcon(card: CampaignCard): string;
  /** an item's gamedata icon */
  itemIcon(itemId: number): string | undefined;
}

/** Every gamedata icon the selector draws, to locate them first. */
export function selectorIcons(data: SelectorData): string[] {
  return [
    ...data.groups.map((g) => g.icon),
    ...data.totals.map((t) => t.icon),
    ...data.cards.flatMap((c) => [c.image, data.starIcon(c), ...c.showcaseItems.map((i) => data.itemIcon(i) ?? "")]),
  ].filter(Boolean);
}

/** Binds the selector: the group tabs (`selected`, a group id, in its selected look), the campaign cards. */
export function applySelectorBindings(view: UiTree, data: SelectorData, loc: Loc, icons: ReadonlyMap<string, ImageRef>, selected = data.groups[0]?.id): void {
  const root = view.root;
  setText(root.find(SELECTOR.title), loc.t("CAMPAIGNS"));

  const tab = listItemOf(view, SELECTOR.tabs);
  root.find(`${SELECTOR.tabs}/${CONTENT}`).children = data.groups.map((g) => {
    const item = tab.clone();
    setActive(item, true);
    setText(item.find(TAB.title), loc.t(g.nameKey));
    showTexture(item.find(TAB.icon), icons.get(g.icon));
    applyTabLook(item, item, g.id === selected);
    return item;
  });

  const card = listItemOf(view, SELECTOR.cards);
  root.find(`${SELECTOR.cards}/${CONTENT}`).children = data.cards.map((c) => {
    const item = card.clone();
    setActive(item, true);
    setText(item.find(CARD.name), loc.t(c.nameKey));
    showTexture(item.find(CARD.image), icons.get(c.image));
    setActive(item.find(CARD.locked), !c.unlocked);
    // what a locked campaign needs: the player level gamedata names; the server's own rules (e.g. the villains
    // campaign's) have no text, so the lock shows alone
    const needs = !c.unlocked && c.requiredLevel > 0;
    setActive(item.find(CARD.lockBar), needs);
    setActive(item.find(CARD.lockText), needs);
    if (needs) setText(item.find(CARD.lockText), loc.t("CAMPAIGN_REQUIRES_LEVEL", c.requiredLevel));
    setText(item.find(CARD.starsLabel), `${c.stars} / ${c.maxStars}`);
    showTexture(item.find(CARD.starIcon), icons.get(data.starIcon(c)));
    item.find(CARD.rewards).children.forEach((slot, i) => {
      const id = c.showcaseItems[i];
      const ref = id === undefined ? undefined : icons.get(data.itemIcon(id) ?? "");
      setActive(slot, showTextureOk(slot.find("InventoryItemIconWidget/Icon"), ref));
      hide(slot, SHOWCASE_HIDDEN);
    });
    hide(item, CARD_HIDDEN);
    setActive(item.find(CARD.bonusOpen), !!c.bonus && c.unlocked);
    setActive(item.find(CARD.bonusLocked), !!c.bonus && !c.unlocked);
    return item;
  });

  starWidgets(view).forEach((widget, i) => {
    const t = data.totals[i];
    setActive(widget, t !== undefined);
    if (!t) return;
    setText(widget.find("Count"), String(t.count));
    showTexture(widget.find("Icon"), icons.get(t.icon));
  });
}

/** the star count widgets (StarCountWidget: Icon, Count), in order */
export function starWidgets(view: UiTree): UiNode[] {
  return view.root.find(SELECTOR.stars).children.filter((c) => c.components.some((x) => x.type === "StarCountWidget"));
}

function showTextureOk(node: UiNode, ref: ImageRef | undefined): boolean {
  showTexture(node, ref);
  return node.active;
}

/** What each card shows: read back for tests and the end-to-end hook. */
export function selectorTexts(view: UiTree): { name: string; stars: string; locked: boolean }[] {
  return view.root.find(`${SELECTOR.cards}/${CONTENT}`).children.map((item) => ({
    name: textOf(item.find(CARD.name)),
    stars: textOf(item.find(CARD.starsLabel)),
    locked: item.find(CARD.locked).active,
  }));
}

// ---- a campaign's map ------------------------------------------------------------------------------------------

export const VIEW = {
  title: "Overlay Canvas/Title",
  mapSelector: "Overlay Canvas/Map Selector",
  /** one map button per map (the layout's only child is the archetype) */
  mapButtons: "Overlay Canvas/Map Selector/Map Selector Layout",
  /** opens the campaign's info popup */
  info: "Overlay Canvas/Map Selector/Info button",
  /** the book: opens the collection */
  roster: "Overlay Canvas/Map Selector/roster_btn",
  /** the card pack: the campaign's store (its store tabs alone); shown only while the store has one of them */
  store: "Overlay Canvas/Map Selector/Store Button",
} as const;
const ROOT = "Selected Offset Root";
export const MAP_BUTTON = {
  stage: `${ROOT}/Unlocked Root/Stage Label`,
  stars: `${ROOT}/Unlocked Root/Stars Label`,
  starIcon: `${ROOT}/Unlocked Root/Star Icon`,
  unlocked: `${ROOT}/Unlocked Root`,
  lock: `${ROOT}/Lock`,
  lockNumber: `${ROOT}/Lock/Stage Number`,
} as const;
/** the club support button (asking the club for energy): its request and claim buttons and its timer */
export const SUPPORT = {
  root: "Overlay Canvas/ClubSupportRequestButton",
  request: "Overlay Canvas/ClubSupportRequestButton/Request Button",
  claim: "Overlay Canvas/ClubSupportRequestButton/Claim Button",
  timer: "Overlay Canvas/ClubSupportRequestButton/Timer Container",
} as const;
/** the bonus loot info button (shown while a bonus loot runs in the campaign): it opens the bonus loot details */
export const BONUS_INFO = "Overlay Canvas/Map Selector/Bonus Loot info button";

/** in the world prefab */
export const WORLD = {
  /** the horizontal scroll rect (the viewport) */
  viewport: "Canvas/Scroll Rect",
  /** holds the markers */
  content: "Canvas/Scroll Rect/Content",
  /** the "LOCKED" sign the original shows over a map not reached; the map only opens on maps reached */
  lockIndicator: "Canvas/Lock Indicator",
} as const;
export const TILE_FIELDS = { battle: "_campaignWorldBattleNodeArchetype", boss: "_campaignWorldBossBattleNodeArchetype" } as const;
/** below each tile (CampaignBattleTile / CampaignBossBattleTile) */
export const TILE = {
  /** the tile's button: a tap on it opens the node */
  button: "Main Container",
  title: "Main Container/Title Label",
  lock: "Main Container/Lock",
  /** shown where the server's preview names a boss (on the boss tile the marker draws nothing) */
  boss: "Main Container/Boss Marker",
  energy: "Main Container/Bottom Elements/Energy",
  /** the daily attempts left (attempt-limited campaigns) */
  attempts: "Main Container/Bottom Elements/Limited Attempts",
  attemptsLabel: "Main Container/Bottom Elements/Limited Attempts/Label",
  /** all the stars: hidden on a locked tile */
  starsRoot: "Main Container/Stars",
  /** the dark empty stars, always shown under the filled ones */
  emptyStars: ["Main Container/Stars/One Star - Empty BG", "Main Container/Stars/Two Star - Empty BG", "Main Container/Stars/Three Star - Empty BG"],
  /** filled stars, one to three, over the empty ones */
  stars: ["Main Container/Stars/One Star", "Main Container/Stars/Two Star", "Main Container/Stars/Three Star"],
} as const;
/** the tile's platform image: the picture its node camera films */
export const TILE_PLATFORM = "Main Container/Platform Image";
export const TILE_HIDDEN: readonly Hidden[] = [
  { path: "Loot Preview Container", why: "the featured drop needs the node's loot preview (campaign_map_detail)" },
];
/** the tile's BONUS banner: its node drops a boosted item */
export const TILE_BONUS = "Bonus Loot";

/** the world marker of a battle: "<map>-<node>", "… H" on the Elite path */
export const markerName = (ident: Ident, elite = false) => `${ident.mapIndex + 1}-${ident.nodeIndex + 1}${elite ? " H" : ""}`;

export interface MapData {
  /** the campaign's name key */
  nameKey: string;
  maps: readonly CampaignMap[];
  /** the star icon of the campaign's star type */
  starIcon: string;
  /** the Elite campaign's maps, drawn on the Elite path ("… H" markers) while it has an open battle */
  elite?: readonly CampaignMap[];
  /** the maps' reward chests (both paths) */
  chests?: readonly Chest[];
  /** the club support button's request text key (campaignSupportRequest), null: no button */
  supportRequest?: string | null;
  /** the bonus loot info button shows (bonus-loot-details.ts bonusLootShown) */
  bonusLoot?: boolean;
  /** the campaign's store tabs (its own and its Elite campaign's) the store has now: none, no store button */
  storeTabs?: readonly bigint[];
}

/** The tile put on a node's marker. */
export function tileOf(world: UiTree, ident: Ident, elite = false): UiNode {
  const tile = world.root.find(`${WORLD.content}/${markerName(ident, elite)}`).children[0];
  if (!tile) throw new Error(`${world.bundle}: no tile on ${markerName(ident, elite)}`);
  return tile;
}

/** How far (canvas units) the world scrolls to show a map: its first marker's distance from the first map's. */
export function mapStartOffset(world: UiTree, mapIndex: number): number {
  const x = (name: string) => world.root.find(`${WORLD.content}/${name}`).rect?.anchoredPosition.x ?? 0;
  return x(`${mapIndex + 1}-1`) - x("1-1");
}

export function applyCampaignBindings(view: UiTree, world: UiTree, data: MapData, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(VIEW.title), loc.t(data.nameKey));
  setActive(root.find(BONUS_INFO), !!data.bonusLoot);
  // the game shows the store button only for a campaign with a store tab the store has (none for most campaigns)
  setActive(root.find(VIEW.store), !!data.storeTabs?.length);
  // the club support button in its "nothing asked yet" state: the request button, no claim, no timer
  setActive(root.find(SUPPORT.root), !!data.supportRequest);
  if (data.supportRequest) {
    setText(root.find(`${SUPPORT.request}/Text`), loc.t(data.supportRequest));
    setActive(root.find(SUPPORT.request), true);
    setActive(root.find(SUPPORT.claim), false);
    setActive(root.find(SUPPORT.timer), false);
  }
  const layout = root.find(VIEW.mapButtons);
  const button = layout.children[0];
  if (!button) throw new Error(`${view.bundle}: ${VIEW.mapButtons} has no map button`);
  layout.children = data.maps.map((m) => {
    const b = button.clone();
    setActive(b, true);
    setText(b.find(MAP_BUTTON.stage), loc.t("CAMPAIGN_MAP_TITLE", m.index + 1));
    setText(b.find(MAP_BUTTON.stars), `${m.stars} / ${m.maxStars}`);
    setText(b.find(MAP_BUTTON.lockNumber), String(m.index + 1));
    showTexture(b.find(MAP_BUTTON.starIcon), icons.get(data.starIcon));
    setActive(b.find(MAP_BUTTON.unlocked), m.unlocked);
    setActive(b.find(MAP_BUTTON.lock), !m.unlocked);
    return b;
  });

  const w = world.root;
  setActive(w.find(WORLD.lockIndicator), false);
  const battle = prefabOf(world, w, TILE_FIELDS.battle);
  const boss = prefabOf(world, w, TILE_FIELDS.boss);
  for (const m of [...data.maps, ...(data.elite ?? [])]) {
    for (const n of m.nodes) {
      const marker = w.find(`${WORLD.content}/${markerName(n.ident, n.elite)}`);
      const tile = (n.finalBoss ? boss : battle).clone();
      setActive(tile, true);
      setText(tile.find(TILE.title), loc.t(n.nameKey));
      // a locked tile shows the lock alone: no stars, not even the empty ones
      setActive(tile.find(TILE.lock), !n.unlocked);
      setActive(tile.find(TILE.starsRoot), n.unlocked);
      setActive(tile.find(TILE.boss), n.bossMarker);
      setActive(tile.find(TILE.energy), n.energy !== null);
      setActive(tile.find(TILE.attempts), n.attempts !== null);
      if (n.attempts !== null) setText(tile.find(TILE.attemptsLabel), String(n.attempts));
      // the prefab's filled stars are empty RawImages (the original fills them at runtime): each earned one shows the
      // campaign's star icon over its empty star
      TILE.stars.forEach((p, i) => setActive(tile.find(p), i < n.stars && setTexture(tile.find(p), icons.get(data.starIcon))));
      hide(tile, TILE_HIDDEN);
      setActive(tile.find(TILE_BONUS), !!n.bonusLoot);
      // the platform shows the tile camera's picture of its 3D node (drawn under the view: campaign-map-3d.ts)
      const platform = tile.find(TILE_PLATFORM).component("RawImage");
      if (platform) platform.renderTarget = true;
      applyGlow(tile, glowColors(tile), n);
      marker.children = [tile];
    }
  }
  if (data.chests?.length) applyChestTiles(world, WORLD.content, data.chests, loc, icons);
}

/** What the map shows: read back for tests and the end-to-end hook. */
export function campaignTexts(view: UiTree, world: UiTree): {
  title: string;
  maps: { stage: string; stars: string; locked: boolean }[];
  /** the club support button's text, null when it is hidden */
  supportRequest: string | null;
  /** `marker`: the world marker the tile stands on (WORLD.content/<marker>) */
  tiles: { marker: string; name: string; stars: number; locked: boolean }[];
} {
  const content = world.root.find(WORLD.content);
  return {
    title: textOf(view.root.find(VIEW.title)),
    supportRequest: view.root.find(SUPPORT.root).active ? textOf(view.root.find(`${SUPPORT.request}/Text`)) : null,
    maps: view.root.find(VIEW.mapButtons).children.map((b) => ({ stage: textOf(b.find(MAP_BUTTON.stage)), stars: textOf(b.find(MAP_BUTTON.stars)), locked: b.find(MAP_BUTTON.lock).active })),
    tiles: content.children
      // the map's reward markers are tile markers too; their chest tiles are campaign-chests.ts's
      .filter((m) => m.components.some((c) => c.type === "CampaignBattleTileMarker") && !isChestMarker(m.name))
      .flatMap((m) => m.children.slice(0, 1).map((t) => ({ m, t })))
      .map(({ m, t }) => ({ marker: m.name, name: textOf(t.find(TILE.title)), stars: TILE.stars.filter((p) => t.find(p).active).length, locked: t.find(TILE.lock).active })),
  };
}
