// What the raid screens show, bound onto the original views: the club adventures list (ui_view_raidselectview: a card
// per raid, the club's raid rank and score), the raid details' tabs (ui_view_raiddetailstabview) with the summary
// (ui_view_raiddetailssummaryview: health, tier, attempts, the members' damage, CHOOSE DIFFICULTY / BATTLE / FORFEIT),
// the details, rewards and units tabs, the tier select (ui_view_raidtierselectview), the raid chest (ui_view_raidrewardsview)
// and the battle's progress (ui_view_raidbattleprogressview). Paths start below each view's root and were read from the
// v29 prefabs.
import { applyTabLook } from "./tab-look";
import { bindTimerLook } from "./event-timer";
import { setBadgeContext } from "../badges/apply";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { RaidType, RewardSource, type PendingRaidReward, type RaidClubMembersDamage, type RaidDefinition, type RaidTier, type TierStatus } from "../gen/serverproto_pb";
import { COLLAPSABLE_WIDGET, CONTENT_VISIBLE } from "../ui/custom-layouts";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, listItemOf, prefabOf, setTexture, showTexture } from "./bind";
import { abbreviated } from "../ui/number-format";
import type { EnemyFrame, EnemyList, RaidCard, SummaryState, TierName } from "./raids-data";
import { bindReward, type Reward } from "./reward-items";
import { bindCard, type RosterCard, type RosterLook } from "./roster-bindings";
import { viewFields } from "./unit-details-bindings";
import { plainText, SPELL_ITEM, type SpellCard } from "./squad-bindings";
import { applyRestrictionLines, RESTRICTION_LINE, type RestrictionLines } from "./restriction-labels";

export const SELECT_VIEW = "ui_view_raidselectview";
export const TABS_VIEW = "ui_view_raiddetailstabview";
export const SUMMARY_VIEW = "ui_view_raiddetailssummaryview";
export const DETAILS_VIEW = "ui_view_raiddetailsdetailsview";
export const REWARDS_VIEW = "ui_view_raiddetailsrewardsview";
export const UNITS_VIEW = "ui_view_raiddetailsunitsview";
export const TIER_VIEW = "ui_view_raidtierselectview";
export const CHEST_VIEW = "ui_view_raidrewardsview";
/** the chest view's sequencer that opens the chest (its trigger reaches the chest's animator) */
export const CHEST_OPEN_SEQUENCER = "Open Chest Sequencer";
export const PROGRESS_VIEW = "ui_view_raidbattleprogressview";

export const tierText = (t: TierName, loc: Pick<Loc, "t">): string => ("n" in t ? loc.t(t.key, t.n) : loc.t(t.key));

/** a health bar widget's fill (the RaidHealthBarWidget's Health Fill under its mask) */
function setHealth(widget: UiNode, health: number): void {
  const img = widget.find("Health Fill Mask/Health Fill").component("Image");
  if (img) img.fillAmount = Math.max(0, Math.min(1, health));
}

const fillOf = (widget: UiNode): number => widget.find("Health Fill Mask/Health Fill").component("Image")?.fillAmount ?? 0;

// ---- club adventures --------------------------------------------------------------------------------------------

const SO = "Overlay Canvas";
export const SELECT = {
  title: `${SO}/Title Label`,
  list: `${SO}/Raid Select Scroll Canvas/Mask/Scroll View`,
  content: `${SO}/Raid Select Scroll Canvas/Mask/Scroll View/Viewport/Content`,
  noRaids: `${SO}/No Raids Message`,
  info: `${SO}/Left Bar/Info/Info Button`,
  leaderboard: `${SO}/Left Bar/Leaderboard`,
  rank: `${SO}/Left Bar/Rank/Rank Button/Rank Numbers`,
  score: `${SO}/Left Bar/Score/Score Button/Score Numbers`,
  shipments: `${SO}/Left Bar/Shipment widget/Shipment`,
  shipmentsBadge: `${SO}/Left Bar/Shipment widget/Shipment/Badge`,
  chat: `${SO}/Left Bar/ChatPreviewIconWidget`,
  chatBadge: `${SO}/Left Bar/ChatPreviewIconWidget/Badge`,
} as const;
/** below each raid card */
export const CARD = {
  images: "Clip Area",
  name: "Name",
  subtitle: "Subtitle",
  bottom: "Earn Gear Prompt",
  tierLeft: "Tier Name - Left",
  timeRight: "Expire Time - Right",
  tierCenter: "Tier Name - Center",
  timeCenter: "Expire Time - Center",
  opensIn: "Event Ui Timer",
  opensInTime: "Event Ui Timer/Timer Labels Container/Time Label",
  health: "RaidHealthBarWidget",
  enter: "Enter Button",
  badge: "Enter Button/Badge",
  locked: "Locked",
} as const;

export interface SelectData {
  cards: readonly RaidCard[];
  /** the countdown texts of the cards ("1D 4H"), by card */
  timers: readonly string[];
  /** the minutes left of each card's countdown (the opening countdown's plate look), by card */
  minutesLeft?: readonly number[];
  /** the club's raid rank (0: none) and victory points */
  rank: number;
  score: bigint;
}

export function applySelectBindings(view: UiTree, d: SelectData, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const proto = listItemIn(view, SELECT.list);
  const root = view.root;
  setActive(root.find(SELECT.noRaids), d.cards.length === 0);
  setText(root.find(SELECT.rank), d.rank ? String(d.rank) : loc.t("PLAYER_PROFILE_PVP_RANK_NONE"));
  setText(root.find(SELECT.score), abbreviated(d.score));
  setActive(root.find(SELECT.chatBadge), false);
  root.find(SELECT.content).children = d.cards.map((c, i) => {
    const item = proto.clone();
    setActive(item, true);
    // the raid's art on the card's first image (the original layers parallax images; the first is the banner)
    const images = item.find(CARD.images).children.filter((n) => n.name.startsWith("Image"));
    images.forEach((im, k) => (k === 0 ? showTexture(im, icons.get(c.image)) : setActive(im, false)));
    setText(item.find(CARD.name), loc.t(c.nameKey));
    setText(item.find(CARD.subtitle), c.tagline ?? loc.t(c.taglineKey));
    setActive(item.find(CARD.bottom), c.bottomKey !== null);
    if (c.bottomKey) setText(item.find(CARD.bottom), loc.t(c.bottomKey));
    const timer = d.timers[i] ?? "";
    const progress = c.state === "inProgress";
    const cooldown = c.state === "cantJoin";
    setActive(item.find(CARD.tierLeft), progress && c.tier !== null);
    if (c.tier) setText(item.find(CARD.tierLeft), tierText(c.tier, loc));
    setActive(item.find(CARD.timeRight), progress && c.until !== null);
    setText(item.find(CARD.timeRight), timer);
    setActive(item.find(CARD.tierCenter), false);
    setActive(item.find(CARD.timeCenter), cooldown && c.until !== null);
    setText(item.find(CARD.timeCenter), timer);
    setActive(item.find(CARD.opensIn), c.state === "preview");
    setText(item.find(CARD.opensInTime), timer);
    if (c.state === "preview" && d.minutesLeft?.[i] !== undefined) bindTimerLook(item.find(CARD.opensIn), "preview", d.minutesLeft[i]!);
    setActive(item.find(CARD.health), c.health !== null);
    if (c.health !== null) setHealth(item.find(CARD.health), c.health);
    // feature locks are not evaluated: the card shows open
    setActive(item.find(CARD.locked), false);
    setBadgeContext(item.find(CARD.badge), { id: c.raidId }); // the card's badge counts its raid
    return item;
  });
}

