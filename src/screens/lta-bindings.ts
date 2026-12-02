// The summoner showdown's views: the arena tiles of the PvP mode list, the lobby over the arena's own squad select
// (title, timer, mutator, units and rewards / leaderboards), the squad select's footer (squad power, the milestone bar,
// the daily arena pack, BATTLE / JOIN EVENT with its cost) and each squad unit's stamina, the join, info and
// out-of-stamina popups, the battle's results (score lines, both players) and the celebration after the arena ends.
// Paths start below each prefab's root and were read from the v29 prefabs.
import type { Loc } from "../content/loc";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { abbreviated, grouped } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { hide, showTexture, type Hidden } from "./bind";
import { setInteractable } from "./button-state";
import { bindItemIcon } from "./item-icon";
import { showGearMark } from "./reward-items";
import { resultTitleKey, type BattleButton, type MilestoneBar, type UnitStamina } from "./lta-data";
import { bindPack, type PackPaths } from "./pvp-bindings";
import type { DailyPack } from "./pvp-data";
import { plainText, type SquadPaths } from "./squad-bindings";
import type { SquadView } from "./squad-target";

const O = "Overlay Canvas";

/** an arena timer's text: its prefix and the time left */
export interface TimerText {
  prefixKey: string;
  /** null: no time (EVENT ENDED) */
  left: number | null;
}

/** an event timer widget (prefix + time) */
function bindTimer(timer: UiNode, t: TimerText | null, loc: Pick<Loc, "t">): void {
  setActive(timer, t !== null);
  if (!t) return;
  setText(timer.find("Timer Labels Container/Time Label Prefix"), plainText(loc.t(t.prefixKey)));
  const time = timer.find("Timer Labels Container/Time Label");
  setActive(time, t.left !== null);
  if (t.left !== null) setText(time, formatTimeLeft(t.left, loc));
}

// --- milestone bar ---------------------------------------------------------------------------------------------------

export const BAR = {
  callout: "ClaimCallOutContainer",
  fill: "ProgressBG/ProgressFG",
  pointIcon: "PointIcon",
  nextIcon: "NextLeaderboardRewardIcon",
  progress: "ProgressLabel",
  title: "TitleLabel",
  badge: "Badge",
} as const;

export interface BarIcons {
  point: string;
  next: string;
}

/** The milestone bar widget (null: the arena has no contest: hidden). */
export function bindBar(widget: UiNode, bar: MilestoneBar | null, icons: BarIcons | null, loc: Pick<Loc, "t">, title = true, iconRefs: ReadonlyMap<string, ImageRef> = new Map()): void {
  setActive(widget, bar !== null);
  if (!bar) return;
  setActive(widget.find(BAR.title), title);
  if (title) setText(widget.find(BAR.title), plainText(loc.t("LTA_MILESTONES_REWARDS")));
  const fill = widget.find(BAR.fill).component("Image");
  if (fill) fill.fillAmount = bar.fill;
  setText(widget.find(BAR.progress), bar.next ? `${abbreviated(bar.next.points, "thousands")} / ${abbreviated(bar.next.required, "thousands")}` : plainText(loc.t("LC_MILESTONES_MAXED")));
  setActive(widget.find(BAR.callout), bar.claimable > 0);
  if (icons) {
    showTexture(widget.find(BAR.pointIcon), iconRefs.get(icons.point));
    showTexture(widget.find(BAR.nextIcon), iconRefs.get(icons.next));
  }
}

// --- PvP mode list tile ----------------------------------------------------------------------------------------------

export const TILE = {
  root: "LTA",
  frame: "LTA/Clip Area/Image",
  locked: "LTA/Locked",
  name: "LTA/Unlocked/NameLabel",
  rank: "LTA/Unlocked/RankLabel",
  showcase: "LTA/Unlocked/ShowcaseItemsNode",
  claim: "LTA/Unlocked/ClaimRewardsLabel",
  timer: "LTA/Unlocked/Event Ui Timer",
  bar: "LTA/Unlocked/LtaLeaderboardProgressWidget",
  badge: "LTA/Unlocked/Badge",
  arena: "PvpArena",
} as const;

