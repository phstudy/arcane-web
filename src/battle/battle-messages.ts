// The battle's guide messages (gamedata battleMessage): the battle server sends a message's content id in an update
// (with the unit it is about, or none), and the client shows it as the game does:
//
// - A message is shown once the battle's views are drawn for the update that sent it: one that comes with the start of
//   a turn of the player's waits until the hand's cards are made (the hand comes in a moment after the turn starts),
//   so a pointer at a card finds it.
// - One message is on screen at a time; one that arrives meanwhile waits in a queue. Going on (the message's OK, the
//   pointed-at control tapped, the pointed-at unit tapped or gone) shows the next one that can be shown; with none
//   left the message goes and the battle runs again.
// - Showing a message first takes the previous one away (and lets the battle run again). On auto battle nothing is
//   shown and the waiting messages are dropped.
// - A message that pauses stops the battle while it shows: at once, or smoothly over a few seconds. The pause is asked
//   before the message is drawn, and only taking a shown message away lifts it: a pointer whose target is not found
//   leaves the battle paused until a later message shows and goes (as the game does).
// - A pointer points at a control of one of the battle's views ("*ability:1", "*health_bar"), or at a unit. A message
//   about a unit points at the unit when it names no control; when it does, the unit's id goes after the control's
//   name ("*health_bar:3", "*effect_icon:31:3").
import type { Gamedata, Row } from "../content/gamedata";

/** the unit id of a message about no unit */
export const NO_UNIT = 0xff;

export type BattleMessageType = "POINT_AT" | "SIMPLE_MESSAGE";
export type BattleMessagePause = "NONE" | "INSTANT" | "SMOOTH";

/** where the seeker (the guide's flame) stands while a message shows */
export interface SeekerPlace {
  /** its animation trigger ("": the default one) */
  animation: string;
  /** the view and control it stands by ("": the screen) */
  view: string;
  pointAtId: string;
  /** anchor and pivot on the control's (or the screen's) rectangle, 0..1, y up */
  anchor: { x: number; y: number };
  pivot: { x: number; y: number };
  /** canvas units from the anchor */
  offset: { x: number; y: number };
}

export interface BattleMessageDef {
  id: bigint;
  type: BattleMessageType;
  /** Loc key ("": none) */
  body: string;
  /** a pointer's view (the original's view name, e.g. "BattlePlayerHandView") and control ("*ability:0") */
  view: string;
  pointAtId: string;
  /** a pointer that goes on with any tap (else only its target takes one) */
  tapAnywhere: boolean;
  pause: BattleMessagePause;
  /** absent: no seeker */
  seeker?: SeekerPlace;
}

export const BATTLE_MESSAGE_TABLES = ["battleMessage"];

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
/** a RectTransformAlignment's name as a share of the rectangle (y up) */
const ALIGN: Record<string, number> = { LEFT: 0, BOTTOM: 0, CENTER: 0.5, RIGHT: 1, TOP: 1 };
const align = (v: unknown): { x: number; y: number } => {
  const o = (v ?? {}) as Row;
  return { x: ALIGN[str(o.x)] ?? 0.5, y: ALIGN[str(o.y)] ?? 0.5 };
};

/** a gamedata SeekerPointAt record (absent or not enabled: no seeker) */
export function seekerPlace(v: unknown): SeekerPlace | undefined {
  const s = (v ?? null) as Row | null;
  if (!s || s.enabled !== true) return undefined;
  const off = (s.positionOffset ?? {}) as Row;
  return { animation: str(s.animation), view: str(s.pointAtView), pointAtId: str(s.pointAtId), anchor: align(s.anchor), pivot: align(s.pivot), offset: { x: num(off.x), y: num(off.y) } };
}

/** The battle messages by id. */
export function battleMessageDefs(gd: Gamedata): Map<bigint, BattleMessageDef> {
  const out = new Map<bigint, BattleMessageDef>();
  for (const row of gd.table("battleMessage")) {
    const id = BigInt(row.id as number | bigint);
    const seeker = seekerPlace(row.seekerData);
    out.set(id, {
      id,
      type: str(row.type) === "POINT_AT" ? "POINT_AT" : "SIMPLE_MESSAGE",
      body: str(row.bodyText),
      view: str(row.pointAtView),
      pointAtId: str(row.pointAtId),
      tapAnywhere: row.pointAtTapAnywhere === true,
      pause: (["INSTANT", "SMOOTH"].includes(str(row.pause)) ? str(row.pause) : "NONE") as BattleMessagePause,
      ...(seeker ? { seeker } : {}),
    });
  }
  return out;
}

