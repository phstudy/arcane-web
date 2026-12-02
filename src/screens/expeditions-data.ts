// What the club expedition screens decide, apart from drawing: the expedition's card on the club adventures screen,
// the floor select's title and progress, who may pick the difficulty, the board's rooms (which tile, open or locked,
// what a tap opens, the boss's beacon count), the battle room's battle order, and a battle as the squad select's
// target (the room's restriction and energy cost, the heroes spent today kept out, club_expedition_battle_start through
// the remote battle route) with its end (club_expedition_battle_end).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import {
  ClubExpeditionBattleEndRequestSchema,
  ClubExpeditionBattleEndResponseSchema,
  ClubExpeditionBattleStartRequestSchema,
  ClubExpeditionBattleStartResponseSchema,
  ClubRole,
  ResponseCode,
  StartExpeditionRequestSchema,
  StartExpeditionResponseSchema,
  ExpRoomTypes,
  ExpRoomVisibility,
  type ClubExpeditionBattleEndResponse,
  type ExpBattle,
  type ExpeditionDefinition,
  type ExpeditionFloorLayout,
  type ExpeditionStatus,
  type ExpRoomStub,
} from "../gen/serverproto_pb";
import type { BoardRoom } from "../three/expedition-board-world";
import type { BattleMode, BattleOutcome, BattleReport, BattleResultView } from "./nav";
import type { RaidCard } from "./raids-data";
import { RpcFailed } from "../net/connection";
import { StartCancelled, type SquadTarget, type SquadView } from "./squad-target";
import { BATTLE_DEFAULTS, BOSS_RULES, PVE_RULES } from "./battle-rules";
import { LIGHT_SCRIM_AT_ONCE, sendOnce } from "../server-requests";
import { listSort } from "../dotnet-sort";

/** the game mode of expedition battles (their squads' save slot) */
export const GM_EXPEDITION = 15;

/** the club adventures card of the expedition (its raidId: none) */
export const EXPEDITION_CARD = 0n;

/**
 * The expedition's card on the club adventures screen, after the raids: always in progress, no health, counting down
 * to the expedition's end; without a definition it asks to join a club, and that prompt shows only outside a club.
 */
export function expeditionCard(def: ExpeditionDefinition | undefined, inClub: boolean, image: string): RaidCard {
  return {
    raidId: EXPEDITION_CARD,
    nameKey: "CLUB_EXPEDITION_NAME",
    taglineKey: "",
    state: "inProgress",
    bottomKey: inClub ? null : def ? "" : "CLUB_EXPEDITION_JOIN_CLUB",
    tier: null,
    until: def ? Number(def.endTime) : null,
    health: null,
    segments: 0,
    image,
  };
}

/** The club's progress through the expedition: the mean of its floors' progress (0 without floors). */
export function expeditionProgress(status: ExpeditionStatus | undefined): number {
  const p = status?.floorProgress ?? [];
  return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0;
}

/** the progress label's number: whole percent, cut down */
export const progressPercent = (progress: number): number => Math.trunc(progress * 100);

/** The floor select's title: the expedition's name, with the difficulty picked once the club started ("…: TIER 1"). */
export function floorSelectTitle(def: ExpeditionDefinition | undefined, status: ExpeditionStatus | undefined, t: (key: string) => string): string {
  const level = status && def?.difficultyLevels[status.difficulty];
  if (!level) return t("CLUB_EXPEDITION_NAME");
  return `${t("CLUB_EXPEDITION_NAME")}${t("CLOCK_SEPARATOR")} ${t(level.nameKey)}`;
}

/** A club role that may pick the difficulty (start the expedition): co-leader and leader. */
export const canStartExpedition = (role: ClubRole): boolean => role >= ClubRole.CO_LEADER_ROLE;

/** The floor the floor select enters: the highest one unlocked (0 before any). */
export const enterFloor = (status: ExpeditionStatus | undefined): number => status?.highestUnlockedFloor ?? 0;