export interface TileData {
  nameKey: string;
  /** the arena's banner (its visual asset) */
  frame: string;
  /** the showcase items */
  showcase: { itemId: bigint; icon: string }[];
  timer: TimerText | null;
  /** in its celebration: CLAIM REWARDS instead of the bar */
  celebration: boolean;
  bar: MilestoneBar | null;
  barIcons: BarIcons | null;
}

/** An arena's tile in the PvP mode list (a copy of the list item showing its LTA part). */
export function bindTile(item: UiNode, d: TileData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(item.find(TILE.root), true);
  setActive(item.find(TILE.arena), false);
  setActive(item.find(TILE.locked), false);
  setText(item.find(TILE.name), plainText(loc.t(d.nameKey)));
  showTexture(item.find(TILE.frame), icons.get(d.frame));
  setActive(item.find(TILE.rank), false);
  item.find(TILE.showcase).children.forEach((slot, i) => {
    const shown = d.showcase[i];
    setActive(slot, shown !== undefined);
    if (shown === undefined) return;
    hide(slot, SHOWCASE_HIDDEN);
    showGearMark(slot, shown.itemId);
    bindItemIcon(slot.find("InventoryItemIconWidget"), shown.icon, icons);
    setActive(slot.find("Label"), false);
  });
  bindTimer(item.find(TILE.timer), d.timer, loc);
  setActive(item.find(TILE.claim), d.celebration);
  if (d.celebration) setText(item.find(TILE.claim), plainText(loc.t("LTA_CLAIM_REWARDS")));
  bindBar(item.find(TILE.bar), d.celebration ? null : d.bar, d.barIcons, loc, false, icons);
}

const SHOWCASE_HIDDEN: readonly Hidden[] = [
  { path: "Alert Background", why: "a showcase item is a preview, not a converted grant" },
  { path: "Chance Icon", why: "a showcase item is no chance drop" },
  { path: "Vip Exclusive", why: "a showcase item is not VIP-only" },
  { path: "Boost Icon", why: "loot boosts are not shown on a showcase" },
  { path: "Exclusive Container", why: "a showcase item is not marked exclusive" },
];

export const tileTexts = (item: UiNode) => ({
  name: textOf(item.find(TILE.name)),
  timer: item.find(TILE.timer).active ? `${textOf(item.find(`${TILE.timer}/Timer Labels Container/Time Label Prefix`))} ${textOf(item.find(`${TILE.timer}/Timer Labels Container/Time Label`))}` : null,
  claim: item.find(TILE.claim).active,
  bar: item.find(TILE.bar).active ? textOf(item.find(`${TILE.bar}/${BAR.progress}`)) : null,
});

// --- lobby view (over the squad select) ------------------------------------------------------------------------------

export const LOBBY_VIEW = "ui_view_ltapvplobbyview";
export const LOBBY = {
  title: `${O}/Title`,
  timer: `${O}/Event Ui Timer`,
  units: `${O}/Units`,
  rewards: `${O}/RewardsOrLeaderboard`,
  rewardsRoot: `${O}/RewardsOrLeaderboard/Rewards`,
  leaderboardRoot: `${O}/RewardsOrLeaderboard/Leaderboard`,
  mutator: `${O}/LtaBattleMutatorIcon`,
  emotes: `${O}/Emotes`,
} as const;
const LOBBY_LABELS: readonly [string, string][] = [
  [`${O}/Units/Roster Label`, "LTA_LOBBY_UNITS_LABEL"],
  [`${O}/RewardsOrLeaderboard/Rewards/Label`, "LTA_LOBBY_REWARDS_LABEL"],
  [`${O}/LtaBattleMutatorIcon/Header`, "LTA_ACTIVE_MUTATOR"],
  [`${O}/RewardsOrLeaderboard/Leaderboard/Label`, "PVP_LOBBY_LEADERBOARDS"],
  [`${O}/Emotes/Emotes Label`, "LTA_FOOTER_EMOTES_LABEL"],
];
const LOBBY_HIDDEN: readonly Hidden[] = [
  { path: `${O}/LtaBattleMutatorIcon/DataImage`, why: "the mutator's own icon is not located yet; the default icon shows" },
];

export interface LobbyData {
  phase: "lobby" | "preview" | "celebrate";
  active: boolean;
  timer: TimerText | null;
  leaderboard: boolean;
}

