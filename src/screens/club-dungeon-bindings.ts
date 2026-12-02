// What the club dungeon's views show, bound onto the original prefabs: ui_view_clubdungeonview (the dungeon's state
// and its timer, the attempts panel, the rewards panel with a row per reward group, the exchange, rewards and
// leaderboard buttons), each map's node widgets (cmp_dungeon/dungeon_map_0N: a world-space canvas per node with its
// number, its marks and the club members standing on it) and ui_view_clubdungeonplayerspopupview (the members on a
// node). The overlay's parts are found through the view's own serialized fields.
import type { Loc } from "../content/loc";
import type { ClubDungeonRewardGroup } from "../gen/serverproto_pb";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn } from "./bind";
import { attemptCount, type AttemptsPanel, type DungeonState, type NodeModel, type NodeSprite } from "./club-dungeon-data";
import { bindRewardList, type Reward } from "./reward-items";

export const DUNGEON_VIEW = "ui_view_clubdungeonview";
export const PLAYERS_VIEW = "ui_view_clubdungeonplayerspopupview";
/** the view's world: its camera films the maps; each map stands where its item of the world canvas's map list is */
export const WORLD = {
  camera: "World Space/Camera",
  canvas: "World Space/World Canvas",
  /** the map list's scroll view */
  list: "World Space/World Canvas/Scroll View/Viewport",
} as const;
/** the node widgets of a map, by node (below the map prefab's root) */
export const NODE_WIDGETS = ["Node 1", "Node 2", "Node 3", "Node 4"] as const;

const F = "_serializedFields.";
/** a part of the overlay by the view's serialized field */
export const field = (view: UiTree, name: string): UiNode => refNode(view.root, view.root, `${F}${name}`) ?? view.root.find(`<no field ${name}>`);

/** a map's prefab as the server names it ("bundle/prefab": the cave, the node widgets, the doors) */
export function splitAsset(asset: string): [bundle: string, prefab: string] {
  const slash = asset.indexOf("/");
  if (slash < 0) throw new Error(`a map prefab "${asset}" without its bundle`);
  return [asset.slice(0, slash), asset.slice(slash + 1)];
}

export interface DungeonData {
  state: DungeonState;
  stateKey: string;
  /** the state's timer text (none: hidden) */
  timer: string | null;
  attempts: AttemptsPanel;
  /** the attempts' reset timer text */
  reset: string;
}

/** The overlay: the state line, the attempts panel (shown while the dungeon runs). */
export function applyDungeonBindings(view: UiTree, d: DungeonData, loc: Loc): void {
  setText(field(view, "StateLabel"), loc.t(d.stateKey));
  setActive(field(view, "StateEndTimerLabel"), d.timer !== null);
  if (d.timer !== null) setText(field(view, "StateEndTimerLabel"), d.timer);
  setActive(field(view, "AttemptContainer"), d.state === "active");
  const a = d.attempts;
  setActive(field(view, "Attempts"), a.attempts !== null);
  if (a.attempts !== null) setText(field(view, "AttemptsCountLabel"), attemptCount((k) => loc.t(k), a.attempts));
  setActive(field(view, "VipAttempts"), a.vip.shown);
  setActive(field(view, "VipAttemptsCountLabel"), a.vip.count !== null);
  if (a.vip.count !== null) setText(field(view, "VipAttemptsCountLabel"), attemptCount((k) => loc.t(k), a.vip.count));
  for (let i = 0; ; i++) {
    const lock = refNode(view.root, view.root, `${F}VIPBonusLockIcons.${i}`);
    if (!lock) break;
    setActive(lock, a.vipLocks);
  }
  setActive(field(view, "BonusAttemptVideoButton"), a.bonus);
  setActive(field(view, "VIPButton"), a.vipButton);
  setActive(field(view, "AttemptsRemainingContainer"), a.any);
  setActive(field(view, "NoAttemptsRemainingContainer"), !a.any);
  setText(field(view, "AttemptResetTimerLabel"), d.reset);
  // the bonus event panel shows while the dungeon has a bonus running (none here: the server runs no bonus events)
  setActive(field(view, "EventDetailsContainer"), false);
}

/** a reward group's row: its name (the node, or the first-last nodes counted from 1), its rewards, marked when current */
export interface RewardGroupRow {
  name: string;
  current: boolean;
  rewards: Reward[];
}

/** The reward groups' rows: the group holding the club's furthest node is the current one. */
export function rewardGroupRows(groups: readonly ClubDungeonRewardGroup[], furthest: number, loc: Pick<Loc, "t">, rewards: (g: ClubDungeonRewardGroup) => Reward[]): RewardGroupRow[] {
  return groups.map((g) => {
    const start = Number(g.startNodeId);
    const end = Number(g.endNodeId);
    return {
      name: start === end ? String(start + 1) : loc.t("CLUB_DUNGEON_REWARD_GROUP_NAME", String(start + 1), String(end + 1)),
      current: start <= furthest && furthest <= end,
      rewards: rewards(g),
    };
  });
}

const GROUPS = "Rewards Widget/Background/Rewards Scroll View Canvas/Scroll View";
const GROUP = { name: "Group Label", highlight: "Highlighted BG", items: "Items Scroll View Canvas/Scroll View" } as const;

