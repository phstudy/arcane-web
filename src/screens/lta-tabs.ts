// The summoner showdown's units / rewards popup, over the arena: a column of category tabs (everyone, clubs, the contest
// group, the units) with each category's own tab row (rewards / leaderboard; units / spells), the arena's footer drawn
// as its own view below it, and the category's content: the arena's whitelisted units or spells (the collection
// popup), or the category's rank rewards or leaderboard (the leaderboard popup). A category whose contest pays no rank
// rewards loses its tab; while the leaderboard is not available (preview, the hidden last stretch) the leaderboard tabs
// go and the rewards show. Before the arena starts (its preview) the popup opens by itself on the units, its scrim does
// not close it and its back button leaves the arena.
//
// The lobby opens it: UNITS on the units; REWARDS / LEADERBOARDS on the first category whose contest pays rank rewards
// (none: the units) showing the rewards or the leaderboard. The club category without a club opens the club list.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { LeaderboardChallengeDefinition, LeaderboardChallengeRewardBand, LimitedTimeArena, Player } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, listItemOf, prefabOf, setTexture, showTexture, type Hidden } from "./bind";
import { setInteractable } from "./button-state";
import { bandRows, boardRows } from "./leaderboard-bindings";
import type { Board, Entry } from "./leaderboard-data";
import { rewardBands } from "./leaderboard-data";
import { portraitOf, setRarity, type RosterLook } from "./roster-bindings";
import { applyTabLook } from "./tab-look";

export const TABS_VIEW = "ui_view_ltaunitsrewardstabview";
export const TAB_FOOTER_VIEW = "ui_view_ltaunitsrewardstabfooterview";
export const COLLECTION_VIEW = "ui_view_ltaunitsspellscollectionview";
export const RANKINGS_VIEW = "ui_view_ltaleaderboardview";

const O = "Overlay Canvas";
const CA = `${O}/Content Area`;

/** the popup's categories, as the original numbers them */
export enum Category {
  Global = 0,
  Club = 1,
  Contest = 2,
  Units = 3,
}
export type UnitsTab = "units" | "spells";
export type RankingsTab = "rewards" | "leaderboard";

export const TABS = {
  scrim: `${O}/Scrim`,
  back: `${CA}/PreviewBackButton`,
  /** the category column, in the categories' order */
  categories: [`${CA}/CategoryTabGroup/GlobalTab`, `${CA}/CategoryTabGroup/ClubTab`, `${CA}/CategoryTabGroup/ContestTab`, `${CA}/CategoryTabGroup/UnitsTab`],
  /** each category's tab row: its rewards and leaderboard tabs (the units' row: units and spells) */
  rows: [`${CA}/GlobalTabGroup`, `${CA}/ClubTabGroup`, `${CA}/ContestTabGroup`, `${CA}/UnitsTabGroup`],
  rewards: "RewardsTab",
  leaderboard: "LeaderBoardTab",
  units: "UnitsTab",
  spells: "SpellsTab",
} as const;

export const COLLECTION = {
  units: `${O}/Unit Scroll View Canvas`,
  unitList: `${O}/Unit Scroll View Canvas/Scroll View`,
  unitContent: `${O}/Unit Scroll View Canvas/Scroll View/Viewport/Content`,
  spells: `${O}/Spell Scroll View Canvas`,
  spellList: `${O}/Spell Scroll View Canvas/Scroll View`,
  spellContent: `${O}/Spell Scroll View Canvas/Scroll View/Viewport/Content`,
  requirement: `${O}/RequirementLabel`,
} as const;

/** below each unit card of the collection */
export const COLLECTION_CARD = {
  portrait: "Unit Image",
  level: "Level Label Number",
  gearBadge: "Card Color",
  gearTierLabel: "Card Color/Color Level Label",
  frame: "FRAME",
  stars: "Rarity Widget",
  stone: "Stone Container",
  stoneImage: "Stone Container/Stone Image",
  locked: "Locked Container",
  bonus: "IsBonusContainer",
  hidden: [
    { path: "RequirementNotMetContainer (Bottom)", why: "the collection lists the arena's own units: none fails the arena's requirement" },
    { path: "RequirementNotMetContainer (Top)", why: "the collection lists the arena's own units: none fails the arena's requirement" },
    { path: "EqualizationCallOut", why: "the equalization mark is not read for the collection (the squad picker's list carries it)" },
    { path: "StaminaCooldownContainer", why: "the units' stamina shows on the squad's slots" },
    { path: "Favorite Icon", why: "favourites show in the player's own collection" },
    { path: "Promotion Progress Fill BG", why: "the shard progress shows in the player's own collection" },
    { path: "Promotion Progress Fill (1)", why: "the shard progress shows in the player's own collection" },
    { path: "Promotion Progress Label", why: "the shard progress shows in the player's own collection" },
  ] satisfies Hidden[] as readonly Hidden[],
} as const;

