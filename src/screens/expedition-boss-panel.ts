// The expedition boss room popup's left panel: its tabs (mutators and restrictions, the boss's leaderboard, the
// recommended units) each show their panel. The leaderboard asks the server for the room's board
// (get_expedition_boss_leaderboard: the club's members by the damage they dealt the boss) the first time it shows for
// a room, then keeps it while the screen lasts: a row per member (rank, name, damage). The recommended units panel
// lists the units the room's unit recommendation's restriction lets in (obtainable units it allows), in the
// collection's default order with the units it names first: the player's own as they are, the others as their
// gamedata unit with the dead mark; its title is the recommendation's
// name with a colon. The panel shown comes back when the popup opens again. Paths start below the boss room view's
// root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import { GetExpeditionBossLeaderboardRequestSchema, GetExpeditionBossLeaderboardResponseSchema, type PlayerLeaderboardEntry } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { abbreviated } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { listItemIn } from "./bind";
import { bindCard, portraitOf, rosterCards, type RosterCard, type RosterLook } from "./roster-bindings";
import { COLLECTION_TABLES } from "./collection-data";
import { allowedUnitDefs } from "./restriction-defs";
import { applyTabLook } from "./tab-look";

const L = "Overlay Canvas/Container/BG/LeftPanel/BG";
export const BOSS_PANEL = {
  tabs: [`${L}/TabGroup/MutatorsAndRestrictionsTab`, `${L}/TabGroup/LeaderboardTab`, `${L}/TabGroup/RecommendedUnitsTab`],
  panels: [`${L}/MutatorsAndRestrictions`, `${L}/Leaderboard`, `${L}/Recommended Units`],
  board: `${L}/Leaderboard/LeaderboardScrollViewCanvas/Scroll View`,
  boardContent: `${L}/Leaderboard/LeaderboardScrollViewCanvas/Scroll View/Viewport/Content`,
  /** the recommended units' list and its title */
  units: `${L}/Recommended Units/Recommended Units Canavs`,
  unitsList: `${L}/Recommended Units/Recommended Units Canavs/Scroll View`,
  unitsContent: `${L}/Recommended Units/Recommended Units Canavs/Scroll View/Viewport/Content`,
  unitsTitle: `${L}/Recommended Units/Recommended Units Label`,
} as const;
/** below a recommended unit's item: shown on a unit the player does not have */
const DEAD_ICON = "Dead Icon";

export const RECOMMENDED_TABLES = [...new Set([...COLLECTION_TABLES, "unitRecommendation", "battleRestriction"])];

/** One recommended unit: its card, and whether the player has it. */
export interface RecommendedUnit {
  card: RosterCard;
  owned: boolean;
}

/**
 * The units recommendation `id` recommends: the obtainable units its restriction lets in (by its unit filter, else by
 * the categories of one of its required unit filters), in the collection's default order (the player's own first,
 * strongest first; sorted as the game sorts its lists), then the units the squad requirement names moved to the
 * front in its order; null when the recommendation or its restriction is not in the gamedata.
 */
export function recommendedUnits(gd: Gamedata, player: Player, id: bigint): { titleKey: string; units: RecommendedUnit[] } | null {
  const rec = gd.byId("unitRecommendation").get(Number(id));
  const restriction = rec ? gd.byId("battleRestriction").get(Number(rec.unitRestriction ?? 0)) : undefined;
  if (!rec || !restriction) return null;
  const list = allowedUnitDefs(gd, player, restriction);
  const cards = new Map(rosterCards(list.flatMap((u) => (u.owned ? [u.owned] : [])), gd).map((c) => [Number(c.definitionId), c]));
  const units = list.map((u) => ({
    card: cards.get(u.id) ?? { definitionId: BigInt(u.id), level: 1, rarity: Number(u.row.unlockRarity ?? 1), gearTier: 1, portrait: portraitOf(u.row, 0n), stone: null },
    owned: !!u.owned,
  }));
  return { titleKey: String(rec.nameKey ?? ""), units };
}

