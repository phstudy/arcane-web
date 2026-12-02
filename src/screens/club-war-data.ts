// What the club war (club conquest) screens decide, apart from drawing: the war's definition and phase, which team a
// club is, the bases' owners and defender counts, which bases can be attacked (a base next to one the team holds, not
// rebuilding), the map's connections, the base popup's buttons (BATTLE on an enemy base's standing defenses, TARGET
// BASE for co-leaders and leaders), and an attack as the squad select's target (the units used this round left out;
// club_war_battle_start through the remote battle route, ended by club_war_battle_result).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import {
  ClubRole,
  ClubWarMakeDefenseRequestSchema,
  ClubWarMakeDefenseResponseSchema,
  ClubWarSetDefenseRequestSchema,
  ClubWarSetDefenseResponseSchema,
  ResponseCode,
  ClubWarBattleResultRequestSchema,
  ClubWarBattleResultResponseSchema,
  ClubWarBattleStartRequestSchema,
  ClubWarBattleStartResponseSchema,
  type ClubWar,
  type ClubWar_NodeSummary,
  type ClubWarBattleResultResponse,
  type ClubWarDefense,
  type ClubWarNodeDetailResponse,
  type ClubWarReward,
  type ClubWarSquad,
} from "../gen/serverproto_pb";
import type { WarEdge } from "../three/club-war-world";
import type { BattleMode, BattleOutcome, BattleResultView } from "./nav";
import type { Squad, SquadTarget, UnitStates } from "./squad-target";
import { RpcFailed } from "../net/connection";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import { BATTLE_DEFAULTS, PVP_RULES, RETREAT, type OpponentRules } from "./battle-rules";

/** the game mode of club war attacks (their squads' save slot) */
export const GM_CLUB_WAR = 10;
/** the game mode a club war defense's squad select runs in (its squad slot: a new defense opens with the squad saved there) */
export const GM_CLUB_WAR_DEFENSE = 12;

export interface WarNodeDef {
  id: string;
  home: boolean;
  initialOwner: string;
}

export interface WarDef {
  id: number;
  scene: string;
  phases: { phaseType: string; durationS: number }[];
  nodes: WarNodeDef[];
  edges: { a: string; b: string }[];
  rebuildS: number;
  /** the points a club wins the war at (the team widgets' score bars are the share of it) */
  threshold: number;
  /** the defenses a player may have at once */
  maxCommitted: number;
  /** the registered players a club needs to take part in the war */
  minMembers: number;
  /** the defenses each base holds at most, by base */
  maxDefenders: ReadonlyMap<string, number>;
}

/** The war definition (gamedata clubWar row) the war names. */
export function warDef(gd: Gamedata, id: bigint): WarDef | null {
  const row = gd.byId("clubWar").get(Number(id));
  if (!row) return null;
  const nodes = ((row.nodes as { id: string; nodeType: string; initialOwner: string }[] | undefined) ?? []).map((n) => ({ id: n.id, home: n.nodeType === "HOME_BASE", initialOwner: n.initialOwner }));
  return {
    id: Number(row.id),
    scene: String(row.mapScene ?? ""),
    phases: (row.phases as WarDef["phases"] | undefined) ?? [],
    nodes,
    edges: (row.edges as WarDef["edges"] | undefined) ?? [],
    rebuildS: Number(row.nodeRebuildDurationS ?? 0),
    threshold: Number(row.winConditionPointThreshold ?? 0),
    maxCommitted: Number(row.maxDefensesCommitted ?? 1),
    minMembers: Number(row.minClubMembers ?? 0),
    maxDefenders: new Map(((row.nodes as { id: string; maxDefenders?: number }[] | undefined) ?? []).map((n) => [n.id, Number(n.maxDefenders ?? 0)])),
  };
}

/** the phase's type ("BATTLE", "PLANNING", …; "" when unknown) */
export const phaseType = (def: WarDef | null, phase: bigint | number): string => def?.phases[Number(phase)]?.phaseType ?? "";