/** The lobby: in preview every part hidden; in the celebration its parts hidden; else title, timer, units, rewards or leaderboards. */
export function applyLobby(view: UiTree, d: LobbyData, loc: Pick<Loc, "t">): void {
  const root = view.root;
  for (const [p, k] of LOBBY_LABELS) setText(root.find(p), plainText(loc.t(k)));
  hide(root, LOBBY_HIDDEN);
  const all = [LOBBY.title, LOBBY.mutator, LOBBY.rewards, LOBBY.units];
  if (d.phase === "preview") {
    for (const p of all) setActive(root.find(p), false);
    setActive(root.find(LOBBY.timer), false);
    return;
  }
  if (d.phase === "celebrate") {
    for (const p of [...all, LOBBY.timer]) setActive(root.find(p), false);
    return;
  }
  setText(root.find(LOBBY.title), plainText(loc.t("LTA_PVP_LOBBY")));
  setActive(root.find(LOBBY.title), true);
  setActive(root.find(LOBBY.mutator), d.active);
  bindTimer(root.find(LOBBY.timer), d.timer, loc);
  setActive(root.find(LOBBY.units), true);
  setActive(root.find(LOBBY.rewards), true);
  setActive(root.find(LOBBY.rewardsRoot), !d.leaderboard);
  setActive(root.find(LOBBY.leaderboardRoot), d.leaderboard);
}

// --- the arena's squad view and its footer ---------------------------------------------------------------------------

export const LTA_SQUAD_VIEW = "ui_view_ltasquadselectview";
const F = `${O}/LtaFooterView`;
const SQ = `${F}/SquadUICanvasGroup`;
export const FOOTER = {
  root: F,
  chat: `${F}/BottomLeftComponents/ChatPreviewIconWidget`,
  info: `${F}/BottomLeftComponents/Info/Info Button`,
  infoLabel: `${F}/BottomLeftComponents/Info/Info Button/Label`,
  daily: `${F}/BottomLeftComponents/PvpDailyRewardWidget`,
  store: `${F}/BottomLeftComponents/StoreButton`,
  bar: `${F}/LtaLeaderboardProgressWidget`,
  powerGroup: `${SQ}/SquadPowerCanvasGroup`,
  battle: `${SQ}/Battle Button`,
  battleText: `${SQ}/Battle Button/Text`,
  battleCost: `${SQ}/Battle Button/Cost Text`,
  battleCostImage: `${SQ}/Battle Button/Cost Text/Cost Image`,
  battleConfirm: `${SQ}/Battle Button/ConfirmText`,
  preview: `${SQ}/Battle Button/PreviewTimerNode`,
  previewLabel: `${SQ}/Battle Button/PreviewTimerNode/EndsInLabel`,
  previewTime: `${SQ}/Battle Button/PreviewTimerNode/EndsInTimerLabel`,
  saved: `${SQ}/Saved Squads Button`,
} as const;

export const LTA_SQUAD_PATHS: SquadPaths = {
  units: `${O}/Unit Container`,
  spells: `${O}/Spell Container`,
  spellsLabel: `${O}/Spell Container/Spells Label`,
  requirements: null,
  clear: `${SQ}/SquadPowerCanvasGroup/Clear Button`,
  battle: FOOTER.battle,
  battleText: FOOTER.battleText,
  battleCost: FOOTER.battleCost,
  battleCostImage: FOOTER.battleCostImage,
  power: `${SQ}/SquadPowerCanvasGroup/Squad Power Label`,
  saved: `${SQ}/Saved Squads Button`,
  savedText: `${SQ}/Saved Squads Button/Text`,
  card: `${O}/Opponent Container/Units And Spells/UnitListItem`,
};

/** the arena's own unit and spell lists (its pickers): the standard lists' layout under other panel parts */
export const LTA_UNIT_LIST_VIEW = "ui_view_ltaunitlistview";
export const LTA_SPELL_LIST_VIEW = "ui_view_ltaspelllistview";