export function selectTexts(view: UiTree): { names: string[]; subtitles: string[]; bottoms: (string | null)[]; rank: string; score: string } {
  const items = view.root.find(SELECT.content).children;
  return {
    names: items.map((i) => textOf(i.find(CARD.name))),
    subtitles: items.map((i) => textOf(i.find(CARD.subtitle))),
    bottoms: items.map((i) => (i.find(CARD.bottom).active ? textOf(i.find(CARD.bottom)) : null)),
    rank: textOf(view.root.find(SELECT.rank)),
    score: textOf(view.root.find(SELECT.score)),
  };
}

// ---- the details' tabs ------------------------------------------------------------------------------------------

export type RaidTab = "summary" | "details" | "rewards" | "units";
export const TAB_ORDER: readonly RaidTab[] = ["summary", "details", "rewards", "units"];
const TG = "Overlay Canvas/Content Area/Tab Group";
export const TABS: Record<RaidTab, string> = { summary: `${TG}/Info Tab`, details: `${TG}/Details tab`, rewards: `${TG}/Rewards Tab`, units: `${TG}/Units Tab` };

/** the tabs' look: the selected one's plate lighter and glowing (the tab component's own colours) */
export function applyTabBindings(view: UiTree, selected: RaidTab): void {
  for (const t of TAB_ORDER) applyTabLook(view.root, view.root.find(TABS[t]), t === selected);
  // the panel's background shows on the details and units tabs; the summary shows its showcase scene there, the
  // rewards their own backdrop
  const background = refNode(view.root, view.root, "_serializedFields.PanelBackground");
  if (background) setActive(background, selected !== "summary" && selected !== "rewards");
}

// ---- summary ------------------------------------------------------------------------------------------------------

const SC = "Canvas - Overlay";
const GUT = `${SC}/Gutter Content`;
export const SUMMARY = {
  title: `${SC}/Raid Title Label`,
  countdown: `${SC}/Raid End Time`,
  countdownPrefix: `${SC}/Raid End Time/Raid End In Label`,
  countdownTime: `${SC}/Raid End Time/End Time`,
  unstarted: `${SC}/Unstarted Layout`,
  unstartedText: `${SC}/Unstarted Layout/Description Label`,
  started: `${SC}/Started Layout`,
  health: `${SC}/Started Layout/Health Bar`,
  progress: `${SC}/Started Layout/Progress Marker`,
  tier: `${SC}/Started Layout/Tier Label`,
  quick: `${SC}/Started Layout/Quick Description Label`,
  requirements: `${SC}/Started Layout/DISABLED REQUIREMENTS`,
  starsLabel: `${SC}/Started Layout/DISABLED REQUIREMENTS/Required Stars Label`,
  gearLabel: `${SC}/Started Layout/DISABLED REQUIREMENTS/Gear Tier Label`,
  levelLabel: `${SC}/Started Layout/DISABLED REQUIREMENTS/Level Label`,
  stars: `${SC}/Started Layout/DISABLED REQUIREMENTS/Requirements Area`,
  cooldown: `${SC}/Cooldown Content`,
  cooldownText: `${SC}/Cooldown Content/Description Label`,
  board: `${SC}/Leaderboard`,
  noDamage: `${SC}/Leaderboard/No Damage Mask`,
  boardList: `${SC}/Leaderboard/Scroll View Canvas/Scroll View`,
  boardContent: `${SC}/Leaderboard/Scroll View Canvas/Scroll View/Viewport/Content`,
  enemyTemplate: `${SC}/Enemy`,
  enemyList: `${SC}/EnemyList`,
  enemyLayout: `${SC}/EnemyLayout`,
  chat: `${GUT}/Left Buttons/ChatPreviewIconWidget`,
  chatBadge: `${GUT}/Left Buttons/ChatPreviewIconWidget/Badge`,
  leaderboard: `${GUT}/Left Buttons/Leaderboard Button`,
  milestones: `${GUT}/Left Buttons/Raid Milestones`,
  milestonesBadge: `${GUT}/Left Buttons/Raid Milestones/Badge`,
  shipments: `${GUT}/Left Buttons/Raid Shipments`,
  shipmentsBadge: `${GUT}/Left Buttons/Raid Shipments/Badge`,
  tickets: `${GUT}/Left Buttons/Ticket Contribution`,
  store: `${GUT}/Left Buttons/Raid Store`,
  storeBadge: `${GUT}/Left Buttons/Raid Store/Badge`,
  start: `${GUT}/Start Raid Button`,
  startText: `${GUT}/Start Raid Button/Text`,
  startBadge: `${GUT}/Start Raid Button/Badge`,
  forfeit: `${GUT}/ForfeitButton`,
  battle: `${GUT}/Battle Button`,
  attempts: `${GUT}/Attempts Remaining`,
  attemptsCount: `${GUT}/Attempts Remaining/Battles Remaining/Battles Remaining Count`,
  refresh: `${GUT}/Attempts Remaining/Battle Cooldown`,
  refreshTime: `${GUT}/Attempts Remaining/Battle Cooldown/Battle Cooldown Timer`,
  onCooldown: `${GUT}/On Cooldown`,
  onCooldownTime: `${GUT}/On Cooldown/Battle Cooldown/Battle Cooldown Timer`,
} as const;
/** below each damage row */
const DAMAGE = { rank: "Rank", rankIcon: "Rank icon", name: "Player/Club/Name", score: "Player/Club/Score", avatar: "AvatarBG/avatar" } as const;

export interface SummaryData {
  def: RaidDefinition;
  state: SummaryState;
  /** the countdown's text ("3D 5H"), the attempts' refresh text */
  countdownText: string;
  refreshText: string;
  damage: readonly RaidClubMembersDamage[];
  /** the active tier's restriction filters (none: no restriction) */
  requirements: { rarity: number; gear: number; level: number } | null;
}