/** below each spell card of the collection */
export const COLLECTION_SPELL = {
  icon: "Spell Icon",
  level: "Level Label Number (1)",
  locked: "Locked",
  hidden: [
    { path: "Promotion Progress Fill BG (1)", why: "the shard progress shows in the player's own collection" },
    { path: "Promotion Progress Fill (2)", why: "the shard progress shows in the player's own collection" },
    { path: "Promotion Progress Label (1)", why: "the shard progress shows in the player's own collection" },
  ] satisfies Hidden[] as readonly Hidden[],
} as const;

export const RANKINGS = {
  rewards: `${O}/Rewards`,
  rewardList: `${O}/Rewards/Scroll View`,
  rewardContent: `${O}/Rewards/Scroll View/Viewport/Content`,
  board: `${O}/Leaderboard`,
  boardList: `${O}/Leaderboard/Scroll View`,
  boardContent: `${O}/Leaderboard/Scroll View/Viewport/Content`,
  empty: `${O}/Leaderboard/No Entries`,
} as const;

// --- state ---------------------------------------------------------------------------------------------------------

/** what the popup shows */
export interface TabState {
  category: Category;
  units: UnitsTab;
  rankings: RankingsTab;
  preview: boolean;
}

/** the categories the popup offers: a ranking category when its contest pays rank rewards; the units always */
export function availableCategories(def: LeaderboardChallengeDefinition | undefined): Category[] {
  // without the arena's contest the original keeps every tab
  if (!def) return [Category.Global, Category.Club, Category.Contest, Category.Units];
  const out: Category[] = [];
  if ((def.globalRewards?.rewards.length ?? 0) > 0) out.push(Category.Global);
  if ((def.clubGlobalRewards?.rewards.length ?? 0) > 0) out.push(Category.Club);
  if (def.personalRewards.length > 0) out.push(Category.Contest);
  out.push(Category.Units);
  return out;
}

/** the leaderboard each ranking category shows */
export const BOARD_OF: Record<Exclude<Category, Category.Units>, Board> = { [Category.Global]: "global", [Category.Club]: "club", [Category.Contest]: "personal" };

/** The popup the lobby's UNITS opens. */
export const unitsTab = (preview = false): TabState => ({ category: Category.Units, units: "units", rankings: "rewards", preview });

/** The popup the lobby's REWARDS / LEADERBOARDS opens: the first category paying rank rewards (none: the units). */
export function rankingsTab(def: LeaderboardChallengeDefinition | undefined, leaderboard: boolean): TabState {
  const first = availableCategories(def).find((c) => c !== Category.Units);
  return { category: first ?? Category.Units, units: "units", rankings: leaderboard ? "leaderboard" : "rewards", preview: false };
}

/** A category tab tapped: the state after it (the same category: unchanged). The leaderboard shows only while available. */
export function selectCategory(s: TabState, c: Category, leaderboard: boolean): TabState {
  if (c === s.category) return s;
  if (c === Category.Units) return { ...s, category: c };
  return { ...s, category: c, rankings: leaderboard ? s.rankings : "rewards" };
}

// --- bindings --------------------------------------------------------------------------------------------------------

/** The tab popup for a state: the selected category and its row (the others' rows hidden), unavailable tabs removed. */
export function applyTabs(view: UiTree, s: TabState, available: readonly Category[], leaderboard: boolean): void {
  const root = view.root;
  setActive(root.find(TABS.back), s.preview);
  TABS.categories.forEach((path, c) => {
    const tab = root.find(path);
    setActive(tab, available.includes(c));
    applyTabLook(root, tab, c === s.category);
    setInteractable(tab.find("bg"), c !== s.category);
  });
  TABS.rows.forEach((path, c) => {
    const row = root.find(path);
    setActive(row, c === s.category);
    if (c === Category.Units) {
      for (const [name, which] of [[TABS.units, "units"], [TABS.spells, "spells"]] as const) {
        const tab = row.find(name);
        applyTabLook(root, tab, which === s.units);
        setInteractable(tab.find("bg"), which !== s.units);
      }
      return;
    }
    setActive(row.find(TABS.leaderboard), leaderboard);
    for (const [name, which] of [[TABS.rewards, "rewards"], [TABS.leaderboard, "leaderboard"]] as const) {
      const tab = row.find(name);
      applyTabLook(root, tab, which === s.rankings);
      setInteractable(tab.find("bg"), which !== s.rankings);
    }
  });
}

