// What the club war (club conquest) screens show, bound onto the original views: the war view
// (ui_view_clubwarview: phase header and timer, the clubs' scores, the registration row, the buttons, a base overlay
// per base on the 3D map), the base popup (ui_view_clubwarnodepopupview: the base's id, its defenders, a row per
// defense with BATTLE, TARGET BASE), the club's defenses (ui_view_clubwarsquadrosterpopupview), the rewards
// (ui_view_clubwarrewardspopupview), the reward tiers (ui_view_clubwarrewardtiersview) and the registered members
// (ui_view_clubwarmemberspopupview). Paths start below each view's root and were read from the v29 prefabs.
import type { Loc } from "../content/loc";
import type { ClubWarClub, ClubWarDefense, ClubWarReward, ClubWarSquad, ClubWarTierRewards, ItemCountRange, PlayerProfileSimple } from "../gen/serverproto_pb";
import { bindPlayerListItem, PLAYER_ROW, type PlayerRowImages } from "./player-row";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, setTexture } from "./bind";
import { abbreviated, grouped } from "../ui/number-format";
import type { RosterCard, RosterLook } from "./roster-bindings";
import { plainText } from "./squad-bindings";
import { chestOpened, type SquadAction } from "./club-war-data";
import { bindRewardList, rewardTexts, type Reward } from "./reward-items";

export const WAR_VIEW = "ui_view_clubwarview";
export const NODE_VIEW = "ui_view_clubwarnodepopupview";
export const ROSTER_VIEW = "ui_view_clubwarsquadrosterpopupview";
export const REWARDS_VIEW = "ui_view_clubwarrewardspopupview";
export const TIERS_VIEW = "ui_view_clubwarrewardtiersview";
export const MEMBERS_VIEW = "ui_view_clubwarmemberspopupview";
export const REGISTER_VIEW = "ui_view_clubwarmemberregisterpopupview";

const O = "Overlay Canvas";

// ---- the war view ---------------------------------------------------------------------------------------------------

export const WAR = {
  overlays: `${O}/World Scroll View/Viewport/Node Overlays`,
  overlay: `${O}/World Scroll View/Viewport/Node Overlays/Node Overlay Archetype`,
  phase: `${O}/Phase Header/Phase Header Label`,
  timer: `${O}/Phase Header/Phase Timer`,
  teamsContainer: `${O}/War Header/Teams Container`,
  rosterContainer: `${O}/Squad Roster Continaer`,
  teams: [`${O}/War Header/Teams Container/TeamAWidget`, `${O}/War Header/Teams Container/TeamBWidget`, `${O}/War Header/Teams Container/TeamCWidget`],
  registration: `${O}/Registration Container`,
  register: `${O}/Registration Container/Member Register Button`,
  unregister: `${O}/Registration Container/Member Unregister Button`,
  roster: `${O}/Squad Roster Continaer/Squad Roster Button`,
  members: `${O}/Registered Players Button`,
  membersCount: `${O}/Registered Players Button/Player Count Label`,
  power: `${O}/banner/ClubPowerScore`,
  rewards: `${O}/Rewards Button`,
  rewardsBadge: `${O}/Rewards Button/Badge`,
  shipment: `${O}/Shipment`,
  shipmentLock: `${O}/Shipment/Shipment Lock`,
  info: `${O}/Info button`,
  tiers: `${O}/Tiered Rewards Info Button`,
} as const;
/** below each team widget */
const TEAM = { name: "TeamBg/ClubName", score: "TeamBg/Score BG/Score Label", rate: "TeamBg/Score BG/Points Per Minute Label", gained: "TeamBg/Score Gained Label", avatar: "TeamBg/Club Avatar" } as const;

/** the shared UI palette's club war team colours, team A to C (measured from the content set's palette asset) */
export const TEAM_COLORS: readonly Rgba[] = [
  [0.99056602, 0.25458589, 0.16353682, 1],
  [0.43164828, 0.65096885, 0.94339621, 1],
  [0.33094606, 0.85849059, 0.24701849, 1],
];

/** A club as a team widget shows it. */
export interface TeamHud {
  name: string;
  /** the club avatar's image (none: hidden) */
  avatar: ImageRef | undefined;
  /** the war's team (1..3: A..C) */
  teamId: number;
  score: bigint;
  /** the war's points to win (the score bar is the score's share of it; 0: empty) */
  threshold: number;
}

/** a team widget's part by the widget's own field */
const teamPart = (w: UiNode, field: string): UiNode | undefined => refNode(w, w, field);

/**
 * Fills a club war team widget: the club's name, avatar, team colour, its score (grouped) and the score bar; the
 * gained points and the point rate stay hidden (a widget that tallies shows them: animateTeamScore).
 */