/** Binds the recommended units: the title, an item per unit (its card; the dead mark on one the player lacks). */
export function applyRecommendedUnits(view: UiTree, rec: { titleKey: string; units: readonly RecommendedUnit[] }, look: RosterLook, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setText(root.find(BOSS_PANEL.unitsTitle), `${loc.t(rec.titleKey)}:`);
  const proto = listItemIn(view, BOSS_PANEL.unitsList);
  root.find(BOSS_PANEL.unitsContent).children = rec.units.map((u) => {
    const item = proto.clone();
    setActive(item, true);
    bindCard(item, u.card, look, icons);
    const dead = item.children.find((c) => c.name === DEAD_ICON);
    if (dead) setActive(dead, !u.owned);
    return item;
  });
}

/** the recommended units' portraits (to locate) */
export const recommendedIcons = (rec: { units: readonly RecommendedUnit[] }): string[] => rec.units.map((u) => u.card.portrait).filter((p) => p.includes("/"));
const ROW = { name: "PlayerName", score: "ScoreNum", rank: "RankLabel" } as const;

/** the left panel's categories, in the tabs' order */
export const PanelCategory = { Mutators: 0, Leaderboard: 1, Recommended: 2 } as const;
export type PanelCategory = (typeof PanelCategory)[keyof typeof PanelCategory];

/** Shows category `shown`: its tab selected, its panel alone; the leaderboard's rows (null: not read yet). */
export function applyBossPanel(view: UiTree, shown: PanelCategory, board: readonly PlayerLeaderboardEntry[] | null): void {
  const root = view.root;
  BOSS_PANEL.tabs.forEach((p, i) => {
    const tab = root.find(p);
    setActive(tab, true);
    applyTabLook(root, tab, i === shown);
  });
  BOSS_PANEL.panels.forEach((p, i) => setActive(root.find(p), i === shown));
  const proto = listItemIn(view, BOSS_PANEL.board);
  root.find(BOSS_PANEL.boardContent).children = (board ?? []).map((e, i) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find(ROW.rank), String(e.rank || i + 1));
    setText(item.find(ROW.name), e.player?.username ?? "");
    setText(item.find(ROW.score), abbreviated(e.currentScore));
    return item;
  });
}

/** the category whose tab a tap hit, or null */
export function panelTab(view: UiTree, on: readonly UiNode[]): PanelCategory | null {
  const i = BOSS_PANEL.tabs.findIndex((p) => on.includes(view.root.find(p)) || on.includes(view.root.find(`${p}/bg`)));
  return i < 0 ? null : (i as PanelCategory);
}

/** The boss rooms' leaderboards, read once per room while the screen lasts. */
export class BossBoards {
  private readonly boards = new Map<string, Promise<PlayerLeaderboardEntry[]>>();

  constructor(private readonly owner: object) {}

  get(floor: number, x: number, y: number): Promise<PlayerLeaderboardEntry[]> {
    const key = `${floor}/${x}/${y}`;
    let got = this.boards.get(key);
    if (!got) {
      got = read(this.owner, "get_expedition_boss_leaderboard", create(GetExpeditionBossLeaderboardRequestSchema, { floor, x, y }), GetExpeditionBossLeaderboardResponseSchema, NO_SCRIM).then((r) => r.leaderboard);
      got.catch(() => this.boards.delete(key));
      this.boards.set(key, got);
    }
    return got;
  }
}

/** what the panel shows (tests and the end-to-end hook) */
export function bossPanelTexts(view: UiTree): { shown: number; board: string[] } {
  const root = view.root;
  return {
    shown: BOSS_PANEL.panels.findIndex((p) => root.find(p).active),
    board: root.find(BOSS_PANEL.boardContent).children.map((i) => `${textOf(i.find(ROW.rank))} ${textOf(i.find(ROW.name))} ${textOf(i.find(ROW.score))}`),
  };
}
