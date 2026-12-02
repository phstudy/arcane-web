// What a squad select starts: the battle a mode's squad select is for (a campaign node, an event tier, …). The squad
// select itself is the same for every mode; the target says which units the battle lets in (its restriction), what
// entering costs, where the server keeps the squad (the prefill), how the start goes out (the mode's start RPC through
// the remote battle route) and how the battle ends (BattleStart.mode).
import type { Message } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { BattleTicket } from "../net/connection";
import type { SquadRequest } from "../player-change";
import type { Tween } from "../motion/tween";
import type { Sender } from "../server-requests";
import type { Spell, Unit } from "../gen/serverproto_pb";
import type { UiNode, UiTree } from "../ui/tree";
import type { Hidden } from "./bind";
import type { SquadPaths } from "./squad-bindings";
import type { BattleMode, BattleStartResponse, Nav } from "./nav";
import type { Ident } from "./campaign-data";

/** where the server keeps a squad (BattleSquadSaveInfo): one per game mode and slot */
export interface SquadSlot {
  gameMode: number;
  slot: bigint;
}

/** the squad being picked */
export interface Squad {
  units: bigint[];
  spells: bigint[];
  /** 0n: none chosen */
  leader: bigint;
}

/** units' kept health in a mode that carries it from battle to battle (towers), by unit definition id */
export type UnitStates = ReadonlyMap<bigint, { alive: boolean; health: number }>;

export interface SquadTarget {
  /** gamedata battleRestriction id (0: none) */
  restriction: number;
  /** what entering costs (none: free) */
  entryCost: { itemId: number; count: number } | null;
  /** the units' kept health (none: every unit fresh): the fallen cannot join, the others show their health */
  unitStates?: UnitStates;
  /**
   * units spent until a time (epoch seconds; an expedition's heroes used today): they cannot join (refused as the fallen
   * are), and the picker lists them after the others, ineligible, with the time left
   */
  cooldowns?: ReadonlyMap<bigint, bigint>;
  /** spells the mode lets be used once (raids: the spells used this raid), left out of the squad select */
  usedSpells?: ReadonlySet<bigint>;
  /** the only units and spells the mode lets in (by definition id; none: every one the restriction allows) */
  whitelist?: { units: ReadonlySet<bigint>; spells: ReadonlySet<bigint> };
  /** the mode's own squad view (none: the standard one) */
  view?: SquadView;
  /** where the server saves the squad a start sends, and where the squad select's prefill comes from */
  save: SquadSlot;
  /** the squad the select opens with instead of the prefill from `save` (a club war defense being edited, or none for a new one) */
  squad?: Squad;
  /** the mode's start request for a squad (its squad_save is `save`) */
  request(squad: Squad): SquadRequest & Message;
  /** sends a start request with `send` (the squad select sends it once, through sendOnce): the mode's start RPC through the remote battle route */
  send(session: Session, req: SquadRequest & Message, send: Sender): Promise<{ response: BattleStartResponse; ticket: BattleTicket }>;
  /** how many screens leaving the battle goes back (the battle's own included) */
  back: number;
  /** how the battle ends (none: a campaign battle) */
  mode?: BattleMode;
  /** a campaign battle: its node (its result offers the next node's battle, or this one again) */
  campaign?: Ident;
  /** the mode's own parts of the squad select (none: the plain squad select) */
  extras?: SquadExtras;
}

/** A mode's own squad view: its prefab, where the squad select's parts are in it, and what of it stays hidden. */
export interface SquadView {
  prefab: string;
  paths: SquadPaths;
  hidden: readonly Hidden[];
  /** the mode's own unit and spell list views (the pickers), when it has them */
  lists?: { units: ListView; spells: ListView };
}

/** a list view the squad select's picker opens: its prefab and the panel parts a tap on is not outside */
export interface ListView {
  prefab: string;
  panel: readonly string[];
}

