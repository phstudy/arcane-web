// The session's badge model: the state every badge counts from (the shared player, the gamedata, what screens fetched,
// the browser's marks), counted again after each change to the player (responses, pushes), each input a screen sets
// and each mark; the counts of one state are kept until the next. Listeners (the drawn screens) redraw on a change.
import type { Gamedata } from "../content/gamedata";
import { featureId } from "../content/lockable-features";
import type { LimitedTimeArena, Player } from "../gen/serverproto_pb";
import { readNew } from "../screens/new-items";
import { addTo, MarkStore, offerPacks, pruneMarks, type KeptMarks, type LiveMarks } from "./marks";
import { arenaViewKeys, BADGE_RULES, BADGE_TABLES, calendarDay, type BadgeContext, type BadgeInputs, type BadgeMarks, type BadgeRule, type BadgeState } from "./rules";
import { sourcesOf } from "./sources";
import { serverNow } from "../net/server-clock";
import { usableGear } from "../screens/unit-upgrades";

/** what the model needs of the session */
export interface BadgeSession {
  player(): Promise<Player>;
  gamedata(...tables: string[]): Promise<Gamedata>;
  onPlayerChange(fn: () => void): () => void;
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** the features whose unlock marks a badge source until their screen opens (clubs, shipments, talismans) */
const MARKED_FEATURES = ["CLUBS", "SHIPMENTS", "PINS"].map(featureId);

export class BadgeModel {
  private player: Player | undefined;
  private gd: Gamedata | undefined;
  private readonly inputs: BadgeInputs = {};
  private state: BadgeState | undefined;
  private readonly counts = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  private stop: (() => void) | undefined;
  private readonly kept: MarkStore;
  /** the marks as last read from the storage (read again after each change: refresh) */
  private marksRead: BadgeMarks | undefined;
  /** the gear pieces a unit of the player's can use, as of the last change (usableGear) */
  private gear: ReadonlySet<number> | undefined;
  /** mark changes asked for before the player (its account) was loaded */
  private pending: ((k: KeptMarks) => void)[] = [];

  constructor(
    private readonly session: BadgeSession,
    /** epoch seconds */
    private readonly now: () => number = serverNow,
    private readonly store: Storage | undefined = storage(),
  ) {
    this.kept = new MarkStore(store);
  }

  /** Loads the player and the gamedata the rules read, and follows the player's changes; until loaded, every badge counts none. */
  async start(): Promise<void> {
    this.stop ??= this.session.onPlayerChange(() => this.refresh());
    const [player, gd] = await Promise.all([this.session.player(), this.session.gamedata(...BADGE_TABLES)]);
    this.player = player;
    this.gd = gd;
    for (const fn of this.pending.splice(0)) this.kept.edit(player.id, fn);
    this.prune({ campaigns: new Set(gd.table("campaign").map((c) => Number(c.id))) });
    this.refresh();
  }

  dispose(): void {
    this.stop?.();
    this.listeners.clear();
  }

  /** A screen fetched something badges count (see BadgeInputs). */
  set<K extends keyof BadgeInputs>(key: K, value: BadgeInputs[K]): void {
    this.inputs[key] = value;
    if (key === "raids" && this.inputs.raids) this.prune({ raidAttempts: new Set(this.inputs.raids.statuses.map((r) => r.attemptId)) });
    if (key === "arenas" && this.inputs.arenas) this.prune({ arenas: new Set(this.inputs.arenas.map((a) => String(a.definitionId))) });
    this.refresh();
  }

  /** Drops the marks of what is no longer listed (the caller refreshes). */
  private prune(live: LiveMarks): void {
    if (this.player) this.kept.edit(this.player.id, (k) => pruneMarks(k, live));
  }

  /** Changes the account's marks (kept until the player is loaded) and counts again. */
  private mark(fn: (k: KeptMarks) => void): void {
    if (this.player) this.kept.edit(this.player.id, fn);
    else this.pending.push(fn);
    this.refresh();
  }

  /** The tournament screen opened: an expired cooldown it showed no longer badges. */
  sawTournament(): void {
    const end = this.inputs.tournamentCooldownEnd;
    if (end === undefined || end >= this.now()) return;
    this.mark((k) => (k.tournamentCooldownSeen = end));
  }

  /** The server told which store packs are on offer (the special offer push): the ones not on offer before are new. */
  offerStorePacks(ids: readonly bigint[]): void {
    this.mark((k) => offerPacks(k, ids));
  }

  /** A store tab showed these packs: they are no longer new. */
  sawStorePacks(ids: readonly bigint[]): void {
    const seen = new Set(ids.map(String));
    this.mark((k) => (k.storeNew = (k.storeNew ?? []).filter((id) => !seen.has(id))));
  }

