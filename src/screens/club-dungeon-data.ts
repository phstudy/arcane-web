// The club dungeon's rules (the original's dungeon view, node widgets and controller), apart from drawing: the
// dungeon's state and its timer (running until it expires, collecting rewards until it ends, ended), the attempts
// block, each node's widget (its number, completed, current, how many club members stand on it, the sprite by its
// type), what a tap on BATTLE says when the node cannot be played, the squad select's target (game mode 7, the club
// dungeon start through the remote battle route) and how its battle ends; its card on the club adventures screen and
// its button in the club hub. Every map has four nodes; a node's global index is map × 4 + node.
import { create } from "@bufbuild/protobuf";
import {
  type HomeClubDungeonStatusResponse,
  ClubDungeonBattleEndRequestSchema,
  ClubDungeonBattleEndResponseSchema,
  ClubDungeonBattleStartRequestSchema,
  ClubDungeonBattleStartResponseSchema,
  type ClubDungeon,
  type ClubDungeonBattleEndResponse,
  type ClubDungeonNode,
  type ClubDungeonStatus,
} from "../gen/serverproto_pb";
import type { BattleMode } from "./nav";
import type { SquadTarget } from "./squad-target";
import type { RaidCard } from "./raids-data";
import { BATTLE_DEFAULTS, PVE_RULES } from "./battle-rules";

export const NODES_PER_MAP = 4;
/** the squad slot game mode of the club dungeon */
export const GM_CLUB_DUNGEON = 7;

export type DungeonState = "notStarted" | "active" | "expired" | "ended";

/** the dungeon's state at `now` (seconds): running until it expires, then collecting rewards until it ends */
export function dungeonState(d: Pick<ClubDungeon, "expireTimestamp" | "endTimestamp">, now: number): DungeonState {
  if (now >= Number(d.endTimestamp)) return "ended";
  if (now >= Number(d.expireTimestamp)) return "expired";
  return "active";
}

/** the state line: its label key and the time its timer counts to (null: no timer) */
export function stateLine(d: Pick<ClubDungeon, "expireTimestamp" | "endTimestamp">, state: DungeonState): { key: string; until: number | null; attempts: boolean } {
  if (state === "active") return { key: "CLUB_DUNGEON_EXPIRES_IN_LABEL", until: Number(d.expireTimestamp), attempts: true };
  if (state === "expired") return { key: "CLUB_DUNGEON_ENDS_IN_LABEL", until: Number(d.endTimestamp), attempts: false };
  return { key: "CLUB_DUNGEON_ENDED_LABEL", until: null, attempts: false };
}

/** what the attempts panel shows (counts as "x{n}"; a part is shown or hidden) */
export interface AttemptsPanel {
  /** the plain attempts and their count (the attempts beyond the VIP ones) */
  attempts: number | null;
  /** the VIP attempts part: shown, and its count when the player is VIP (else its lock upsells VIP) */
  vip: { shown: boolean; count: number | null };
  /** the lock icons on the VIP part (VIP not held, or VIP not unlocked yet) */
  vipLocks: boolean;
  /** GET BONUS ATTEMPT (the attempts used up, the bonus not claimed today) */
  bonus: boolean;
  /** the VIP button (VIP unlocked, the bonus button not shown) */
  vipButton: boolean;
  /** the "attempts left" part, else the "no attempts" part */
  any: boolean;
  resetAt: number;
}

export interface AttemptsInputs {
  /** the VIP feature unlocked */
  vipFeature: boolean;
  vip: boolean;
  /** the VIP perk's extra attempts a day (gamedata vipPerks.cavernCrawlBonusAttempts) */
  vipBonus: number;
  /** the bonus attempt feature unlocked (CLUB_DUNGEON_BONUS_ATTEMPTS) */
  bonusFeature: boolean;
}

/**
 * The attempts panel: the attempts left split into the VIP perk's share (left for last; none once the bonus attempt
 * is claimed) and the plain ones; the bonus button once none are left and the bonus is not claimed.
 */
