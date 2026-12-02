// The home screen: the home view with the currency header above it, bound to the player (home-bindings.ts), drawn on
// one canvas over the home world (three/home-world.ts): the scene's floating islands, each world tile standing on its
// island (home-world-icons.ts), the tower being climbed, the event portal showing the marquee event's image.
// COLLECTION opens the roster, BATTLE the battle mode selection (campaigns, PvP), the tournament tile the tournament
// (home-koth.ts), INBOX the inbox (its badge: unread mail, asked of the server once the screen shows), DAILY QUESTS and the quest row the quests; the row's GO follows the quest's deep link and its
// CLAIM takes the quest's rewards here (once: reward-claims.ts). SUMMONER CHALLENGES and LIMITED TIME EVENTS open the
// event screens; their tiles show today's challenges used and the event in the marquee (home-events.ts).
// The passholder button and widget open the passholder season (home-passport.ts); tiers the server paid while the
// player was elsewhere show their popup on arrival.
import { costCheck } from "./cost-check";
import { cancelFrame, nextFrame } from "../frame-rate";
import { headerEnergyTaps } from "./header-energy";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Loc } from "../content/loc";
import {
  ClaimActivityRequestSchema,
  ClaimActivityResponseSchema,
  HomeDailyEventsRequestSchema,
  HomeDailyEventsResponseSchema,
  HomeScheduledEventsRequestSchema,
  HomeScheduledEventsResponseSchema,
  HomeTowerStatusRequestSchema,
  HomeBattleSelectRequestSchema,
  HomeBattleSelectResponseSchema,
  HomeRequestSchema,
  HomeResponseSchema,
  SyncChaptersRequestSchema,
  SyncChaptersResponseSchema,
  HomeClubDonationsRequestSchema,
  HomeClubDonationsResponseSchema,
  HomeClubWarRequestSchema,
  HomeClubWarResponseSchema,
  HomeRaidStatusesRequestSchema,
  HomeRaidStatusesResponseSchema,
  HomeTowerStatusResponseSchema,
  InboxUnreadCountRequestSchema,
  InboxUnreadCountResponseSchema,
  type Player,
} from "../gen/serverproto_pb";
import { refNode, setActive, type UiTree } from "../ui/tree";
import { applyHomeBindings, HOME_BATTLE, HOME_COLLECTION, HOME_VIEW, homeTexts, HUD_VIEW, refreshHudCounts, type HomeTexts } from "./home-bindings";
import { applyHomeQuestBindings, HOME_INBOX, HOME_QUESTS } from "./home-quests";
import { followDeepLink } from "./deep-link";
import { eventScreen } from "./events";
import { applyHomeDailyEvents, applyHomeScheduledEvents, HOME_EVENTS, homeMarqueeTurns } from "./home-events";
import { applyHomeTower, HOME_TOWER, homeTowerText } from "./home-tower";
import { applyHomeRaids, HOME_RAIDS, homeRaidsTexts } from "./home-raids";
import { raidSelectScreen } from "./raids";
import { clubWarScreen } from "./club-war";
import { applyHomeClubWar, applyHomeClubWarLocked, HOME_CLUB_WAR, homeClubWarText } from "./home-club-war";
import { towerSelectScreen } from "./towers";
import { applyHomeKoth, HOME_KOTH, homeKoth, homeKothTexts } from "./home-koth";
import { kothScreen } from "./koth";
import { battleSelectScreen } from "./pvp";
import { inboxScreen } from "./inbox";
import { questsScreen } from "./quests";
import { homeQuest, isComplete } from "./quests-data";
import { claimOnce } from "./reward-claims";
import { popupView, sectionScreen, type Nav, type ScreenFactory } from "./nav";
import { dailyLoginPopup } from "./daily-login";
import { homePopup } from "./home-popups";
import { takeEntryDeepLink } from "./entry-deep-link";
import { deepLinkHasScreen } from "./deep-link";
import { cardUnlockTracker } from "./card-unlock-tracker";
import { waitingCardUnlocks } from "./card-unlocks";
import { guideMessageShowing } from "./guide-runner";
import { rosterScreen } from "./roster";
import { storeScreen } from "./store";
import { featureDisabled, featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import { clubScreen } from "./club-hub";
import { HOME_PROFILE, HOME_SOCIAL, HUD_SETTINGS } from "./home-social";
import { profileScreen } from "./profile";
import { settingsScreen } from "./settings";
import { titleOpening, titleReady } from "./title";
import { HOME_EXCHANGE, HOME_STORE } from "./store-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { applyHomePassport, HOME_PASSPORT, HomeCarousel, homePassport } from "./home-passport";
import { refuse } from "./refusal";
import { rafTicker } from "./tween";
import { packOf, packOpeningScreen } from "./pack-opening";
import { passportScreen } from "./passport";
import { passportLevelUpScreen } from "./passport-level-up";
import { fetchMissingImages } from "./view-parts";
import { LIGHT_SCRIM, NO_SCRIM, read } from "../server-requests";
import { fetchBadgeInputs, setClubWarInput, setEventInputs, setRaidInputs } from "../badges/feeds";
import type { Gamedata } from "../content/gamedata";
import { applyHomeVip, HOME_HUD_TABLES, HOME_VIP } from "./home-hud";
import { bindViewXp } from "./player-xp";
import { applyHomeClubSupport, clubSupportCount, HOME_CLUB_SUPPORT, homeClubSupportText } from "./home-club-support";
import { clubRequestsScreen } from "./club-requests";
import { storeTabId } from "./store-tab-ids";
import { HOME_PLACEMENT, openPlacement } from "./placements";
import { hudFor } from "./hud-config";
import { applyChatPreviewBindings, CHAT_PREVIEW_VIEW, chatPreviewModel, openChatFromPreview, PREVIEW, type ChatPreviewModel } from "./chat-preview";
import type { clubChatScreen } from "./club-chat";
import type { HomeSceneData } from "../content/home-scene";
import { HOME_SCENE_BUNDLE } from "../content/plain";
import { HomeWorld } from "../three/home-world";
import { HOME_WORLD_ICONS, placeWorldIcons } from "./home-world-icons";
import { marquee, marqueeCount } from "./events-data";
import { motion, motionSince, tickMotion } from "../motion/clock";
import { titleEntry, titleTweensOf } from "../motion/recipes";
import { Sequence } from "../motion/tween";
import { serverNow } from "../net/server-clock";
import { homeAsks, type HomeRequest } from "./home-requests";
import { applyHomeBanners, bonusLootExpiry, HOME_BANNERS, homeBannerTexts, offerWallSpecial, type HomeBannerState, type OfferWallSpecial } from "./home-banners";

declare global {
  interface Window {
    /** the popup home opened by itself on entry ("none": none), on pages opened with ?e2e */
    __arcaneHomePopup?: string;
    /** what the home screen shows for the player, set once it is drawn, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneHome?: HomeTexts & {
      tower?: string | null;
      koth?: ReturnType<typeof homeKothTexts>;
      raids?: ReturnType<typeof homeRaidsTexts>;
      clubWar?: string | null;
      /** the club requests gift box's count (null: hidden) */
      clubSupport?: string | null;
      /** the home world: loaded, the tower variant shown, whether the portal has the event's image */
      world?: { shown: boolean; tower: number; portal: boolean };
      /** the passholder widget's carousel: its cards, the one shown, the buy button shown */
      carousel?: ReturnType<HomeCarousel["texts"]>;
      /** home's view and HUD are shown (under the launch's title: only once its case has opened) */
      views?: boolean;
    };
  }
}