export const LTA_SQUAD: SquadView = {
  prefab: LTA_SQUAD_VIEW,
  paths: LTA_SQUAD_PATHS,
  lists: {
    units: { prefab: LTA_UNIT_LIST_VIEW, panel: ["Overlay Canvas/BG", "Overlay Canvas/button_bg", "Overlay Canvas/FilterButton"] },
    spells: { prefab: LTA_SPELL_LIST_VIEW, panel: ["Overlay Canvas/BG"] },
  },
  hidden: [
    { path: `${O}/Opponent Container`, why: "the opponent row shows only in a PvP squad select with a known opponent" },
    { path: `${F}/StoreBuyButtons`, why: "the footer's buy buttons belong to other footers" },
    { path: `${F}/BottomLeftComponents/ChatPreviewIconWidget/Badge`, why: "the chat's unread count needs the chat (not wired yet)" },
    { path: `${SQ}/Set Squad button`, why: "the defense's SET belongs to the tournament" },
  ],
};

export const FOOTER_PACK: PackPaths = {
  button: `${FOOTER.daily}/Image`,
  lock: `${FOOTER.daily}/Image/Lock`,
  claim: `${FOOTER.daily}/Open now label`,
  heading: `${FOOTER.daily}/Next in heading label`,
  countdown: `${FOOTER.daily}/Next in timer label`,
  stars: `${FOOTER.daily}/Daily pvp progress`,
  starsLabel: `${FOOTER.daily}/Daily pvp progress/star count`,
  particles: `${FOOTER.daily}/Image/vfx_ui_pack_ambient_01`,
};

export type FooterButton = { kind: "squad"; button: BattleButton; costIcon: string } | { kind: "preview"; startsIn: number } | { kind: "celebrate" };

export interface FooterData {
  button: FooterButton;
  /** any squad slot filled: the squad power and CLEAR show */
  anyFilled: boolean;
  bar: MilestoneBar | null;
  barIcons: BarIcons | null;
  pack: DailyPack;
  /** BATTLE waits for its confirming second tap */
  confirming?: boolean;
}

/** The footer of the arena's squad view (after the squad view's own bindings). */
export function bindFooter(view: UiTree, d: FooterData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(FOOTER.powerGroup), d.anyFilled && d.button.kind === "squad");
  bindBar(root.find(FOOTER.bar), d.bar, d.barIcons, loc, true, icons);
  bindPack(root, FOOTER_PACK, d.pack, loc);
  const battle = root.find(FOOTER.battle);
  setActive(root.find(FOOTER.preview), d.button.kind === "preview");
  setActive(root.find(FOOTER.saved), d.button.kind === "squad");
  const cost = (count: number, icon: string) => {
    setActive(root.find(FOOTER.battleCost), true);
    setText(root.find(FOOTER.battleCost), grouped(count));
    showTexture(root.find(FOOTER.battleCostImage), icons.get(icon));
  };
  const noCost = () => setActive(root.find(FOOTER.battleCost), false);
  const confirming = d.confirming === true && d.button.kind === "squad";
  setActive(root.find(FOOTER.battleConfirm), confirming);
  setActive(root.find(FOOTER.battleText), !confirming);
  if (confirming) {
    setText(root.find(FOOTER.battleConfirm), plainText(loc.t("BUTTON_CONFIRM")));
    noCost();
    return;
  }
  const b = d.button;
  if (b.kind === "preview") {
    setActive(root.find(FOOTER.battleText), false);
    noCost();
    setText(root.find(FOOTER.previewLabel), plainText(loc.t("LTA_PVP_MODE_STARTS_IN")));
    setText(root.find(FOOTER.previewTime), formatTimeLeft(b.startsIn, loc));
    setInteractable(battle, false);
    return;
  }
  if (b.kind === "celebrate") {
    setText(root.find(FOOTER.battleText), plainText(loc.t("LTA_CELEBRATION_EVENT_INACTIVE")));
    noCost();
    setInteractable(battle, false);
    return;
  }
  const bb = b.button;
  if (bb.kind === "join") {
    setText(root.find(FOOTER.battleText), plainText(loc.t("LTA_JOIN_EVENT")));
    cost(bb.cost.count, b.costIcon);
    setInteractable(battle, true);
    return;
  }
  setText(root.find(FOOTER.battleText), plainText(loc.t("SQUAD_SELECT_BATTLE")));
  setInteractable(battle, bb.interactable);
  if (!bb.interactable) noCost();
  else if (bb.gems > 0) cost(bb.gems, b.costIcon);
  else if (bb.stamina > 0) cost(bb.stamina, b.costIcon);
  else noCost();
}