  /** Features were unlocked (the server's push): the ones a badge marks are new until their screen opens. */
  unlockedFeatures(features: readonly number[]): void {
    const marked = features.filter((f) => MARKED_FEATURES.includes(f));
    if (marked.length) this.mark((k) => (k.newFeatures = [...new Set([...(k.newFeatures ?? []), ...marked])]));
  }

  /** A feature's screen opened (the clubs, the shipments): its newly-unlocked mark is cleared. */
  sawFeature(name: string): void {
    const f = featureId(name);
    if (this.player && !this.kept.marks(this.player.id).newFeatures.has(f)) return;
    this.mark((k) => (k.newFeatures = (k.newFeatures ?? []).filter((x) => x !== f)));
  }

  /** The club war screen showed the registration: its end no longer badges. */
  sawClubWarRegistration(): void {
    const end = this.inputs.clubWar?.currentPhaseEndTime;
    if (end) this.mark((k) => (k.clubWarRegistrationSeen = Number(end)));
  }

  /** The club dungeon opened: this dungeon (its week) no longer badges as new. */
  sawClubDungeon(dungeonId: string): void {
    this.mark((k) => (k.clubDungeonSeen = dungeonId));
  }

  /** The club activities showed: they no longer badge until the player's next day. */
  sawClubActivities(): void {
    if (this.player) {
      const day = calendarDay(this.player);
      this.mark((k) => (k.clubActivitiesViewed = day));
    }
  }

  /** The news page opened: its changes until now no longer badge. */
  sawNews(): void {
    const now = Math.ceil(Math.max(this.now(), this.inputs.newsModified ?? 0));
    this.mark((k) => (k.newsOpened = now));
  }

  /** The club requests showed: the item requests made until now no longer badge. */
  sawClubRequests(): void {
    const now = Math.floor(this.now());
    this.mark((k) => (k.clubRequestsSeen = now));
  }

  /** A raid's details showed: its attempt is no longer new. */
  sawRaidAttempt(attemptId: string): void {
    if (attemptId) this.mark((k) => (k.raidAttemptsViewed = addTo(k.raidAttemptsViewed, attemptId)));
  }

  /** An arena event showed: its state now (running, in preview, just reopened) no longer badges. */
  sawArena(arena: LimitedTimeArena): void {
    const keys = arenaViewKeys(arena, this.now());
    if (keys.length) this.mark((k) => (k.arenasViewed = addTo(k.arenasViewed, ...keys)));
  }

  /** A campaign opened: it is no longer new. */
  sawCampaign(id: number): void {
    this.mark((k) => (k.campaignsSeen = [...new Set([...(k.campaignsSeen ?? []), id])]));
  }

  /** Counts again from the current player, inputs and marks (a mark kept elsewhere changed, e.g. a skin looked at). */
  refresh(): void {
    this.state = undefined;
    this.gear = undefined;
    this.marksRead = undefined;
    this.counts.clear();
    for (const fn of [...this.listeners]) fn();
  }

  /**
   * The gear pieces a unit of the player's can use (none before the player is loaded): every item list item marks
   * them, counted again after each change to the player like the badges.
   */
  usableGear(): ReadonlySet<number> {
    if (!this.player || !this.gd) return new Set();
    return (this.gear ??= usableGear(this.player.unitInventory, this.gd.byId("unit"), this.gd.byId("inventoryItem")));
  }

  /** Calls `fn` whenever counts may have changed, until the returned function is called. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private current(): BadgeState | undefined {
    if (!this.player || !this.gd) return undefined;
    const now = Math.floor(this.now());
    if (this.state && this.state.now === now) return this.state;
    this.counts.clear();
    this.marksRead ??= this.marks(this.player.id);
    return (this.state = { player: this.player, gd: this.gd, now, inputs: this.inputs, marks: this.marksRead });
  }

  private marks(account: string): BadgeMarks {
    return { ...this.kept.marks(account), newSkins: readNew("skins", account, this.store), newEmotes: readNew("emotes", account, this.store), newPins: readNew("pins", account, this.store) };
  }

  /** A badge's count: the sum of its sources' counts (0 before the state is loaded). */
  count(mask1: number, mask2: number, ctx: BadgeContext = {}): number {
    const s = this.current();
    if (!s) return 0;
    const key = `${mask1}:${mask2}:${ctx.id ?? ""}:${ctx.index ?? ""}`;
    let n = this.counts.get(key);
    if (n === undefined) {
      n = 0;
      for (const name of sourcesOf(mask1, mask2)) {
        const rule: BadgeRule = BADGE_RULES[name];
        if ("count" in rule) n += rule.count(s, ctx);
      }
      this.counts.set(key, n);
    }
    return n;
  }

  /** Whether any of the badge's sources counts one thing per list item (its list item must give a context). */
  static perItem(mask1: number, mask2: number): boolean {
    return sourcesOf(mask1, mask2).some((name) => {
      const rule: BadgeRule = BADGE_RULES[name];
      return "perItem" in rule && !!rule.perItem;
    });
  }
}