/**
 * The members popup's line about members needed: in the registration phase how many more registered players the club
 * needs (the war's minimum less those registered), or that it is ready once it has them; none in the other phases.
 */
export function membersNeededText(def: WarDef, phase: bigint | number, registered: number, loc: Pick<Loc, "t">): string | null {
  if (phaseType(def, phase) !== "REGISTRATION") return null;
  const missing = def.minMembers - registered;
  return missing > 0 ? loc.t("CLUB_WAR_NEED_MEMBERS_TEXT", missing) : loc.t("CLUB_WAR_ENOUGH_MEMBERS_TEXT");
}

/** the phase header's key */
export const phaseHeaderKey = (type: string): string => `CLUB_WAR_PHASE_HEADER_${type}`;

/** the team of a club in the war (0: not in it) */
export const teamOf = (war: ClubWar, clubId: string): number => Number(war.clubs.find((c) => c.club?.id === clubId)?.gdTeamId ?? 0n);

const summaryOf = (war: ClubWar, id: string): ClubWar_NodeSummary | undefined => war.nodes.find((n) => n.gdNodeId === id);

/** Each base's holder (team 1..3, 0: none) by node id: the bases' team tint. */
export const baseOwners = (war: ClubWar): Record<string, number> => Object.fromEntries(war.nodes.map((n) => [n.gdNodeId, Number(n.ownerTeamId)]));

/** The base the map opens on: the club's target, else its own home base (none for a club not in the war). */
export function openingBase(def: WarDef, war: ClubWar, team: number): string | null {
  if (!team) return null;
  if (war.nodeTarget) return war.nodeTarget;
  const owner = ["TEAM_A", "TEAM_B", "TEAM_C"][team - 1];
  return def.nodes.find((n) => n.home && n.initialOwner === owner)?.id ?? null;
}

/** The connections of the map, each with the team holding both its ends (0: none). */
export function warEdges(def: WarDef, war: ClubWar): WarEdge[] {
  return def.edges.map((e) => {
    const a = Number(summaryOf(war, e.a)?.ownerTeamId ?? 0n);
    const b = Number(summaryOf(war, e.b)?.ownerTeamId ?? 0n);
    return { a: e.a, b: e.b, team: a === b ? a : 0 };
  });
}

/** A base can be attacked by `team` in the BATTLE phase: another team holds it, the team holds a base next to it, it isn't rebuilding. */
export function canAttack(def: WarDef, war: ClubWar, team: number, nodeId: string, now: number): boolean {
  if (phaseType(def, war.phase) !== "BATTLE") return false;
  const n = summaryOf(war, nodeId);
  if (!n || Number(n.ownerTeamId) === team) return false;
  if (Number(n.rebuildFinishTime) > now) return false;
  const next = def.edges.flatMap((e) => (e.a === nodeId ? [e.b] : e.b === nodeId ? [e.a] : []));
  return next.some((id) => Number(summaryOf(war, id)?.ownerTeamId ?? 0n) === team);
}

/** A role that may set the club's target base: co-leaders and leaders. */
export const canSetTarget = (role: ClubRole): boolean => role >= ClubRole.CO_LEADER_ROLE;

/** TARGET BASE shows for a role that may set the target, on a base a club of the war holds (not a vacant one), in any phase. */
export const canTargetBase = (role: ClubRole, war: ClubWar, detail: Pick<ClubWarNodeDetailResponse, "ownerTeamId">): boolean =>
  canSetTarget(role) && war.clubs.some((c) => c.gdTeamId === detail.ownerTeamId);

/** a defense row's button: BATTLE on an enemy base (disabled when it cannot be attacked or the defense fell), none on the club's own */
export function defenseButton(own: boolean, attackable: boolean, d: ClubWarDefense): { battle: boolean; enabled: boolean } {
  if (own) return { battle: false, enabled: false };
  return { battle: true, enabled: attackable && !d.squad?.dead };
}