export interface HomeScene extends Scene {
  /** drawn in order: the home view, the header over it, the chat preview (when loaded) */
  trees: [home: UiTree, hud: UiTree, ...chat: UiTree[]];
  /** what the chat preview shows (the channel its tap opens): bound again when the chat changes */
  chat?: ChatPreviewModel;
}

/**
 * Loads the views, binds them to the player and fetches what they draw. With the gamedata (`gd`): the header's
 * energies, the XP bar and the player's avatar; with the chat preview's model (`chat`, see chat-preview.ts): the preview over the home view.
 */
export async function loadHome(
  assets: Pick<Assets, "prefab" | "image" | "named">,
  loc: Loc,
  player: Player,
  extra: { gd?: Gamedata; now?: number; chat?: ChatPreviewModel } = {},
): Promise<HomeScene> {
  const [home, hud, chat] = await Promise.all([assets.prefab(HOME_VIEW), assets.prefab(HUD_VIEW), extra.chat ? assets.prefab(CHAT_PREVIEW_VIEW) : null]);
  // without the gamedata (a test's bare views): no header items
  const header = extra.gd ? await hudFor(assets, extra.gd, player, "home") : { shown: { back: false, right: "settings" as const, items: [] }, icons: new Map() };
  applyHomeBindings({ home, hud }, player, loc, header);
  if (extra.gd) await bindViewXp(assets, home.root, extra.gd, player, loc);
  applyHomeVip(home, player, extra.now ?? serverNow(), loc);
  applyHomeQuestBindings(home, player, loc);
  if (chat) applyChatPreviewBindings(chat, extra.chat!);
  const trees: HomeScene["trees"] = chat ? [home, hud, chat] : [home, hud];
  return { trees, images: await sceneImages(assets, trees), ...(extra.chat ? { chat: extra.chat } : {}) };
}

/** the scene for the session's player: the player from the session, the views from the content set */
async function loadForSession(session: Session, now: number): Promise<HomeScene> {
  const [player, gd] = await Promise.all([session.player(), session.gamedata(...HOME_HUD_TABLES)]);
  return loadHome(session.assets, session.loc, player, { gd, now, chat: chatPreviewModel(session, player) });
}