const KIND: Record<number, BoardRoom["kind"] | undefined> = {
  [ExpRoomTypes.EMPTY]: "empty",
  [ExpRoomTypes.BATTLE]: "battle",
  [ExpRoomTypes.DEPLOY]: "deploy",
  [ExpRoomTypes.CHEST]: "chest",
  [ExpRoomTypes.BOSS]: "boss",
};

/** A room shows its model when open or completed, else its faded model. */
export const roomOpen = (v: ExpRoomVisibility): boolean => v === ExpRoomVisibility.UNLOCKED || v === ExpRoomVisibility.COMPLETED;

/**
 * The board's rooms as tiles: one per room stub of a known type; `pending` cells (opened or completed since the board
 * last showed them) keep their faded model until they play their change.
 */
export function boardRooms(layout: ExpeditionFloorLayout, pending: readonly RoomChange[] = []): BoardRoom[] {
  return layout.rooms.flatMap((r) => {
    const kind = KIND[r.type];
    const later = pending.some((p) => p.x === r.x && p.y === r.y);
    return kind ? [{ x: r.x, y: r.y, kind, open: roomOpen(r.visibility), ...(r.visibility === ExpRoomVisibility.COMPLETED ? { completed: true } : {}), ...(later ? { pending: true } : {}) }] : [];
  });
}

// ---- tiles opening and completing ----------------------------------------------------------------------------------

/** the rooms' visibilities as the board last showed them, by "x,y" */
export type SeenRooms = ReadonlyMap<string, ExpRoomVisibility>;

/** a room the board shows opened or completed since it last showed it */
export interface RoomChange {
  x: number;
  y: number;
  completed: boolean;
}

/** a layout's rooms' visibilities, to keep as seen */
export const seenOf = (layout: ExpeditionFloorLayout): Map<string, ExpRoomVisibility> => new Map(layout.rooms.map((r) => [`${r.x},${r.y}`, r.visibility]));

/**
 * The open or completed rooms whose visibility differs from what the board last showed (`seen`): each plays its change.
 * A room the board never showed counts as changed, so a floor first shown in an expedition opens all its open rooms.
 */
export function roomChanges(seen: SeenRooms, layout: ExpeditionFloorLayout): RoomChange[] {
  return layout.rooms.flatMap((r) => {
    const before = seen.get(`${r.x},${r.y}`) ?? ExpRoomVisibility.INVISIBILE;
    return before !== r.visibility && roomOpen(r.visibility) && KIND[r.type] ? [{ x: r.x, y: r.y, completed: r.visibility === ExpRoomVisibility.COMPLETED }] : [];
  });
}

/**
 * The wait before a changed room's tile plays (seconds): half a second, then a quarter of its distance (in world units)
 * from where the change spreads from plus a random 0..0.5. The change spreads from the tile itself, or from the room a
 * battle just completed (its cell's corner: x, 0, y in Unity space).
 */
export const revealDelay = (distance: number, random: number): number => 0.5 + (distance + random * 0.5) * 0.25;

/** How far a room's tile stands from where its change spreads (`from`: a just completed room's cell; none: the tile itself). */
export function spreadDistance(board: { tileSize: number; offset: readonly number[] }, at: { x: number; y: number }, from?: { x: number; y: number }): number {
  if (!from) return 0;
  const [ox = 0, oy = 0, oz = 0] = board.offset;
  return Math.hypot(board.tileSize * at.x + ox - from.x, oy, board.tileSize * at.y + oz - from.y);
}

// ---- marked targets (the leaders' MARK TARGETS) ---------------------------------------------------------------------

/** a board cell */
export interface Cell {
  x: number;
  y: number;
}

/** Who may mark targets: the club's leader and co-leaders (others see no marking buttons). */
export const canMarkTargets = (role: ClubRole): boolean => role === ClubRole.CO_LEADER_ROLE || role === ClubRole.LEADER_ROLE;

const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

/**
 * A room tapped in marking mode: a selected room leaves the selection (its tile unmarked); any other joins it, its
 * tile showing the mark only while the room is open (a locked room is chosen without a mark).
 */
