// Navigation between the screens of a session: a stack of screen factories. Only the top screen exists; going deeper
// leaves (disposes) the one below, and going back makes it again from its factory, so a screen shows the session's
// current state (the shared player) and holds no bitmaps or 3D objects while it is not shown. A popup view
// (popupView) is the exception: it is drawn over the screen below, which stays alive and shown under it (its own scrim
// dims it), as the original keeps the view under a popup; going back takes the popup off and shows that screen as it is.
import type { App, Screen, Session } from "../app";
import type { InventoryDelta, Player } from "../gen/serverproto_pb";
import type { BattleTicket } from "../net/connection";
import type { PlayerChange } from "../player-change";
import type { Sender } from "../server-requests";
import type { Images } from "../ui/draw";
import type { UiNode, UiTree } from "../ui/tree";
import { abilityUpgradeScreen } from "./ability-upgrade";
import { battleKeepsContent, battleScreen } from "./battle";
import { scrims, STATE_CHANGE } from "./scrims";
import type { BattleRules } from "./battle-rules";
import type { Ident } from "./campaign-data";
import type { Versus } from "./battle-vs";
import { unitDetailsScreen } from "./unit-details";
import { unitGearScreen } from "./unit-gear";
import { namePromptScreen } from "./name-prompt";
import type { ContentUpdates } from "../content-update";

/**
 * Makes a screen; it reaches the session (connection, assets, player, gamedata) and the other screens through `nav`.
 * `popup`: the screen is drawn over the one below it (see popupView).
 */
export type ScreenFactory = ((nav: Nav) => Screen) & { readonly popup?: true; readonly section?: Section; readonly keepsContent?: true };

/** a part of the game a screen belongs to, which a screen deeper in can go back to (Nav.backTo) */
export type Section = "social";

/** `make` as a screen of `section` */
export function sectionScreen(section: Section, make: (nav: Nav) => Screen): ScreenFactory {
  return Object.assign((nav: Nav) => make(nav), { section });
}

/**
 * A screen that is a popup view in the original: it is drawn over the screen below it, which stays alive and shown
 * under it. The screen draws its views over a clear canvas (ViewCanvas `transparent`): its own scrim dims what is
 * under it.
 */
export function popupView(make: (nav: Nav) => Screen): ScreenFactory {
  return Object.assign((nav: Nav) => make(nav), { popup: true as const });
}

/**
 * `make` as a screen the content update does not run on the way into (a squad select, a battle against another
 * player): its factory says so, as the update is decided before the screen is made. The screen made says it too
 * (Screen.keepsContent); Nav reports a factory that does not match its screen.
 */
export function keepingContent(make: (nav: Nav) => Screen): ScreenFactory {
  return Object.assign((nav: Nav) => make(nav), { keepsContent: true as const });
}

interface Entry {
  make: ScreenFactory;
  readonly popup: boolean;
  /** kept when the screen remembers another factory */
  readonly section: Section | undefined;
}

/** What every mode's battle start answers (pve_battle_start, event_battle_start, …: the same three fields). */
export interface BattleStartResponse {
  bootstrapBytes: Uint8Array;
  playerId: bigint;
  inventoryDelta?: InventoryDelta;
  /** the other player of a battle against another player (the battle shows both players) */
  opponent?: Player;
  /** a battle against another player that opens with the VS view: what it shows */
  versus?: Versus;
  /** a raid battle's persistent units per encounter (its boss HUD's total health bar) */
  persistentUnitsPerEncounter?: number[];
  /** an expedition battle's auras: lit in its mutators view (and left out of the hand's aura lists), then dimmed */
  activeAuras?: bigint[];
  inactiveAuras?: bigint[];
}

/**
 * How a battle mode ends on the game server: its end RPC (retried while the battle server has not reported), what the
 * answer changed in the player, the rewards the result view lists and the stars the victory view shows.
 */
export interface BattleMode<R = unknown> {
  /** sends the end RPC with `send` (the battle screen sends it once, through sendOnce) */
  end(session: Session, won: boolean, stars: number, report: BattleReport | undefined, send: Sender): Promise<R>;
  /** what the end changed in the player (applied through Session.applyPlayer) */
  change(response: R, won: boolean, stars: number): PlayerChange;
  /** the rewards the end granted, for the result view */
  delta(response: R | null): InventoryDelta | undefined;
  /** the stars the victory view shows for the engine's count (response null: the end was not confirmed) */
  shownStars(engineStars: number, response: R | null): number;
  /** the mode's own result views (none, or null for this end: the standard victory / defeat view with the rewards) */
  result?(session: Session, end: BattleOutcome<R>): Promise<BattleResultView | null>;
  /**
   * the local player is drawn on team 0's side when it plays on another team (PvP-style modes: every battle x is
   * negated); other modes draw the battle as it is
   */
  reversedPositions?: boolean;
  /** what the battle screen allows in this mode (rounds, speed, menu, forfeit, pause, emotes): every mode names them */
  rules: BattleRules;
  /** a raid battle: its index and the raid's enemies in its other battles (the boss HUD's total health bar) */
  raid?: { raidId: bigint; battleIndex: number; others: readonly { battleIndex: number; health: number }[] };
  /** an expedition battle: its own view shows the start's auras */
  expedition?: boolean;
}