export function bindTeamHud(w: UiNode, t: TeamHud): void {
  setText(teamPart(w, "_clubNameLabel") ?? w.find(TEAM.name), t.name);
  const avatar = teamPart(w, "_clubAvatarImage") ?? w.find(TEAM.avatar);
  setActive(avatar, setTexture(avatar, t.avatar));
  const bg = teamPart(w, "_background")?.component("Image");
  const color = TEAM_COLORS[t.teamId - 1];
  if (bg && color) bg.color = [...color];
  setTeamScore(w, t.score, t.threshold);
  for (const f of ["_scoreGainedLabel", "_pointRateLabel", "_pointRateBonusRoot"]) {
    const n = teamPart(w, f);
    if (n) setActive(n, false);
  }
}

/** the widget's score and its bar */
export function setTeamScore(w: UiNode, score: bigint, threshold: number): void {
  setText(teamPart(w, "_scoreLabel") ?? w.find(TEAM.score), grouped(score));
  const fill = teamPart(w, "_scoreFillImage")?.component("Image");
  if (fill) fill.fillAmount = threshold > 0 ? Number(score) / threshold : 0;
}

/** the widget's tally time (its own field, seconds) */
export const teamTallySeconds = (w: UiNode): number => w.components.find((c) => c.numberRefs?._tallyDuration !== undefined)?.numberRefs?._tallyDuration ?? 0;

/** the gained points label of a team widget */
export const teamGained = (w: UiNode): UiNode | undefined => teamPart(w, "_scoreGainedLabel");
/** below each base overlay */
export const OVERLAY = {
  button: "Button",
  home: "Button/Health Bar/Home Base",
  homeId: "Button/Health Bar/Home Base/Id/Id Label",
  normal: "Button/Health Bar/Normal",
  normalId: "Button/Health Bar/Normal/Id/Id Label",
  fill: "Button/Health Bar/Normal/Bar/Fill",
  mutator: "DefaultMutatorIcon",
  mutatorIcon: "MutatorIcon",
} as const;

export interface BaseOverlay {
  id: string;
  home: boolean;
  /** where it shows on the overlay container (its pixels from the container's top left), none: off screen */
  at: { x: number; y: number } | null;
  /** standing defenders / all (the bar's fill) */
  standing: number;
  total: number;
  mutator: boolean;
}

export interface WarData {
  /** the phase header's text and its timer */
  phase: string;
  timer: string;
  /** the clubs by team (team 1 first) */
  clubs: readonly ClubWarClub[];
  registered: boolean;
  /** the REGISTRATION phase: the registration row shows, the clubs' header does not */
  registration: boolean;
  /** the MATCHMAKING phase: SET DEFENSES stands at half alpha (defenses cannot be edited then) */
  matchmaking?: boolean;
  members: string;
  power: string;
  bases: readonly BaseOverlay[];
  /** the clubs' avatar images by avatar item; the war's points to win (the score bars) */
  avatars?: ReadonlyMap<bigint, ImageRef>;
  threshold?: number;
}

export function applyWarBindings(view: UiTree, d: WarData, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setText(root.find(WAR.phase), plainText(d.phase));
  setText(root.find(WAR.timer), d.timer);
  WAR.teams.forEach((p, i) => {
    const club = d.clubs[i];
    const w = root.find(p);
    setActive(w, club !== undefined);
    if (!club) return;
    bindTeamHud(w, { name: club.club?.name ?? "", avatar: d.avatars?.get(club.club?.settings?.avatarId ?? 0n), teamId: Number(club.gdTeamId), score: club.score, threshold: d.threshold ?? 0 });
  });
  setActive(root.find(WAR.teamsContainer), !d.registration);
  const roster = root.find(WAR.rosterContainer).component("CanvasGroup");
  if (roster) roster.alpha = d.matchmaking ? 0.5 : 1;
  setActive(root.find(WAR.registration), d.registration);
  setActive(root.find(WAR.register), d.registration && !d.registered);
  setActive(root.find(WAR.unregister), d.registration && d.registered);
  setText(root.find(WAR.membersCount), d.members);
  setText(root.find(WAR.power), plainText(loc.t("CLUB_WAR_TOTAL_POWER", d.power)));
  const proto = root.find(WAR.overlay);
  setActive(proto, false);
  root.find(WAR.overlays).children = [
    proto,
    ...d.bases.map((b) => {
      const item = proto.clone();
      item.name = b.id;
      setActive(item, b.at !== null);
      if (b.at && item.rect) item.rect = { ...item.rect, anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, anchoredPosition: { x: b.at.x, y: -b.at.y } };
      setActive(item.find(OVERLAY.home), b.home);
      setActive(item.find(OVERLAY.normal), !b.home);
      setText(item.find(OVERLAY.homeId), b.id);
      setText(item.find(OVERLAY.normalId), b.id);
      const fill = item.find(OVERLAY.fill).component("Image");
      if (fill) fill.fillAmount = b.total ? b.standing / b.total : 0;
      setActive(item.find(OVERLAY.mutator), b.mutator);
      setActive(item.find(OVERLAY.mutatorIcon), false);
      return item;
    }),
  ];
}