export function applySummaryBindings(view: UiTree, d: SummaryData, loc: Loc): void {
  const root = view.root;
  const s = d.state;
  const mode = s.mode;
  setText(root.find(SUMMARY.title), loc.t(d.def.nameKey));
  // the layout per mode (unstarted / in progress / finished)
  setActive(root.find(SUMMARY.board), mode !== "unstarted");
  setActive(root.find(SUMMARY.started), mode === "inProgress" && s.sequential);
  // a non-sequential raid shows its enemy cards instead of the description
  setActive(root.find(SUMMARY.unstarted), mode === "unstarted" && s.sequential);
  setActive(root.find(SUMMARY.cooldown), mode === "finished");
  setActive(root.find(SUMMARY.onCooldown), mode === "finished");
  setActive(root.find(SUMMARY.start), mode === "unstarted");
  setText(root.find(SUMMARY.startText), loc.t(s.officer ? "RAID_START_RAID" : "RAID_START_PREVIEW"));
  setActive(root.find(SUMMARY.battle), mode === "inProgress");
  setActive(root.find(SUMMARY.forfeit), s.forfeit);
  setActive(root.find(SUMMARY.store), s.store);
  setActive(root.find(SUMMARY.chatBadge), false);
  setActive(root.find(SUMMARY.enemyTemplate), false);
  // the countdown at the top
  setActive(root.find(SUMMARY.countdown), s.countdown !== null);
  if (s.countdown) {
    setText(root.find(SUMMARY.countdownPrefix), loc.t(s.countdown.key));
    setText(root.find(SUMMARY.countdownTime), d.countdownText);
  }
  setText(root.find(SUMMARY.unstartedText), loc.t(d.def.descriptionKey));
  setText(root.find(SUMMARY.cooldownText), loc.t(d.def.descriptionKey));
  setText(root.find(SUMMARY.onCooldownTime), d.countdownText);
  if (s.tier) setText(root.find(SUMMARY.tier), tierText(s.tier, loc));
  if (s.progress !== null) setText(root.find(SUMMARY.progress), loc.t("RAID_SUMMARY_PROGRESS").replace(/\{0[^}]*\}/, s.progress));
  setText(root.find(SUMMARY.quick), loc.t(d.def.descriptionKey));
  // the active tier's character requirements: a star per required star, gear tier and level when set
  const req = d.requirements;
  setActive(root.find(SUMMARY.requirements), req !== null);
  if (req) {
    setActive(root.find(SUMMARY.starsLabel), req.rarity > 0);
    setText(root.find(SUMMARY.starsLabel), loc.t("RAID_STARS_REQUIRED"));
    root.find(SUMMARY.stars).children.forEach((star, i) => setActive(star, i < req.rarity));
    setActive(root.find(SUMMARY.gearLabel), req.gear > 0);
    setText(root.find(SUMMARY.gearLabel), plainText(loc.t("RAID_GEAR_LEVEL_N", req.gear)).trim());
    setActive(root.find(SUMMARY.levelLabel), req.level > 0);
    setText(root.find(SUMMARY.levelLabel), plainText(loc.t("RAID_LEVEL_N", req.level)));
  }
  setHealth(root.find(SUMMARY.health), s.progress === null ? 1 : Number(s.progress) / 100);
  // attempts: shown in progress with a daily limit
  setActive(root.find(SUMMARY.attempts), mode === "inProgress" && s.attempts !== null);
  if (s.attempts) setText(root.find(SUMMARY.attemptsCount), `${s.attempts.done} / ${s.attempts.max}`);
  setActive(root.find(SUMMARY.refresh), s.attempts !== null && s.refreshAt !== null);
  setText(root.find(SUMMARY.refreshTime), d.refreshText);
  // the members' damage
  const proto = listItemIn(view, SUMMARY.boardList);
  setActive(root.find(SUMMARY.noDamage), d.damage.length === 0);
  root.find(SUMMARY.boardContent).children = d.damage.map((m, i) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find(DAMAGE.rank), String(i + 1));
    setActive(item.find(DAMAGE.rankIcon), false);
    setText(item.find(DAMAGE.name), m.playerProfile?.username ?? "");
    setText(item.find(DAMAGE.score), abbreviated(m.totalDamage));
    setActive(item.find(DAMAGE.avatar), false);
    return item;
  });
}

// ---- summary: a non-sequential raid's enemy cards ------------------------------------------------------------------

/** the view's colour field of each frame colour */
const FRAME_FIELD: Record<EnemyFrame, string> = {
  select: "_serializedFields.ColorSelect",
  deselect: "_serializedFields.ColorDeSelect",
  clubTarget: "_serializedFields.ColorClubTarget",
  defeated: "_serializedFields.ColorDefeated",
};
/** below a card (its RaidEnemyInfo's fields) */
const ENEMY_CARD = { definitionId: "_definitionId", health: "_healthFill", flag: "_clubTargetFlag", status: "_status", frame: "_outerFrame", gradient: "_graidient", aura: "_auraWidget", auraButton: "_auraButton" } as const;
/** below a card's aura widget (its RaidImportantMutatorWidget's fields) */
const AURA = { image: "_image", outline: "_outline", arrow: "_arrow", glow: "_glow", glowVfx: "_glowVfx", inactive: "_inactiveColor", inactiveTint: "_inactiveIconTint", active: "_activeColor" } as const;
/** the leaderboard's fields: its rect, the toggle's arrow image, the open button, the no-damage text, its widths */
const BOARD = { rect: "_serializedFields.LeaderBoardTransform", toggle: "_serializedFields.LeaderboardToggleImage", open: "_serializedFields.LeaderboardOpenButton", empty: "_serializedFields.LeaderboardNoContentText", min: "_serializedFields.LeaderBoardWidth.min" } as const;
const ENEMY_LIST = "_serializedFields.RaidNonSeqEnemies";
const ENEMY_ROOT = "_serializedFields.EnemyRoot";

const enemyInfo = (card: UiNode) => card.components.find((c) => c.idRefs?.[ENEMY_CARD.definitionId] !== undefined);

/** The view's enemy cards (its pre-placed widgets, each named by its enemy's definition id). */
export function enemyCards(view: UiTree): Map<bigint, UiNode> {
  const out = new Map<bigint, UiNode>();
  for (let i = 0; ; i++) {
    const card = refNode(view.root, view.root, `${ENEMY_LIST}.${i}`);
    if (!card) return out;
    const id = enemyInfo(card)?.idRefs?.[ENEMY_CARD.definitionId];
    if (id) out.set(BigInt(id), card);
  }
}

/** a card's part its RaidEnemyInfo names by `field` */
export const cardPart = (view: UiTree, card: UiNode, field: (typeof ENEMY_CARD)[keyof typeof ENEMY_CARD]): UiNode | undefined => refNode(view.root, card, field);

/** each graphic's own colour, before a frame colour tints it */
const ownColor = new WeakMap<object, Rgba>();

/** a frame graphic tinted by a frame colour: its own colour times the colour's rgb and its own alpha (the game tints
 *  the graphic's canvas renderer with the colour, keeping the graphic's alpha) */
function tintFrame(node: UiNode | undefined, by: Rgba): void {
  const g = node?.component("Image");
  if (!g) return;
  const own = ownColor.get(g) ?? g.color;
  ownColor.set(g, own);
  g.color = [own[0] * by[0], own[1] * by[1], own[2] * by[2], own[3] * own[3]];
}

/**
 * The leaderboard folded to its narrow width (its toggle's arrow turned, the open button and the no-damage text shown
 * as the turned arrow says), as a non-sequential raid's summary opens with it.
 */
