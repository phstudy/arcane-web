// What a campaign node's details show, bound onto ui_view_campaignnodedetailsview: the node's name, its possible
// enemies (unit list items at the node's enemy stats), its possible rewards (inventory item list items with the count
// range, first-time drops marked) and the BATTLE button that opens the squad select. The enemies and rewards come
// from the server's node preview (campaign_map_detail: gamedata has no enemy rosters or loot tables). Paths start
// below the view's root and were read from the v29 prefab (the opt-in real render applies them).
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { LootTag, type BattleNode, type EnemyUnitPreview } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, showTexture, type Hidden } from "./bind";
import type { Player } from "../gen/serverproto_pb";
import { applyRestrictionLines, restrictionLines, type RestrictionLines } from "./restriction-labels";
import { bindCard, ITEM, type RosterCard, type RosterLook } from "./roster-bindings";

export const DETAILS_VIEW = "ui_view_campaignnodedetailsview";

const ROOT = "Overlay Canvas/Details Root";
const C = `${ROOT}/Container`;
const LAYOUT = `${C}/Content Layout`;
export const DETAILS = {
  /** the panel: a tap outside it closes the details */
  panel: C,
  title: `${C}/Title Ribbon/Title Label`,
  enemiesHeader: `${LAYOUT}/Possible Enemies/Possible Enemies Header Label`,
  /** the enemies' scroll view (list item: the unit list item) */
  enemies: `${LAYOUT}/Possible Enemies/Scroll View Canvas/Scroll View`,
  rewardsHeader: `${LAYOUT}/Possible Rewards/Header Label`,
  /** the rewards' scroll view (list item: InventoryItemListItem) */
  rewards: `${LAYOUT}/Possible Rewards/Scroll View Canvas/Scroll View`,
  /** BATTLE: opens the squad select */
  battle: `${C}/Button Container/StandardButton`,
  battleText: `${C}/Button Container/StandardButton/Text`,
  /** the boss's card beside the enemies */
  boss: `${C}/Boss UnitListItem`,
} as const;
const PANEL = `${ROOT}/Node Details`;
/** the restriction panel beside the details: shown for a battle with a restriction */
export const NODE_PANEL = {
  root: PANEL,
  /** the battle's description: shown when the battle has one */
  description: `${PANEL}/Description Rect Mask/Description Content`,
  descriptionText: `${PANEL}/Description Rect Mask/Description Content/Description Text`,
  /** the restriction's lines (restriction-labels.ts) */
  lines: `${PANEL}/Restriction Text Scroll View/Viewport/Description Area`,
  allowedUnits: `${PANEL}/Units Scroll View Canvas`,
} as const;
/** what the restriction panel shows (null: the battle has no restriction, no panel) */
export interface NodePanel {
  /** the battle's localized description ("" none) */
  description: string;
  lines: RestrictionLines;
}
export const DETAILS_HIDDEN: readonly Hidden[] = [
  { path: NODE_PANEL.allowedUnits, why: "the restriction's allowed characters list is not wired yet (the restriction's lines and the description are)" },
  { path: `${LAYOUT}/Limited Attempts`, why: "daily attempts show only on attempt-limited campaign battles (Elite): campaign-attempts.ts shows them there" },
  { path: `${C}/Refresh Attempts Button Container`, why: "refreshing attempts shows only when a limited campaign battle has none left (campaign-attempts.ts)" },
  { path: `${C}/Button Container/CostButton`, why: "shown where a mode has an instant battle: the campaign's AUTO-WIN (instant-battle.ts), the event tower's (towers)" },
];

/** the reward list item's paths and placeholders: shared by every reward list (reward-items.ts) */
export { REWARD, REWARD_HIDDEN } from "./reward-items";
import { markReward, rangeText, REWARD, REWARD_HIDDEN } from "./reward-items";
import { answerPointAt } from "./guide-targets";

export interface RewardItem {
  itemId: bigint;
  /** a reward only VIP players get (the list marks it) */
  vip: boolean;
  /** gamedata icon of the item */
  icon: string;
  /** the item's wide icon ("": none), shown for a lone reward where a view has room for it */
  wideIcon: string;
  /** "5,000", or a range "1 - 2" */
  count: string;
  firstTime: boolean;
  /** not guaranteed: marked as a chance drop */
  chance: boolean;
}

export interface NodeDetailsData {
  nameKey: string;
  enemies: RosterCard[];
  /** the boss card: the enemy the preview's boss index names, else the first obtainable enemy (taken out of the list) */
  boss: RosterCard | null;
  /** the server's enemy each card shows: the list's, in its order, and the boss card's */
  enemyPreviews: EnemyUnitPreview[];
  bossPreview: EnemyUnitPreview | null;
  rewards: RewardItem[];
}

/** The node preview as the view shows it: every enemy at the node's enemy stats, every reward range. */
export function nodeDetailsData(node: BattleNode, gd: Gamedata): NodeDetailsData {
  const s = node.enemyStats;
  const items = gd.byId("inventoryItem");
  const cards = node.possibleEnemies.map((e) => ({
      definitionId: e.contentId,
      level: Number(s?.level ?? 0n),
      rarity: Number(s?.rarity ?? 0n),
      gearTier: Number(s?.gearTier ?? 0n),
      portrait: e.icon,
      stone: null,
    }));
  const units = gd.byId("unit");
  const named = node.overrideBossIndex >= 0 && node.overrideBossIndex < cards.length ? node.overrideBossIndex : -1;
  const at = named >= 0 ? named : cards.findIndex((c) => Boolean(units.get(Number(c.definitionId))?.obtainable));
  const boss = at >= 0 ? cards[at]! : null;
  const listed = (_: unknown, i: number) => !(named < 0 && at >= 0 && i === at);
  return {
    nameKey: node.name,
    enemies: cards.filter(listed),
    boss,
    enemyPreviews: node.possibleEnemies.filter(listed),
    bossPreview: at >= 0 ? node.possibleEnemies[at]! : null,
    rewards: node.possibleRewardRanges.map((r) => ({
      itemId: r.itemId,
      vip: r.vipExclusive,
      icon: String(items.get(Number(r.itemId))?.icon ?? ""),
      wideIcon: String(items.get(Number(r.itemId))?.wideIcon ?? ""),
      count: rangeText(r.countMin, r.countMax),
      firstTime: r.lootTag === LootTag.FIRST_TIME_REWARD,
      chance: !r.guaranteed,
    })),
  };
}