/** which of the popup's tabs a tap hit */
export type TabHit = { category: Category } | { units: UnitsTab } | { rankings: RankingsTab } | "scrim" | "back" | null;

export function tabHit(view: UiTree, on: readonly UiNode[], s: TabState): TabHit {
  const root = view.root;
  const hit = (n: UiNode) => on.some((x) => x === n || n.find("bg") === x);
  if (on.includes(root.find(TABS.back))) return "back";
  const c = TABS.categories.findIndex((p) => root.find(p).active && hit(root.find(p)));
  if (c >= 0) return { category: c as Category };
  const row = root.find(TABS.rows[s.category]!);
  if (s.category === Category.Units) {
    if (hit(row.find(TABS.units))) return { units: "units" };
    if (hit(row.find(TABS.spells))) return { units: "spells" };
  } else {
    if (hit(row.find(TABS.rewards))) return { rankings: "rewards" };
    if (row.find(TABS.leaderboard).active && hit(row.find(TABS.leaderboard))) return { rankings: "leaderboard" };
  }
  return tappedOutside(on, root.find(TABS.scrim), root.find(CA)) ? "scrim" : null;
}

/** one card of the collection: the player's own unit (its level, stars, gear tier) or the arena's unit not owned */
export interface CollectionUnit {
  definitionId: bigint;
  portrait: string;
  level: number;
  rarity: number;
  gearTier: number;
  stone: string | null;
  owned: boolean;
  bonus: boolean;
}

export interface CollectionSpell {
  definitionId: bigint;
  icon: string;
  level: number;
  owned: boolean;
}

/**
 * The arena's whitelisted units as cards, in the whitelist's order: the player's version when owned, else the unit at
 * its unlock rarity, level 1, locked. A unit the gamedata lacks is left out.
 */
export function collectionUnits(arena: LimitedTimeArena, player: Pick<Player, "unitInventory">, gd: Gamedata): CollectionUnit[] {
  const rows = gd.byId("unit");
  const items = gd.byId("inventoryItem");
  return arena.unitWhitelist.flatMap((id) => {
    const row = rows.get(Number(id));
    if (!row) return [];
    const u = player.unitInventory.find((x) => x.definitionId === id);
    const stone = u?.sorcererStoneId ? items.get(Number(u.sorcererStoneId))?.icon : undefined;
    return [
      {
        definitionId: id,
        portrait: portraitOf(row, u?.skinItemId ?? 0n),
        level: u ? Number(u.level) : 1,
        rarity: u ? Number(u.rarity) : Number(row.unlockRarity ?? 1),
        gearTier: u ? Number(u.gearTier) : 1,
        stone: stone ? String(stone) : null,
        owned: !!u,
        bonus: arena.unitBonus.some((b) => b.unitList.includes(id)),
      },
    ];
  });
}

/** The arena's whitelisted spells, in the whitelist's order (the player's level when owned; else level 1, locked). */
export function collectionSpells(arena: LimitedTimeArena, player: Pick<Player, "spellInventory">, gd: Gamedata): CollectionSpell[] {
  const rows = gd.byId("spell");
  return arena.spellWhitelist.flatMap((id) => {
    const row = rows.get(Number(id));
    if (!row) return [];
    const s = player.spellInventory.find((x) => x.definitionId === id);
    return [{ definitionId: id, icon: String(row.icon ?? ""), level: s ? Number(s.level) : 1, owned: !!s }];
  });
}

export interface CollectionData {
  tab: UnitsTab;
  units: readonly CollectionUnit[];
  spells: readonly CollectionSpell[];
  /** the arena's battle restriction as one text ("" none) */
  requirement: string;
}