/** The base's defender counts: standing / all (the popup's "{0} / {1}"). */
export function defenderCount(n: ClubWar_NodeSummary | undefined): { standing: number; total: number } {
  const total = Number(n?.numDefenders ?? 0n);
  return { standing: Math.max(0, total - Number(n?.numDefendersDefeated ?? 0n)), total };
}

/** The characters used in attacks this round: they cannot attack again, as the fallen cannot. */
export function usedUnits(war: ClubWar): UnitStates {
  return new Map((war.playerState?.usedAttackUnitIds ?? []).map((id) => [id, { alive: false, health: 0 }]));
}

/** the club war's battle end: club_war_battle_result names the battle the start answered; the server takes the battle server's report */
export function clubWarMode(battleId: () => string, result?: (session: Session, end: BattleOutcome<ClubWarBattleResultResponse>) => Promise<BattleResultView>): BattleMode<ClubWarBattleResultResponse> {
  return {
    end: (_session, _won, _stars, _report, send) => send.call("club_war_battle_result", create(ClubWarBattleResultRequestSchema, { battleId: battleId() }), ClubWarBattleResultResponseSchema),
    change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    ...(result ? { result } : {}),
    // a club war attack cannot be forfeited and has no emotes
    rules: { ...PVP_RULES, allowQuit: false, allowEmotes: false, quitFeature: RETREAT.pve, defaults: BATTLE_DEFAULTS.clubWar } satisfies OpponentRules,
  };
}

/**
 * An attack on a defense of an enemy base as the squad select's target: the characters used this round left out;
 * club_war_battle_start names the base and the defense; leaving the battle goes back past the squad select to the map.
 */
export function clubWarTarget(nodeId: string, defenseId: string, war: ClubWar, result?: (session: Session, end: BattleOutcome<ClubWarBattleResultResponse>) => Promise<BattleResultView>): SquadTarget {
  let battleId = "";
  return {
    restriction: 0,
    entryCost: null,
    unitStates: usedUnits(war),
    usedSpells: new Set(war.playerState?.usedAttackSpellIds ?? []),
    save: { gameMode: GM_CLUB_WAR, slot: 0n },
    request: (squad) => create(ClubWarBattleStartRequestSchema, { gdNodeId: nodeId, defenseId, units: squad.units, spells: squad.spells, leaderUnit: squad.leader }),
    send: async (_session, req, send) => {
      const got = await send.remoteBattleStart(req, "club_war_battle_start", ClubWarBattleStartResponseSchema);
      battleId = got.response.battleId;
      return { response: { bootstrapBytes: got.response.bootstrapBytes, playerId: got.response.playerId, ...(got.response.opponent ? { opponent: got.response.opponent } : {}), versus: { match: "clubWar" } }, ticket: got.ticket };
    },
    back: 2,
    mode: clubWarMode(() => battleId, result),
  };
}

// ---- defenses ------------------------------------------------------------------------------------------------------

/** a squad row's buttons */
export type SquadAction = "edit" | "remove" | "assign" | "rebuild";

/** The club's defenses as SET DEFENSES lists them: what each list shows and whether one more may be made. */
export interface RosterLists {
  /** the club's standing defenses */
  all: ClubWarSquad[];
  /** the player's own standing defenses */
  mine: ClubWarSquad[];
}

/** The club's standing defenses, and the player's among them (a fallen defense is in neither list). */
export function rosterLists(squads: readonly ClubWarSquad[], me: string): RosterLists {
  const all = squads.filter((s) => !s.dead);
  return { all, mine: all.filter((s) => s.profile?.id === me) };
}

/** a base the squad stands on */
export const assigned = (s: ClubWarSquad): boolean => s.gdNodeId !== "";

/** A role that may move any member's defense: co-leaders and leaders; others move their own. */
export const canMoveSquad = (role: ClubRole, s: ClubWarSquad, me: string): boolean => role >= ClubRole.CO_LEADER_ROLE || s.profile?.id === me;