/** The restriction panel of a battle: its description and the restriction's lines for the player (no restriction: none). */
export function nodePanel(gd: Gamedata, loc: Pick<Loc, "t">, player: Pick<Player, "unitInventory" | "spellInventory">, node: Pick<BattleNode, "description">, restriction: number): NodePanel | null {
  if (!restriction || !gd.byId("battleRestriction").has(restriction)) return null;
  return { description: node.description ? loc.t(node.description) : "", lines: restrictionLines(gd, loc, player, restriction) };
}

export function applyNodeDetailsBindings(view: UiTree, data: NodeDetailsData, loc: Loc, look: RosterLook, icons: ReadonlyMap<string, ImageRef>, panel: NodePanel | null = null): void {
  const root = view.root;
  setActive(root.find(NODE_PANEL.root), panel !== null);
  if (panel) {
    setActive(root.find(NODE_PANEL.description), panel.description !== "");
    setText(root.find(NODE_PANEL.descriptionText), panel.description);
    applyRestrictionLines(root.find(NODE_PANEL.lines), panel.lines);
  }
  setText(root.find(DETAILS.title), loc.t(data.nameKey));
  setText(root.find(DETAILS.enemiesHeader), loc.t("NODE_DETAILS_POSSIBLE_ENEMIES"));
  setText(root.find(DETAILS.rewardsHeader), loc.t("NODE_DETAILS_POSSIBLE_REWARDS"));
  setText(root.find(DETAILS.battleText), loc.t("NODE_DETAILS_SELECT_HEROES"));
  hide(root, DETAILS_HIDDEN);
  const boss = root.find(DETAILS.boss);
  setActive(boss, data.boss !== null);
  if (data.boss) bindCard(boss, data.boss, look, icons);

  const enemy = listItemOf(view, DETAILS.enemies);
  root.find(`${DETAILS.enemies}/Viewport/Content`).children = data.enemies.map((card) => {
    const item = enemy.clone();
    setActive(item, true);
    bindCard(item, card, look, icons);
    return item;
  });

  const reward = listItemOf(view, DETAILS.rewards);
  root.find(`${DETAILS.rewards}/Viewport/Content`).children = data.rewards.map((r) => {
    const item = reward.clone();
    setActive(item, true);
    showTexture(item.find(REWARD.icon), icons.get(r.icon));
    setText(item.find(REWARD.label), r.count);
    setActive(item.find(REWARD.firstTime), r.firstTime);
    setText(item.find(REWARD.firstTimeLabel), loc.t("ITEM_REWARD_FIRST_TIME"));
    hide(item, REWARD_HIDDEN);
    setActive(item.find(REWARD.vip), r.vip);
    setActive(item.find(REWARD.chance), r.chance);
    markReward(item, r);
    return item;
  });
  // a guide step points at the reward of an item
  answerPointAt(view, "CampaignNodeDetailsView", (t) => root.find(`${DETAILS.rewards}/Viewport/Content`).children[data.rewards.findIndex((r) => r.itemId === t.value)]);
}

/** The enemy cards bound on the view (the list's in order, then the boss card) with the enemy and card each shows. */
export function enemyCards(view: UiTree, data: NodeDetailsData): { node: UiNode; preview: EnemyUnitPreview; card: RosterCard }[] {
  const root = view.root;
  const out = root
    .find(`${DETAILS.enemies}/Viewport/Content`)
    .children.flatMap((node, i) => (data.enemyPreviews[i] && data.enemies[i] ? [{ node, preview: data.enemyPreviews[i]!, card: data.enemies[i]! }] : []));
  if (data.boss && data.bossPreview) out.push({ node: root.find(DETAILS.boss), preview: data.bossPreview, card: data.boss });
  return out;
}

/** What the details show: read back for tests and the end-to-end hook. */
export function nodeDetailsTexts(view: UiTree): { title: string; enemies: string[]; rewards: string[]; battle: string; boss: string | null; panel: { description: string | null; lines: string[] } | null } {
  const root = view.root;
  const panel = root.find(NODE_PANEL.root);
  return {
    panel: panel.active
      ? {
          description: root.find(NODE_PANEL.description).active ? textOf(root.find(NODE_PANEL.descriptionText)) : null,
          lines: root.find(NODE_PANEL.lines).children.filter((c) => c.active).map((c) => textOf(c)),
        }
      : null,
    boss: root.find(DETAILS.boss).active ? textOf(root.find(DETAILS.boss).find(ITEM.level)) : null,
    title: textOf(root.find(DETAILS.title)),
    enemies: root.find(`${DETAILS.enemies}/Viewport/Content`).children.map((i) => textOf(i.find(ITEM.level))),
    rewards: root
      .find(`${DETAILS.rewards}/Viewport/Content`)
      .children.map((i) => (i.find(REWARD.firstTime).active ? `${textOf(i.find(REWARD.firstTimeLabel))} ` : "") + textOf(i.find(REWARD.label))),
    battle: textOf(root.find(DETAILS.battleText)),
  };
}
