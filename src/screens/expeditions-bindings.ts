// What the club expedition screens show, bound onto the original views: the floor select
// (ui_view_expeditionfloorselectview: title, end timer, progress, ENTER FLOOR or SELECT DIFFICULTY, the club's
// leaderboard, the milestone bar), the difficulty select (ui_view_expeditiondifficultyselectview: a card per tier),
// the board's overlay (ui_view_expeditionboardview: floor title, boss icons, milestone bar; the rooms are 3D), the
// battle room popup (ui_view_expeditionbattleroomview: the room's battles with their enemies) and the boss room popup
// (ui_view_expeditionbossroomview). Paths start below each view's root and were read from the v29 prefabs.
import type { Loc } from "../content/loc";
import type { ExpBattle, ExpBattleRoom, ExpBossRoom, ExpeditionDefinition, ExpeditionStatus, PlayerLeaderboardEntry } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { abbreviated, fraction } from "../ui/number-format";
import { bindCard, type RosterCard, type RosterLook } from "./roster-bindings";
import { plainText } from "./squad-bindings";

export const FLOOR_VIEW = "ui_view_expeditionfloorselectview";
export const DIFFICULTY_VIEW = "ui_view_expeditiondifficultyselectview";
export const BOARD_VIEW = "ui_view_expeditionboardview";
export const BATTLE_ROOM_VIEW = "ui_view_expeditionbattleroomview";
export const BOSS_ROOM_VIEW = "ui_view_expeditionbossroomview";
export const EXP_SQUAD_VIEW = "ui_view_expsquadselectview";
/** the expedition squad select's unit picker: the standard list, its items with a cooldown for the heroes spent today */
export const EXP_UNIT_LIST_VIEW = "ui_view_expunitlistview";

const O = "Overlay Canvas";

// ---- the milestone bar (MilestoneWidget, on the floor select and the board) ---------------------------------------

const BAR = { fill: "ProgressBG/ProgressFG", progress: "ProgressLabel", title: "TitleLabel", badge: "Badge", callout: "ClaimCallOutContainer", point: "PointIcon", next: "NextLeaderboardRewardIcon" } as const;

/** the bar's score against its milestones: the segment from the last milestone passed to the next one */
export interface MilestoneBar {
  /** the share of the current segment the score covers (0..1) */
  fill: number;
  /** the score and the milestone it counts towards; null: the last milestone is reached (the label says so) */
  next: { score: bigint; required: bigint } | null;
  /** the point item's id and the first item of the milestone counted towards (their icons on the bar) */
  pointItem: bigint;
  nextItem: bigint | null;
}

/**
 * The milestone bar of a reward table for the player's count of its point item: the personal milestones (the club's
 * when the table has none). A milestone counts as passed once the score is above it; the bar fills the segment from
 * the last one passed (else from 0) to the one after it (the last one at most).
 */
export function milestoneBar(status: ExpeditionStatus | undefined, owned: (item: bigint) => bigint): MilestoneBar | null {
  const table = status?.milestoneRewardTable;
  if (!table) return null;
  const list = table.personalRewards.length ? table.personalRewards : table.clubRewards;
  const score = owned(table.milestonePointItemId);
  let passed = -1;
  list.forEach((m, i) => {
    if (score > m.requiredValue) passed = i;
  });
  const at = Math.min(passed + 1, list.length - 1);
  const target = list[at];
  const from = passed >= 0 ? Number(list[passed]!.requiredValue) : 0;
  const to = target ? Number(target.requiredValue) : 0;
  const fill = !target ? 0 : Math.min(1, to === from ? 1 : (Number(score) - from) / (to - from));
  const maxed = !!target && Math.abs(fill - 1) < 1e-6 && at === list.length - 1;
  return {
    fill,
    next: target && !maxed ? { score, required: target.requiredValue } : null,
    pointItem: table.milestonePointItemId,
    nextItem: target?.items[0]?.itemId ?? null,
  };
}

/** a milestone bar's icons ("<bundle>/<asset>" of its point item and of the next milestone's item) */
export interface BarIcons {
  point: string;
  next: string;
}

