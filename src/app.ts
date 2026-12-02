// The app shell: one screen at a time in the page's root element, and the session the screens after the connect screen
// share (owned here: ending it closes its connection and asset worker).
import { pipelines } from "./three/pipeline-assets";
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Assets } from "./content/assets";
import { sound } from "./audio/sound";
import { fonts } from "./ui/font-store";
import { materials, useDefaultShader } from "./ui/materials";
import { Gamedata } from "./content/gamedata";
import type { Loc } from "./content/loc";
import { CampaignProgressSchema, ChatMessageSchema, ContextualMessageUnlockedMessageSchema, AgeGateStatusMessageSchema, ClubMemberRoleChangedDynamicMessageSchema, DynamicMessageType, EventUnlockedSchema, LockableFeatureUpdatedSchema, PlayerActivitySchema, PlayerCollectionPowerUpdatedSchema, PlayerRequestSchema, ShowVipProfileBgUpdatedSchema, PlayerVipStatusUpdatedDynamicMessageSchema, PlayerResponseSchema, SpecialOfferDynamicMessageSchema, type DynamicMessage, type EarnedLeaderboardChallengePoints, type PassportSeasonLevelUp, type Player } from "./gen/serverproto_pb";
import { activeBadges, useBadges } from "./badges/apply";
import { fetchBadgeInputs } from "./badges/feeds";
import { BadgeModel } from "./badges/model";
import { ChatLog } from "./chat-log";
import type { Connection } from "./net/connection";
import { serverClock } from "./net/server-clock";
import { applyChange, type PlayerChange } from "./player-change";
import { RequestsInFlight } from "./requests-in-flight";
import { chatLine } from "./chat-lines";
import { globalBackdrop } from "./screens/backdrop";
import { scrims } from "./screens/scrims";
import { loadTweenDefaults } from "./motion/ease";
import { loadLineBreaking } from "./ui/text-layout";
import { sceneImages } from "./screens/view-canvas";
import { NO_SCRIM, bindConnection, read } from "./server-requests";
import { countsBefore, newItemsOf, noteNew } from "./screens/new-items";
import { CARD_UNLOCK_TABLES, noteCardUnlocks, type CardUnlocks } from "./screens/card-unlocks";
import { SpecialOffers } from "./screens/special-offers";
import { maintenanceText } from "./screens/maintenance";
import { needsNamePrompt } from "./player-change";
import { ServerMaintenanceModeDynamicMessageSchema } from "./gen/serverproto_pb";

/** what a session's screens may use of its connection: no call (read / sendOnce send, src/server-requests.ts) */
export type SessionConnection = Omit<Connection, "call" | "remoteBattleStart">;

export interface Screen {
  readonly el: HTMLElement;
  /** stop timers, observers and requests, free images */
  dispose(): void;
  /** false: the screen's game state does not show the global backdrop under it (screens/backdrop.ts); others do */
  readonly globalBackdrop?: false;
  /**
   * a popup view went over this screen (true) or the last one over it went (false): the screen stays shown under it
   * and may change what it shows meanwhile (screens/nav.ts popupView)
   */
  covered?(on: boolean): void;
  /** the game's content update does not run on the way into this screen (content-update.ts); its factory says so too (nav.ts keepingContent) */
  readonly keepsContent?: true;
}

/** what a toast is shown for (screens/toasts.ts) */
export type ToastEvent = { kind: "power"; from: bigint; to: bigint; player: Player } | { kind: "contestPoints"; earned: EarnedLeaderboardChallengePoints[] };

/** A logged-in player with the content set at hand. */
export class Session {
  private fetched: Promise<Player> | undefined;
  /** the player once fetched (the same object player() gives) */
  private current: Player | undefined;
  private gd: Promise<Gamedata> | undefined;
  private stopPushes: (() => void) | undefined;
  private readonly listeners = new Set<() => void>();
  /** the requests out that change the player (one per unit): screens opened again see them out */
  readonly requests = new RequestsInFlight();
  /** the club chat the player fetch brought and the server's chat pushes since */
  readonly chat = new ChatLog();
  /** the red badges' counts (badges/model.ts): every drawn view's badges follow it */
  readonly badges: BadgeModel = new BadgeModel(this);
  private badgesStarted = false;