export function warTexts(view: UiTree): { phase: string; timer: string; clubs: string[]; scores: string[]; members: string; bases: string[] } {
  const root = view.root;
  const teams = root.find(WAR.teamsContainer).active ? WAR.teams.map((p) => root.find(p)).filter((w) => w.active) : [];
  return {
    phase: textOf(root.find(WAR.phase)),
    timer: textOf(root.find(WAR.timer)),
    clubs: teams.map((w) => textOf(w.find(TEAM.name))),
    scores: teams.map((w) => textOf(w.find(TEAM.score))),
    members: textOf(root.find(WAR.membersCount)),
    bases: root.find(WAR.overlays).children.filter((c) => c.active).map((c) => c.name),
  };
}

/** below each unit of a squad row (a club war unit card: its own parts, not a roster card's) */
const WAR_UNIT = {
  portrait: "Unit Icon",
  level: "Level Label Number",
  stars: "Restricted Rarity Container/Star Count",
  health: "Health Bar",
  healthFill: "Health Bar/Fill",
  dead: "Dead Icon",
  selected: "Selected",
  bonus: "Bonus Indicator",
  affinity: "Affinity",
} as const;

/** A unit of a squad: its portrait, level, stars and kept health (fallen: the skull). */
export function bindWarUnit(item: UiNode, card: RosterCard, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  // an image the worker could not locate stays hidden: an empty RawImage would draw as a white box
  setActive(item.find(WAR_UNIT.portrait), setTexture(item.find(WAR_UNIT.portrait), icons.get(card.portrait)));
  setText(item.find(WAR_UNIT.level), String(card.level));
  setText(item.find(WAR_UNIT.stars), String(card.rarity));
  const health = card.health ?? 1;
  const fill = item.find(WAR_UNIT.healthFill).component("Image");
  if (fill) {
    fill.fillAmount = health;
    fill.color = look.healthColor(health);
  }
  setActive(item.find(WAR_UNIT.dead), health <= 0);
  setActive(item.find(WAR_UNIT.selected), false);
  setActive(item.find(WAR_UNIT.bonus), false);
  // the affinity's icon is not bound here: its blank image would draw as a white box
  setActive(item.find(WAR_UNIT.affinity), false);
}

// ---- a squad row (the base popup's defenses, the club's defenses) ---------------------------------------------------

const SQUAD_ROW = {
  info: "Info Container",
  name: "Info Container/Player Name",
  level: "Info Container/Level",
  power: "Info Container/Power",
  avatar: "Info Container/PlayerAvatar",
  units: ["Info Container/Unit 1", "Info Container/Unit 2", "Info Container/Unit 3", "Info Container/Unit 4", "Info Container/Unit 5"],
  spells: ["Info Container/Spell 1", "Info Container/Spell 2"],
  defeatedBy: "Info Container/Defeated By Container",
  nodeRoot: "Info Container/Node Root",
  nodeId: "Info Container/Node Root/Node Id Label",
  deadRoot: "Info Container/Dead Root",
  edit: "Button Area/Edit Button",
  rebuild: "Button Area/New For Rebuild",
  assign: "Button Area/Assign Button",
  battle: "Button Area/Battle Button",
  battleText: "Button Area/Battle Button/Text",
  underAttack: "Button Area/Battle Button/Under Attack Icon",
  remove: "Button Area/Remove Button",
} as const;
export const SQUAD_BATTLE = SQUAD_ROW.battle;

/** a row of a squad list: a squad (who placed it, its units as cards with their kept health, where it stands), or an empty slot (null) */
export interface SquadRow {
  squad: ClubWarSquad | null;
  cards: RosterCard[];
  /** BATTLE shows (an enemy base's defense) and whether it can be tapped */
  battle: { enabled: boolean } | null;
  underAttack: boolean;
  /** the row's other buttons */
  actions: readonly SquadAction[];
}