export function attemptsPanel(s: Pick<ClubDungeonStatus, "limitedAttemptsRemaining" | "claimedBonusAttempt" | "limitedAttemptResetTime">, i: AttemptsInputs): AttemptsPanel {
  const left = Number(s.limitedAttemptsRemaining);
  const vipShare = i.vipFeature && i.vip && !s.claimedBonusAttempt ? i.vipBonus : 0;
  const plain = Math.max(0, left - vipShare);
  const vipLeft = left - plain;
  const vipShown = left !== 0 && i.vipFeature && (vipLeft !== 0 || !i.vip);
  const bonus = left === 0 && !s.claimedBonusAttempt && i.bonusFeature;
  return {
    attempts: plain !== 0 ? plain : null,
    vip: { shown: vipShown, count: vipShown && i.vip ? vipLeft : null },
    vipLocks: i.vipFeature ? !i.vip : true,
    bonus,
    vipButton: i.vipFeature && !bonus,
    any: left !== 0 || bonus,
    resetAt: Number(s.limitedAttemptResetTime),
  };
}

/** the "x{n}" a count shows */
export const attemptCount = (t: (key: string) => string, n: number): string => t("HARD_ATTEMPT_COUNT").replace("{0}", String(n));

/** the card's id on the club adventures screen (not a raid's) */
export const DUNGEON_CARD = -2n;

/**
 * The club dungeon's card on the club adventures screen: its name, today's attempts as "done/max" (nothing without a
 * maximum), counting down to the dungeon's end, open (in progress), its banner (gamedata raidConstants
 * .clubDungeonPreviewImagePath), an empty line under it.
 */
export function dungeonCard(home: Pick<HomeClubDungeonStatusResponse, "endTimestamp" | "completedAttemptsToday" | "maxAttemptsToday"> | undefined, image: string): RaidCard {
  const max = Number(home?.maxAttemptsToday ?? 0n);
  return {
    raidId: DUNGEON_CARD,
    nameKey: "CLUB_DUNGEON_NAME",
    taglineKey: "",
    tagline: max ? `${Number(home?.completedAttemptsToday ?? 0n)}/${max}` : "",
    state: "inProgress",
    bottomKey: "",
    tier: null,
    until: home && home.endTimestamp ? Number(home.endTimestamp) : null,
    health: null,
    segments: 0,
    image,
  };
}

/**
 * The club hub's dungeon button: on the player's own club while the club dungeon is unlocked; its attempts left while
 * the dungeon runs for the player.
 */
export function hubDungeonButton(ownClub: boolean, unlocked: boolean, s: Pick<ClubDungeonStatus, "isDungeonActive" | "canParticipate" | "limitedAttemptsRemaining"> | undefined): { shown: boolean; attempts: number | null } {
  const running = !!s && s.isDungeonActive && s.canParticipate;
  return { shown: ownClub && unlocked, attempts: running ? Number(s.limitedAttemptsRemaining) : null };
}

/** global index of the player's node */
export const currentIndex = (s: Pick<ClubDungeonStatus, "currentMap" | "currentNode">): number => Number(s.currentMap) * NODES_PER_MAP + Number(s.currentNode);

/** the sprite a node's button shows: by its type, the selected variant while its details are open */
export type NodeSprite = "normal" | "miniBoss" | "boss";
export const nodeSprite = (node: Pick<ClubDungeonNode, "nodeType">): NodeSprite => (node.nodeType === 1n ? "miniBoss" : node.nodeType === 2n ? "boss" : "normal");

export interface NodeModel {
  index: number;
  /** its number on the button (its id + 1) */
  label: number;
  completed: boolean;
  current: boolean;
  /** club members (not the player) standing on it */
  players: number;
  /** the last node, won at least once */
  finalCompleted: boolean;
  /** its battle has a bonus unit restriction */
  bonusRestriction: boolean;
  sprite: NodeSprite;
}

/** every node of map `map` as its widget shows it */
export function mapNodes(d: ClubDungeon, s: ClubDungeonStatus, map: number): NodeModel[] {
  const cur = currentIndex(s);
  const total = d.maps.reduce((n, m) => n + m.nodes.length, 0);
  return (d.maps[map]?.nodes ?? []).map((node, i) => {
    const index = map * NODES_PER_MAP + i;
    const last = index === total - 1;
    return {
      index,
      label: Number(node.id) + 1,
      completed: index < cur,
      current: index === cur,
      players: s.otherPlayers.filter((p) => Number(p.currentMap) * NODES_PER_MAP + Number(p.currentNode) === index).length,
      finalCompleted: last && s.finalNodeWins > 0n,
      bonusRestriction: (node.battleData?.unitBonusRestriction ?? 0n) !== 0n,
      sprite: nodeSprite(node),
    };
  });
}