/** The collection popup: the units' or the spells' grid, and the arena's requirement under it. */
export function applyCollection(view: UiTree, d: CollectionData, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(COLLECTION.units), d.tab === "units");
  setActive(root.find(COLLECTION.spells), d.tab === "spells");
  const card = listItemIn(view, COLLECTION.unitList);
  root.find(COLLECTION.unitContent).children =
    d.tab !== "units"
      ? []
      : d.units.map((u) => {
          const item = card.clone();
          setActive(item, true);
          setActive(item.find(COLLECTION_CARD.portrait), setTexture(item.find(COLLECTION_CARD.portrait), icons.get(u.portrait)));
          setText(item.find(COLLECTION_CARD.level), String(u.level));
          setText(item.find(COLLECTION_CARD.gearTierLabel), String(u.gearTier));
          const color = look.gearTierColors[u.gearTier - 1];
          for (const p of [COLLECTION_CARD.frame, COLLECTION_CARD.gearBadge]) {
            const img = item.find(p).component("Image");
            if (img && color) img.color = color;
          }
          setActive(item.find(COLLECTION_CARD.gearBadge), u.gearTier > 1);
          setRarity(item.find(COLLECTION_CARD.stars), u.rarity);
          setActive(item.find(COLLECTION_CARD.stone), u.stone !== null && setTexture(item.find(COLLECTION_CARD.stoneImage), icons.get(u.stone)));
          setActive(item.find(COLLECTION_CARD.locked), !u.owned);
          setActive(item.find(COLLECTION_CARD.bonus), u.bonus);
          hide(item, COLLECTION_CARD.hidden);
          return item;
        });
  const spell = listItemIn(view, COLLECTION.spellList);
  root.find(COLLECTION.spellContent).children =
    d.tab !== "spells"
      ? []
      : d.spells.map((s) => {
          const item = spell.clone();
          setActive(item, true);
          showTexture(item.find(COLLECTION_SPELL.icon), icons.get(s.icon));
          setText(item.find(COLLECTION_SPELL.level), String(s.level));
          setActive(item.find(COLLECTION_SPELL.locked), !s.owned);
          hide(item, COLLECTION_SPELL.hidden);
          return item;
        });
  setActive(root.find(COLLECTION.requirement), d.requirement !== "");
  setText(root.find(COLLECTION.requirement), d.requirement);
}

export interface RankingsData {
  tab: RankingsTab;
  board: Board;
  bands: readonly LeaderboardChallengeRewardBand[];
  /** the board's rows (null: not loaded yet) */
  entries: readonly Entry[] | null;
}

/** The leaderboard popup: the category's rank rewards (no band highlighted), or its board (NO ENTRIES when empty). */
export function applyRankings(view: UiTree, d: RankingsData, loc: Loc, gd: Gamedata, images: { avatars: ReadonlyMap<bigint, ImageRef>; icons: ReadonlyMap<string, ImageRef> }): void {
  const root = view.root;
  const board = d.tab === "leaderboard";
  setActive(root.find(RANKINGS.rewards), !board);
  setActive(root.find(RANKINGS.board), board);
  const bandProto = listItemOf(view, RANKINGS.rewardList);
  root.find(RANKINGS.rewardContent).children = board ? [] : bandRows(bandProto, prefabOf(view, bandProto, "_rewardListItem"), d.bands, undefined, loc, gd, images.icons);
  root.find(RANKINGS.boardContent).children = board && d.entries ? boardRows(listItemOf(view, RANKINGS.boardList), d.entries, { board: d.board, bands: [...d.bands] }, loc, gd, images) : [];
  setActive(root.find(RANKINGS.empty), board && d.entries !== null && d.entries.length === 0);
}

/** the rank reward bands a ranking category shows (the contest group's: the player's tier's) */
export const categoryBands = (def: LeaderboardChallengeDefinition | undefined, c: Category, tier: number): LeaderboardChallengeRewardBand[] =>
  def && c !== Category.Units ? rewardBands(def, BOARD_OF[c], tier) : [];

/** What the popup shows, read back for tests and the end-to-end hook. */
export function tabsTexts(tabs: UiTree, collection: UiTree, rankings: UiTree) {
  const t = tabs.root;
  return {
    open: t.active,
    categories: TABS.categories.filter((p) => t.find(p).active).map((p) => p.split("/").pop()!),
    tabRows: TABS.rows.filter((p) => t.find(p).active).map((p) => p.split("/").pop()!),
    back: t.find(TABS.back).active,
    units: collection.root.active && collection.root.find(COLLECTION.units).active ? collection.root.find(COLLECTION.unitContent).children.length : null,
    spells: collection.root.active && collection.root.find(COLLECTION.spells).active ? collection.root.find(COLLECTION.spellContent).children.length : null,
    requirement: textOf(collection.root.find(COLLECTION.requirement)),
    bands: rankings.root.active && rankings.root.find(RANKINGS.rewards).active ? rankings.root.find(RANKINGS.rewardContent).children.length : null,
    rows: rankings.root.active && rankings.root.find(RANKINGS.board).active ? rankings.root.find(RANKINGS.boardContent).children.length : null,
  };
}