export function markTap(selected: readonly Cell[], room: Pick<ExpRoomStub, "x" | "y" | "visibility">): { selected: Cell[]; marked: boolean } {
  if (selected.some((c) => sameCell(c, room))) return { selected: selected.filter((c) => !sameCell(c, room)), marked: false };
  return { selected: [...selected, { x: room.x, y: room.y }], marked: room.visibility === ExpRoomVisibility.UNLOCKED };
}

/** Each room's mark for a set of marked cells: marked while chosen and open. */
export function roomMarks(layout: ExpeditionFloorLayout, marked: readonly Cell[]): (Cell & { marked: boolean })[] {
  return layout.rooms.map((r) => ({ x: r.x, y: r.y, marked: r.visibility === ExpRoomVisibility.UNLOCKED && marked.some((c) => sameCell(c, r)) }));
}

/** The boss icons: the boss alive (its room not completed), and the beacon chambers (deploy rooms) still lit of all. */
export function bossStatus(layout: ExpeditionFloorLayout): { alive: boolean; lit: number; total: number } {
  let alive = false;
  let lit = 0;
  let total = 0;
  for (const r of layout.rooms) {
    if (r.type === ExpRoomTypes.DEPLOY) {
      total++;
      if (r.visibility !== ExpRoomVisibility.COMPLETED) lit++;
    } else if (r.type === ExpRoomTypes.BOSS) alive ||= r.visibility !== ExpRoomVisibility.COMPLETED;
  }
  return { alive, lit, total };
}

export type RoomTap = { kind: "battle" | "boss" | "deploy"; room: ExpRoomStub } | { kind: "chest"; room: ExpRoomStub } | { kind: "none" };

/**
 * What a tap on a room opens: an open battle, boss or beacon room its popup (after get_room_info); a treasure room
 * whose chest waits for the player its chest; anything else (locked, completed, empty) nothing.
 */
export function roomTap(layout: ExpeditionFloorLayout, x: number, y: number): RoomTap {
  const room = layout.rooms.find((r) => r.x === x && r.y === y);
  if (!room) return { kind: "none" };
  if (room.type === ExpRoomTypes.CHEST && layout.chestRoomsWithPendingRewards.includes(room.index)) return { kind: "chest", room };
  if (room.visibility !== ExpRoomVisibility.UNLOCKED) return { kind: "none" };
  if (room.type === ExpRoomTypes.BATTLE) return { kind: "battle", room };
  if (room.type === ExpRoomTypes.BOSS) return { kind: "boss", room };
  if (room.type === ExpRoomTypes.DEPLOY) return { kind: "deploy", room };
  return { kind: "none" };
}

/** a battle's place in the room's list: open to join first, then busy, completed last */
const priority = (b: ExpBattle): number => (b.completed ? 2 : b.availableToJoin ? 0 : 1);

/** The room's battles as the popup lists them (sorted as the game sorts its lists: not stable), each with its index in the room (what a start names). */
export function sortedBattles(battles: readonly ExpBattle[]): { battle: ExpBattle; index: number }[] {
  return listSort(battles.map((battle, index) => ({ battle, index })), (a, b) => priority(a.battle) - priority(b.battle));
}

/**
 * The heroes spent in the expedition today (consumed units): they cannot join, as the fallen cannot; the picker lists
 * them after the others, ineligible, with the time left to the expedition's refresh.
 */
export function spentHeroes(status: ExpeditionStatus | undefined): ReadonlyMap<bigint, bigint> {
  const until = status?.unitStatus?.refreshTime ?? 0n;
  return new Map((status?.unitStatus?.consumedUnits ?? []).map((id) => [id, until]));
}

/** where a battle is: its room's cell, the floor, its index in the room, a boss battle or not */
export interface ExpeditionBattleAt {
  floor: number;
  x: number;
  y: number;
  battleIndex: number;
  boss: boolean;
  /** the room's battle restriction (0: none) and what entering costs */
  restriction: number;
  energy: { itemId: number; count: number } | null;
}

