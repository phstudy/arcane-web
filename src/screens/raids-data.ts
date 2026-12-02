// What the raid screens show and do, worked out from the server's raid definitions and statuses: the club adventures
// cards (raidCards), the raid summary (summaryState), the tier select's START RAID (tierTap), the forfeit question, the
// home tile (homeRaidItem), the details tab's sections (detailsSections), and a raid battle as the squad select's
// target (raidTarget: the survivors' kept health, the fallen and the spells used left out, the battle ended through
// raid_battle_end, a forfeited one through raid_battle_quit and the standard defeat view). Times are epoch seconds passed in; nothing here reads a clock.
import { create } from "@bufbuild/protobuf";
import {
  ClubRole,
  RaidBattleEndRequestSchema,
  RaidBattleEndResponseSchema,
  RaidBattleQuitRequestSchema,
  RaidBattleQuitResponseSchema,
  RaidBattleStartRequestSchema,
  RaidBattleStartResponseSchema,
  RaidTierStates,
  RaidType,
  type RaidBattleEndResponse,
  type RaidDefinition,
  type RaidStatus,
  type RaidTier,
  type TierStatus,
  type Unit,
} from "../gen/serverproto_pb";
import { BattleLib_UpdateResult_BattleEnded_Reason_ac53 as EndReason } from "../gen/serverproto_pb";
import type { BattleMode, BattleOutcome, BattleResultView } from "./nav";
import type { Session } from "../app";
import type { SquadTarget, UnitStates } from "./squad-target";
import { BATTLE_DEFAULTS, BOSS_RULES } from "./battle-rules";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { DetailsSection } from "./raids-bindings";
import { ENEMY } from "../three/raid-showcase-world";

/** the squad save slot's game mode of raids */
export const GM_RAID = 13;

/** a raid card's state on the club adventures screen */
export type CardState = "preview" | "cantJoin" | "unstarted" | "inProgress";

/** a tier's name: its own title, else "TIER n" */
export type TierName = { key: string } | { key: "RAID_TIER_N"; n: number };

export interface RaidCard {
  raidId: bigint;
  nameKey: string;
  /** the subtitle: the raid's tagline, or ON COOLDOWN */
  taglineKey: string;
  /** the subtitle as text (instead of `taglineKey`), e.g. the club dungeon's attempts */
  tagline?: string;
  state: CardState;
  /** the prompt under the card (EARN RARE GEAR / JOIN A CLUB), none when null */
  bottomKey: string | null;
  /** the tier fought now (in progress) */
  tier: TierName | null;
  /** the time the card counts down to (opens / ends / cooldown ends), none when null */
  until: number | null;
  /** the club's remaining raid health (in progress), else null */
  health: number | null;
  segments: number;
  image: string;
}

const statusOf = (statuses: readonly RaidStatus[], id: bigint) => statuses.find((s) => s.raidId === id);

export function tierName(tier: RaidTier | undefined, index: number): TierName {
  return tier?.titleOverride ? { key: tier.titleOverride } : { key: "RAID_TIER_N", n: index + 1 };
}

/**
 * The cards of the club adventures screen, one per raid in the order given: a raid that has not begun is a preview
 * (unless permanent); without a status (the player is not in a club) it asks to join a club; a finished raid is on
 * cooldown until its end time; one in progress shows its tier, health and end.
 */
export function raidCards(defs: readonly RaidDefinition[], statuses: readonly RaidStatus[], now: number): RaidCard[] {
  return defs.map((d) => {
    const s = statusOf(statuses, d.id);
    const base = { raidId: d.id, nameKey: d.nameKey, taglineKey: d.taglineKey, bottomKey: null, tier: null, until: null, health: null, segments: s?.currentTierStages ?? 0, image: d.imagesParallax[0] ?? d.imageAssetPath };
    if (Number(d.startTimestamp) >= now && !d.permanent) return { ...base, state: "preview", bottomKey: "RAID_EARN_GEAR", until: Number(d.startTimestamp) };
    if (!s) return { ...base, state: "unstarted", bottomKey: "RAID_JOIN_CLUB" };
    if (s.currentState === RaidTierStates.UNSTARTED) return { ...base, state: "unstarted" };
    if (s.currentState !== RaidTierStates.IN_PROGRESS) return { ...base, state: "cantJoin", taglineKey: "RAID_ON_COOLDOWN", until: Number(s.endTime) };
    return {
      ...base,
      state: "inProgress",
      tier: tierName(d.tiers[s.currentlyActiveTierIndex], s.currentlyActiveTierIndex),
      until: s.endTime ? Number(s.endTime) : null,
      health: s.currentHealth,
    };
  });
}