/** the buttons of a row by action, and their labels */
const ACTION_BUTTON: Record<SquadAction, { path: string; key: string }> = {
  edit: { path: SQUAD_ROW.edit, key: "CLUB_WAR_SQUAD_EDIT_BUTTON" },
  remove: { path: SQUAD_ROW.remove, key: "CLUB_WAR_SQUAD_REMOVE_BUTTON" },
  assign: { path: SQUAD_ROW.assign, key: "CLUB_WAR_ASSIGN_BUTTON" },
  rebuild: { path: SQUAD_ROW.rebuild, key: "CLUB_WAR_SQUAD_NEW_FOR_REBUILD_BUTTON" },
};

/** the action of a row's button under a tap (null: none of them) */
export function rowActionAt(item: UiNode, on: readonly UiNode[]): SquadAction | null {
  for (const [a, b] of Object.entries(ACTION_BUTTON) as [SquadAction, { path: string }][]) {
    const n = item.find(b.path);
    if (n.active && on.includes(n)) return a;
  }
  return null;
}

/** `onBase`: a base's own defenses list (its rows do not say which base they stand on) */
function bindSquadRow(item: UiNode, r: SquadRow, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>, onBase = false): void {
  const s = r.squad;
  // an empty slot shows only its buttons
  setActive(item.find(SQUAD_ROW.info), s !== null);
  for (const [a, b] of Object.entries(ACTION_BUTTON) as [SquadAction, { path: string; key: string }][]) {
    setActive(item.find(b.path), r.actions.includes(a));
    setText(item.find(`${b.path}/Text`), loc.t(b.key));
  }
  setActive(item.find(SQUAD_ROW.battle), r.battle !== null);
  if (r.battle) {
    setText(item.find(SQUAD_ROW.battleText), loc.t("CLUB_WAR_BATTLE_BUTTON"));
    const img = item.find(SQUAD_ROW.battle).component("Image");
    if (img) img.color = [img.color[0], img.color[1], img.color[2], r.battle.enabled ? 1 : 0.5];
  }
  setActive(item.find(SQUAD_ROW.underAttack), r.underAttack);
  if (!s) return;
  setText(item.find(SQUAD_ROW.name), s.profile?.username ?? "");
  setText(item.find(SQUAD_ROW.level), plainText(loc.t("CLUB_WAR_PLAYER_LEVEL_FORMAT", Number(s.profile?.level ?? 0n))));
  setText(item.find(SQUAD_ROW.power), plainText(loc.t("CLUB_WAR_SQUAD_POWER", abbreviated(s.powerRating))));
  setActive(item.find(SQUAD_ROW.avatar), false);
  SQUAD_ROW.units.forEach((p, i) => {
    const card = r.cards[i];
    const n = item.find(p);
    setActive(n, card !== undefined);
    if (card) bindWarUnit(n, card, look, icons);
  });
  for (const p of SQUAD_ROW.spells) setActive(item.find(p), false);
  setActive(item.find(SQUAD_ROW.defeatedBy), false);
  setActive(item.find(SQUAD_ROW.nodeRoot), !onBase && s.gdNodeId !== "");
  setText(item.find(SQUAD_ROW.nodeId), s.gdNodeId);
  setActive(item.find(SQUAD_ROW.deadRoot), s.dead);
}

/** the texts of a squad list's rows (the end-to-end tests read them) */
const rowTexts = (i: UiNode): { name: string | null; units: number; battle: boolean; actions: SquadAction[]; node: string } => {
  const info = i.find(SQUAD_ROW.info).active;
  return {
    name: info ? textOf(i.find(SQUAD_ROW.name)) : null,
    units: info ? SQUAD_ROW.units.filter((p) => i.find(p).active).length : 0,
    battle: i.find(SQUAD_ROW.battle).active,
    actions: (Object.entries(ACTION_BUTTON) as [SquadAction, { path: string }][]).filter(([, x]) => i.find(x.path).active).map(([a]) => a),
    node: info && i.find(SQUAD_ROW.nodeRoot).active ? textOf(i.find(SQUAD_ROW.nodeId)) : "",
  };
};

// ---- the base popup -------------------------------------------------------------------------------------------------

/** the club war popups' scrim, and the window a tap outside of closes each popup */
export const POPUP_SCRIM = `${O}/Scrim`;
export const POPUP_WINDOW = { roster: `${O}/Window`, rewards: `${O}/Background`, tiers: `${O}/Rewards Widget/Background`, members: `${O}/BG`, register: `${O}/Background` } as const;

/**
 * REGISTER's popup: its title and text as the view's labels have them, its REGISTER button (it registers the player)
 * and its close button. The auto-register toggle stays off as the prefab has it: nothing turns it on.
 */