export const footerTexts = (view: UiTree) => {
  const root = view.root;
  return {
    battle: textOf(root.find(FOOTER.battleText)),
    cost: root.find(FOOTER.battleCost).active ? textOf(root.find(FOOTER.battleCost)) : null,
    bar: root.find(FOOTER.bar).active ? textOf(root.find(`${FOOTER.bar}/${BAR.progress}`)) : null,
  };
};

/** below each unit slot of the arena's squad view */
export const LTA_SLOT = {
  cooldown: "BottomRightContainer/StaminaCooldownContainer",
  cooldownTime: "BottomRightContainer/StaminaCooldownContainer/TimerContainer/Time Label",
  refreshCount: "BottomRightContainer/StaminaCooldownContainer/RefreshCountLabel",
  exhausted: "BottomRightContainer/StaminaCooldownContainer/NoRefreshesContainer",
  exhaustedLabel: "BottomRightContainer/StaminaCooldownContainer/NoRefreshesContainer/NoRefreshesLabel",
  refresh: "BottomRightContainer/StaminaPurchaseButton",
  refreshText: "BottomRightContainer/StaminaPurchaseButton/Text",
  refreshCost: "BottomRightContainer/StaminaPurchaseButton/CenterCostComponents/Cost Text",
  refreshCostImage: "BottomRightContainer/StaminaPurchaseButton/CenterCostComponents/Cost Text/Cost Image",
  confirm: "BottomRightContainer/StaminaPurchaseButton/ConfirmText",
  bonus: "Side Container/IsBonusContainer",
} as const;

export interface SlotStamina {
  state: UnitStamina;
  /** seconds of cooldown left */
  left: number;
  refreshed: number;
  refreshes: number;
  /** the refresh's cost: potions, or gems for missing potions */
  cost: { count: number; icon: string } | null;
  bonus: boolean;
  /** REFRESH waits for its confirming second tap */
  confirming?: boolean;
}

/** Each squad slot's stamina (null: an empty slot: nothing shown). */
export function bindSlots(view: UiTree, slots: readonly (SlotStamina | null)[], loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  view.root.find(LTA_SQUAD_PATHS.units).children.forEach((slot, i) => {
    const s = slots[i] ?? null;
    setActive(slot.find(LTA_SLOT.bonus), s?.bonus ?? false);
    setActive(slot.find(LTA_SLOT.confirm), false);
    const on = s !== null && s.state !== "ready";
    setActive(slot.find(LTA_SLOT.cooldown), on);
    setActive(slot.find(LTA_SLOT.refresh), on && s.state === "cooldown");
    if (!on) return;
    setText(slot.find(LTA_SLOT.cooldownTime), formatTimeLeft(s.left, loc));
    setText(slot.find(LTA_SLOT.refreshCount), plainText(loc.t("LTA_REFRESH_COUNT", s.refreshed, s.refreshes)));
    setActive(slot.find(LTA_SLOT.exhausted), s.state === "exhausted");
    if (s.state === "exhausted") return;
    setText(slot.find(LTA_SLOT.refreshText), plainText(loc.t("LTA_REFRESH_BUTTON_LABEL")));
    const confirming = s.confirming === true;
    setActive(slot.find(LTA_SLOT.confirm), confirming);
    setActive(slot.find(LTA_SLOT.refreshText), !confirming);
    if (confirming) setText(slot.find(LTA_SLOT.confirm), plainText(loc.t("BUTTON_CONFIRM")));
    setActive(slot.find(`${LTA_SLOT.refresh}/CenterCostComponents`), s.cost !== null && !confirming);
    if (s.cost) {
      setText(slot.find(LTA_SLOT.refreshCost), grouped(s.cost.count));
      showTexture(slot.find(LTA_SLOT.refreshCostImage), icons.get(s.cost.icon));
    }
  });
}

// --- popups ----------------------------------------------------------------------------------------------------------