  /** the connection's pushes, gamedata and lifetime; its requests go out through src/server-requests.ts alone */
  readonly conn: SessionConnection;

  constructor(
    conn: Connection,
    readonly assets: Assets,
    readonly loc: Loc,
  ) {
    this.conn = conn;
    serverClock.reset(); // a new login: the server says its time again with the player
    bindConnection(this, conn, scrims); // the requests show the loading scrim as the original shows it at each
    useBadges(this.badges);
    fonts.use(assets); // the labels' font assets load through the session's assets
    materials.use(assets); // the graphics' materials
    sound.use(assets); // and the sounds
    // the app package's backdrop and scrims, when it is imported (the screens draw without them meanwhile)
    void globalBackdrop.load(assets, (tree) => sceneImages(assets, [tree])).catch((e: unknown) => console.warn("backdrop did not load", e));
    void scrims.load(assets).catch((e: unknown) => console.warn("scrims did not load", e));
    // the 3D cameras' pipeline assets of every graphics level, from the app package
    void pipelines.load(assets).catch((e: unknown) => console.warn("pipeline assets did not load", e));
    // the tween engine's defaults as the app package's tween settings set them
    void loadTweenDefaults(assets).catch((e: unknown) => console.warn("tween settings did not load", e));
    // TextMesh Pro's East Asian line breaking rules as the app package's text settings name them
    void loadLineBreaking(assets).catch((e: unknown) => console.warn("line breaking rules did not load", e));
    // the canvas's default material draws with the app package's own UI/Default when there is one
    void (async () => (await assets.hasPlayerData()) && useDefaultShader(await assets.playerShader("UI/Default")))().catch((e: unknown) => console.warn("UI/Default did not load", e));
  }

  /** the server asks for the name prompt (the player's age gate status): the next change of screen opens it (Nav) */
  namePromptDue = false;