/** What a pointer message points at: a control of a view, or a unit. */
export type PointAt = { view: string; id: string } | { unit: number };

/** the pointer's target of message `def` sent about unit `unit` (NO_UNIT: none) */
export function pointAtOf(def: Pick<BattleMessageDef, "view" | "pointAtId">, unit: number): PointAt {
  if (unit === NO_UNIT) return { view: def.view, id: def.pointAtId };
  if (def.pointAtId) return { view: def.view, id: `${def.pointAtId}:${unit}` };
  return { unit };
}

/** what shows messages: the battle's guide layer */
export interface BattleMessageHost {
  /** auto battle is on */
  autoBattle(): boolean;
  /** stops the battle (smoothly: over a few seconds) */
  pause(smooth: boolean): void;
  /** lets it run again */
  resume(): void;
  /** draws the message; false: it cannot be shown (its target was not found) */
  show(def: BattleMessageDef, unit: number): boolean;
  /** takes the message on screen away */
  hide(): void;
}

export interface IncomingMessage {
  contentId: bigint;
  pointAtUnitId: number;
}

/** The battle's message queue (see the file comment). */
export class BattleMessageQueue {
  /** messages of updates whose views are not drawn yet */
  private readonly arrived: IncomingMessage[] = [];
  private readonly waiting: IncomingMessage[] = [];
  private shownNow: { def: BattleMessageDef; unit: number } | null = null;

  constructor(
    private readonly defs: ReadonlyMap<bigint, BattleMessageDef>,
    private readonly host: BattleMessageHost,
  ) {}

  /** the message on screen and the unit it is about */
  get showing(): { def: BattleMessageDef; unit: number } | null {
    return this.shownNow;
  }

  get pending(): number {
    return this.waiting.length;
  }

  /** messages of an update the battle plays: shown by `deliver` once the battle's views are drawn for it */
  arrive(messages: readonly IncomingMessage[]): void {
    this.arrived.push(...messages);
  }

  /**
   * The battle's views are drawn for the updates played so far: the messages they sent are shown (or wait their turn),
   * unless `handComing` (the hand is about to show and its cards are not made yet): then they wait for it.
   */
  deliver(handComing: boolean): void {
    if (handComing) return;
    for (const m of this.arrived.splice(0)) this.receive(m);
  }

  /** a message to show now (or once the one on screen was followed) */
  receive(m: IncomingMessage): void {
    if (this.shownNow) this.waiting.push(m);
    else this.show(m);
  }

  /** the message on screen was followed: the next one that shows, or none (the battle runs again) */
  next(): void {
    while (this.waiting.length) {
      this.show(this.waiting.shift()!);
      if (this.shownNow) return;
    }
    this.hide();
  }

  /** a unit left the battle: a message pointing at it goes on */
  unitGone(unit: number): void {
    if (this.shownNow && this.shownNow.def.type === "POINT_AT" && this.shownNow.unit === unit && pointsAtUnit(this.shownNow)) this.next();
  }

  private show(m: IncomingMessage): void {
    this.hide();
    if (this.host.autoBattle()) {
      this.waiting.length = 0;
      return;
    }
    const def = this.defs.get(m.contentId);
    if (!def) {
      console.warn(`battle message ${m.contentId}: not in the gamedata`);
      return;
    }
    if (def.pause !== "NONE") this.host.pause(def.pause === "SMOOTH");
    if (this.host.show(def, m.pointAtUnitId)) this.shownNow = { def, unit: m.pointAtUnitId };
  }

  private hide(): void {
    if (!this.shownNow) return;
    this.host.hide();
    this.host.resume();
    this.shownNow = null;
  }
}

/** a pointer at a unit itself (not at one of its controls) */
export const pointsAtUnit = (s: { def: Pick<BattleMessageDef, "view" | "pointAtId">; unit: number }): boolean => "unit" in pointAtOf(s.def, s.unit);