export const JOIN_VIEW = "ui_view_ltajoinpopupview";
const JW = `${O}/JoinWindow/BG`;
export const JOIN = {
  scrim: `${O}/Scrim`,
  window: `${O}/JoinWindow`,
  close: `${JW}/Close Button`,
  endsHeader: `${JW}/EventEndsHeader`,
  timer: `${JW}/EventEndsTimer`,
  desc: `${JW}/Desc`,
  title: `${JW}/Header/Title`,
  join: `${JW}/JoinButton`,
  joinText: `${JW}/JoinButton/Text`,
  joinCost: `${JW}/JoinButton/Cost Text`,
  joinCostImage: `${JW}/JoinButton/Cost Text/Cost Image`,
  info: `${JW}/InfoButton`,
  infoText: `${JW}/InfoButton/Text`,
  notEnough: `${O}/NotEnoughCostWindow`,
  notEnoughClose: `${O}/NotEnoughCostWindow/BG/Close Button`,
  notEnoughIcon: `${O}/NotEnoughCostWindow/BG/Icon`,
  buyMore: `${O}/NotEnoughCostWindow/BG/BuyCostButton`,
} as const;

export interface JoinData {
  descriptionKey: string;
  endsIn: number;
  cost: { count: number; icon: string };
  /** the player holds the cost */
  affordable: boolean;
}

export function applyJoin(view: UiTree, d: JoinData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(JOIN.desc), plainText(loc.t(d.descriptionKey)));
  setText(root.find(JOIN.timer), formatTimeLeft(d.endsIn, loc));
  setText(root.find(JOIN.joinCost), grouped(d.cost.count));
  showTexture(root.find(JOIN.joinCostImage), icons.get(d.cost.icon));
  setActive(root.find(`${JW}/JoinButton/ConfirmText`), false);
  setActive(root.find(JOIN.window), d.affordable);
  setActive(root.find(JOIN.notEnough), !d.affordable);
  showTexture(root.find(JOIN.notEnoughIcon), icons.get(d.cost.icon));
}

export const INFO_VIEW = "ui_view_ltainfopopupview";
export const INFO = {
  scrim: `${O}/Scrim`,
  window: `${O}/Window`,
  close: `${O}/Window/Close Button`,
  body: `${O}/Window/Scroll Rect/Viewport/Content/TXT_BODY`,
  title: `${O}/Window/Scroll Rect/Viewport/Content/BODY/Title`,
} as const;

export function applyInfo(view: UiTree, bodyKey: string, loc: Pick<Loc, "t">): void {
  setText(view.root.find(INFO.body), plainText(loc.t(bodyKey)));
}

export const CONFIRM_VIEW = "ui_view_ltaconfirmbattlepopupview";
const CB = `${O}/BuyStaminaContainer/BG`;
export const CONFIRM = {
  scrim: `${O}/Scrim`,
  buy: `${O}/BuyStaminaContainer`,
  close: `${CB}/Close Button`,
  button: `${CB}/BuyStaminaButton`,
  buttonText: `${CB}/BuyStaminaButton/Text`,
  cost: `${CB}/BuyStaminaButton/Cost Text`,
  costImage: `${CB}/BuyStaminaButton/Cost Text/Cost Image`,
  notEnough: `${O}/NotEnoughContainer`,
  notEnoughClose: `${O}/NotEnoughContainer/BG/Close Button`,
  buyGems: `${O}/NotEnoughContainer/BG/BuyGemsButton`,
} as const;

/** The out-of-stamina popup: gems for the missing potions (BATTLE's or REFRESH's), or "out of gems". */
export function applyConfirm(view: UiTree, d: { gems: number; gemIcon: string; affordable: boolean; fromBattle: boolean }, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(CONFIRM.buy), d.affordable);
  setActive(root.find(CONFIRM.notEnough), !d.affordable);
  setText(root.find(CONFIRM.buttonText), plainText(loc.t(d.fromBattle ? "SQUAD_SELECT_BATTLE" : "LTA_REFRESH_BUTTON_LABEL")));
  setText(root.find(CONFIRM.cost), grouped(d.gems));
  showTexture(root.find(CONFIRM.costImage), icons.get(d.gemIcon));
}

// --- results ---------------------------------------------------------------------------------------------------------