/** "HEALTH REMAINING {0.00}%": the health in percent, below 100 at most 99.99 and above 0 at least 0.01, two decimals */
export function healthPercentText(health: number): string {
  let p = health * 100;
  if (p < 100) p = Math.min(p, 99.99);
  if (p > 0) p = Math.max(p, 0.01);
  return p.toFixed(2);
}

/** the summary's layout: not started (choose a difficulty), in progress (battle), finished (cooldown) */
export type SummaryMode = "unstarted" | "inProgress" | "finished";

export const summaryMode = (s: RaidStatus | undefined): SummaryMode =>
  !s || s.currentState === RaidTierStates.UNSTARTED ? "unstarted" : s.currentState === RaidTierStates.IN_PROGRESS ? "inProgress" : "finished";

/** leaders and co-leaders start, forfeit and see the START RAID text (others see PREVIEW) */
export const isOfficer = (role: ClubRole): boolean => role === ClubRole.LEADER_ROLE || role === ClubRole.CO_LEADER_ROLE;

export interface SummaryState {
  mode: SummaryMode;
  officer: boolean;
  /** the countdown at the top: its prefix key and the time it counts to (none when null) */
  countdown: { key: string; at: number } | null;
  tier: TierName | null;
  /** "12.34" for HEALTH REMAINING (in progress) */
  progress: string | null;
  /** ATTEMPTS COMPLETED done / max (none when the tier has no daily limit or is locked) */
  attempts: { done: number; max: number } | null;
  /** when the attempts refresh (none when null) */
  refreshAt: number | null;
  /** why BATTLE cannot be used (an alert on tap); null: it can */
  lockedReason: { key: string } | { text: string } | null;
  forfeit: boolean;
  store: boolean;
  /** the sequential raid's progress layout (non-sequential raids show their enemies instead) */
  sequential: boolean;
}

/** The raid summary for its status (and, in progress, the active tier's status). */
export function summaryState(def: RaidDefinition, s: RaidStatus | undefined, tierStatus: TierStatus | undefined, role: ClubRole, now: number): SummaryState {
  const mode = summaryMode(s);
  const officer = isOfficer(role);
  const store = def.storeTabDeepLink !== 0n;
  const sequential = def.raidType === RaidType.STANDARD;
  const none = { tier: null, progress: null, attempts: null, refreshAt: null, lockedReason: null, forfeit: false };
  if (mode === "unstarted") {
    const start = Number(def.startTimestamp);
    return { ...none, mode, officer, store, sequential, countdown: start && start >= now ? { key: "EVENT_GROUP_STARTS_IN", at: start } : null };
  }
  if (mode === "finished") return { ...none, mode, officer, store, sequential, countdown: { key: "RAID_COOLDOWN_ENDS_IN", at: Number(s!.endTime) } };
  const st = s!;
  const tierIndex = st.currentlyActiveTierIndex;
  const tier = def.tiers[tierIndex];
  let attempts: SummaryState["attempts"] = null;
  let refreshAt: number | null = null;
  let lockedReason: SummaryState["lockedReason"] = null;
  if (tierStatus?.isLocked) lockedReason = { text: tierStatus.lockedDescription };
  else if (st.maxAttempts !== 0n) {
    attempts = { done: Number(st.maxAttempts - st.remainingAttempts), max: Number(st.maxAttempts) };
    if (st.remainingAttempts < 1n) lockedReason = { key: "RAID_NO_ATTEMPTS" };
    if (st.nextAttemptsRefreshTime !== 0n) refreshAt = Number(st.nextAttemptsRefreshTime);
  }
  return {
    mode,
    officer,
    store,
    sequential,
    countdown: st.endTime > 0n ? { key: "RAID_ENDS_IN", at: Number(st.endTime) } : null,
    tier: tierName(tier, tierIndex),
    progress: healthPercentText(st.currentHealth),
    attempts,
    refreshAt,
    lockedReason,
    forfeit: officer && !!tier?.forfeitRaidAllowed,
  };
}

/** The forfeit question: with the refund named when there is one. */
export function forfeitQuestion(tier: RaidTier | undefined, itemName: string): { key: string; args: (string | number)[] } {
  const refund = tier?.forfeitRaidRefundAmount ?? 0;
  return refund ? { key: "RAID_FORFEIT_CONFIRMATION_PROMPT_WITH_AMOUNT", args: [refund, itemName] } : { key: "RAID_FORFEIT_CONFIRMATION_PROMPT", args: [] };
}

export type TierTap = { kind: "alert"; key: string; wait?: number } | { kind: "locked" } | { kind: "confirm" };