function bindBar(widget: UiNode, bar: MilestoneBar | null, loc: Pick<Loc, "t">, icons?: BarIcons, refs: ReadonlyMap<string, ImageRef> = new Map()): void {
  setActive(widget, bar !== null);
  if (!bar) return;
  showTexture(widget.find(BAR.point), icons ? refs.get(icons.point) : undefined);
  showTexture(widget.find(BAR.next), icons && bar.nextItem !== null ? refs.get(icons.next) : undefined);
  setText(widget.find(BAR.title), plainText(loc.t("EVENT_VIEW_MILESTONE_REWARD")));
  const img = widget.find(BAR.fill).component("Image");
  if (img) img.fillAmount = bar.fill;
  // the score against the milestone counted towards, abbreviated from thousands; at the last one, maxed
  setText(widget.find(BAR.progress), bar.next ? fraction(bar.next.score, bar.next.required, "thousands") : plainText(loc.t("LC_MILESTONES_MAXED")));
  // badges and the claim callout follow the milestone screen's claims (not tracked here)
  setActive(widget.find(BAR.callout), false);
}

// ---- floor select ---------------------------------------------------------------------------------------------------

export const FLOOR = {
  title: `${O}/Title`,
  endsIn: `${O}/End Time/End Time`,
  info: `${O}/Gutter Content/Left Buttons/Info`,
  collection: `${O}/Gutter Content/Left Buttons/Collection`,
  chat: `${O}/Gutter Content/Left Buttons/ChatPreviewIconWidget`,
  collectionBadge: `${O}/Gutter Content/Left Buttons/Collection/Badge`,
  leaderboard: `${O}/Gutter Content/Leaderboard/LeaderboardScrollViewCanvas/Scroll View`,
  leaderboardContent: `${O}/Gutter Content/Leaderboard/LeaderboardScrollViewCanvas/Scroll View/Viewport/Content`,
  bonusLoot: `${O}/Gutter Content/Bonus Loot info button`,
  started: `${O}/Started`,
  unstarted: `${O}/Unstarted`,
  progressFill: `${O}/Started/Gutter Content/ProgressBar/Fill Mask/Fill`,
  progressLabel: `${O}/Started/Gutter Content/ProgressBar/Label`,
  enter: `${O}/Started/Gutter Content/Enter Floor`,
  enterBadge: `${O}/Started/Gutter Content/Enter Floor/Badge`,
  milestones: `${O}/Started/Gutter Content/MilestoneWidget`,
  selectDifficulty: `${O}/Unstarted/Gutter Content/Select Difficulty`,
  selectBadge: `${O}/Unstarted/Gutter Content/Select Difficulty/Badge`,
} as const;
/** below each leaderboard row */
const ROW = { name: "PlayerName", score: "ScoreNum", rank: "RankLabel" } as const;

/** the view's controls the door's opening puts away: ENTER FLOOR, the milestones, chat, INFO, the bonus loot, the collection, both states' parts */
export const FLOOR_CONTROLS = [FLOOR.enter, FLOOR.milestones, FLOOR.chat, FLOOR.info, FLOOR.bonusLoot, FLOOR.collection, FLOOR.started, FLOOR.unstarted] as const;

/** Puts the view's controls away while the expedition's door opens (the header stays). */
export function disableFloorControls(v: UiTree): void {
  for (const p of FLOOR_CONTROLS) setActive(v.root.find(p), false);
}


export interface FloorData {
  title: string;
  /** the end timer's text */
  endsIn: string;
  started: boolean;
  /** 0..1 */
  progress: number;
  leaderboard: readonly PlayerLeaderboardEntry[];
  milestones: MilestoneBar | null;
  barIcons?: BarIcons;
  /** the bonus loot info button shows (bonus-loot-details.ts bonusLootShown) */
  bonusLoot?: boolean;
}