/** the club members standing on node `index` (the players popup) */
export const playersOn = (s: ClubDungeonStatus, index: number): string[] =>
  s.otherPlayers.filter((p) => Number(p.currentMap) * NODES_PER_MAP + Number(p.currentNode) === index).map((p) => p.publicId);

/** what selecting a node says first: a completed node's alert (its details open anyway) */
export const selectAlert = (s: ClubDungeonStatus, index: number): string | null => (index < currentIndex(s) ? "CLUB_DUNGEON_NODE_COMPLETED_ALERT" : null);

/** why BATTLE on node `index` is refused (a negative alert's key), in the original's order; null: it can be played */
export function battleRefusal(s: ClubDungeonStatus, state: DungeonState, index: number): string | null {
  if (index !== currentIndex(s)) return "CLUB_DUNGEON_NODE_LOCKED";
  if (!s.canParticipate) return "CLUB_DUNGEON_PLAYER_JOINED_AFTER_START";
  if (state !== "active") return "CLUB_DUNGEON_COLLECTING_REWARDS_ALERT";
  if (s.limitedAttemptsRemaining <= 0n) return "CLUB_DUNGEON_NO_ATTEMPTS";
  return null;
}

/** the club dungeon battle's end: the battle server's report decides; a win leaves a door to choose */
export const clubDungeonMode: BattleMode<ClubDungeonBattleEndResponse> = {
  end: (_session, won, _stars, _report, send) => send.call("club_dungeon_battle_end", create(ClubDungeonBattleEndRequestSchema, { win: won }), ClubDungeonBattleEndResponseSchema),
  change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
  delta: (r) => r?.inventoryDelta,
  shownStars: (engineStars) => Math.min(Math.max(engineStars, 1), 3),
  rules: { ...PVE_RULES, defaults: BATTLE_DEFAULTS.clubDungeon },
};

/** the current node as the squad select's target: its restriction, the club dungeon slot, the start RPC */
export function clubDungeonTarget(node: ClubDungeonNode, mode: BattleMode = clubDungeonMode): SquadTarget {
  const save = { gameMode: GM_CLUB_DUNGEON, slot: 0n };
  return {
    restriction: Number(node.battleData?.battleRestriction ?? 0n),
    entryCost: null,
    save,
    request: (squad) => create(ClubDungeonBattleStartRequestSchema, { units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save }),
    send: (_session, req, send) => send.remoteBattleStart(req, "club_dungeon_battle_start", ClubDungeonBattleStartResponseSchema),
    back: 2,
    mode,
  };
}

/** the doors a door select offers: five, less those the club already found wrong */
export const DOORS = 5;
export const openDoors = (failed: readonly bigint[]): number[] => Array.from({ length: DOORS }, (_, i) => i).filter((i) => !failed.includes(BigInt(i)));

/**
 * The dungeon view's map list (its world canvas's vertical scroll list, one item per map): the list stands over the
 * whole canvas (830 × 530 canvas units, origin at its centre), its items 620 tall from 85 above its top edge, no gap.
 */
export const MAP_LIST = { canvasHeight: 530, item: 620, topPad: -85 } as const;

/** how far the map list can scroll for `maps` maps (canvas units) */
export const mapListRange = (maps: number): number => Math.max(0, MAP_LIST.topPad + maps * MAP_LIST.item - MAP_LIST.canvasHeight);

/** the scroll that brings map `index` to the list's top (the list opens on the player's map so), within the range */
export const mapListOffset = (maps: number, index: number): number => Math.min(mapListRange(maps), Math.max(0, index * MAP_LIST.item));

/** where map `index`'s item centre stands in the canvas (y up from its centre) at scroll `offset` */
export const mapItemY = (index: number, offset: number): number => MAP_LIST.canvasHeight / 2 - MAP_LIST.topPad - MAP_LIST.item / 2 - index * MAP_LIST.item + offset;

/** the map the list opens on: the player's, within the maps there are */
export const currentMapIndex = (d: Pick<ClubDungeon, "maps">, s: Pick<ClubDungeonStatus, "currentMap">): number => Math.max(0, Math.min(d.maps.length - 1, Number(s.currentMap)));