/**
 * A tier's START RAID: before the raid begins it says when it opens; a member who is not an officer is told only
 * leaders and co-leaders may start; a locked tier does nothing more (its locked text shows); else the ticket spend is
 * asked first.
 */
export function tierTap(def: RaidDefinition, status: TierStatus | undefined, role: ClubRole, now: number): TierTap {
  const start = Number(def.startTimestamp);
  if (start > now) return { kind: "alert", key: "EVENT_GROUP_STARTS_IN", wait: start - now };
  if (!isOfficer(role)) return { kind: "alert", key: "RPC_ERROR_CLUB_NO_LONGER_RANKING_OFFICER" };
  if (status?.isLocked) return { kind: "locked" };
  return { kind: "confirm" };
}

/** The home tile's raid: the first raid's name, and the time it counts to (its opening, or its end in progress). */
export function homeRaidItem(defs: readonly RaidDefinition[], statuses: readonly RaidStatus[], now: number): { nameKey: string; until: number | null } | null {
  const d = defs[0];
  if (!d) return null;
  const s = statuses[0];
  const start = Number(d.startTimestamp);
  if (start > now) return { nameKey: d.nameKey, until: start };
  if (s?.currentState === RaidTierStates.IN_PROGRESS && s.endTime !== 0n) return { nameKey: d.nameKey, until: Number(s.endTime) };
  return { nameKey: d.nameKey, until: null };
}

/** the characters' kept health in the raid (by unit definition id): the fallen cannot join */
export function heroStates(s: RaidStatus): UnitStates {
  return new Map(s.unitStatus.filter((u) => !u.isEnemy).map((u) => [u.definitionId, { alive: u.isAlive, health: u.healthPercent }]));
}

/**
 * The end of a raid battle: the server takes the result, every unit's health and the damage from the battle server.
 * A forfeited battle is quit instead (raid_battle_quit: its squad counts as fallen) and shows the standard defeat view,
 * whose CONTINUE goes back to the raid, not the raid's progress view (as the game ends a battle the player quit).
 */
export function raidMode(
  def: RaidDefinition,
  status: RaidStatus,
  battleIndex: number,
  result?: (session: Session, end: BattleOutcome<RaidBattleEndResponse>) => Promise<BattleResultView>,
): BattleMode<RaidBattleEndResponse> {
  return {
    end: async (_session, won, _stars, report, send) =>
      report?.quit
        ? create(RaidBattleEndResponseSchema, {
            raidStatus: (await send.call("raid_battle_quit", create(RaidBattleQuitRequestSchema, { attemptId: status.attemptId }), RaidBattleQuitResponseSchema)).raidStatus,
          })
        : send.call(
            "raid_battle_end",
            create(RaidBattleEndRequestSchema, { win: won, attemptId: status.attemptId, raidId: def.id, tierIndex: status.currentlyActiveTierIndex, battleIndex }),
            RaidBattleEndResponseSchema,
          ),
    change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    rules: { ...BOSS_RULES, defaults: BATTLE_DEFAULTS.raid },
    raid: { raidId: def.id, battleIndex, others: status.nonseqRaidEnemies.map((u) => ({ battleIndex: u.battleIndex, health: u.healthPercent })) },
    ...(result ? { result: async (session: Session, end: BattleOutcome<RaidBattleEndResponse>) => (end.reason === EndReason.FORFEIT ? null : result(session, end)) } : {}),
  };
}

/**
 * A raid battle as the squad select's target: the active tier's restriction, the raid squad slot, the survivors'
 * kept health (the fallen cannot join), the spells used this raid left out; leaving the battle goes back past the
 * squad select to the raid.
 */
export function raidTarget(
  def: RaidDefinition,
  status: RaidStatus,
  battleIndex: number,
  result?: (session: Session, end: BattleOutcome<RaidBattleEndResponse>) => Promise<BattleResultView>,
): SquadTarget {
  const tier = def.tiers[status.currentlyActiveTierIndex];
  const save = { gameMode: GM_RAID, slot: 0n };
  return {
    restriction: Number(tier?.battleRestriction ?? 0n),
    entryCost: null,
    save,
    unitStates: heroStates(status),
    usedSpells: new Set(status.usedSpellIds),
    request: (squad) =>
      create(RaidBattleStartRequestSchema, {
        raid: { raidId: def.id, tierIndex: status.currentlyActiveTierIndex },
        units: squad.units,
        spells: squad.spells,
        leaderUnit: squad.leader,
        squadSave: save,
        attemptId: status.attemptId,
        battleIndex,
      }),
    send: (_session, req, send) => send.remoteBattleStart(req, "raid_battle_start", RaidBattleStartResponseSchema),
    back: 2,
    mode: raidMode(def, status, battleIndex, result),
  };
}