  /**
   * The player, fetched from the server once per session and shared by every screen: a screen that changes it on the
   * server (level up, gear) applies the response to this object. A failed fetch is not kept: the next call tries again.
   */
  player(): Promise<Player> {
    this.stopPushes ??= this.conn.onPush((m) => this.onPush(m));
    if (!this.badgesStarted) {
      this.badgesStarted = true;
      queueMicrotask(
        () =>
          void this.badges
            .start()
            .then(() => fetchBadgeInputs(this, { log: (e) => console.error(e) })) // what the badges count besides the player
            .catch(() => (this.badgesStarted = false)),
      );
    }
    return (this.fetched ??= (async () => {
      const res = await read(this, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
      if (!res.player) throw new Error("the server sent no player");
      serverClock.sync(res.syncTime);
      this.namePromptDue = needsNamePrompt(res.player);
      this.chat.reset(res.chatHistory.flatMap((m) => chatLine(m, this.loc) ?? []));
      this.current = res.player;
      return res.player;
    })().catch((e: unknown) => {
      this.fetched = undefined;
      throw e;
    }));
  }

  /** The shared player as fetched so far (none before the first fetch has come back). */
  playerNow(): Player | undefined {
    return this.current;
  }

  /**
   * Applies what the server changed (an RPC response's inventory delta, campaign progress) to the shared player. The
   * one place screens change the player: they never edit it themselves.
   */
  async applyPlayer(change: PlayerChange): Promise<void> {
    const player = await this.player();
    this.noteSkins(player, change);
    applyChange(player, change);
    this.namePromptDue = needsNamePrompt(player);
    this.noteCardUnlocks(player, change);
    const earned = change.delta?.earnedLcPoints ?? [];
    if (earned.length) this.toast({ kind: "contestPoints", earned });
    const tiers = change.delta?.passportSeasonLevelUp;
    // a payout while one is still pending adds its rewards to it (one popup shows both, as the original's does)
    const held = this.pendingPassportLevelUp?.inventoryDelta;
    if (tiers && held && tiers.inventoryDelta) held.items.push(...tiers.inventoryDelta.items);
    else if (tiers) this.pendingPassportLevelUp = tiers;
    this.tell();
  }

  /**
   * The passholder tiers the last change paid out, until a screen shows them (its level-up popup takes them with
   * takePassportLevelUp): the passholder screens, the home screen and the pack opening show it.
   */
  pendingPassportLevelUp: PassportSeasonLevelUp | undefined;

  /** The pending passholder level up, now shown (none left pending). */
  takePassportLevelUp(): PassportSeasonLevelUp | undefined {
    const up = this.pendingPassportLevelUp;
    this.pendingPassportLevelUp = undefined;
    return up;
  }

  /**
   * Asks the server for the player again and applies it to the shared player (screens keep the same object), with the
   * chat history it brings: after the player's club changed (the new club's chat; the server may also have rolled the
   * day over). The player object stays the same, but its fields are replaced: lists (inventory, activities, …) are new
   * arrays, so a screen must read them from the player again rather than keep one it took before.
   */
  async refresh(): Promise<void> {
    const res = await read(this, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
    if (!res.player) throw new Error("the server sent no player");
    serverClock.sync(res.syncTime);
    this.chat.reset(res.chatHistory.flatMap((m) => chatLine(m, this.loc) ?? []));
    await this.applyPlayer({ whole: res.player });
  }

  /** Calls `fn` after each change to the shared player (a response applied, a push), until the returned function is called. */
  onPlayerChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private readonly toastListeners = new Set<(e: ToastEvent) => void>();

  /** Hears what the toasts show: a collection score raised, contest points earned; returns the unsubscribe. */
  onToast(fn: (e: ToastEvent) => void): () => void {
    this.toastListeners.add(fn);
    return () => this.toastListeners.delete(fn);
  }

  private toast(e: ToastEvent): void {
    for (const fn of [...this.toastListeners]) fn(e);
  }

  private readonly maintenanceListeners = new Set<(text: string) => void>();

  /** Hears the server say it is under maintenance (the dialog's text); returns the unsubscribe. */
  onMaintenance(fn: (text: string) => void): () => void {
    this.maintenanceListeners.add(fn);
    return () => this.maintenanceListeners.delete(fn);
  }

  private tell(): void {
    for (const fn of [...this.listeners]) fn();
  }

  /**
   * server pushes that change the player: battles a campaign win opened, event tiers and statuses, quest progress (before the player is
   * fetched, the fetch brings them)
   */
  private onPush(m: DynamicMessage): void {
    if (m.type === DynamicMessageType.SERVER_MAINTENANCE_MODE_DYNAMIC_MESSAGE) {
      const text = maintenanceText(fromBinary(ServerMaintenanceModeDynamicMessageSchema, m.payload), this.loc);
      if (text) for (const fn of [...this.maintenanceListeners]) fn(text);
      return;
    }
    if (m.type === DynamicMessageType.CHAT_DYNAMIC_MESSAGE) {
      const line = chatLine(fromBinary(ChatMessageSchema, m.payload), this.loc);
      return line ? this.chat.add(line) : undefined;
    }
    if (m.type === DynamicMessageType.SPECIAL_OFFER_UPDATED_DYNAMIC_MESSAGE) {
      const offers = fromBinary(SpecialOfferDynamicMessageSchema, m.payload);
      this.specialOffers.set(offers.storeItems); // the offers the placements' popups show
      return this.badges.offerStorePacks(offers.availableStoreItemIds); // the store's new packs
    }
    if (m.type === DynamicMessageType.LOCKABLE_FEATURE_UPDATED_DYNAMIC_MESSAGE) {
      const unlocked = fromBinary(LockableFeatureUpdatedSchema, m.payload).updatedFeatures.filter((f) => f.isUnlocked);
      this.badges.unlockedFeatures(unlocked.map((f) => Number(f.featureIndex))); // newly unlocked features' badges
    }
    const change = pushedChange(m);
    if (!change) return;
    this.fetched?.then(
      (p) => {
        this.noteSkins(p, change);
        const power = p.collectionPower;
        applyChange(p, change);
        this.noteCardUnlocks(p, change);
        const to = change.profile?.collectionPower;
        if (to !== undefined && to > power) this.toast({ kind: "power", from: power, to, player: p });
        this.tell();
      },
      () => {}, // the fetch failed: the next one brings the server's state
    );
  }

  /**
   * What a change brings that is new (skins, emotes, talismans: new-items.ts) is marked as not looked at yet (their red
   * dots): the counts are taken before the change applies, so a later change cannot hide a new item.
   */
  private noteSkins(player: Player, change: PlayerChange): void {
    const items = change.delta?.items;
    if (!items?.length) return;
    const before = countsBefore(player, items);
    void this.gamedata("unit", "inventoryItem")
      .then((gd) => {
        noteNew(player.id, newItemsOf(items, before, gd));
        this.badges.refresh();
      })
      .catch(() => {});
  }

  /** the units and spells the card unlock tracker shows on the next home entry (screens/card-unlocks.ts) */
  readonly cardUnlocks: CardUnlocks = { units: [], spells: [] };
  /** the server's special offers (its latest push) and the ones silenced this session */
  readonly specialOffers = new SpecialOffers();

  /** after a change with items is applied: what it makes newly unlockable waits for the tracker */
  private noteCardUnlocks(player: Player, change: PlayerChange): void {
    const items = change.delta?.items;
    if (!items?.length) return;
    void this.gamedata(...CARD_UNLOCK_TABLES)
      .then((gd) => noteCardUnlocks(this.cardUnlocks, player, items, gd))
      .catch(() => {});
  }

  /** The session's gamedata, with at least the named tables loaded (each fetched from the asset worker once). */
  async gamedata(...tables: string[]): Promise<Gamedata> {
    const gd = await (this.gd ??= Gamedata.load(this.assets, this.loc).catch((e: unknown) => {
      this.gd = undefined;
      throw e;
    }));
    await gd.use(...tables);
    return gd;
  }

  dispose(): void {
    if (activeBadges() === this.badges) useBadges(undefined);
    this.badges.dispose();
    this.listeners.clear();
    this.toastListeners.clear();
    this.stopPushes?.();
    this.conn.close();
    sound.release(this.assets);
    globalBackdrop.unload();
    useDefaultShader(undefined);
    scrims.unload();
    this.assets.close();
  }
}

/** What a server push changes in the player; none for pushes about other things. */
function pushedChange(m: DynamicMessage): PlayerChange | undefined {
  switch (m.type) {
    case DynamicMessageType.CAMPAIGN_PROGRESS_DYNAMIC_MESSAGE:
      return { campaignProgress: [fromBinary(CampaignProgressSchema, m.payload)] };
    case DynamicMessageType.EVENT_UNLOCKED_DYNAMIC_MESSAGE: {
      const u = fromBinary(EventUnlockedSchema, m.payload);
      return { eventProgress: u.progress, eventStatuses: u.status };
    }
    case DynamicMessageType.PLAYER_ACTIVITY_DYNAMIC_MESSAGE:
      return { activities: [fromBinary(PlayerActivitySchema, m.payload)] };
    case DynamicMessageType.PLAYER_COLLECTION_POWER_DYNAMIC_MESSAGE:
      return { profile: { collectionPower: fromBinary(PlayerCollectionPowerUpdatedSchema, m.payload).collectionPower } };
    case DynamicMessageType.SHOW_VIP_PROFILE_BG_DYNAMIC_MESSAGE:
      return { profile: { showVipProfileBg: fromBinary(ShowVipProfileBgUpdatedSchema, m.payload).showVipProfileBg } };
    case DynamicMessageType.CLUB_MEMBER_ROLE_CHANGED_DYNAMIC_MESSAGE:
      return { club: { role: fromBinary(ClubMemberRoleChangedDynamicMessageSchema, m.payload).newClubRole } };
    case DynamicMessageType.LOCKABLE_FEATURE_UPDATED_DYNAMIC_MESSAGE:
      return { features: fromBinary(LockableFeatureUpdatedSchema, m.payload).updatedFeatures.map((f) => ({ feature: f.featureIndex, unlocked: f.isUnlocked })) };
    case DynamicMessageType.CONTEXTUAL_MESSAGE_UNLOCK_DYNAMIC_MESSAGE: {
      const u = fromBinary(ContextualMessageUnlockedMessageSchema, m.payload);
      return { guideGroups: { unlocked: u.unlockedMessageGroupIds, completed: u.autoCompletedExistingMessageGroupIds } };
    }
    case DynamicMessageType.AGE_GATE_STATUS_DYNAMIC_MESSAGE:
      return { ageGate: fromBinary(AgeGateStatusMessageSchema, m.payload).status };
    case DynamicMessageType.PLAYER_VIP_STATUS_UPDATED_DYNAMIC_MESSAGE:
      return { vipExpire: fromBinary(PlayerVipStatusUpdatedDynamicMessageSchema, m.payload).expireTimestamp };
    default:
      return undefined;
  }
}

export class App {
  /** the screens shown, bottom first: one screen, with the popup views drawn over it (screens/nav.ts) */
  private readonly layers: Screen[] = [];
  private active: Session | undefined;

  constructor(private readonly root: HTMLElement) {}

  /** a session runs (the connect screen comes before one) */
  get hasSession(): boolean {
    return this.active !== undefined;
  }

  /** The current session (the screens after the connect screen run in one). */
  get session(): Session {
    if (!this.active) throw new Error("no session: connect first");
    return this.active;
  }

  /** Starts a session; the previous one ends. */
  begin(session: Session): void {
    this.active?.dispose();
    this.active = session;
  }

  /** Ends the session, if any. */
  end(): void {
    const s = this.active;
    this.active = undefined;
    s?.dispose();
  }

  /** the screens shown, bottom first (a screen and the popup views over it) */
  shownScreens(): readonly Screen[] {
    return this.layers;
  }

  /** Disposes every screen shown, leaving the page empty until the next show(). */
  leave(): void {
    this.uncover(this.layers.length);
  }

  /** Replaces the screens shown with `screen`. */
  show(screen: Screen): void {
    this.leave();
    globalBackdrop.shown = screen.globalBackdrop !== false;
    this.layers.push(screen);
    this.root.replaceChildren(screen.el);
    scrims.untilReady(screen.el); // a change of screen: the loading scrims until it is ready
  }

  /** Disposes `screen` wherever it is among the screens shown (a dialog that closes under a later cover). */
  uncoverScreen(screen: Screen): void {
    const i = this.layers.indexOf(screen);
    if (i < 0) return;
    if (i === this.layers.length - 1) return this.uncover(1);
    this.layers.splice(i, 1);
    screen.dispose();
    screen.el.remove();
  }

  /** Shows `screen` over the screens shown, which stay as they are under it. */
  cover(screen: Screen): void {
    this.layers.at(-1)?.covered?.(true);
    this.layers.push(screen);
    this.root.append(screen.el);
  }

  /** Disposes the `count` topmost screens shown (the latest first). */
  uncover(count: number): void {
    if (count <= 0 || !this.layers.length) return;
    for (let i = 0; i < count && this.layers.length; i++) {
      const top = this.layers.pop()!;
      top.dispose();
      top.el.remove();
    }
    this.layers.at(-1)?.covered?.(false);
  }

  /** The page is going away: the screens, then the session. */
  dispose(): void {
    this.leave();
    this.end();
  }

  /**
   * A failure: logged, as the original's request failure handlers log (a request the connection cannot carry shows
   * the connection failure dialog from the connection itself: connect.ts).
   */
  log(e: unknown): void {
    console.error(e);
  }
}