export const REGISTER = {
  title: `${O}/Background/Title`,
  text: `${O}/Background/Text`,
  close: `${O}/Background/Close Button`,
  register: `${O}/Background/Register Button`,
  autoRegister: `${O}/Background/Auto Register`,
} as const;

export const registerTexts = (t: UiTree) => ({
  title: textOf(t.root.find(REGISTER.title)),
  text: textOf(t.root.find(REGISTER.text)),
  button: textOf(t.root.find(`${REGISTER.register}/Text`)),
  autoRegister: t.root.find(REGISTER.autoRegister).active,
});

const W = `${O}/Window`;
export const NODE = {
  list: `${W}/Defenses Scroll Rect`,
  content: `${W}/Defenses Scroll Rect/Viewport/Content`,
  capture: `${W}/Capture Button`,
  fog: `${W}/Fog Container`,
  cycle: `${W}/Node Cycle`,
  left: `${W}/Node Cycle/Left Button`,
  right: `${W}/Node Cycle/Right Button`,
  home: `${W}/Node Cycle/ClubWarHealthBar/Home Base`,
  homeId: `${W}/Node Cycle/ClubWarHealthBar/Home Base/Id/Id Label`,
  normal: `${W}/Node Cycle/ClubWarHealthBar/Normal`,
  normalId: `${W}/Node Cycle/ClubWarHealthBar/Normal/Id/Id Label`,
  fill: `${W}/Node Cycle/ClubWarHealthBar/Normal/Bar/Fill`,
  count: `${W}/Node Cycle/Num Defenses Label`,
  target: `${W}/Target Button`,
  targetText: `${W}/Target Button/Text`,
  rebuild: `${W}/Rebuild Container`,
  rebuildTimer: `${W}/Rebuild Container/Rebuild Timer`,
  mutators: `${W}/HasMutatorsContainer`,
  mutatorText: `${W}/HasMutatorsContainer/desc`,
  noMutators: `${W}/NoMutatorsContainer`,
  close: `${W}/Close Button`,
} as const;

export interface NodePopup {
  id: string;
  home: boolean;
  standing: number;
  total: number;
  rows: readonly SquadRow[];
  /** TARGET BASE (none: not shown) and whether the base is the club's target now (UNTARGET BASE) */
  target: { targeted: boolean } | null;
  /** the rebuild timer's text (none: not rebuilding) */
  rebuilding: string | null;
  mutatorTexts: readonly string[];
  /** CAPTURE: an attackable enemy base without defenders */
  capture: boolean;
}

export function applyNodeBindings(view: UiTree, d: NodePopup, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(NODE.fog), false);
  // cycling through the bases from the popup is not built: the arrows stay hidden
  setActive(root.find(NODE.left), false);
  setActive(root.find(NODE.right), false);
  setActive(root.find(NODE.home), d.home);
  setActive(root.find(NODE.normal), !d.home);
  setText(root.find(NODE.homeId), d.id);
  setText(root.find(NODE.normalId), d.id);
  const fill = root.find(NODE.fill).component("Image");
  if (fill) fill.fillAmount = d.total ? d.standing / d.total : 0;
  setText(root.find(NODE.count), loc.t("CLUB_WAR_DEFENDER_COUNT_RATIO", d.standing, d.total));
  setActive(root.find(NODE.target), d.target !== null);
  if (d.target) setText(root.find(NODE.targetText), loc.t(d.target.targeted ? "CLUB_WAR_UNTARGET_BASE_BUTTON" : "CLUB_WAR_TARGET_BASE_BUTTON"));
  setActive(root.find(NODE.rebuild), d.rebuilding !== null);
  if (d.rebuilding !== null) setText(root.find(NODE.rebuildTimer), d.rebuilding);
  setActive(root.find(NODE.mutators), d.mutatorTexts.length > 0);
  // the mutator's own icon is not loaded here: the default icon stands for it
  setActive(root.find(`${NODE.mutators}/MutatorIcon`), false);
  setActive(root.find(NODE.noMutators), d.mutatorTexts.length === 0);
  setText(root.find(NODE.mutatorText), d.mutatorTexts.map((k) => plainText(loc.t(k))).join("\n"));
  setActive(root.find(NODE.capture), d.capture);
  const proto = listItemIn(view, NODE.list);
  root.find(NODE.content).children = d.rows.map((r) => {
    const item = proto.clone();
    setActive(item, true);
    bindSquadRow(item, r, loc, look, icons, true);
    return item;
  });
}