/**
 * The details tab's sections: one per description element of the tier, its title, its texts, then a highlight per
 * item (the item's name, description and icon) and per custom object (its own), all localized.
 */
export function detailsSections(tier: RaidTier | undefined, gd: Pick<Gamedata, "byId">, loc: Pick<Loc, "t">): DetailsSection[] {
  const items = gd.byId("inventoryItem");
  return (tier?.description ?? []).map((e) => ({
    title: loc.t(e.titleKey),
    texts: e.textKeys.map((k) => loc.t(k)),
    highlights: [
      ...e.items.flatMap((id) => {
        const it = items.get(Number(id));
        return it ? [{ title: loc.t(String(it.nameKey ?? "")), text: loc.t(String(it.descriptionKey ?? "")), icon: String(it.icon ?? "") }] : [];
      }),
      ...e.customObjects.map((o) => ({ title: loc.t(o.titleKey), text: loc.t(o.descriptionKey), icon: o.icon })),
    ],
  }));
}

/**
 * A raid tier's units tab order: the eligible units with the fallen ones (no health left in this raid) last, else the
 * stronger (power rating) first, then by name key; the ineligible ones after them as the inventory holds them.
 */
export function raidUnitOrder(units: readonly Unit[], eligible: (u: Unit) => boolean, fallen: (u: Unit) => boolean, gd: Gamedata): { allowed: Unit[]; others: Unit[] } {
  const name = (u: Unit) => String(gd.byId("unit").get(Number(u.definitionId))?.nameKey ?? "");
  const allowed = units.filter(eligible).sort((a, b) => {
    const fa = fallen(a);
    const fb = fallen(b);
    if (fa !== fb) return fa ? 1 : -1;
    if (a.powerRating !== b.powerRating) return b.powerRating > a.powerRating ? 1 : -1;
    return name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0;
  });
  return { allowed, others: units.filter((u) => !allowed.includes(u)) };
}

/**
 * The showcase scene behind a raid's summary (its environment's "<bundle>/<scene>" name): the definition's showcase
 * environment for the raid's stage, the stage clamped to the list. A non-sequential raid's stage is 1 once its tier is
 * finished, else 0; a sequential raid's is its last stage once finished, else the encounter it is at. No raid status or
 * no environment for the stage: none.
 */
export function showcaseEnvironment(def: RaidDefinition, s: RaidStatus | undefined): string | null {
  if (!s) return null;
  const finished = s.currentState === RaidTierStates.FINISHED;
  const stage = def.raidType === RaidType.NON_SEQUENTIAL ? (finished ? 1 : 0) : finished ? s.currentTierStages - 1 : Number(s.currentEncounterIndex);
  const list = def.showcaseEnvironments;
  const at = Math.min(Math.max(stage, 0), list.length - 1);
  return at >= 0 ? list[at] || null : null;
}

/** The phase a showcase scene shows (its phase groups): the encounter the raid is at once it started, else 0; null without a raid status. */
export function showcasePhase(s: RaidStatus | undefined): number | null {
  if (!s) return null;
  return s.currentState !== RaidTierStates.UNSTARTED ? Number(s.currentEncounterIndex) : 0;
}

/** a non-sequential raid's enemy card's frame colour (the view's colour fields of that name) */
export type EnemyFrame = "select" | "deselect" | "clubTarget" | "defeated";

/** One enemy card of a non-sequential raid's summary. */
export interface EnemyCard {
  definitionId: bigint;
  battleIndex: number;
  /** its health left, 0..1 (the card's health bar) */
  health: number;
  /** the status says it lives (a dead one only says DEFEATED when tapped) */
  alive: boolean;
  selected: boolean;
  frame: EnemyFrame;
  /** the club target flag shows */
  flag: boolean;
}

/** The enemy cards and the battle the summary's BATTLE fights (-1: none). */
export interface EnemyList {
  cards: EnemyCard[];
  battleIndex: number;
}

/** the card frame colour for an enemy: dead → defeated; selected → select; the club's target → club target; else deselect */
export const enemyFrame = (alive: boolean, selected: boolean, clubTarget: boolean): EnemyFrame => (!alive ? "defeated" : selected ? "select" : clubTarget ? "clubTarget" : "deselect");

/**
 * A non-sequential raid's enemy cards as the summary first shows them (unstarted and in progress alike): the status's
 * enemies in battle index order, those without a card (`known`) left out. In progress the battle starts at the club
 * leader's target, and the player's own battle is selected; the club leader's own selection is the club's target, a
 * member sees the leader's target flagged. A card's health and whether it lives are its enemy's.
 */