function foldLeaderboard(view: UiTree): void {
  const root = view.root;
  const fields = root.components.find((c) => c.numberRefs?.[BOARD.min] !== undefined);
  const rect = refNode(root, root, BOARD.rect)?.rect;
  const min = fields?.numberRefs?.[BOARD.min];
  if (rect && min !== undefined) rect.sizeDelta = { ...rect.sizeDelta, x: min };
  // the toggle's arrow turns: then folded (the scale's x below 0) the open button hides and the no-damage text shows
  const toggle = refNode(root, root, BOARD.toggle);
  if (!toggle) return;
  const scale = toggle.scale ?? { x: 1, y: 1 };
  const x = scale.x > 0 ? -1 : 1;
  toggle.scale = { ...scale, x };
  const open = refNode(root, root, BOARD.open);
  if (open) setActive(open, x > 0);
  const empty = refNode(root, root, BOARD.empty)?.component("Text");
  if (empty) empty.color = [empty.color[0], empty.color[1], empty.color[2], x > 0 ? 0 : 1];
}

/** a card's aura widget: its enemy's icon, in its active look while the enemy has health left, else its inactive one */
function bindAura(view: UiTree, card: UiNode, icon: ImageRef | undefined, active: boolean): void {
  const aura = cardPart(view, card, ENEMY_CARD.aura);
  const w = aura?.components.find((c) => c.colorRefs?.[AURA.active]);
  if (!aura || !w) return;
  const part = (f: string) => refNode(view.root, aura, f);
  const colors = w.colorRefs ?? {};
  const image = part(AURA.image);
  if (image && icon) showTexture(image, icon);
  const raw = image?.component("RawImage");
  // the inactive tint, then the icon's load brings its alpha up to 1 (it loads after the look is set)
  const tint = colors[AURA.inactiveTint];
  if (raw) raw.color = active || !tint ? [1, 1, 1, 1] : [tint[0], tint[1], tint[2], 1];
  for (const f of [AURA.outline, AURA.glow]) {
    const g = part(f)?.component("Image");
    const c = colors[active ? AURA.active : AURA.inactive];
    if (g && c) g.color = c;
  }
  for (const f of [AURA.arrow, AURA.glowVfx]) {
    const n = part(f);
    if (n) setActive(n, active);
  }
}

/**
 * A non-sequential raid's enemy cards (unstarted and in progress), as the summary opens with them: the leaderboard
 * folded; each enemy's card shown in the enemy row (in the list's order, the row lays them out), its health on its bar
 * (the bar's filled image filled that far), its frame and gradient in its frame colour, its club target flag shown or
 * not, its aura widget with its enemy's icon (`auras`: by definition id). Cards of enemies the list does not name stay
 * hidden. `fold` false: the leaderboard as it is (a card tapped).
 */
export function applyEnemyBindings(view: UiTree, list: EnemyList, auras: ReadonlyMap<bigint, ImageRef> = new Map(), fold = true): void {
  const root = view.root;
  if (fold) foldLeaderboard(view);
  const cards = enemyCards(view);
  const row = refNode(root, root, ENEMY_ROOT) ?? root.find(SUMMARY.enemyLayout);
  const colors = root.components.find((c) => c.colorRefs?.[FRAME_FIELD.select])?.colorRefs ?? {};
  const shown = list.cards.flatMap((c) => {
    const card = cards.get(c.definitionId);
    return card ? [{ c, card }] : [];
  });
  // the shown cards move into the row, in order
  const moved = new Set(shown.map((x) => x.card));
  for (const n of [root.find(SUMMARY.enemyList), row]) n.children = n.children.filter((k) => !moved.has(k));
  row.children = [...row.children, ...shown.map((x) => x.card)];
  for (const { c, card } of shown) {
    setActive(card, true);
    const fill = cardPart(view, card, ENEMY_CARD.health)?.component("Image");
    if (fill) fill.fillAmount = Math.max(0, Math.min(1, c.health));
    if (fold) bindAura(view, card, auras.get(c.definitionId), c.health > 0);
    const by = colors[FRAME_FIELD[c.frame]] ?? [1, 1, 1, 1];
    tintFrame(cardPart(view, card, ENEMY_CARD.frame), by);
    tintFrame(cardPart(view, card, ENEMY_CARD.gradient), by);
    const flag = cardPart(view, card, ENEMY_CARD.flag)?.component("RawImage");
    if (flag) flag.color = [flag.color[0], flag.color[1], flag.color[2], c.flag ? 1 : 0];
  }
}

/** the enemy cards shown, in order: their enemy, health bar, frame colour (rgba) and flag */
export function enemyTexts(view: UiTree): { id: string; health: number; frame: number[]; flag: boolean }[] {
  const row = refNode(view.root, view.root, ENEMY_ROOT) ?? view.root.find(SUMMARY.enemyLayout);
  return row.children
    .filter((card) => card.active && enemyInfo(card))
    .map((card) => ({
      id: enemyInfo(card)!.idRefs![ENEMY_CARD.definitionId]!,
      health: cardPart(view, card, ENEMY_CARD.health)?.component("Image")?.fillAmount ?? 0,
      frame: (cardPart(view, card, ENEMY_CARD.frame)?.component("Image")?.color ?? []).map((v) => Math.round(v * 1000) / 1000),
      flag: (cardPart(view, card, ENEMY_CARD.flag)?.component("RawImage")?.color[3] ?? 0) > 0,
    }));
}

export function summaryTexts(view: UiTree): Record<string, unknown> {
  const r = view.root;
  const shown = (p: string) => r.find(p).active;
  return {
    title: textOf(r.find(SUMMARY.title)),
    countdown: shown(SUMMARY.countdown) ? `${textOf(r.find(SUMMARY.countdownPrefix))} ${textOf(r.find(SUMMARY.countdownTime))}` : null,
    start: shown(SUMMARY.start) ? textOf(r.find(SUMMARY.startText)) : null,
    battle: shown(SUMMARY.battle),
    forfeit: shown(SUMMARY.forfeit),
    store: shown(SUMMARY.store),
    tier: shown(SUMMARY.started) ? textOf(r.find(SUMMARY.tier)) : null,
    progress: shown(SUMMARY.started) ? textOf(r.find(SUMMARY.progress)) : null,
    health: fillOf(r.find(SUMMARY.health)),
    attempts: shown(SUMMARY.attempts) ? textOf(r.find(SUMMARY.attemptsCount)) : null,
    requirements: shown(SUMMARY.started) && shown(SUMMARY.requirements)
      ? { stars: r.find(SUMMARY.stars).children.filter((c) => c.active).length, gear: shown(SUMMARY.gearLabel) ? textOf(r.find(SUMMARY.gearLabel)) : null, level: shown(SUMMARY.levelLabel) ? textOf(r.find(SUMMARY.levelLabel)) : null }
      : null,
    damage: r.find(SUMMARY.boardContent).children.map((i) => `${textOf(i.find(DAMAGE.name))} ${textOf(i.find(DAMAGE.score))}`),
    noDamage: shown(SUMMARY.board) && shown(SUMMARY.noDamage),
  };
}

// ---- details tab --------------------------------------------------------------------------------------------------

const DC = "Overlay Canvas/Content Area";
export const DETAILS = {
  segment: `${DC}/Raid Segment Title`,
  viewport: `${DC}/Content Area/Description/Description Scroll Canvas/Scroll View/Viewport`,
  content: `${DC}/Content Area/Description/Description Scroll Canvas/Scroll View/Viewport/Content`,
  filter: `${DC}/Filter Button`,
} as const;
const BLOCK = { title: "Title Bar/Item Title", bar: "Title Bar", arrow: "Title Bar/Arrow", area: "Content/Collapse Offset", text: "Text", highlight: "Item Highlight" } as const;
const HIGHLIGHT = { title: "Item Title", text: "Description", icon: "Icon/Ability Image" } as const;