export function nodeTexts(view: UiTree): { id: string; count: string; rows: ReturnType<typeof rowTexts>[]; target: string | null; capture: boolean } {
  const root = view.root;
  return {
    id: textOf(root.find(root.find(NODE.home).active ? NODE.homeId : NODE.normalId)),
    count: textOf(root.find(NODE.count)),
    rows: root.find(NODE.content).children.map(rowTexts),
    target: root.find(NODE.target).active ? textOf(root.find(NODE.targetText)) : null,
    capture: root.find(NODE.capture).active,
  };
}

// ---- the club's defenses ----------------------------------------------------------------------------------------------

export const ROSTER = {
  list: `${O}/Window/Squads Scroll Rect`,
  content: `${O}/Window/Squads Scroll Rect/Viewport/Content`,
  header: `${O}/Window/Header`,
  filter: `${O}/Window/Filter Toggle`,
  checkbox: `${O}/Window/Filter Toggle/Checkbox`,
  check: `${O}/Window/Filter Toggle/Checkbox/Check`,
  filterLabel: `${O}/Window/Filter Toggle/Checkbox/Label`,
  close: `${O}/Window/Close Button`,
} as const;

export interface RosterPopup {
  rows: readonly SquadRow[];
  header: string;
  /** the filter toggle: hidden (null), or on (the whole club's squads) or off */
  filter: boolean | null;
}

export function applyRosterBindings(view: UiTree, d: RosterPopup, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(ROSTER.header), d.header);
  setActive(root.find(ROSTER.filter), d.filter !== null);
  setActive(root.find(ROSTER.check), d.filter === true);
  setText(root.find(ROSTER.filterLabel), loc.t("CLUB_WAR_ROSTER_FILTER_ALL_CLUB_SQUADS"));
  const proto = listItemIn(view, ROSTER.list);
  root.find(ROSTER.content).children = d.rows.map((r) => {
    const item = proto.clone();
    setActive(item, true);
    bindSquadRow(item, r, loc, look, icons);
    return item;
  });
}

export const rosterTexts = (view: UiTree): { header: string; filter: boolean | null; rows: ReturnType<typeof rowTexts>[] } => ({
  header: textOf(view.root.find(ROSTER.header)),
  filter: view.root.find(ROSTER.filter).active ? view.root.find(ROSTER.check).active : null,
  rows: view.root.find(ROSTER.content).children.map(rowTexts),
});

// ---- the rewards ------------------------------------------------------------------------------------------------------