export function enemyList(s: RaidStatus, leader: boolean, known: (definitionId: bigint) => boolean): EnemyList {
  const inProgress = s.currentState === RaidTierStates.IN_PROGRESS;
  let battleIndex = inProgress ? s.clubLeaderBattleIndex : -1;
  const cards = [...s.nonseqRaidEnemies]
    .sort((a, b) => a.battleIndex - b.battleIndex)
    .filter((e) => known(e.definitionId))
    .map((e): EnemyCard => {
      const alive = e.isAlive;
      const selected = inProgress && e.battleIndex === s.playerBattleIndex;
      const clubTarget = leader ? selected : e.battleIndex === s.clubLeaderBattleIndex;
      if (selected) battleIndex = e.battleIndex;
      return { definitionId: e.definitionId, battleIndex: e.battleIndex, health: e.healthPercent, alive, selected, frame: enemyFrame(alive, selected, clubTarget), flag: clubTarget && alive && inProgress };
    });
  return { cards, battleIndex };
}

/**
 * A tap on enemy card `at`: a dead one says DEFEATED (`status`), the selected one does nothing; another living one
 * becomes the selection (its frame the select colour in progress, else the deselect one) and the one selected before
 * goes back to the deselect colour. In progress the club target flag follows: on the new selection for the club
 * leader (or when it is the leader's target), off the old one unless it is the leader's target and the player is not
 * the leader.
 */
export function selectEnemy(list: EnemyList, at: number, s: RaidStatus, leader: boolean): { list: EnemyList; status: boolean } {
  const card = list.cards[at];
  if (!card) return { list, status: false };
  if (!card.alive) return { list, status: true };
  if (card.battleIndex === list.battleIndex) return { list, status: false };
  const inProgress = s.currentState === RaidTierStates.IN_PROGRESS;
  const target = s.clubLeaderBattleIndex;
  const cards = list.cards.map((c): EnemyCard => {
    if (c === card) return { ...c, selected: true, frame: inProgress ? "select" : "deselect", flag: (leader || c.battleIndex === target) && inProgress };
    if (c.selected) return { ...c, selected: false, frame: "deselect", flag: !leader && list.battleIndex === target && inProgress };
    return c;
  });
  return { list: { cards, battleIndex: card.battleIndex }, status: false };
}

/** how an enemy's card stages it in the showcase scene: its state flags (ENEMY) and whether it waits its turn */
export interface EnemyStage {
  definitionId: bigint;
  flags: number;
  queued: boolean;
}

/**
 * A card's enemy staged as its card shows it (`initializing`: the summary laying its cards out, where a card not
 * selected plays its idle at once): a living one selected or not; a defeated one in its defeated pose when its defeat
 * was seen before (`defeatSeen`), else its death played, queued after the other first defeats.
 */
export function enemyStage(card: EnemyCard, initializing: boolean, defeatSeen: boolean): EnemyStage {
  if (card.alive) return { definitionId: card.definitionId, flags: ENEMY.alive | (card.selected ? ENEMY.select : ENEMY.deselect) | (initializing ? ENEMY.idle : 0), queued: false };
  return defeatSeen ? { definitionId: card.definitionId, flags: ENEMY.dead, queued: false } : { definitionId: card.definitionId, flags: ENEMY.firstDeath, queued: true };
}

/** the summary laying its cards out: each card's enemy staged, a selected one initializing as not (it plays its selection) */
export function initialEnemyStages(list: EnemyList, defeatSeen: (definitionId: bigint) => boolean): EnemyStage[] {
  return list.cards.map((c) => enemyStage(c, !c.selected, defeatSeen(c.definitionId)));
}

/** a selection's change: the cards whose selection changed, staged again (never initializing) */
export function selectionStages(before: EnemyList, after: EnemyList): EnemyStage[] {
  return after.cards.flatMap((c, i) => (c.alive && c.selected !== before.cards[i]?.selected ? [enemyStage(c, false, true)] : []));
}

/** each raid boss's aura icon (gamedata raidConstants' raid info: a boss and its icon), by the boss's definition id */
export function bossAuraIcons(raidConstants: Record<string, unknown> | undefined): Map<bigint, string> {
  const rows = (raidConstants?.raidInfo ?? []) as { boss?: number | string; iconPath?: string }[];
  return new Map(rows.flatMap((r) => (r.boss !== undefined && r.iconPath ? [[BigInt(r.boss), r.iconPath] as const] : [])));
}