/**
 * What the battle says at its end, for end requests that carry it (club_expedition_battle_end): the player's units by
 * their persistent id, alive or not and their health; whether the player forfeited.
 */
export interface BattleReport {
  units: { persistentId: bigint; alive: boolean; health: number }[];
  quit: boolean;
}

/** how a battle ended, for the mode's result views */
export interface BattleOutcome<R = unknown> {
  won: boolean;
  /** neither team won (the winning team the battle names is no team of the battle) */
  draw?: boolean;
  /** what the victory view shows (BattleMode.shownStars) */
  stars: number;
  /** BattleLib_UpdateResult.Reason_ac53 */
  reason: number;
  /** the end RPC's answer (null: the end was not confirmed) */
  response: R | null;
}

/** A battle's result views: drawn over the battle in order (the last on top), with their own taps. */
export interface BattleResultView {
  trees: UiTree[];
  images: Images;
  /** the node that leaves the battle now (CONTINUE of the view on top) */
  continueNode(): UiNode;
  /** the button that offers the battle again, when the view shows one (for tests) */
  againNode?(): UiNode | null;
  /**
   * a tap on the result (the nodes under it, topmost first): "leave" leaves the battle, "redraw" shows a change, `open`
   * leaves the battle and opens that screen, `over` opens that popup over the result (the battle stays under it), `refuse` says why a button that is greyed out refuses,
   * `run` does what the button does with the navigation (a request whose answer decides where to go: `leave` leaves
   * the battle, `refuse` says a refusal over the result)
   */
  tap(on: readonly UiNode[]): "leave" | "redraw" | { open: ScreenFactory } | { over: ScreenFactory } | { refuse: string } | { run: (ctx: ResultContext) => void } | undefined;
  /** what the views show, for tests */
  texts(): Record<string, unknown>;
  /** the view whose world (its camera, the 3D effects it films and its world canvas behind them) shows under it: its
   *  bundle, prefab and tree */
  world?: { bundle: string; prefab: string; tree: UiTree };
}

/** what a result view's button that runs something gets (BattleResultView.tap's `run`) */
export interface ResultContext {
  nav: Nav;
  /** leaves the battle (as CONTINUE does) */
  leave(): void;
  /** says a refusal over the result */
  refuse(text: string): void;
  /**
   * a cost in an energy the player is short of: its refresh popup opens over the result and true comes back (the
   * button's action waits for another tap); enough, or not an energy: false
   */
  energyShort(cost: { itemId: number; count: number }): Promise<boolean>;
}

/** A battle the server started: what the battle screen needs (the battle server ticket, the start response). */
export interface BattleStart {
  ticket: BattleTicket;
  response: BattleStartResponse;
  /** how many screens leaving the battle goes back (the battle's own included): to where its mode shows progress */
  back?: number;
  /** how the battle ends on the game server (none: a campaign battle, pve_battle_end) */
  mode?: BattleMode;
  /** a campaign battle: its node (its result offers the next node's battle, or this one again) */
  campaign?: Ident;
}

export class Nav {
  private readonly stack: Entry[] = [];
  /** the entries whose screens are shown, bottom first (the app shows their screens in this order) */
  private readonly shown: Entry[] = [];
  /** the screen a started battle opens (every mode's squad select hands its started battle here) */
  battle: (start: BattleStart) => ScreenFactory = (start) => (battleKeepsContent(start) ? keepingContent((nav) => battleScreen(nav, start)) : (nav) => battleScreen(nav, start));

  /**
   * the unit details a collection card opens: `cycle` is the collection's units in the order it shows them (the
   * details' prev / next step through it), `index` the tapped one
   */
  unit: (cycle: readonly bigint[], index: number) => ScreenFactory = (cycle, index) => (nav) =>
    unitDetailsScreen(nav, cycle, index, {
      gear: (id, slot) => (n) => unitGearScreen(n, id, slot),
      ability: (id, at) => (n) => abilityUpgradeScreen(n, id, at),
    });

  /** the game's content update, run on changes of screen (none: the session runs none, as in tests) */
  contentUpdates: ContentUpdates | null = null;
  /** counts the calls of showTop: a change of screen that waited for the content update goes on only if none came since */
  private showing = 0;