const B = `${O}/Background`;
export const REWARDS = {
  places: [`${B}/Place/First Place`, `${B}/Place/Second Place`, `${B}/Place/Third Place`],
  none: `${B}/No Rewards Container`,
  close: `${B}/Close Button`,
  list: `${B}/Scroll View Canvas/Scroll View`,
  content: `${B}/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;

/** a chest's image prefab ("<bundle>/<asset>"), loaded by the screen: placed in the chest's root as it is (null: none) */
export type ChestPrefabs = ReadonlyMap<string, UiTree | null>;

/** places a copy of the chest's image prefab in `root` (its own placement kept), or leaves the root empty */
function placeChest(root: UiNode, image: string, prefabs: ChestPrefabs): void {
  const tree = prefabs.get(image);
  root.children = tree ? [tree.root.clone()] : [];
}

/**
 * The club's chests of the last war: its place's header, a chest per member (an opened one: who opened it, the chest's
 * name and its image).
 */
export function applyRewardsBindings(view: UiTree, place: number, chests: readonly ClubWarReward[], loc: Pick<Loc, "t">, prefabs: ChestPrefabs = new Map()): void {
  const root = view.root;
  REWARDS.places.forEach((p, i) => setActive(root.find(p), place === i + 1));
  setActive(root.find(REWARDS.none), chests.length === 0);
  const proto = listItemIn(view, REWARDS.list);
  root.find(REWARDS.content).children = chests.map((c) => {
    const item = proto.clone();
    setActive(item, true);
    const opened = chestOpened(c);
    setActive(item.find(CHEST_ROW.unopened), !opened);
    setActive(item.find(CHEST_ROW.opened), opened);
    if (opened) {
      setText(item.find(CHEST_ROW.player), c.profile?.username ?? "");
      setText(item.find(CHEST_ROW.name), plainText(loc.t(c.nameKey)));
      placeChest(item.find(CHEST_ROW.openedRoot), c.image, prefabs);
    }
    return item;
  });
}

/** below each chest of the rewards popup */
export const CHEST_ROW = { unopened: "Unopened", opened: "Opened", openedRoot: "Opened/Opened Root", player: "Opened/Player Name", name: "Opened/Chest Name" } as const;

export const rewardsTexts = (view: UiTree): { place: number; chests: number; opened: string[]; images: (string | null)[]; none: boolean } => ({
  images: view.root.find(REWARDS.content).children.filter((i) => i.find(CHEST_ROW.opened).active).map((i) => i.find(CHEST_ROW.openedRoot).children[0]?.name ?? null),
  place: REWARDS.places.findIndex((p) => view.root.find(p).active) + 1,
  chests: view.root.find(REWARDS.content).children.length,
  opened: view.root.find(REWARDS.content).children.filter((i) => i.find(CHEST_ROW.opened).active).map((i) => textOf(i.find(CHEST_ROW.player))),
  none: view.root.find(REWARDS.none).active,
});

// ---- an opened chest ----------------------------------------------------------------------------------------------------

export const CHEST_VIEW = "ui_view_clubwarrewardchestpopupview";
const CB = `${O}/Background`;
export const CHEST = {
  scrim: `${O}/Scrim`,
  window: CB,
  close: `${CB}/Close Button`,
  player: `${CB}/Player Name`,
  name: `${CB}/Chest Name`,
  chestRoot: `${CB}/Chest Root`,
  list: `${CB}/Rewards/Scroll View Canvas/Scroll View`,
} as const;

/** An opened chest: who opened it, its name and image, the items it held (each opens its details). */
export function applyChestBindings(view: UiTree, c: ClubWarReward, rewards: readonly Reward[], loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>, prefabs: ChestPrefabs = new Map()): void {
  setText(view.root.find(CHEST.player), c.profile?.username ?? "");
  setText(view.root.find(CHEST.name), plainText(loc.t(c.nameKey)));
  placeChest(view.root.find(CHEST.chestRoot), c.image, prefabs);
  bindRewardList(view, CHEST.list, rewards, icons);
}

export const chestTexts = (view: UiTree): { player: string; name: string; items: string[]; image: string | null } => ({
  image: view.root.find(CHEST.chestRoot).children[0]?.name ?? null,
  player: textOf(view.root.find(CHEST.player)),
  name: textOf(view.root.find(CHEST.name)),
  items: rewardTexts(view, CHEST.list),
});

// ---- the reward tiers ---------------------------------------------------------------------------------------------------

const RW = `${O}/Rewards Widget/Background`;
export const TIERS = {
  list: `${RW}/Rewards Scroll View Canvas/Scroll View`,
  viewport: `${RW}/Rewards Scroll View Canvas/Scroll View/Viewport`,
  content: `${RW}/Rewards Scroll View Canvas/Scroll View/Viewport/Content`,
  close: `${RW}/CloseButton`,
} as const;
/** a tier row's places (1st, 2nd, 3rd; the prefab keeps the 3rd hidden), each with its chest button */
export const TIER_PLACES = ["Rewards/FirstPlace", "Rewards/SecondPlace", "Rewards/ThirdPlace"] as const;
export const TIER_CHEST = "Chest Button";

/** A power tier: what each place's chest may hold, its power range, whether it is the highest (no ceiling shown). */
export interface RewardTier {
  places: [ItemCountRange[], ItemCountRange[], ItemCountRange[]];
  low: number;
  high: number;
  highest: boolean;
  nameKey: string;
}

/**
 * The tiers as the game reads the response: the entries in thirds (1st, 2nd, 3rd place), entry i of each third
 * belonging to tier i; an entry of the wrong place leaves that place's chest empty. A tier's ceiling is its first-place
 * entry's power, its floor the previous tier's ceiling + 1 (the first: 0), its name that entry's key. Fewer than three
 * entries: no tier. Highest tier first, as the list shows them.
 */
export function rewardTiers(entries: readonly ClubWarTierRewards[]): RewardTier[] {
  const n = Math.floor(entries.length / 3);
  const tiers: RewardTier[] = [];
  for (let i = 0; i < n; i++) {
    const at = (rank: number) => {
      const e = entries[i + (rank - 1) * n]!;
      return e.rank === rank ? [...e.rewardRanges] : [];
    };
    const e = entries[i]!;
    tiers.push({ places: [at(1), at(2), at(3)], low: i === 0 ? 0 : entries[i - 1]!.tierPowerscore + 1, high: e.tierPowerscore, highest: i === n - 1, nameKey: e.tierNameKey });
  }
  return tiers.reverse();
}

/** the row of the club's tier: its power in the range, or above the highest tier's; none of them: the first row */
export function currentTier(tiers: readonly RewardTier[], power: number): number {
  return Math.max(0, tiers.findIndex((t) => (power >= t.low && power <= t.high) || (power > t.high && t.highest)));
}

/** A row per power tier: its name and range ("low - high", the highest "low +"), the club's tier highlighted with its power. */
export function applyTiersBindings(view: UiTree, tiers: readonly RewardTier[], clubPower: number, loc: Pick<Loc, "t">): void {
  const proto = listItemIn(view, TIERS.list);
  const own = currentTier(tiers, clubPower);
  view.root.find(TIERS.content).children = tiers.map((t, i) => {
    const item = proto.clone();
    setActive(item, true);
    const mine = i === own;
    const header = mine ? "Highlighted Tier Header" : "Normal Tier Header";
    setActive(item.find("Normal Tier Header"), !mine);
    setActive(item.find("Highlighted Tier Header"), mine);
    setActive(item.find("Highlighted BG"), mine);
    setText(item.find(`${header}/TierName Label`), plainText(loc.t(t.nameKey)));
    setText(item.find(`${header}/Tier Range Label`), t.highest ? `${grouped(t.low)}${loc.t("SYMBOL_ADDITION")}` : loc.t("PASSPORT_SEASON_PREVIEW_DATE_RANGE", grouped(t.low), grouped(t.high)));
    if (mine) setText(item.find("Highlighted Tier Header/Current Tier Label"), plainText(loc.t("CLUB_WAR_REWARD_TIER_ITEM_LIST_HEADER_YOUR_CLUB", grouped(clubPower))));
    return item;
  });
}

export const tiersTexts = (view: UiTree): { tiers: number; own: number; names: string[]; ranges: string[]; current: string | null } => {
  const items = view.root.find(TIERS.content).children;
  const header = (i: UiNode) => (i.find("Highlighted Tier Header").active ? "Highlighted Tier Header" : "Normal Tier Header");
  const own = items.findIndex((i) => i.find("Highlighted Tier Header").active);
  return {
    tiers: items.length,
    own,
    names: items.map((i) => textOf(i.find(`${header(i)}/TierName Label`))),
    ranges: items.map((i) => textOf(i.find(`${header(i)}/Tier Range Label`))),
    current: own >= 0 ? textOf(items[own]!.find("Highlighted Tier Header/Current Tier Label")) : null,
  };
};

// ---- the registered members -------------------------------------------------------------------------------------------

export const MEMBERS = {
  header: `${O}/BG/Header Label`,
  needed: `${O}/BG/Members Needed Label`,
  close: `${O}/BG/Close Button`,
  list: `${O}/BG/Players Scroll View Canvas/Scroll View`,
  content: `${O}/BG/Players Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;

/** a member row's GIFT GEMS: on in every row, as the prefab has it; it opens the store at the friend gift pack */
export const MEMBER_GIFT = "Send A Friend Gift";

/**
 * The registered members: a player row each (player-row.ts: avatar, level, name, club, the row colours, the player's
 * own row its own, GIFT GEMS), and the line about members needed (`needed`; none: hidden).
 */
export function applyMembersBindings(view: UiTree, members: readonly { profile: PlayerProfileSimple; own: boolean }[], needed: string | null, images: PlayerRowImages): void {
  const label = view.root.find(MEMBERS.needed);
  setActive(label, needed !== null);
  setText(label, needed ?? "");
  const proto = listItemIn(view, MEMBERS.list);
  view.root.find(MEMBERS.content).children = members.map((m, i) => {
    const item = proto.clone();
    bindPlayerListItem(item, m.profile, i, m.own, images);
    return item;
  });
}

export const membersTexts = (view: UiTree): { names: string[]; needed: string | null; gifts: boolean[] } => {
  const label = view.root.find(MEMBERS.needed);
  const rows = view.root.find(MEMBERS.content).children;
  return { names: rows.map((i) => textOf(i.find(PLAYER_ROW.name))), needed: label.active ? textOf(label) : null, gifts: rows.map((i) => i.find(MEMBER_GIFT).active) };
};

/** the defenses of a base (popup) as rows, with cards from their units and kept health, and their buttons */
export function defenseRows(
  defenses: readonly ClubWarDefense[],
  card: (s: ClubWarSquad) => RosterCard[],
  battle: (d: ClubWarDefense) => SquadRow["battle"],
  actions: (d: ClubWarDefense) => readonly SquadAction[] = () => [],
): SquadRow[] {
  return defenses.flatMap((d) => (d.squad ? [{ squad: d.squad, cards: card(d.squad), battle: battle(d), underAttack: d.underAttackByPlayersClub, actions: actions(d) }] : []));
}

/** empty slots of a list (a base's free places, the player's defenses not made yet) with their buttons */
export const emptyRows = (count: number, actions: readonly SquadAction[]): SquadRow[] => Array.from({ length: count }, () => ({ squad: null, cards: [], battle: null, underAttack: false, actions }));