/** a highlight of a details section: an ability or item with its icon ("<bundle>/<asset>"), name and text */
export interface DetailsHighlight {
  title: string;
  text: string;
  icon: string;
}

/** a section of the details tab: its title, its texts, then its highlights */
export interface DetailsSection {
  title: string;
  texts: readonly string[];
  highlights: readonly DetailsHighlight[];
}

/** A section shows its content (its arrow pointing down) or only its title bar (the arrow pointing right). */
export function setSectionShown(section: UiNode, shown: boolean): void {
  const comp = section.components.find((c) => c.type === COLLAPSABLE_WIDGET);
  if (comp) comp.numberRefs = { ...comp.numberRefs, [CONTENT_VISIBLE]: shown ? 1 : 0 };
  section.find(BLOCK.arrow).rotZ = shown ? -90 : 0;
}

export const sectionShown = (section: UiNode): boolean => (section.components.find((c) => c.type === COLLAPSABLE_WIDGET)?.numberRefs?.[CONTENT_VISIBLE] ?? 1) !== 0;

/**
 * The tier's header ("TIER n", the stars it requires) and one collapsable section per description element of the tier:
 * its title, a text per text and a highlight per item or custom object (icon, name, text); the first section shown,
 * the others showing only their title bar.
 */
export function applyDetailsBindings(view: UiTree, header: string, sections: readonly DetailsSection[], icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(DETAILS.segment), header);
  const content = root.find(DETAILS.content);
  const proto = content.children[0];
  if (!proto) return;
  content.children = sections.map((sec, i) => {
    const block = proto.clone();
    setActive(block, true);
    setText(block.find(BLOCK.title), sec.title);
    const area = block.find(BLOCK.area);
    const textProto = area.find(BLOCK.text);
    const highlightProto = area.find(BLOCK.highlight);
    // the element prefabs stay in the content area, hidden; each element is a copy of one
    setActive(textProto, false);
    setActive(highlightProto, false);
    const texts = sec.texts.map((t) => {
      const el = textProto.clone();
      setActive(el, true);
      setText(el, t);
      return el;
    });
    const highlights = sec.highlights.map((h) => {
      const el = highlightProto.clone();
      setActive(el, true);
      setText(el.find(HIGHLIGHT.title), h.title);
      setText(el.find(HIGHLIGHT.text), h.text);
      showTexture(el.find(HIGHLIGHT.icon), icons.get(h.icon));
      return el;
    });
    area.children = [textProto, highlightProto, ...texts, ...highlights];
    setSectionShown(block, i === 0);
    return block;
  });
}

export const detailsTexts = (view: UiTree): { segment: string; sections: { title: string; shown: boolean; texts: string[]; highlights: string[] }[] } => ({
  segment: textOf(view.root.find(DETAILS.segment)),
  sections: view.root.find(DETAILS.content).children.map((b) => {
    const els = b.find(BLOCK.area).children.filter((c) => c.active);
    return {
      title: textOf(b.find(BLOCK.title)),
      shown: sectionShown(b),
      texts: els.filter((c) => c.name === BLOCK.text).map((c) => textOf(c)),
      highlights: els.filter((c) => c.name === BLOCK.highlight).map((c) => textOf(c.find(HIGHLIGHT.title))),
    };
  }),
});

/** the section whose title bar is at a node (a hit), if any */
export function sectionAt(view: UiTree, hits: readonly UiNode[]): UiNode | undefined {
  return view.root.find(DETAILS.content).children.find((b) => hits.includes(b.find(BLOCK.bar)));
}

// ---- rewards tab --------------------------------------------------------------------------------------------------