/** The rewards panel: one row per reward group (hidden until REWARDS opens it). */
export function applyRewardGroups(view: UiTree, rows: readonly RewardGroupRow[], icons: ReadonlyMap<string, ImageRef>, shown: boolean): void {
  const root = view.root.find("Overlay Canvas");
  setActive(root.find("Rewards Widget"), shown);
  const proto = listItemIn({ ...view, root }, GROUPS);
  root.find(`${GROUPS}/Viewport/Content`).children = rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(GROUP.name), r.name);
    setActive(row.find(GROUP.highlight), r.current);
    bindRewardList({ ...view, root: row }, GROUP.items, r.rewards, icons);
    return row;
  });
}

/** below a node widget */
export const NODE = {
  button: "Button",
  label: "Button/Text",
  players: "Player Count Button",
  playersLabel: "Player Count Button/Player Count Label",
} as const;

/** a node's sprite field in the view's node visuals (the selected variant while its details are open) */
const SPRITE_FIELD: Record<NodeSprite, [normal: string, selected: string]> = {
  normal: ["_normalSprite", "_normalSelectedSprite"],
  miniBoss: ["_miniBossSprite", "_miniBossSelectedSprite"],
  boss: ["_bossSprite", "_bossSelectedSprite"],
};

/**
 * A node widget: its number, the marks its own fields name (the completed and current marks, the final node's mark,
 * the bonus restriction's), the club members on it, its button's sprite from the view's node visuals.
 */
export function applyNodeWidget(widget: UiNode, n: NodeModel, selected: boolean, view: UiTree): void {
  const at = (f: string) => refNode(widget, widget, f);
  setText(widget.find(NODE.label), String(n.label));
  // the widget's "locked" field holds the mark shown on a completed or current node
  const locked = at("_lockedContainer");
  if (locked) setActive(locked, n.completed || n.current);
  const completed = at("_completedContainer");
  if (completed) setActive(completed, n.completed);
  const fin = at("_finalNodeCompletedIndicator");
  if (fin) setActive(fin, n.finalCompleted);
  const current = at("_currentNodeIndicator");
  if (current) setActive(current, n.current);
  const bonus = at("_bonusUnitRestrictionIndicator");
  if (bonus) setActive(bonus, n.bonusRestriction);
  setActive(widget.find(NODE.players), n.players >= 1);
  setText(widget.find(NODE.playersLabel), String(n.players));
  const refs = view.root.components.find((c) => c.spriteRefs)?.spriteRefs ?? {};
  const sprite = refs[`${F}NodeVisuals.${SPRITE_FIELD[n.sprite][selected ? 1 : 0]}`];
  const img = widget.find(NODE.button).component("Image");
  if (img && sprite) img.sprite = sprite;
}

/** what a node widget shows (tests, the end-to-end hook) */
export function nodeWidgetTexts(widget: UiNode): { label: string; players: string | null } {
  return { label: textOf(widget.find(NODE.label)), players: widget.find(NODE.players).active ? textOf(widget.find(NODE.playersLabel)) : null };
}

/** what the overlay shows (tests, the end-to-end hook) */
export function dungeonTexts(view: UiTree): { state: string; timer: string | null; attempts: string | null; vipAttempts: string | null; bonus: boolean; noAttempts: boolean; reset: string } {
  const shown = (name: string) => field(view, name).active;
  return {
    state: textOf(field(view, "StateLabel")),
    timer: shown("StateEndTimerLabel") ? textOf(field(view, "StateEndTimerLabel")) : null,
    attempts: shown("Attempts") ? textOf(field(view, "AttemptsCountLabel")) : null,
    vipAttempts: shown("VipAttempts") && shown("VipAttemptsCountLabel") ? textOf(field(view, "VipAttemptsCountLabel")) : null,
    bonus: shown("BonusAttemptVideoButton"),
    noAttempts: shown("NoAttemptsRemainingContainer"),
    reset: textOf(field(view, "AttemptResetTimerLabel")),
  };
}

const PLAYERS = {
  header: "Overlay Canvas/Header Label",
  list: "Overlay Canvas/Players Scroll View Canvas/Scroll View",
  close: "Overlay Canvas/Close Button",
  scrim: "Overlay Canvas/Scrim",
  window: "Overlay Canvas/BG",
} as const;
export const PLAYERS_POPUP = PLAYERS;
const PLAYER = { rank: "Rank", delta: "Rank delta", level: "Player/Club/Level/Name/Level", name: "Player/Club/Level/Name/Name", club: "Player/Club/Club", unblock: "Unblock button", score: "Score container" } as const;

export interface NodePlayer {
  name: string;
  level: number;
}

/** The players popup: its title with the count, a row per club member on the node (no rank, score or buttons). */
export function applyPlayersPopup(view: UiTree, players: readonly NodePlayer[], loc: Loc): void {
  setText(view.root.find(PLAYERS.header), loc.t("CLUB_DUNGEON_NODE_PLAYERS_TITLE", String(players.length)));
  const proto = listItemIn(view, PLAYERS.list);
  view.root.find(`${PLAYERS.list}/Viewport/Content`).children = players.map((p) => {
    const row = proto.clone();
    setActive(row, true);
    for (const off of [PLAYER.rank, PLAYER.delta, PLAYER.club, PLAYER.unblock, PLAYER.score]) setActive(row.find(off), false);
    setText(row.find(PLAYER.level), String(p.level));
    setText(row.find(PLAYER.name), p.name);
    return row;
  });
}

export function playersTexts(view: UiTree): { title: string; names: string[] } {
  return { title: textOf(view.root.find(PLAYERS.header)), names: view.root.find(`${PLAYERS.list}/Viewport/Content`).children.map((r) => textOf(r.find(PLAYER.name))) };
}