export const RESULTS_VIEW = "ui_view_ltapvpbattleresultsview";
const RF = `${O}/Footer`;
const CP = `${O}/CombatPoints_ScrollViewCanvas/Scroll View`;
export const RESULTS = {
  title: `${O}/Banner/ResultLabel`,
  localName: `${O}/LocalPlayer/PlayerNameLabel`,
  localAvatar: `${O}/LocalPlayer/PlayerProfileImage`,
  otherAvatar: `${O}/OtherPlayer/PlayerProfileImagebg (1)/PlayerProfileImage`,
  localClub: `${O}/LocalPlayer/PlayerClubLabel`,
  localUnits: `${O}/LocalPlayer/Scroll View Canvas`,
  otherName: `${O}/OtherPlayer/PlayerProfileImagebg (1)/PlayerNameLabel`,
  otherClub: `${O}/OtherPlayer/PlayerProfileImagebg (1)/PlayerClubLabel`,
  otherUnits: `${O}/OtherPlayer/Scroll View Canvas`,
  points: CP,
  pointsContent: `${CP}/Viewport/Content`,
  endsLabel: `${RF}/LtaEndsLabel`,
  endsTime: `${RF}/LtaEndsTimeLabel`,
  ended: `${RF}/LtaEndedLabel`,
  confirm: `${RF}/ConfirmButton`,
  confirmText: `${RF}/ConfirmButton/Text`,
  inventory: `${RF}/Inventory`,
  inventoryLabel: `${RF}/Inventory/Label`,
  chatLabel: `${RF}/ChatPreviewIconWidget/Label`,
  bar: `${RF}/LTALeaderboardProgressWidget`,
  daily: `${RF}/PvpDailyRewardWidget`,
} as const;
/** below each score line */
export const POINT = { points: "PointsContainer/PointsLabel", image: "PointsContainer/PointsImage", type: "CombatPointsTypeLabel", progression: "ProgressionTypeContainer" } as const;
export const RESULTS_HIDDEN: readonly Hidden[] = [
  { path: "Victory_WorldRoot", why: "the 3D trophies are not drawn (world-space scene)" },
  { path: "Defeat_WorldRoot", why: "the 3D trophies are not drawn (world-space scene)" },
  { path: "Draw_WorldRoot", why: "the 3D trophies are not drawn (world-space scene)" },
  { path: `${O}/LocalPlayer/Scroll View Canvas`, why: "the teams' unit lists need the battle's units and death report, not handed to the result yet" },
  { path: `${O}/OtherPlayer/Scroll View Canvas`, why: "the teams' unit lists need the battle's units and death report, not handed to the result yet" },
  { path: `${RF}/ChatPreviewIconWidget/Badge`, why: "the chat's unread count needs the chat (not wired yet)" },
];

export interface ResultsData {
  won: boolean;
  /** neither side won */
  draw?: boolean;
  /** avatar: its gamedata icon (none: the image stays hidden) */
  local: { name: string; club: string; avatar?: string };
  other: { name: string; club: string; avatar?: string } | null;
  lines: { type: number; points: bigint; labelKey: string; progression: boolean }[];
  pointIcon: string;
  /** seconds to the arena's end; null: it ended (celebration) */
  endsIn: number | null;
  bar: MilestoneBar | null;
  barIcons: BarIcons | null;
  pack: DailyPack;
}

export const RESULTS_PACK: PackPaths = {
  button: `${RESULTS.daily}/Image`,
  lock: `${RESULTS.daily}/Image/Lock`,
  claim: `${RESULTS.daily}/Open now label`,
  heading: `${RESULTS.daily}/Next in heading label`,
  countdown: `${RESULTS.daily}/Next in timer label`,
  stars: `${RESULTS.daily}/Daily pvp progress`,
  starsLabel: `${RESULTS.daily}/Daily pvp progress/star count`,
  particles: `${RESULTS.daily}/Image/vfx_ui_pack_ambient_01`,
};