/** what a mode's taps on the squad select can do */
export interface SquadTapContext {
  nav: Nav;
  notice(text: string): void;
  /** an action refused: the alert with its negative sound (src/screens/refusal.ts) */
  refuse(text: string): void;
  redraw(): void;
  /** binds the squad view again (the mode's state changed) and redraws */
  rebind(): void;
  /** taps BATTLE (after a mode's own step, such as a confirmation popup) */
  battle(): void;
  /** asks in the dialog view; `then` runs when the player takes the action, `otherwise` when it is closed without it */
  confirm(text: string, button: string, then: () => void, otherwise?: () => void): void;
  /** says `text` in the OK dialog; `then` runs once it is closed (OK or the scrim) */
  alert(text: string, then: () => void): void;
  /** keeps drawing while `t` (a tween of the squad select's views, on the motion clock) plays */
  play(t: Tween): void;
  /**
   * shows these versions of the player's units and spells from now on (the slots, the unit picker, the spell list),
   * e.g. the collection raised to its best (`bolstered`: the squad's slots then carry the view's bolster effects);
   * resolves once they are drawn
   */
  useCollection(units: Unit[], spells: Spell[], bolstered?: boolean): Promise<void>;
  /** the nodes of the squad view under the tap, topmost first */
  onSquad: UiNode[];
  /**
   * the mode's extra view (its index in SquadExtras.load's list) that takes the press, as the event system finds it
   * (its topmost graphic with a raycast target; a bare root drawn over the screen takes nothing); null: none of them
   */
  pressedExtra: number | null;
  /** fetches the images the scene's views draw now that it does not hold yet (a mode's views rebound), then redraws */
  showImages?(): Promise<void>;
}

/**
 * A start that opens no battle (the arena's matchmaking CANCEL, a battle another member holds): the message says why,
 * as the squad select's notice, or, with `afterDialog`, in the OK dialog (`afterDialog` runs once it is closed).
 */
export class StartCancelled extends Error {
  constructor(
    message: string,
    readonly afterDialog?: () => void,
  ) {
    super(message);
    this.name = "StartCancelled";
  }
}

/** What a mode adds to its squad select (the arena lobby, the tournament's opponent row, the defense's SET). */
export interface SquadExtras {
  /** views drawn over the squad view, under the unit picker and the header, loaded and bound with the scene */
  load?(session: Session): Promise<UiTree[]>;
  /** binds the mode's parts onto the squad view after each rebind of it */
  bindSquad?(squad: UiTree, picked: Squad): void;
  /** a unit picked (or put back) in the unit picker, or a spell picked in the spell list: the squad after it */
  listPicked?(picked: Squad): void;
  /** what BATTLE says before the squad's own checks when the mode does not let it start now (null: it may) */
  battleRefusal?(): string | null;
  /** a tap on the extra views (per view, the nodes under the tap, topmost first); true: the tap was taken */
  tap?(on: UiNode[][], ctx: SquadTapContext): boolean;
  /**
   * runs when BATTLE is tapped with a valid squad, before the start goes out (the summoner showdown's join, stamina
   * refresh, confirmation); false: no start now
   */
  beforeStart?(session: Session, squad: Squad, ctx: SquadTapContext): Promise<boolean>;
  /** what BATTLE does instead of starting a battle (the tournament defense: the squad saved as it, then back) */
  set?(session: Session, squad: Squad): Promise<void>;
  /** a popup shown while the start is out, whose cancel button calls the start off (the arena's matchmaking) */
  waiting?: SquadWaiting;
  /**
   * runs once the squad select has loaded: the mode's own clock and pushes (the friendly brawl's countdown starts the
   * battle by itself); returns what stops them when the squad select goes
   */
  attach?(ctx: SquadTapContext): () => void;
}

export interface SquadWaiting {
  view: string;
  /** binds the popup's texts */
  bind(popup: UiTree): void;
  /** the popup's cancel button (a path under its root) */
  cancel: string;
  /** asks the server to call the start off (sent once); the start then answers cancelled */
  onCancel(session: Session): Promise<void>;
}