/** club_expedition_battle_end's request: the win, the boss flag, the player's units (by persistent id) and a forfeit. */
export function expeditionEndRequest(won: boolean, boss: boolean, report?: BattleReport) {
  return create(ClubExpeditionBattleEndRequestSchema, {
    win: won,
    isBoss: boss,
    quit: report?.quit ?? false,
    units: (report?.units ?? []).map((u) => ({ persistentId: u.persistentId, isAlive: u.alive, healthPercent: u.health })),
  });
}

/** The end of an expedition battle: the server takes the result (and a boss's damage) from the battle server. */
export function expeditionMode(
  boss: boolean,
  result?: (session: Session, end: BattleOutcome<ClubExpeditionBattleEndResponse>) => Promise<BattleResultView>,
  onEnd?: (end: ClubExpeditionBattleEndResponse) => void,
): BattleMode<ClubExpeditionBattleEndResponse> {
  return {
    // as the original sends it: the win, the squad's units as the battle left them, a forfeit, a boss battle (the
    // activity trackers' values are not kept by this client; the server takes them from the battle server)
    end: async (_session, won, _stars, report, send) => {
      const r = await send.call("club_expedition_battle_end", expeditionEndRequest(won, boss, report), ClubExpeditionBattleEndResponseSchema);
      onEnd?.(r);
      return r;
    },
    change: (r) => (r.inventoryDelta ? { delta: r.inventoryDelta } : {}),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    rules: { ...(boss ? BOSS_RULES : PVE_RULES), defaults: BATTLE_DEFAULTS.clubExpedition },
    expedition: true,
    ...(result ? { result } : {}),
  };
}

/**
 * An expedition battle as the squad select's target: the room's restriction and energy, the heroes spent today kept
 * out, the expedition's own squad view; club_expedition_battle_start through the remote battle route (no squad save:
 * the original sends none); leaving the battle goes back past the squad select to the board. `onEnd`: the battle's
 * end as the server answered it (whether it completed the room).
 */
export function expeditionTarget(at: ExpeditionBattleAt, status: ExpeditionStatus | undefined, view?: SquadView, onBusy?: () => void, onEnd?: (end: ClubExpeditionBattleEndResponse) => void): SquadTarget {
  return {
    restriction: at.restriction,
    entryCost: at.energy,
    cooldowns: spentHeroes(status),
    save: { gameMode: GM_EXPEDITION, slot: 0n },
    ...(view ? { view } : {}),
    request: (squad) =>
      create(ClubExpeditionBattleStartRequestSchema, {
        battleIndex: at.battleIndex,
        roomX: at.x,
        roomY: at.y,
        floorDepth: at.floor,
        units: squad.units,
        spells: squad.spells,
        leaderUnit: squad.leader,
        isBoss: at.boss,
      }),
    // another member holds the battle (or won it) meanwhile: no battle opens; the original says so in its OK dialog over
    // the squad select, then (onBusy) goes back to the board
    send: (session, req, send) =>
      send.remoteBattleStart(req, "club_expedition_battle_start", ClubExpeditionBattleStartResponseSchema).catch((e: unknown) => {
        if (!(e instanceof RpcFailed && e.code === ResponseCode.CLUB_EXP_BATTLE_UNAVAILABLE_TO_JOIN_ERROR)) throw e;
        throw new StartCancelled(session.loc.t("EXP_BATTLE_BUSY_ALERT"), () => onBusy?.());
      }),
    back: 2,
    mode: expeditionMode(at.boss, undefined, onEnd),
  };
}

/**
 * Starts the club's expedition at `difficulty` (start_expedition): sent once however often it is asked while it is
 * out (a difficulty select opened again included); the start energy it grants goes to the player. "busy": one is out.
 */
export async function startExpedition(session: Pick<Session, "requests" | "conn" | "applyPlayer">, difficulty: number): Promise<"started" | "busy"> {
  const key = "expedition start";
  return sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async (send) => {
    const res = await send.call("start_expedition", create(StartExpeditionRequestSchema, { difficulty }), StartExpeditionResponseSchema);
    if (res.startEnergy) await session.applyPlayer({ delta: res.startEnergy });
    return "started" as const;
  });
}