export interface HomeOptions {
  load?: (session: Session) => Promise<HomeScene>;
  /** the screen COLLECTION opens (the roster) */
  collection?: ScreenFactory;
  /** the screen BATTLE opens (the battle mode selection) */
  battle?: ScreenFactory;
  /** the screen INBOX opens */
  inbox?: ScreenFactory;
  /** the screen DAILY QUESTS opens */
  quests?: ScreenFactory;
  /** the screens SUMMONER CHALLENGES and LIMITED TIME EVENTS open */
  dailyEvents?: ScreenFactory;
  scheduledEvents?: ScreenFactory;
  /** the time in epoch seconds (the events tile's timer) */
  now?: () => number;
  /** the screen STORE opens */
  store?: ScreenFactory;
  /** the tournament (the tournament tile) */
  koth?: ScreenFactory;
  /** the club war (the Club War tile) */
  clubWar?: ScreenFactory;
  /** the tower select (the Tower tile) */
  towers?: ScreenFactory;
  /** club adventures (the club adventures tile) */
  raids?: ScreenFactory;
  /** the screen the avatar opens (the player's profile) */
  profile?: ScreenFactory;
  /** the screen the club house opens (the social section, on its CLUB tab) */
  social?: ScreenFactory;
  /** the club's requests (home's club requests gift box) */
  clubRequests?: ScreenFactory;
  /** the screen the header's settings button opens */
  settings?: ScreenFactory;
  /** the popup home opens by itself while today's daily login reward waits */
  dailyLogin?: ScreenFactory;
  /** the same popup on a purchased calendar whose next reward waits */
  dailyReward?: (rewardId: bigint) => ScreenFactory;
  /** the chat the chat preview's tap opens (the social section's CHAT tab) */
  chat?: typeof clubChatScreen;
  /** the passholder season (the passholder button and widget) */
  passport?: ScreenFactory;
  /** the home world's scene (null: none, the plain background shows) */
  world?: (session: Session) => Promise<HomeSceneData | null>;
  /** milliseconds of a steady clock (the world's idle motions) */
  clock?: () => number;
}

/** the home view's and HUD's title entry tweens, and the home view's wait from the title to its entry popup (prefab fields) */
const TITLE_TWEENS = "_serializedFields.TitleTweens";
const INIT_DELAY_FROM_TITLE = "_serializedFields.InitializationDelayFromTitle";