/** the war's phases after matchmaking (the club's squads may be listed then) */
const AFTER_MATCHMAKING = new Set(["BATTLE", "DOWNTIME", "TALLY", "PLANNING"]);

/** the filter toggle (the whole club's squads) shows once the war is past matchmaking */
export const allowViewAllSquads = (type: string): boolean => AFTER_MATCHMAKING.has(type);

/**
 * A new defense may be made while the player has fewer than the war's maximum, or for a base that is rebuilding; else
 * the key of the alert that says why not (null: allowed).
 */
export function createRefusal(lists: RosterLists, def: WarDef, rebuildingNode: boolean): string | null {
  return lists.mine.length < def.maxCommitted || rebuildingNode ? null : "CLUB_WAR_ERROR_ALERT_AT_DEFENSE_CAP";
}

/**
 * The rows of SET DEFENSES and their buttons. The player's own list has a row per defense the player may have (its
 * defenses, then empty slots: EDIT makes a new one while that is allowed); the club's list has a row per defense.
 * Editing: the player's own defenses not on a base have EDIT and REMOVE. Assigning (a base's empty slot): a defense
 * the player may move that is not on a base has ASSIGN.
 */
export function rosterRows(
  lists: RosterLists,
  def: WarDef,
  o: { allClub: boolean; mode: "edit" | "assign"; me: string; role: ClubRole; createAllowed: boolean },
): { squad: ClubWarSquad | null; actions: SquadAction[] }[] {
  const squads = o.allClub ? lists.all : lists.mine;
  const count = o.allClub ? squads.length : Math.max(def.maxCommitted, squads.length);
  return Array.from({ length: count }, (_, i) => {
    const squad = squads[i] ?? null;
    if (!squad) return { squad, actions: o.createAllowed ? (["edit"] as SquadAction[]) : [] };
    if (o.mode === "edit") return { squad, actions: !assigned(squad) && squad.profile?.id === o.me ? (["edit", "remove"] as SquadAction[]) : [] };
    return { squad, actions: canMoveSquad(o.role, squad, o.me) && !assigned(squad) ? (["assign"] as SquadAction[]) : [] };
  });
}

/** whether the player takes part in the war (registered) */
export const takesPart = (war: ClubWar, me: string): boolean => war.registeredPlayerIds.includes(me);

/** a defense on the club's own base can be taken off it in the planning phase */
export const canRemoveDefenses = (own: boolean, war: ClubWar, me: string, type: string): boolean => own && takesPart(war, me) && type === "PLANNING";

/** the club's own base's empty slots can be filled in the planning and downtime phases, or while the base rebuilds */
export const canEditDefenses = (own: boolean, war: ClubWar, me: string, type: string, rebuilding: boolean): boolean =>
  own && takesPart(war, me) && (type === "PLANNING" || type === "DOWNTIME" || rebuilding);

/**
 * The base popup's rows on the club's own base: its defenses (REMOVE when defenses may be taken off and the player may
 * move it), then its empty slots up to the base's size (ASSIGN while defenses may be set; a new squad for a base that
 * rebuilds in the battle phase).
 */
export function ownBaseSlots(
  defenses: number,
  maxDefenders: number,
  o: { canRemove: boolean; canEdit: boolean; battleRebuilding: boolean },
): { empty: number; emptyActions: SquadAction[]; removable: boolean } {
  const emptyActions: SquadAction[] = o.canEdit ? ["assign", ...(o.battleRebuilding ? (["rebuild"] as SquadAction[]) : [])] : [];
  return { empty: Math.max(0, maxDefenders - defenses), emptyActions, removable: o.canRemove };
}

// ---- reward chests --------------------------------------------------------------------------------------------------

/** what a tap on an unopened chest does: the player cannot open one, has opened one, or may open it */
export type ChestState = "ineligible" | "opened" | "eligible";

/** The player's chest state: a chest the player opened says so; else whether the player took part in that war. */
export function chestState(chests: readonly ClubWarReward[], eligible: boolean, me: string): ChestState {
  if (chests.some((c) => c.profile?.id === me && me !== "")) return "opened";
  return eligible ? "eligible" : "ineligible";
}