  constructor(private readonly app: App) {}

  get session(): Session {
    return this.app.session;
  }

  /** how many screens deep the player is (1: on the first screen) */
  get depth(): number {
    return this.stack.length;
  }

  /** Starts over with `first` as the only screen (the home screen). */
  start(first: ScreenFactory): void {
    this.stack.length = 0;
    this.push(first);
  }

  /** Goes one screen deeper. */
  push(make: ScreenFactory): void {
    this.stack.push({ make, popup: !!make.popup, section: make.section });
    this.showTop();
  }

  /** Replaces the top screen (e.g. the same view showing another tab): back still returns below it. */
  replace(make: ScreenFactory): void {
    this.stack.pop();
    this.push(make);
  }

  /**
   * Replaces the top screen's factory without making the screen again: going back to it later makes it from this one
   * (a screen that remembers where the player was, e.g. a list's selection, before it opens the next screen).
   */
  remember(make: ScreenFactory): void {
    const top = this.stack[this.stack.length - 1];
    if (top) top.make = make;
  }

  /** Back `steps` screens (at most to the first one); nothing on the first screen. */
  back(steps = 1): void {
    if (this.stack.length < 2) return;
    this.stack.length = Math.max(1, this.stack.length - steps);
    this.showTop();
  }

  /**
   * Back to the nearest screen of `section`, which `make` (a screen of that section) replaces; with none in the
   * stack, back to the first screen and `make` opened over it.
   */
  backTo(section: Section, make: ScreenFactory): void {
    let at = this.stack.length - 1;
    while (at >= 0 && this.stack[at]!.section !== section) at--;
    this.stack.length = at >= 0 ? at : Math.min(1, this.stack.length);
    this.push(make);
  }

  /** Back to the first screen. */
  home(): void {
    if (this.stack.length < 2) return;
    this.stack.length = 1;
    this.showTop();
  }

  /**
   * Makes the screens shown again from their factories: after a setting every screen draws with changed (the graphics
   * level's resolution, the language), the screen under a popup view as well as the popup.
   */
  remake(): void {
    this.app.leave();
    this.shown.length = 0;
    this.showTop();
  }

  log(e: unknown): void {
    this.app.log(e);
  }

  /**
   * Shows the top screen: the screen it is drawn over (the nearest below that is no popup view) and the popup views
   * from there up. Screens already shown that stay are kept as they are; the others go (the topmost first) before the
   * missing ones are made, so their bitmaps are freed first.
   */
  private showTop(): void {
    // the server asks for the name prompt: the screen asked for gives way to it (home stays under it)
    const top = this.stack.length - 1;
    if (this.app.hasSession && this.session.namePromptDue && top >= 0 && this.stack[top]!.make !== namePromptScreen) {
      const entry = { make: namePromptScreen, popup: false, section: undefined };
      if (top === 0) this.stack.push(entry);
      else this.stack[top] = entry;
    }
    let base = this.stack.length - 1;
    while (base > 0 && this.stack[base]!.popup) base--;
    const want = this.stack.slice(base);
    let keep = 0;
    while (keep < this.shown.length && keep < want.length && this.shown[keep] === want[keep]) keep++;
    this.app.uncover(this.shown.length - keep);
    this.shown.length = keep;
    this.makeShown(want, ++this.showing, -1);
  }

  /**
   * Makes the screens of `want` not shown yet, bottom first. A change of screen (not a popup view over one) runs the
   * content update first when it is due, and the screen is made once the update has finished (the change of screen's
   * scrims show meanwhile), unless another change of screen came since. `updated`: the entry whose update ran.
   */
  private makeShown(want: readonly Entry[], showing: number, updated: number): void {
    for (let i = this.shown.length; i < want.length; i++) {
      const entry = want[i]!;
      const update = !entry.popup && i !== updated ? this.contentUpdates?.screenChanged(entry.make) : null;
      if (update) {
        if (!this.shown.length) scrims.show(STATE_CHANGE);
        void update
          .catch((e: unknown) => this.log(e))
          .finally(() => {
            if (showing === this.showing) this.makeShown(want, showing, i);
          });
        return;
      }
      const screen = entry.make(this);
      if (!entry.popup && !!screen.keepsContent !== !!entry.make.keepsContent)
        this.log(new Error(`a screen that ${screen.keepsContent ? "keeps" : "does not keep"} the content was opened from a factory that says otherwise: wrap its factory in keepingContent() exactly when the screen says keepsContent (the content update is decided before the screen is made)`));
      if (this.shown.length) this.app.cover(screen);
      else this.app.show(screen);
      this.shown.push(entry);
    }
  }
}