export function applyFloorBindings(view: UiTree, d: FloorData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef> = new Map()): void {
  const root = view.root;
  const proto = listItemIn(view, FLOOR.leaderboard);
  setActive(root.find(FLOOR.bonusLoot), !!d.bonusLoot);
  setText(root.find(FLOOR.title), d.title);
  setText(root.find(FLOOR.endsIn), d.endsIn);
  setActive(root.find(FLOOR.started), d.started);
  setActive(root.find(FLOOR.unstarted), !d.started);
  const fill = root.find(FLOOR.progressFill).component("Image");
  if (fill) fill.fillAmount = d.progress;
  setText(root.find(FLOOR.progressLabel), loc.t("CLUB_EXPEDITION_PROGRESS_LABEL", Math.trunc(d.progress * 100)));
  bindBar(root.find(FLOOR.milestones), d.started ? d.milestones : null, loc, d.barIcons, icons);
  root.find(FLOOR.leaderboardContent).children = d.leaderboard.map((e, i) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find(ROW.rank), String(e.rank || i + 1));
    setText(item.find(ROW.name), e.player?.username ?? "");
    setText(item.find(ROW.score), abbreviated(e.currentScore));
    return item;
  });
}

export function floorTexts(view: UiTree): { title: string; endsIn: string; started: boolean; progress: string; leaderboard: string[]; milestones: string | null } {
  const root = view.root;
  const bar = root.find(FLOOR.milestones);
  return {
    title: textOf(root.find(FLOOR.title)),
    endsIn: textOf(root.find(FLOOR.endsIn)),
    started: root.find(FLOOR.started).active,
    progress: textOf(root.find(FLOOR.progressLabel)),
    leaderboard: root.find(FLOOR.leaderboardContent).children.map((i) => `${textOf(i.find(ROW.rank))} ${textOf(i.find(ROW.name))} ${textOf(i.find(ROW.score))}`),
    milestones: root.find(FLOOR.started).active && bar.active ? textOf(bar.find(BAR.progress)) : null,
  };
}

// ---- difficulty select ----------------------------------------------------------------------------------------------