/** the alert of a tap on an unopened chest the player may not open (null: it opens) */
export const chestRefusal = (state: ChestState): string | null =>
  state === "ineligible" ? "CLUB_WAR_REWARDS_PLAYER_INELIGIBLE" : state === "opened" ? "CLUB_WAR_REWARDS_PLAYER_ALREADY_OPENED" : null;

/** a chest a member opened (it shows the member and opens its details) */
export const chestOpened = (c: ClubWarReward): boolean => c.profile !== undefined;

// ---- a defense's squad ------------------------------------------------------------------------------------------------


export interface DefenseEdit {
  /** the defense edited ("": a new one) */
  squadId: string;
  /** its squad (none: a new defense, which opens with the squad kept for club war defenses, or empty without one) */
  squad: Squad | null;
  /** the player keeps a squad in the club war defense slot */
  kept: boolean;
  /** a base's new squad set on it at once (a rebuilding base's slot): club_war_set_defense names the base */
  nodeId: string | null;
  /** the units and spells of the player's other defenses (they stay out of this one) */
  used: { units: ReadonlySet<bigint>; spells: ReadonlySet<bigint> };
  /** the player's units and spells (the squad select lets in those not used) */
  owned: { units: readonly bigint[]; spells: readonly bigint[] };
}

/** the alert of a defense the server refused to save */
export const defenseRefusal = (e: unknown): string =>
  e instanceof RpcFailed && e.code === ResponseCode.CLUB_WAR_UNABLE_TO_EDIT_DEFENSES ? "CLUB_WAR_UNABLE_TO_EDIT_SQUADS" : "CLUB_WAR_GENERIC_EDIT_DEFENSE_ERROR_DIALOG";

/**
 * A club war defense as the squad select's target: SET (no battle) saves the squad as the defense
 * (club_war_make_defense, or club_war_set_defense on the base for a base's new squad), then the squad select goes
 * back; a refusal goes back too, with the alert that says why (`done`).
 */
export function clubWarDefenseTarget(edit: DefenseEdit, done: (refusal: string | null) => void): SquadTarget {
  // a defense edited opens with its own squad; a new one with the squad the player keeps for club war defenses (none
  // kept: empty), its other defenses' units and spells left out
  const save = { gameMode: GM_CLUB_WAR_DEFENSE, slot: 0n };
  return {
    restriction: 0,
    entryCost: null,
    save,
    ...(edit.squad ? { squad: edit.squad } : edit.kept ? {} : { squad: { units: [], spells: [], leader: 0n } }),
    whitelist: { units: new Set(edit.owned.units.filter((u) => !edit.used.units.has(u))), spells: new Set(edit.owned.spells.filter((x) => !edit.used.spells.has(x))) },
    request: () => {
      throw new Error("a defense starts no battle");
    },
    send: () => Promise.reject(new Error("a defense starts no battle")),
    back: 1,
    extras: {
      async set(session: Session, squad: Squad) {
        let refusal: string | null = null;
        const sent = await sendOnce(session, "club war defense", LIGHT_SCRIM, async (send) => {
          try {
            if (edit.nodeId !== null) {
              await send.call("club_war_set_defense", create(ClubWarSetDefenseRequestSchema, { gdNodeId: edit.nodeId, unitIds: squad.units, spellIds: squad.spells, leaderUnitId: squad.leader }), ClubWarSetDefenseResponseSchema);
            } else {
              await send.call("club_war_make_defense", create(ClubWarMakeDefenseRequestSchema, { squadId: edit.squadId, unitIds: squad.units, spellIds: squad.spells, leaderUnitId: squad.leader }), ClubWarMakeDefenseResponseSchema);
            }
          } catch (e) {
            console.warn("club war defense:", e);
            refusal = defenseRefusal(e);
          }
        });
        if (sent !== "busy") done(refusal);
      },
    },
  };
}