export const REWARDS = {
  title: `${DC}/Raid Segment Title`,
  list: `${DC}/List Area/Scroll View Canvas/Scroll View`,
  content: `${DC}/List Area/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
export const TIER_REWARD = { tier: "Tier Label", current: "Current Rank Indicator", parent: "Reward Item Parent", chest: "Reward Item Parent/Chest Icon", chestIcon: "Reward Item Parent/Chest Icon/Icon" } as const;

export interface TierRewards {
  name: string;
  /** the tier's guaranteed rewards */
  rewards: readonly Reward[];
  /** the tier's chest image ("<bundle>/<asset>"), "" for none */
  chest: string;
}

/**
 * The raid's reward title over a row per tier, in the order given: its name, its guaranteed rewards (at most the row's
 * `_maxRewardsToShow`) and its chest after them. The showcase labels beside the list keep the view's own texts: the
 * raids have no showcase item.
 */
export function applyRewardsBindings(view: UiTree, def: RaidDefinition, rows: readonly TierRewards[], loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  // no showcase item: its 3D root and its backdrop stay hidden
  for (const f of ["_serializedFields.ShowcaseRoot", "_serializedFields.ShowcaseBackground"]) {
    const n = refNode(root, root, f);
    if (n) setActive(n, false);
  }
  setText(root.find(REWARDS.title), loc.t(def.chestRewardTitleKey));
  const proto = listItemIn(view, REWARDS.list);
  const itemProto = prefabOf(view, proto, "_rewardListItem");
  const max = proto.components.find((c) => c.type === "RaidRewardListItem")?.numberRefs?._maxRewardsToShow ?? Infinity;
  root.find(REWARDS.content).children = rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(TIER_REWARD.tier), r.name);
    setActive(row.find(TIER_REWARD.current), false);
    const chest = row.find(TIER_REWARD.chest);
    setActive(chest, r.chest !== "");
    if (r.chest) showTexture(row.find(TIER_REWARD.chestIcon), icons.get(r.chest));
    row.find(TIER_REWARD.parent).children = [
      ...r.rewards.slice(0, max).map((rw) => {
        const it = itemProto.clone();
        bindReward(it, rw, icons);
        return it;
      }),
      chest,
    ];
    return row;
  });
}

export const rewardsTexts = (view: UiTree): { title: string; tiers: string[]; items: number[] } => ({
  title: textOf(view.root.find(REWARDS.title)),
  tiers: view.root.find(REWARDS.content).children.map((r) => textOf(r.find(TIER_REWARD.tier))),
  items: view.root.find(REWARDS.content).children.map((r) => r.find(TIER_REWARD.parent).children.length - 1),
});

// ---- units tab ----------------------------------------------------------------------------------------------------

export const UNITS = {
  title: `${DC}/Units Title`,
  spellsTitle: `${DC}/Spells Title`,
  refresh: `${DC}/Units Spells Refresh`,
  refreshTime: `${DC}/Units Spells Refresh/End Time`,
  spells: `${DC}/Spells Scroll Canvas`,
  list: `${DC}/Scroll View Canvas/Scroll View`,
  content: `${DC}/Scroll View Canvas/Scroll View/Viewport/Content`,
  filter: `${DC}/Filter Positioner`,
  unitsToggleOn: `${DC}/Panel Toggles/Units/Toggle On`,
  spellsToggleOn: `${DC}/Panel Toggles/Spells/Toggle On`,
} as const;
const INELIGIBLE = "Ineligible Container";

/** a unit of the units tab: its card, and whether the tier lets it in */
export type UnitsTabCard = RosterCard & { eligible: boolean };

/** a colour as an HTML colour without the "#" (RRGGBB) */
const htmlRgb = (c: readonly number[]): string => c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();

/** the eligible units a squad needs for the count to show in the pass colour (a full squad) */
const FULL_SQUAD = 5;

/**
 * The units toggle on: the player's units, those the tier lets in first, then the others marked ineligible (with
 * their kept health), "YOU HAVE n ELIGIBLE CHARACTERS" with n in the pass colour for a full squad, else the fail colour.
 */
export function applyUnitsBindings(view: UiTree, tierName: string, cards: readonly UnitsTabCard[], refreshText: string | null, loc: Loc, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const eligible = cards.filter((c) => c.eligible).length;
  const colors = viewFields(view).colors;
  const color = colors[eligible >= FULL_SQUAD ? "_serializedFields.PassRequirementColor" : "_serializedFields.FailRequirementColor"] ?? [1, 1, 1, 1];
  setText(root.find(UNITS.title), loc.t("RAID_UNITS_HEADER", tierName, loc.t("RAID_UNIT_REQUIREMENTS_COUNT", htmlRgb(color), eligible)));
  setActive(root.find(UNITS.spellsTitle), false);
  setActive(root.find(UNITS.spells), false);
  setActive(root.find(UNITS.unitsToggleOn), true);
  setActive(root.find(UNITS.spellsToggleOn), false);
  setActive(root.find(UNITS.refresh), refreshText !== null);
  if (refreshText !== null) setText(root.find(UNITS.refreshTime), refreshText);
  const proto = listItemOf(view, UNITS.list);
  root.find(UNITS.content).children = [...cards.filter((c) => c.eligible), ...cards.filter((c) => !c.eligible)].map((c) => {
    const item = proto.clone();
    setActive(item, true);
    bindCard(item, c, look, icons);
    setActive(item.find("Selected"), false);
    setActive(item.find(INELIGIBLE), !c.eligible);
    return item;
  });
}

export const unitsTexts = (view: UiTree): { title: string; units: number; ineligible: number } => ({
  title: textOf(view.root.find(UNITS.title)),
  units: view.root.find(UNITS.content).children.length,
  ineligible: view.root.find(UNITS.content).children.filter((c) => c.find(INELIGIBLE).active).length,
});

/** the scrolling list of the details, rewards and units tabs: its viewport and its content */
export const TAB_LISTS: Partial<Record<RaidTab, { viewport: string; content: string }>> = {
  details: { viewport: DETAILS.viewport, content: DETAILS.content },
  rewards: { viewport: `${REWARDS.list}/Viewport`, content: REWARDS.content },
  units: { viewport: `${UNITS.list}/Viewport`, content: UNITS.content },
};

// ---- tier select ---------------------------------------------------------------------------------------------------

export const TIERS = {
  title: `${SO}/Title Label`,
  opensIn: `${SO}/Preview Content`,
  opensInTime: `${SO}/Preview Content/Time`,
  list: `${SO}/Raid Tier Scroll Canvas/Scroll View`,
  content: `${SO}/Raid Tier Scroll Canvas/Scroll View/Viewport/Content`,
  toggles: `${SO}/Event Tier Gutter/Panel Toggles`,
} as const;
const TC = "Tier Container";
const DA = `${TC}/Info/Restriction Text Scroll View/Viewport/Description Area`;
const RC = `${TC}/Rewards/Rewards Scroll Canvas/Scroll View/Viewport/Content`;
/** the tier cards' panels, as the gutter's toggles name them: one shows on every card at a time */
export type TierPanel = "Info" | "Units" | "Spells" | "Rewards";
export const TIER_PANELS: readonly TierPanel[] = ["Info", "Units", "Spells", "Rewards"];
/** below each tier card */
export const TIER = {
  name: `${TC}/Tier Name`,
  info: `${TC}/Info`,
  units: `${TC}/Units`,
  spells: `${TC}/Spells`,
  rewards: `${TC}/Rewards`,
  header: `${DA}/Requirements Header`,
  recommended: `${DA}/Recommended Label`,
  description: `${DA}/Description`,
  buttons: `${TC}/Bottom Container/Button Container`,
  enter: `${TC}/Bottom Container/Button Container/Enter Battle Button`,
  enterText: `${TC}/Bottom Container/Button Container/Enter Battle Button/Text`,
  cost: `${TC}/Bottom Container/Button Container/Enter Battle Button/Cost Text`,
  costImage: `${TC}/Bottom Container/Button Container/Enter Battle Button/Cost Text/Cost Image`,
  badge: `${TC}/Bottom Container/Button Container/Enter Battle Button/Badge`,
  lockedText: `${TC}/Bottom Container/Locked Text`,
  lock: `${TC}/Bottom Container/Lock`,
  /** the rewards panel: its preview items (the content's InventoryItemListItem children, in order) and the chest */
  rewardsContent: RC,
  chest: `${RC}/Chest Item`,
  chestIcon: `${RC}/Chest Item/Icon`,
  chestTitle: `${RC}/Chest Item/Label`,
} as const;
/** the description lines the tier's restriction does not use */

/** a unit of a tier's units panel: its card (the gamedata unit's when not owned), owned, let in, named by the tier */
export interface TierUnit {
  card: RosterCard;
  owned: boolean;
  /** owned and passing the tier's filters (stars, level, gear tier) */
  allowed: boolean;
  required: boolean;
}

/** a spell of a tier's spells panel */
export interface TierSpell {
  card: SpellCard;
  /** owned and let in */
  allowed: boolean;
  required: boolean;
}

/** below each unit of the units panel */
const TIER_UNIT = {
  portrait: "Unit Icon",
  level: "Level Label Number",
  frame: "BG",
  gearBadge: "Card Color",
  gearLabel: "Card Color/Color Level Label",
  stars: "Restricted Rarity Container",
  starCount: "Restricted Rarity Container/Star Count",
  required: "Required Container",
  requiredIndicator: "Required Container/Required Indicator",
  requiredLabel: "Required Container/Required Label",
  locked: "Locked",
  ineligible: "Ineligible Container",
  /** parts this list never shows: a squad's marks, kept health, the rarity stars of other lists */
  off: ["Rarity Widget", "Health Bar", "Dead Icon", "Selected", "Bonus Indicator", "Leader Icon", "Affinity", "Role Icon Bg", "Role Icon"],
} as const;
const TIER_SPELLS = `${TC}/Spells/Spells Scroll Canvas/Scroll View`;
const TIER_UNITS = `${TC}/Units/Units Scroll Canvas/Scroll View`;

/**
 * A unit of a tier's units panel: portrait, level, its gear tier's badge from tier 2; the player's own with its stars in
 * the met colour when the tier lets it in (else the unmet colour), one the player lacks with the lock; "REQUIRED" on
 * a unit the tier names (its mark in the same colour); every unit the tier does not let in (or the player lacks) under
 * the ineligible shade.
 */
function bindTierUnit(item: UiNode, u: TierUnit, look: RosterLook, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const c = u.card;
  setActive(item.find(TIER_UNIT.portrait), setTexture(item.find(TIER_UNIT.portrait), icons.get(c.portrait)));
  setText(item.find(TIER_UNIT.level), String(c.level));
  const gear = look.gearTierColors[c.gearTier - 1];
  for (const p of [TIER_UNIT.frame, TIER_UNIT.gearBadge]) {
    const img = item.find(p).component("Image");
    if (img && gear) img.color = gear;
  }
  setActive(item.find(TIER_UNIT.gearBadge), c.gearTier > 1);
  setText(item.find(TIER_UNIT.gearLabel), String(c.gearTier));
  const colors = item.components.find((k) => k.colorRefs?._restrictionsMetColor)?.colorRefs ?? {};
  const color = (u.allowed ? colors._restrictionsMetColor : colors._restrictionsNotMetColor) ?? null;
  setActive(item.find(TIER_UNIT.stars), u.owned);
  setText(item.find(TIER_UNIT.starCount), String(c.rarity));
  setActive(item.find(TIER_UNIT.required), u.required);
  setText(item.find(TIER_UNIT.requiredLabel), loc.t("EVENT_UNIT_REQUIRED"));
  if (color) {
    const t = item.find(TIER_UNIT.starCount).component("Text");
    if (t) t.color = color;
    const img = item.find(TIER_UNIT.requiredIndicator).component("Image");
    if (img) img.color = color;
  }
  setActive(item.find(TIER_UNIT.locked), !u.owned);
  setActive(item.find(TIER_UNIT.ineligible), !u.allowed);
  for (const p of TIER_UNIT.off) setActive(item.find(p), false);
}

/** below each spell of the spells panel (the squad select's spell item) */
const TIER_SPELL = { ineligible: "Ineligible Container", required: "Required Container", requiredLabel: "Required Container/Required Label", off: ["Selected", "Active Bonus Container", "No Longer Eligible Container"] } as const;

/** A spell of a tier's spells panel: icon and level; the ineligible shade unless the player has it and the tier lets it in. */
function bindTierSpell(item: UiNode, sp: TierSpell, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  setActive(item.find(SPELL_ITEM.icon), setTexture(item.find(SPELL_ITEM.icon), icons.get(sp.card.icon)));
  setText(item.find(SPELL_ITEM.level), String(sp.card.level));
  setActive(item.find(TIER_SPELL.ineligible), !sp.allowed);
  setActive(item.find(TIER_SPELL.required), sp.required);
  setText(item.find(TIER_SPELL.requiredLabel), loc.t("EVENT_UNIT_REQUIRED"));
  for (const p of TIER_SPELL.off) setActive(item.find(p), false);
}

export interface TierCard {
  name: string;
  status: TierStatus | undefined;
  tier: RaidTier;
  /** the tier's battle restriction spelled out for the player (restriction-labels.ts; null: the tier has none) */
  restriction: RestrictionLines | null;
  costIcon: string;
  /** the rewards panel: the tier's guaranteed rewards, its chest's picture ("<bundle>/<asset>") and title */
  rewards: readonly Reward[];
  chestImage: string;
  chestTitle: string;
  /** the units and spells panels: what the tier lets in, owned or not, in the game's order */
  units: readonly TierUnit[];
  spells: readonly TierSpell[];
}

const nameNode = (item: UiNode): UiNode => item.find(TIER.name);

export function applyTierBindings(view: UiTree, cards: readonly TierCard[], opensIn: string | null, loc: Loc, icons: ReadonlyMap<string, ImageRef>, look: RosterLook, panel: TierPanel = "Info"): void {
  const root = view.root;
  setActive(root.find(TIERS.opensIn), opensIn !== null);
  if (opensIn !== null) setText(root.find(TIERS.opensInTime), opensIn);
  const proto = listItemIn(view, TIERS.list);
  const unitProto = view.prefabs[proto.find(TIER_UNITS).components.find((k) => k.prefabRefs?._listItem)?.prefabRefs?._listItem ?? ""];
  const spellProto = view.prefabs[proto.find(TIER_SPELLS).components.find((k) => k.prefabRefs?._listItem)?.prefabRefs?._listItem ?? ""];
  root.find(TIERS.content).children = cards.map((c) => {
    const item = proto.clone();
    setActive(item, true);
    setText(nameNode(item), c.name);
    // the units and spells panels: one list item per unit / spell the tier lets in
    if (unitProto)
      item.find(`${TIER_UNITS}/Viewport/Content`).children = c.units.map((u) => {
        const it = unitProto.clone();
        setActive(it, true);
        bindTierUnit(it, u, look, icons, loc);
        return it;
      });
    if (spellProto)
      item.find(`${TIER_SPELLS}/Viewport/Content`).children = c.spells.map((sp) => {
        const it = spellProto.clone();
        setActive(it, true);
        bindTierSpell(it, sp, icons, loc);
        return it;
      });
    // the rewards panel: a preview item per guaranteed reward (the rest hidden), the chest with its picture and title
    const previews = item.find(TIER.rewardsContent).children.filter((c) => c.name.startsWith("InventoryItemListItem"));
    previews.forEach((it, i) => {
      const r = c.rewards[i];
      setActive(it, !!r);
      if (r) bindReward(it, r, icons);
    });
    if (c.chestImage) showTexture(item.find(TIER.chestIcon), icons.get(c.chestImage));
    setText(item.find(TIER.chestTitle), plainText(c.chestTitle));
    // the restriction's lines as every restriction panel spells them (their own colours), the header only with one;
    // the tier's recommendations and its description (attempts, units refresh, escape chance) in their own rich text
    setActive(item.find(TIER.header), c.restriction !== null);
    applyRestrictionLines(item.find(DA), c.restriction ?? {});
    setText(item.find(TIER.recommended), loc.t(c.tier.recommendedDescription));
    setText(item.find(TIER.description), loc.t(c.tier.shortDescription));
    const locked = !!c.status?.isLocked;
    setActive(item.find(TIER.buttons), !locked);
    setActive(item.find(TIER.lock), locked);
    setActive(item.find(TIER.lockedText), locked);
    if (locked) setText(item.find(TIER.lockedText), plainText(c.status!.lockedDescription));
    setText(item.find(TIER.cost), abbreviated(c.tier.startCostCount, "thousands")); // the cost button abbreviates from thousands ("30 K")
    showTexture(item.find(TIER.costImage), icons.get(c.costIcon));
    return item;
  });
  showTierPanel(view, panel);
}

/** The gutter's toggle shows its panel on every card (its own toggle marked on). */
export function showTierPanel(view: UiTree, panel: TierPanel): void {
  const root = view.root;
  for (const p of TIER_PANELS) setActive(root.find(`${TIERS.toggles}/${p}/Toggle On`), p === panel);
  for (const item of root.find(TIERS.content).children) for (const p of TIER_PANELS) setActive(item.find(`${TC}/${p}`), p === panel);
}

export function tierTexts(view: UiTree): { names: string[]; costs: string[]; locked: boolean[]; lines: string[][]; panel: TierPanel | undefined; rewards: number[]; chests: string[]; units: { count: number; ineligible: number; locked: number; stars: string[] }[]; spells: { count: number; ineligible: number }[] } {
  const items = view.root.find(TIERS.content).children;
  return {
    units: items.map((i) => {
      const list = i.find(`${TIER_UNITS}/Viewport/Content`).children;
      return { count: list.length, ineligible: list.filter((u) => u.find(TIER_UNIT.ineligible).active).length, locked: list.filter((u) => u.find(TIER_UNIT.locked).active).length, stars: list.map((u) => (u.find(TIER_UNIT.stars).active ? textOf(u.find(TIER_UNIT.starCount)) : "")) };
    }),
    spells: items.map((i) => {
      const list = i.find(`${TIER_SPELLS}/Viewport/Content`).children;
      return { count: list.length, ineligible: list.filter((u) => u.find(TIER_SPELL.ineligible).active).length };
    }),
    panel: TIER_PANELS.find((p) => view.root.find(`${TIERS.toggles}/${p}/Toggle On`).active),
    rewards: items.map((i) => i.find(TIER.rewardsContent).children.filter((c) => c.name.startsWith("InventoryItemListItem") && c.active).length),
    chests: items.map((i) => textOf(i.find(TIER.chestTitle))),
    names: items.map((i) => textOf(nameNode(i))),
    costs: items.map((i) => textOf(i.find(TIER.cost))),
    locked: items.map((i) => i.find(TIER.lock).active),
    lines: items.map((i) => Object.values(RESTRICTION_LINE).filter((n) => i.find(`${DA}/${n}`).active).map((n) => plainText(textOf(i.find(`${DA}/${n}`))))),
  };
}

// ---- raid chest (pending reward) ---------------------------------------------------------------------------------

export const CHEST = {
  claim: "Overlay Canvas/Claim Button",
  /** the reward's title (the view's title label) */
  title: "Overlay Canvas/Victory Area/Victory Label",
  board: "Overlay Canvas/Leaderboard",
  complete: "Overlay Canvas/Left Text/Raid Complete",
  difficulty: "Overlay Canvas/Left Text/Difficulty Tier Label",
  toOpen: "Overlay Canvas/Left Text/To Open Label",
} as const;
/** the chest's pedestal in the view's world */
export const PEDESTAL = "World/Model Offset/Showcase Prefab Marker/Root Offset/character_platform_no_emblem";

/** the chest stands on its pedestal for a standard raid's rewards (the club expedition's count as one), not a non-sequential raid's */
export const pedestalShown = (raidType: RaidType): boolean => raidType === RaidType.STANDARD;

/**
 * The reward view's texts for chest `opening` (1 for the first) of `total`: a raid's reward names the raid and its
 * difficulty tier (a standard raid's) and titles the chest with its own title; another source's (the club expedition's)
 * shows neither, its title taking the tier (tier index + 1) as its value. "n / total" shows while more than one waits.
 */
export function applyChestBindings(
  view: UiTree,
  d: { reward: Pick<PendingRaidReward, "raidTitleKey" | "titleKey" | "tierIndex" | "source">; raidType: RaidType; total: number; opening: number },
  loc: Pick<Loc, "t">,
): void {
  const root = view.root;
  const raid = d.reward.source === RewardSource.RAID;
  const tier = d.reward.tierIndex + 1;
  setText(root.find(CHEST.complete), loc.t(d.reward.raidTitleKey));
  setActive(root.find(CHEST.complete), raid);
  setActive(root.find(CHEST.difficulty), raid && d.raidType === RaidType.STANDARD);
  setText(root.find(CHEST.difficulty), loc.t("RAID_REWARD_TIER_LEVEL", tier));
  setText(root.find(CHEST.title), raid ? loc.t(d.reward.titleKey) : loc.t(d.reward.titleKey, tier));
  setActive(root.find(CHEST.toOpen), d.total > 1);
  setText(root.find(CHEST.toOpen), `${d.opening} / ${d.total}`);
  setActive(root.find(CHEST.board), false);
}

export const chestTexts = (view: UiTree): { title: string; complete: string | null; difficulty: string | null; toOpen: string | null } => {
  const shown = (p: string) => (view.root.find(p).active ? textOf(view.root.find(p)) : null);
  return { title: textOf(view.root.find(CHEST.title)), complete: shown(CHEST.complete), difficulty: shown(CHEST.difficulty), toOpen: shown(CHEST.toOpen) };
};

// ---- battle progress -----------------------------------------------------------------------------------------------

const PD = "Overlay Canvas/Content/ProgressDetails";
export const PROGRESS = {
  boss: "Overlay Canvas/Content/BossPanel",
  bossImage: "Overlay Canvas/Content/BossPanel/Image",
  bossName: "Overlay Canvas/Content/BossPanel/BossTitlePanel/Name",
  list: `${PD}/UnitOrSpellScrollViewCanvas/Scroll View`,
  content: `${PD}/UnitOrSpellScrollViewCanvas/Scroll View/Viewport/Content`,
  bar: `${PD}/RaidProgressHealthBarWidget`,
  fill: `${PD}/RaidProgressHealthBarWidget/Health Fill Mask/Health Fill`,
  delta: `${PD}/RaidProgressHealthBarWidget/Health Fill Mask/Health Delta`,
  total: `${PD}/TotalDamage`,
  xp: `${PD}/XP Earnt`,
  xpIcon: `${PD}/Raid XP Icon`,
  confirm: `${PD}/ConfirmButton`,
} as const;

export interface ProgressData {
  bossName: string;
  /** the raid's health before the battle and after it */
  before: number;
  after: number;
  /** the damage dealt (the health taken, in the raid's own health units) */
  damage: bigint;
  xp: bigint;
  xpIcon: string;
}

export function applyProgressBindings(view: UiTree, d: ProgressData, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(PROGRESS.bossName), d.bossName);
  setActive(root.find(PROGRESS.bossImage), false);
  // the per-unit damage list needs the battle's damage report (not kept by this client's battle): empty
  root.find(PROGRESS.content).children = [];
  const fill = root.find(PROGRESS.fill).component("Image");
  if (fill) fill.fillAmount = Math.max(0, Math.min(1, d.after));
  const delta = root.find(PROGRESS.delta).component("Image");
  if (delta) delta.fillAmount = Math.max(0, Math.min(1, d.before));
  setText(root.find(PROGRESS.total), abbreviated(d.damage));
  setText(root.find(PROGRESS.xp), abbreviated(d.xp));
  showTexture(root.find(PROGRESS.xpIcon), icons.get(d.xpIcon));
}

export const progressTexts = (view: UiTree): { total: string; xp: string; after: number } => ({
  total: textOf(view.root.find(PROGRESS.total)),
  xp: textOf(view.root.find(PROGRESS.xp)),
  after: view.root.find(PROGRESS.fill).component("Image")?.fillAmount ?? 0,
});

/** a raid's header items (hud-config.ts "raids", the first shown rightmost): its own currency, then its tiers' start costs */
export function hudItemsOf(def: RaidDefinition | undefined, gd: Gamedata): number[] {
  if (!def) return [];
  const known = gd.byId("inventoryItem");
  return [...new Set([def.hudCurrencyId, ...def.tiers.map((t) => t.startCostId)].map(Number))].filter((id) => id && known.has(id));
}