export const DIFFICULTY = {
  title: `${O}/Title Label`,
  list: `${O}/Difficulty Scroll Canvas/Scroll View`,
  content: `${O}/Difficulty Scroll Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each tier card */
export const TIER = {
  name: "Tier Container/Tier Name",
  recommended: "Tier Container/Info/Restriction Text Scroll View/Viewport/Description Area/Recommended Label",
  description: "Tier Container/Info/Restriction Text Scroll View/Viewport/Description Area/Description",
  select: "Tier Container/Bottom Container/Button Container/Select",
  selectText: "Tier Container/Bottom Container/Button Container/Select/Text",
  chest: "Chest Container",
} as const;

/** A card per difficulty: its name, recommended and description texts (each hidden when empty), SELECT DIFFICULTY. */
export function applyDifficultyBindings(view: UiTree, def: ExpeditionDefinition, loc: Pick<Loc, "t">): void {
  const proto = listItemIn(view, DIFFICULTY.list);
  view.root.find(DIFFICULTY.content).children = def.difficultyLevels.map((d) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find(TIER.name), loc.t(d.nameKey));
    for (const [path, key] of [
      [TIER.recommended, d.recommendedKey],
      [TIER.description, d.descriptionKey],
    ] as const) {
      setActive(item.find(path), key !== "");
      if (key) setText(item.find(path), loc.t(key));
    }
    setText(item.find(TIER.selectText), loc.t("CLUB_EXPEDITION_SELECT_DIFFICULTY"));
    setActive(item.find(TIER.chest), false);
    return item;
  });
}

export function difficultyTexts(view: UiTree): { names: string[]; buttons: string[] } {
  const items = view.root.find(DIFFICULTY.content).children;
  return { names: items.map((i) => textOf(i.find(TIER.name))), buttons: items.map((i) => textOf(i.find(TIER.selectText))) };
}

// ---- the board's overlay ----------------------------------------------------------------------------------------------

export const BOARD = {
  title: `${O}/Title`,
  floorId: `${O}/Floor ID`,
  milestones: `${O}/MilestoneWidget`,
  info: `${O}/Info/Info Button`,
  mark: `${O}/Marking Buttons/Not Marking/Start Marking`,
  marking: `${O}/Marking Buttons/Marking`,
  notMarking: `${O}/Marking Buttons/Not Marking`,
  cancelMarking: `${O}/Marking Buttons/Marking/Cancel Marking`,
  submitMarking: `${O}/Marking Buttons/Marking/Submit Marking`,
  boss: `${O}/Boss Icons/Boss`,
  mutators: [`${O}/Boss Icons/Mutator 1`, `${O}/Boss Icons/Mutator 2`, `${O}/Boss Icons/Mutator 3`],
  bonusLoot: `${O}/Bonus Loot info button`,
  slots: `${O}/RoomTileSlotsContainer`,
  backdrop: `${O}/Backdrop touch collector`,
} as const;

export const BOARD_HIDDEN: readonly Hidden[] = [
  { path: BOARD.slots, why: "the room tap slots are found from the 3D board (the slot archetype stays hidden)" },
];

/** The marking buttons: a leader or co-leader sees MARK TARGETS, or CANCEL and SUBMIT while marking; others neither. */
export function applyMarkingButtons(view: UiTree, may: boolean, marking: boolean): void {
  setActive(view.root.find(BOARD.marking), may && marking);
  setActive(view.root.find(BOARD.notMarking), may && !marking);
}

export interface BoardOverlay {
  floor: number;
  floorId: bigint | null;
  boss: { alive: boolean; lit: number; total: number };
  milestones: MilestoneBar | null;
  barIcons?: BarIcons;
  /** the bonus loot info button shows (bonus-loot-details.ts bonusLootShown) */
  bonusLoot?: boolean;
}

/** the boss icons' active and inactive colours (the view's ActiveColor / InactiveColor) */
const ACTIVE: [number, number, number, number] = [1, 1, 1, 1];
const INACTIVE: [number, number, number, number] = [0.528, 0.528, 0.528, 0.561];

export function applyBoardBindings(view: UiTree, d: BoardOverlay, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef> = new Map()): void {
  const root = view.root;
  hide(root, BOARD_HIDDEN);
  setActive(root.find(BOARD.bonusLoot), !!d.bonusLoot);
  setText(root.find(BOARD.title), loc.t("CLUB_EXPEDITION_FLOOR_TITLE", d.floor + 1));
  setActive(root.find(BOARD.floorId), d.floorId !== null);
  if (d.floorId !== null) setText(root.find(BOARD.floorId), d.floorId.toString());
  const tint = (n: UiNode, on: boolean) => {
    const img = n.component("Image");
    if (img) img.color = on ? ACTIVE : INACTIVE;
  };
  tint(root.find(BOARD.boss), d.boss.alive);
  BOARD.mutators.forEach((p, i) => {
    setActive(root.find(p), i < d.boss.total);
    tint(root.find(p), i < d.boss.lit);
  });
  bindBar(root.find(BOARD.milestones), d.milestones, loc, d.barIcons, icons);
}

export function boardTexts(view: UiTree): { title: string; floorId: string | null; mutators: number; milestones: string | null } {
  const root = view.root;
  return {
    title: textOf(root.find(BOARD.title)),
    floorId: root.find(BOARD.floorId).active ? textOf(root.find(BOARD.floorId)) : null,
    mutators: BOARD.mutators.filter((p) => root.find(p).active).length,
    milestones: root.find(BOARD.milestones).active ? textOf(root.find(`${BOARD.milestones}/${BAR.progress}`)) : null,
  };
}

// ---- the battle room popup --------------------------------------------------------------------------------------------

const C = `${O}/Container`;
export const ROOM = {
  title: `${C}/BG/RoomLabel`,
  list: `${C}/BG/BattlesScrollViewCanvas/Scroll View`,
  content: `${C}/BG/BattlesScrollViewCanvas/Scroll View/Viewport/Content`,
  close: `${C}/BG/CloseButton`,
  refresh: `${C}/RefreshButton`,
  tabs: `${C}/BG/LeftPanel/BG/TabGroup`,
  noMutators: `${C}/BG/LeftPanel/BG/Restrictions/RestrictionTextScrollView/Viewport/Description Area/NoMutatorsLabel`,
  mutatorsRoot: `${C}/BG/LeftPanel/BG/Restrictions/RestrictionTextScrollView/Viewport/Description Area/MutatorsRoot`,
  area: `${C}/BG/LeftPanel/BG/Restrictions/RestrictionTextScrollView/Viewport/Description Area`,
} as const;
/** below each battle row */
export const BATTLE_ROW = {
  units: "Scroll View Canvas/Scroll View",
  unitsContent: "Scroll View Canvas/Scroll View/Viewport/Content",
  active: "Active",
  enemiesLabel: "Active/EnemiesLabel",
  battle: "Active/BattleButton",
  cost: "Active/BattleButton/Cost Text",
  costImage: "Active/BattleButton/Cost Text/Cost Image",
  busy: "Active/BattleButton_IsBusy",
  complete: "Complete",
  completedBy: "Complete/CompletePlayerRoot",
  completedName: "Complete/CompletePlayerRoot/CompletedPlayer/PlayerName",
  completedAvatar: "Complete/CompletePlayerRoot/CompletedPlayer/PlayerProfileImagebg/PlayerProfileImage",
} as const;

/** the restriction lines of the left panel (shown only for a room with a restriction: none in the served rooms) */
const RESTRICTION_LINES = ["Full Squad", "Required Units", "Required Unit Filter", "Excluded Units", "Allowed Unit Categories", "Rarity", "Unit Level", "Gear Tier", "Required Spells", "Required Spell Filter", "Allowed Spell Categories", "Spell Level"];

export interface BattleRow {
  battle: ExpBattle;
  /** its enemies as cards */
  enemies: RosterCard[];
  /** the avatar icon of the member who completed it ("<bundle>/<asset>"), when known */
  completedAvatar?: string;
}

function bindRules(root: UiNode, area: string, mutatorsRoot: string, noMutators: string, mutators: number): void {
  setActive(root.find(noMutators), mutators === 0);
  setActive(root.find(mutatorsRoot), false);
  for (const l of RESTRICTION_LINES) setActive(root.find(`${area}/${l}`), false);
}

export function applyBattleRoomBindings(view: UiTree, room: ExpBattleRoom, rows: readonly BattleRow[], energyIcon: string, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(ROOM.title), loc.t(room.battleRoomStrKey));
  setActive(root.find(ROOM.tabs), false);
  bindRules(root, ROOM.area, ROOM.mutatorsRoot, ROOM.noMutators, room.activeMutators.length);
  const proto = listItemIn(view, ROOM.list);
  root.find(ROOM.content).children = rows.map((r) => {
    const item = proto.clone();
    setActive(item, true);
    const unitProto = item.find(BATTLE_ROW.unitsContent).children[0];
    if (unitProto) {
      item.find(BATTLE_ROW.unitsContent).children = r.enemies.map((e) => {
        const card = unitProto.clone();
        setActive(card, true);
        bindCard(card, e, look, icons);
        return card;
      });
    }
    // the room's enemy label (its key's text: none in the served rooms); the enemies hide once the battle is won
    setText(item.find(BATTLE_ROW.enemiesLabel), r.battle.enemyLabelStrKey ? loc.t(r.battle.enemyLabelStrKey) : "");
    setActive(item.find(BATTLE_ROW.units), !r.battle.completed);
    setActive(item.find(BATTLE_ROW.active), !r.battle.completed);
    setActive(item.find(BATTLE_ROW.battle), r.battle.availableToJoin);
    setActive(item.find(BATTLE_ROW.busy), !r.battle.availableToJoin);
    setText(item.find(BATTLE_ROW.cost), String(room.energyCost));
    showTexture(item.find(BATTLE_ROW.costImage), icons.get(energyIcon));
    setActive(item.find(BATTLE_ROW.complete), r.battle.completed);
    setActive(item.find(BATTLE_ROW.completedBy), r.battle.completedPlayer !== undefined);
    setText(item.find(BATTLE_ROW.completedName), r.battle.completedPlayer?.username ?? "");
    showTexture(item.find(BATTLE_ROW.completedAvatar), r.completedAvatar ? icons.get(r.completedAvatar) : undefined);
    return item;
  });
}

export function battleRoomTexts(view: UiTree): { title: string; rows: { enemies: number; battle: boolean; busy: boolean; complete: boolean; cost: string }[] } {
  const root = view.root;
  return {
    title: textOf(root.find(ROOM.title)),
    rows: root.find(ROOM.content).children.map((i) => ({
      enemies: i.find(BATTLE_ROW.unitsContent).children.length,
      battle: i.find(BATTLE_ROW.active).active && i.find(BATTLE_ROW.battle).active,
      busy: i.find(BATTLE_ROW.active).active && i.find(BATTLE_ROW.busy).active,
      complete: i.find(BATTLE_ROW.complete).active,
      cost: textOf(i.find(BATTLE_ROW.cost)),
    })),
  };
}

// ---- the boss room popup ------------------------------------------------------------------------------------------------

export const BOSS = {
  title: `${C}/BG/RoomLabel`,
  image: `${C}/BG/BossImageMask/BossImage`,
  healthFill: `${C}/BG/Health Bar/Fill Mask/Fill`,
  battle: `${C}/BG/BattleButton`,
  cost: `${C}/BG/BattleButton/Cost Text`,
  costImage: `${C}/BG/BattleButton/Cost Text/Cost Image`,
  busy: `${C}/BG/BattleButton_IsBusy`,
  close: `${C}/BG/CloseButton`,
  tabs: `${C}/BG/LeftPanel/BG/TabGroup`,
  area: `${C}/BG/LeftPanel/BG/MutatorsAndRestrictions/MutatorsAndRestrictionTextScrollView/Viewport/Description Area`,
  noMutators: `${C}/BG/LeftPanel/BG/MutatorsAndRestrictions/MutatorsAndRestrictionTextScrollView/Viewport/Description Area/NoMutatorsLabel`,
  mutatorsRoot: `${C}/BG/LeftPanel/BG/MutatorsAndRestrictions/MutatorsAndRestrictionTextScrollView/Viewport/Description Area/MutatorsRoot`,
  mutatorItem: `${C}/BG/LeftPanel/BG/MutatorsAndRestrictions/MutatorsAndRestrictionTextScrollView/Viewport/Description Area/MutatorsRoot/MutatorItem`,
  recommended: `${C}/BG/LeftPanel/BG/Recommended Units`,
} as const;

export function applyBossRoomBindings(view: UiTree, boss: ExpBossRoom, energyIcon: string, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(BOSS.title), loc.t(boss.battleRoomStrKey));
  // the left panel's tabs and which panel shows: expedition-boss-panel.ts
  bindRules(root, BOSS.area, BOSS.mutatorsRoot, BOSS.noMutators, boss.activeMutators.length);
  // the active mutators as rows of their names (the icons of the auras when found)
  const proto = root.find(BOSS.mutatorItem);
  root.find(BOSS.mutatorsRoot).children = boss.activeMutators.map((m) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find("Label"), plainText(loc.t(m.nameKey)));
    showTexture(item.find("DataIcon"), icons.get(m.icon));
    return item;
  });
  setActive(root.find(BOSS.mutatorsRoot), boss.activeMutators.length > 0);
  showTexture(root.find(BOSS.image), icons.get(boss.imagePath));
  const fill = root.find(BOSS.healthFill).component("Image");
  if (fill) fill.fillAmount = Math.max(0, Math.min(1, boss.healthPercent));
  setActive(root.find(BOSS.battle), boss.availableToJoin);
  setActive(root.find(BOSS.busy), !boss.availableToJoin);
  setText(root.find(BOSS.cost), String(boss.energyCost));
  showTexture(root.find(BOSS.costImage), icons.get(energyIcon));
}

export function bossRoomTexts(view: UiTree): { title: string; health: number; battle: boolean; mutators: string[] } {
  const root = view.root;
  return {
    title: textOf(root.find(BOSS.title)),
    health: root.find(BOSS.healthFill).component("Image")?.fillAmount ?? 0,
    battle: root.find(BOSS.battle).active,
    mutators: root.find(BOSS.mutatorsRoot).children.map((i) => textOf(i.find("Label"))),
  };
}