export function applyResults(view: UiTree, d: ResultsData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, RESULTS_HIDDEN);
  setText(root.find(RESULTS.title), plainText(loc.t(resultTitleKey(d.won, d.draw))));
  setText(root.find(RESULTS.localName), d.local.name);
  setText(root.find(RESULTS.localClub), d.local.club);
  setText(root.find(RESULTS.otherName), d.other?.name ?? "");
  setText(root.find(RESULTS.otherClub), d.other?.club ?? "");
  for (const [path, avatar] of [
    [RESULTS.localAvatar, d.local.avatar],
    [RESULTS.otherAvatar, d.other?.avatar],
  ] as const) {
    const ref = avatar ? icons.get(avatar) : undefined;
    const node = root.find(path);
    setActive(node, ref !== undefined);
    showTexture(node, ref);
  }
  const content = root.find(RESULTS.pointsContent);
  const archetype = content.children[0];
  if (!archetype) throw new Error(`${view.bundle}: ${RESULTS.pointsContent} has no score line`);
  content.children = d.lines.map((l) => {
    const item = archetype.clone();
    setActive(item, true);
    const g = item.component("CanvasGroup");
    if (g) g.alpha = 1;
    setText(item.find(POINT.points), grouped(l.points));
    setText(item.find(POINT.type), plainText(loc.t(l.labelKey)));
    showTexture(item.find(POINT.image), icons.get(d.pointIcon));
    setActive(item.find(POINT.progression), l.progression);
    return item;
  });
  setText(root.find(RESULTS.endsLabel), plainText(loc.t("EVENT_TIME_REMAINING")));
  setText(root.find(RESULTS.ended), plainText(loc.t("LTA_PVP_MODE_EVENT_ENDED")));
  setText(root.find(RESULTS.inventoryLabel), plainText(loc.t("LTA_FOOTER_EMOTES_LABEL")));
  setText(root.find(RESULTS.chatLabel), plainText(loc.t("LTA_FOOTER_CHAT_LABEL")));
  const ended = d.endsIn === null;
  setActive(root.find(RESULTS.endsLabel), !ended);
  setActive(root.find(RESULTS.endsTime), !ended);
  setActive(root.find(RESULTS.ended), ended);
  if (d.endsIn !== null) setText(root.find(RESULTS.endsTime), formatTimeLeft(d.endsIn, loc));
  setText(root.find(RESULTS.confirmText), plainText(loc.t("LTA_PVP_BATTLE_RESULTS_LOBBY")));
  bindBar(root.find(RESULTS.bar), d.bar, d.barIcons, loc, true, icons);
  bindPack(root, RESULTS_PACK, d.pack, loc);
}

export const resultsTexts = (view: UiTree) => {
  const root = view.root;
  return {
    title: textOf(root.find(RESULTS.title)),
    local: textOf(root.find(RESULTS.localName)),
    other: textOf(root.find(RESULTS.otherName)),
    lines: root.find(RESULTS.pointsContent).children.map((c) => `${textOf(c.find(POINT.type))} ${textOf(c.find(POINT.points))}`),
    confirm: textOf(root.find(RESULTS.confirmText)),
    endsIn: root.find(RESULTS.endsTime).active ? textOf(root.find(RESULTS.endsTime)) : null,
  };
};

// --- celebration -----------------------------------------------------------------------------------------------------

export const CELEBRATE_VIEW = "ui_view_ltacelebrateeventview";
export const CELEBRATE = {
  rankings: `${O}/RankingsContainer`,
  leaderboard: `${O}/LeaderboardButton`,
  increase: `${O}/Increase Rewards Button`,
  increaseText: `${O}/Increase Rewards Button/Increase Rewards Text`,
  increaseCost: `${O}/Increase Rewards Button/Cost Text`,
  increaseCostImage: `${O}/Increase Rewards Button/Cost Text/Cost Image`,
  /** its footer's STORE (the arena's store) */
  store: `${O}/LtaFooterView/BottomLeftComponents/StoreButton`,
} as const;

export interface CelebrateData {
  /** EXTRA REWARDS: its cost; null: nothing to raise (no unclaimed rank reward, or already raised) */
  increase: { count: number; icon: string } | null;
}

/** The celebration view (its 3D chests and rank units are drawn as the lobby's chest buttons, see lta.ts). */
export function applyCelebrate(view: UiTree, d: CelebrateData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setActive(root.find(CELEBRATE.rankings), false);
  setActive(root.find(CELEBRATE.leaderboard), false);
  setActive(root.find(CELEBRATE.increase), d.increase !== null);
  setActive(root.find(`${O}/LtaFooterView`), false);
  if (!d.increase) return;
  setText(root.find(CELEBRATE.increaseCost), grouped(d.increase.count));
  showTexture(root.find(CELEBRATE.increaseCostImage), icons.get(d.increase.icon));
}