export function homeScreen(nav: Nav, options: HomeOptions = {}): Screen {
  const load = options.load ?? ((s: Session) => loadForSession(s, (options.now ?? serverNow)()));
  const collection = options.collection ?? ((n: Nav) => rosterScreen(n));
  const battle = options.battle ?? popupView((n: Nav) => battleSelectScreen(n));
  const koth = options.koth ?? ((n: Nav) => kothScreen(n));
  const clubWar = options.clubWar ?? ((n: Nav) => clubWarScreen(n));
  const inbox = options.inbox ?? ((n: Nav) => inboxScreen(n));
  const quests = options.quests ?? ((n: Nav) => questsScreen(n));
  const dailyEvents = options.dailyEvents ?? ((n: Nav) => eventScreen(n, "daily"));
  const scheduledEvents = options.scheduledEvents ?? ((n: Nav) => eventScreen(n, "scheduled"));
  const now = options.now ?? serverNow;
  const store = options.store ?? ((n: Nav) => storeScreen(n));
  const towers = options.towers ?? ((n: Nav) => towerSelectScreen(n));
  const raids = options.raids ?? ((n: Nav) => raidSelectScreen(n));
  const profile = options.profile ?? ((n: Nav) => profileScreen(n));
  const social = options.social ?? sectionScreen("social", (n: Nav) => clubScreen(n));
  const clubRequests = options.clubRequests ?? sectionScreen("social", (n: Nav) => clubRequestsScreen(n));
  const settings = options.settings ?? popupView((n: Nav) => settingsScreen(n));
  const dailyLogin = options.dailyLogin ?? dailyLoginPopup();
  const dailyRewardPopup = options.dailyReward ?? ((reward: bigint) => dailyLoginPopup({ reward }));
  const session = nav.session;
  const view = new ViewCanvas<HomeScene>("home", "home", true);
  const worldCanvas = document.createElement("canvas");
  worldCanvas.className = "world";
  worldCanvas.setAttribute("aria-label", "home world");
  view.underlay(worldCanvas);
  const world = new HomeWorld(worldCanvas);
  const loadWorld = options.world ?? ((s: Session) => s.assets.homeScene(HOME_SCENE_BUNDLE));
  const clock = options.clock ?? (() => performance.now());
  let worldShown = false;
  /** the marquee groups' turns while home shows */
  let marqueeTimer: ReturnType<typeof setInterval> | undefined;
  /** the banners' timers while home shows */
  let bannerTimer: ReturnType<typeof setInterval> | undefined;
  /** what the world shows once loaded: the tower being climbed, the portal's image (they may come first) */
  let worldTower: { towerId: string; mapId: number } | null = null;
  /** the marquee event's image: the screen's until the world shows (then the world's, which closes it) */
  let portalImage: ImageBitmap | null = null;
  const takePortalImage = (image: ImageBitmap | null) => {
    if (worldShown) world.setPortalImage(image);
    else portalImage?.close();
    portalImage = image;
  };
  let worldFrame = 0;
  const worldStart = clock();
  const animate = () => {
    worldFrame = 0;
    if (disposed || !worldShown) return;
    world.render(motionSince(worldStart / 1000, clock() / 1000));
    worldFrame = nextFrame(animate);
  };
  /** the world tiles follow their islands: placed from the last layout, drawn again when one moved */
  view.afterDraw = (laid) => {
    world.resize(view.canvas.width, view.canvas.height);
    const scene = view.scene;
    if (!scene || !worldShown) return;
    const parent = scene.trees[0].root.find(HOME_WORLD_ICONS);
    const at = laid[0]?.find((l) => l.node === parent);
    if (at && placeWorldIcons(scene.trees[0], at.matrix, (type) => world.project(type))) view.draw();
  };
  let disposed = false;
  /** the passholder entries open the season (shown, the feature unlocked) */
  let passportShown = false;
  const passport = options.passport ?? ((n: Nav) => passportScreen(n));
  const scene0 = () => view.scene;
  /** the passholder widget's carousel (home-passport.ts) */
  const carousel = new HomeCarousel(
    session,
    {
      view: () => view.scene?.trees[0] ?? null,
      redraw: async () => {
        const scene = view.scene;
        if (!scene || disposed) return;
        await fetchMissingImages(session.assets, scene, [scene.trees[0]]);
        if (!disposed) view.draw();
        publish(scene);
      },
      openPassport: () => nav.push(passport),
      follow: (location, param) => followDeepLink(nav, location, param),
      refuse: (text) => refuse(session.assets, view, text),
      reloadPlayer: () => nav.contentUpdates?.playerNext(),
      notice: (text) => refuse(nav.session.assets, view, text, "default"),
      opened: (got, item) => nav.push((n) => packOpeningScreen(n, packOf(got, item))),
      openStore: (item) => nav.push((n) => storeScreen(n, { item })),
      costs: costCheck(nav, view),
      log: (e) => nav.log(e),
    },
    now,
  );
  let stopCarousel: (() => void) | undefined;
  let carouselTimer: ReturnType<typeof setInterval> | undefined;
  const publish = (scene: HomeScene | undefined) => {
    if (!scene) return;
    const [home, hud] = scene.trees;
    if (exposeForTests())
      window.__arcaneHome = {
        ...homeTexts({ home, hud }),
        ...(has(home, HOME_TOWER.unlocked) ? { tower: homeTowerText(home) } : {}),
        ...(has(home, HOME_KOTH.unlocked) ? { koth: homeKothTexts(home) } : {}),
        ...(has(home, HOME_RAIDS.title) ? { raids: homeRaidsTexts(home) } : {}),
        ...(has(home, HOME_CLUB_WAR.tile) ? { clubWar: homeClubWarText(home) } : {}),
        ...(has(home, HOME_CLUB_SUPPORT.container) ? { clubSupport: homeClubSupportText(home) } : {}),
        ...(has(home, HOME_BANNERS.bonusLoot) ? { banners: homeBannerTexts(home) } : {}),
        world: { shown: worldShown, tower: world.towerShown, portal: portalImage !== null },
        carousel: carousel.texts(),
        views: home.root.active && hud.root.active,
      };
  };
  /** whether the shown home view has a node (a stand-in view in a test may hold only some) */
  const has = (tree: UiTree, path: string) => {
    try {
      tree.root.find(path);
      return true;
    } catch {
      return false;
    }
  };
  /** the quest widgets and the header follow the player (a claim here, the server's quest pushes) */
  /** the chat preview shows the channel's newest lines (a message came, a player was muted, the club changed) */
  const refreshChat = async () => {
    const scene = view.scene;
    const tree = scene?.trees[2];
    if (!scene || !tree || disposed) return;
    const model = chatPreviewModel(session, await session.player());
    if (disposed) return;
    applyChatPreviewBindings(tree, model);
    scene.chat = model;
    view.draw();
  };
  const stopChat = session.chat.onChange(() => void refreshChat().catch((e: unknown) => nav.log(e)));
  // an energy the header shows opens its refresh popup
  const stopEnergy = headerEnergyTaps(nav, view);
  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    void refreshChat().catch((e: unknown) => nav.log(e));
    void Promise.all([session.player(), session.gamedata(...HOME_HUD_TABLES)]).then(async ([p, gd]) => {
      if (disposed || !has(scene.trees[0], HOME_QUESTS.rows)) return;
      await bindViewXp(session.assets, scene.trees[0].root, gd, p, session.loc);
      await fetchMissingImages(session.assets, scene, [scene.trees[0]]);
      if (disposed) return;
      applyHomeQuestBindings(scene.trees[0], p, session.loc);
      refreshHudCounts(scene.trees[1], p, view);
      view.draw();
      publish(scene);
    });
  });
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  /** the event portal: the marquee group's image (none: the portal stays empty) */
  const showPortal = (image: string) => {
    const at = image.indexOf("/");
    if (at < 0) {
      return takePortalImage(null);
    }
    session.assets
      .named(image.slice(0, at), image.slice(at + 1))
      .then((ref) => session.assets.imageBitmap(ref.bundle, ref.pathId))
      .then((bitmap) => {
        if (disposed) return void bitmap.close();
        takePortalImage(bitmap);
        publish(scene0());
      })
      .catch((e: unknown) => nav.log(e));
  };
  // under the title of the session's launch home's view, HUD and chat preview stay hidden until its case has opened
  const titleStands = titleOpening(session);
  const loaded = (scene: HomeScene) => {
    if (titleStands) for (const t of scene.trees) setActive(t.root, false);
    return scene;
  };
  /** `fn` once `seconds` of the game's time have passed while home shows */
  const after = (seconds: number, fn: () => void) => {
    if (seconds <= 0) return fn();
    view.play(motion.add(new Sequence().appendInterval(seconds).onCompleted(() => !disposed && fn()), "scaled"));
  };
  view.run(() => load(session).then(loaded), "the home screen", (e) => nav.log(e), (scene) => {
    publish(scene);
    Promise.resolve()
      .then(() => loadWorld(session))
      .then((data) => {
        if (disposed || !data) return;
        world.show(data);
        world.setTower(worldTower);
        worldShown = true;
        world.setPortalImage(portalImage);
        view.draw();
        animate();
        publish(scene);
      })
      .catch((e: unknown) => nav.log(e)) // the plain background stays
      // the view and its world set up: the title (if it shows) may open
      .finally(() => titleReady(session));
    // the passholder entries: the season running now; tiers paid while elsewhere show their popup here
    // the widget's carousel: the season's card first, the server's cards join it
    const passport = has(scene.trees[0], HOME_PASSPORT.widget)
      ? homePassport(session, now())
          .then(async (home) => {
            if (disposed) return undefined;
            if (home) {
              passportShown = !home.locked;
              applyHomePassport(scene.trees[0], home, home.icons, session.loc);
              await fetchMissingImages(session.assets, scene, [scene.trees[0]]);
              if (!disposed) view.draw();
            }
            void carousel
              .load(home)
              .then(() => {
                if (disposed) return;
                stopCarousel = rafTicker((dt) => carousel.tick(dt));
                carouselTimer = setInterval(() => void carousel.rebind().catch((e: unknown) => nav.log(e)), 1000);
                publish(scene);
              })
              .catch((e: unknown) => nav.log(e));
            return home?.levelUp;
          })
          .catch((e: unknown) => void nav.log(e))
      : Promise.resolve(undefined);
    if (exposeForTests()) delete window.__arcaneHomePopup;
    // the popup home opens by itself on entry (home-popups.ts): the page's deep link, passholder tiers paid elsewhere,
    // the cards become unlockable, today's daily login reward, a purchased calendar's next reward, else home's
    // placement (a special offer); one at most, when home is the only screen
    const entryPopup = () =>
      Promise.all([session.player(), passport])
        .then(([player, passportLevelUp]) => {
          if (disposed) return;
          const guideShowing = guideMessageShowing();
          // the page's link is taken on the first entry without a guide message on screen, followed when it has a screen here
          const link = nav.depth === 1 && !guideShowing ? takeEntryDeepLink() : null;
          const facts = { player, passportLevelUp, guideShowing, now: now(), deepLink: link && deepLinkHasScreen(link.location) ? link.location : null };
          const cardUnlocks = waitingCardUnlocks(session.cardUnlocks, player);
          const popup = nav.depth === 1 ? homePopup({ ...facts, cardUnlocks: cardUnlocks.units.length + cardUnlocks.spells.length > 0 }) : null;
          if (exposeForTests()) window.__arcaneHomePopup = popup?.kind ?? "none";
          if (popup?.kind === "deepLink") followDeepLink(nav, popup.location, link?.param ?? "");
          else if (popup?.kind === "cardUnlocks") nav.push(cardUnlockTracker());
          else if (popup?.kind === "passportLevelUp") nav.push((n) => passportLevelUpScreen(n, { now }));
          else if (popup?.kind === "dailyLogin") nav.push(dailyLogin);
          else if (popup?.kind === "dailyReward") nav.push(dailyRewardPopup(popup.rewardId));
          // none of home's own: home's placement (a special offer)
          else if (nav.depth === 1 && !disposed) return openPlacement(nav, HOME_PLACEMENT, guideShowing);
        })
        .catch((e: unknown) => nav.log(e));
    if (!titleStands) void entryPopup();
    else
      void titleStands.then(() => {
        if (disposed) return;
        // the case has opened: home's view and HUD show and come in by their title entry tweens; the chat preview
        // shows once the view's last entry has started, the entry popup after the view's delay from the title
        const [home, hud, ...chat] = scene.trees;
        setActive(home.root, true);
        setActive(hud.root, true);
        const entry = (t: UiTree) => titleEntry(titleTweensOf(t.root, TITLE_TWEENS, (key) => refNode(t.root, t.root, key) ?? null));
        const homeEntry = entry(home);
        // the clock runs up to now first: nothing drew home while the title stood, and the time since its last step
        // would otherwise go to the entry's first step
        tickMotion();
        for (const seq of [...homeEntry.sequences, ...entry(hud).sequences]) view.play(motion.add(seq, "scaled"));
        after(homeEntry.last, () => {
          for (const t of chat) setActive(t.root, true);
          view.draw();
        });
        const behaviour = home.root.components.find((c) => c.numberRefs?.[INIT_DELAY_FROM_TITLE] !== undefined);
        after(behaviour?.numberRefs?.[INIT_DELAY_FROM_TITLE] ?? 0, () => void entryPopup());
        view.draw();
        publish(scene);
      });
    // the other things the badges count (the store's new packs, friends, club requests, …): home's own reads set theirs
    void fetchBadgeInputs(session, { except: ["inbox", "events", "tournament", "clubWar", "raids"], now: now(), log: (e) => nav.log(e) });
    Promise.resolve()
      .then(() => read(session, "count_unread_inbox_messages", create(InboxUnreadCountRequestSchema, {}), InboxUnreadCountResponseSchema, NO_SCRIM))
      .then((res) => {
        session.badges.set("inboxUnread", Number(res.count)); // the inbox badge (badges/rules.ts)
      })
      .catch((e: unknown) => nav.log(e)); // the badge stays as it was
    const banners: HomeBannerState = {};
    const bindBanners = () =>
      void session.player().then((p) => {
        if (disposed || !has(scene.trees[0], HOME_BANNERS.bonusLoot)) return;
        applyHomeBanners(scene.trees[0], banners, p, now(), session.loc);
        view.draw();
        publish(scene);
      }, (e: unknown) => nav.log(e));
    // home's tile reads, each only while the game would ask for it (home-requests.ts)
    const asked = (rpc: HomeRequest, run: () => void) =>
      void session
        .player()
        .then((p) => {
          if (!disposed && homeAsks(p, rpc)) run();
        })
        .catch((e: unknown) => nav.log(e));
    // the event tiles: today's challenges, the event group in the marquee
    if (has(scene.trees[0], HOME_EVENTS.event)) {
      asked("home_daily_events", () => void read(session, "home_daily_events", create(HomeDailyEventsRequestSchema, {}), HomeDailyEventsResponseSchema, NO_SCRIM)
        .then((res) => {
          if (disposed) return;
          applyHomeDailyEvents(scene.trees[0], res);
          view.draw();
        })
        .catch((e: unknown) => nav.log(e)));
      asked("home_scheduled_events", () => void read(session, "home_scheduled_events", create(HomeScheduledEventsRequestSchema, {}), HomeScheduledEventsResponseSchema, NO_SCRIM)
        .then((res) => {
          setEventInputs(session, { ...res, contests: res.leaderboardChallengeDefinitions }); // the event tile's badge
          if (disposed) return;
          banners.arenas = res.limitedTimeArenas; // BATTLE's arena timer
          bindBanners();
          // the marquee groups take turns on the tile and the portal
          const count = marqueeCount(res.eventGroups);
          homeMarqueeTurns.restart(count, now());
          let shownTurn = -1;
          const showTurn = () => {
            const turn = homeMarqueeTurns.current(count, now());
            if (turn === shownTurn) return;
            shownTurn = turn;
            applyHomeScheduledEvents(scene.trees[0], res, session.loc, now(), turn);
            showPortal(marquee(res.eventGroups, res.scheduledEvents, now(), turn)?.image ?? "");
            view.draw();
          };
          showTurn();
          if (count >= 2) marqueeTimer = setInterval(showTurn, 1000);
        })
        .catch((e: unknown) => nav.log(e)));
    }
    // the tournament tile: rank, the day's battles or the cooldown; the prizes due are asked for once a session
    if (has(scene.trees[0], HOME_KOTH.tile)) asked("home_koth", () => {
      Promise.all([homeKoth(session), session.gamedata("constants")])
        .then(([res, gd]) => {
          session.badges.set("tournamentCooldownEnd", Number(res.attackCooldownEndTime)); // the tournament tile's badge
          if (disposed) return;
          applyHomeKoth(scene.trees[0], res, Number(gd.single("constants").kothNumDailyAttacks ?? 5), now(), session.loc);
          view.draw();
          publish(scene);
        })
        .catch((e: unknown) => nav.log(e));
    });
    // the quest chapters are synced each time the home shows, as the game's home does after its home data (the game
    // does nothing with the answer)
    read(session, "sync_quest_chapters", create(SyncChaptersRequestSchema, {}), SyncChaptersResponseSchema, NO_SCRIM).catch((e: unknown) => nav.log(e));
    // the tower tile: the floors won of the tower being climbed
    if (has(scene.trees[0], HOME_TOWER.tile)) asked("home_tower_status", () => {
      read(session, "home_tower_status", create(HomeTowerStatusRequestSchema, {}), HomeTowerStatusResponseSchema, NO_SCRIM)
        .then((res) => {
          if (disposed) return;
          applyHomeTower(scene.trees[0], res);
          worldTower = res.towerId ? { towerId: String(res.towerId.towerId), mapId: Number(res.towerId.mapId) } : null;
          world.setTower(worldTower);
          view.draw();
          publish(scene);
        })
        .catch((e: unknown) => nav.log(e));
    });
    // the club war tile: the war's phase (players in a club)
    if (has(scene.trees[0], HOME_CLUB_WAR.tile)) {
      void session.player().then((player) => {
        if (disposed || player.clubId) return;
        applyHomeClubWarLocked(scene.trees[0]);
        view.draw();
        publish(scene);
      }, (e: unknown) => nav.log(e));
      asked("home_club_war", () => {
        Promise.all([read(session, "home_club_war", create(HomeClubWarRequestSchema, {}), HomeClubWarResponseSchema, NO_SCRIM), session.gamedata("clubWar")])
          .then(([res, gd]) => {
            setClubWarInput(session, res); // the tile's badge
            if (disposed) return;
            applyHomeClubWar(scene.trees[0], res, gd, (k) => session.loc.t(k));
            view.draw();
            publish(scene);
          })
          .catch((e: unknown) => nav.log(e));
      });
    }
    // the club requests gift box: the club's support requests the player can fulfil, counted as home loads
    if (has(scene.trees[0], HOME_CLUB_SUPPORT.container)) {
      void session
        .player()
        .then(async (player) => {
          if (!homeAsks(player, "home_club_donations")) return; // no club: no requests, the box stays hidden
          const res = await read(session, "home_club_donations", create(HomeClubDonationsRequestSchema, {}), HomeClubDonationsResponseSchema, NO_SCRIM);
          if (disposed) return;
          applyHomeClubSupport(scene.trees[0], clubSupportCount(res.supportRequests, player.id, now()));
          view.draw();
          publish(scene);
        })
        .catch((e: unknown) => nav.log(e));
    }
    // the banners and timers around the store and BATTLE (home-banners.ts): bound as their answers come, the timers
    // each second
    if (has(scene.trees[0], HOME_BANNERS.bonusLoot)) {
      bindBanners();
      bannerTimer = setInterval(bindBanners, 1000);
      session
        .gamedata("constants")
        .then((gd) => {
          banners.offerWall = offerWallSpecial((gd.single("constants").offerWallSpecials as OfferWallSpecial[] | undefined) ?? [], now());
          bindBanners();
        })
        .catch((e: unknown) => nav.log(e));
      // the FREE banner: the game asks the store only as a part of its home request
      asked("home_store", () => {
        read(session, "home", create(HomeRequestSchema, { homeStore: {} }), HomeResponseSchema, NO_SCRIM)
          .then((res) => {
            banners.store = res.homeStore;
            bindBanners();
          })
          .catch((e: unknown) => nav.log(e));
      });
      asked("home_battle_select", () => {
        Promise.all([read(session, "home_battle_select", create(HomeBattleSelectRequestSchema, {}), HomeBattleSelectResponseSchema, NO_SCRIM), session.player()])
          .then(([res, p]) => {
            banners.bonusLoot = bonusLootExpiry(res, p);
            bindBanners();
          })
          .catch((e: unknown) => nav.log(e));
      });
    }
    // the club adventures tile: the raid's name and countdown
    if (has(scene.trees[0], HOME_RAIDS.tile)) asked("home_get_raid_statuses", () => {
      read(session, "home_get_raid_statuses", create(HomeRaidStatusesRequestSchema, {}), HomeRaidStatusesResponseSchema, NO_SCRIM)
        .then((res) => {
          setRaidInputs(session, res); // the tile's badge
          if (disposed) return;
          applyHomeRaids(scene.trees[0], res, session.loc, now());
          view.draw();
          publish(scene);
        })
        .catch((e: unknown) => nav.log(e));
    });
  });
  const claimQuest = async () => {
    const q = homeQuest(await session.player());
    if (!q || !isComplete(q)) return;
    const at = q.currentValue; // its count when the claim goes out (the server's push may come first)
    try {
      await claimOnce(
        session,
        `quest ${q.definitionId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: q.definitionId }), ClaimActivityResponseSchema),
        { claimedActivity: { id: q.definitionId, at } },
      );
    } catch (e) {
      failed(e);
    }
  };
  view.onPointer({
    // a drag across the widget's card turns the carousel
    press(x, y) {
      const scene = view.scene;
      carousel.press(!!scene && has(scene.trees[0], HOME_PASSPORT.tile) && view.hits(x, y).includes(scene.trees[0].root.find(HOME_PASSPORT.tile)));
    },
    drag: (_dy, dx) => carousel.drag(dx),
    release: () => carousel.release(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      /**
       * A home entry the game checks its feature for (the club war tile, the exchange): open, `go`; locked, the
       * feature's locked message; turned off by the server, nothing.
       */
      const openFeature = (name: string, go: () => unknown) =>
        void Promise.all([session.player(), session.gamedata("lockableFeatures")])
          .then(([p, gd]) => {
            const f = featureId(name);
            if (featureDisabled(p, f)) return;
            if (!featureUnlocked(p, f)) return refuse(nav.session.assets, view, session.loc.t(lockedMessageKey(gd, p, name)), "default");
            go();
          })
          .catch(failed);
      const on = view.hits(x, y);
      const home = scene.trees[0].root;
      const tree = scene.trees[0];
      const at = (p: string) => has(tree, p) && on.includes(home.find(p));
      const preview = scene.trees[2];
      if (preview && scene.chat && has(preview, PREVIEW.button) && on.includes(preview.root.find(PREVIEW.button))) return openChatFromPreview(nav, scene.chat, options.chat);
      const row = has(tree, HOME_QUESTS.rows) && home.find(HOME_QUESTS.rows).active;
      if (passportShown && at(HOME_PASSPORT.button)) nav.push(passport);
      else if (has(tree, HOME_PASSPORT.widget) && carousel.tap(on)) return;
      else if (at(HOME_COLLECTION)) nav.push(collection);
      else if (at(HOME_BATTLE)) nav.push(battle);
      else if (at(HOME_INBOX)) nav.push(inbox);
      else if (at(HOME_EVENTS.challenges)) nav.push(dailyEvents);
      else if (at(HOME_EVENTS.event)) nav.push(scheduledEvents);
      else if (at(HOME_TOWER.tile)) nav.push(towers);
      else if (at(HOME_RAIDS.tile)) nav.push(raids);
      else if (at(HOME_KOTH.tile)) nav.push(koth);
      // outside a club the club war tile shows locked and opens nothing
      else if (at(HOME_CLUB_WAR.tile)) openFeature("CLUB_WAR", () => !home.find(HOME_CLUB_WAR.locked).active && nav.push(clubWar));
      else if (at(HOME_STORE)) nav.push(store);
      // the exchanges open with their feature; before that the tile says what opens it
      else if (at(HOME_EXCHANGE)) openFeature("SHIPMENTS", () => nav.push((n) => storeScreen(n, { shipment: 0n })));
      else if (at(HOME_PROFILE)) nav.push(profile);
      // VIP (JOIN NOW or its time left): the store on its VIP tab
      else if (at(HOME_VIP.button)) void storeTabId(session, "vipTab").then((tab) => nav.push((n) => storeScreen(n, { tab })), failed);
      else if (at(HOME_CLUB_SUPPORT.button)) nav.push(clubRequests);
      else if (at(HOME_SOCIAL)) nav.push(social);
      else if (has(scene.trees[1], HUD_SETTINGS) && on.includes(scene.trees[1].root.find(HUD_SETTINGS))) nav.push(settings);
      else if (row && at(HOME_QUESTS.claim)) void claimQuest();
      else if (row && at(HOME_QUESTS.go)) {
        void session.player().then((p) => {
          const q = homeQuest(p);
          if (q && !followDeepLink(nav, Number(q.deepLinkLocation))) nav.log(new Error("That place is not in this client yet."));
        });
      } else if (at(HOME_QUESTS.tile) || (row && at(HOME_QUESTS.row))) nav.push(quests);
    },
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(marqueeTimer);
      clearInterval(bannerTimer);
      clearInterval(carouselTimer);
      stopCarousel?.();
      carousel.dispose();
      stopListening();
      stopEnergy();
      stopChat();
      cancelFrame(worldFrame);
      if (!worldShown) portalImage?.close();
      world.dispose();
      view.dispose();
      delete window.__arcaneHome;
    },
  };
}
