// The feature map: each feature a player operates, where it is from the player's point of view, and the one name we
// use for it (in code, docs, tests, reports and when talking about it). The name is the game's own on-screen English
// label where it has one.
//
// This list is the one source: docs/FEATURES.md's tables are rendered from it (`npm run web -- doc --write`), the
// verification CLI (tools/web/cli.ts) follows its routes, and tests/unit/features.test.ts fails when a screen of the
// client (a `.screen.<class>` it draws, tools/web/registry.ts) has no feature here, or the doc and the list disagree.
import type { DeepLink } from "../../src/screens/deep-link";
import { HOME_BATTLE, HOME_COLLECTION, HUD_HOME } from "../../src/screens/home-bindings";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { HOME_EVENTS } from "../../src/screens/home-events";
import { HOME_KOTH } from "../../src/screens/home-koth";
import { HOME_PASSPORT } from "../../src/screens/home-passport";
import { HOME_INBOX, HOME_QUESTS } from "../../src/screens/home-quests";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import { HOME_PROFILE, HOME_SOCIAL, HUD_SETTINGS } from "../../src/screens/home-social";
import { HOME_TOWER } from "../../src/screens/home-tower";
import { HOME_VIP } from "../../src/screens/home-hud";
import { INBOX } from "../../src/screens/inbox-bindings";
import { SELECT } from "../../src/screens/pvp-bindings";
import { SETTINGS } from "../../src/screens/settings-bindings";
import { HOME_EXCHANGE, HOME_STORE } from "../../src/screens/store-bindings";

/** a tap on a node of the shown screen: its path below a view's root (as __arcaneLocate takes it), looked for in the
 *  topmost view first unless `tree` names one */
export interface Step {
  path: string;
  tree?: number;
}

/** the tables of docs/FEATURES.md, in order */
export const SECTIONS = {
  web: "Before the game (web only: page elements, not game views)",
  start: "Starting the game",
  home: "Home screen",
  settings: "Settings (home → Settings gear)",
  collection: "Collection (home → Collection)",
  store: "Store and Exchange",
  battle: "BATTLE menu (home → BATTLE)",
  events: "Events, towers and the tournament",
  social: "Social and clubs",
  any: "Over any screen",
} as const;

export interface Feature {
  /** the one name */
  name: string;
  section: keyof typeof SECTIONS;
  /** where the player finds it: taps from home, or what opens it */
  where: string;
  /** the screens it draws (`.screen.<class>` on the page; tools/web/registry.ts): each screen belongs to one feature.
   *  Empty: it is part of another feature's screen (a tab, a window drawn in it). */
  screens: readonly string[];
  /** taps from the home screen that open it (the CLI's goto), and the screen class it then shows */
  route?: { taps: readonly Step[]; shows: string };
  /** the game's deep link location that opens it (the CLI's goto when it has no route: the page opened with ?link=) */
  link?: keyof typeof DeepLink;
  /** the server's quick-entry scenarios (`npm run web -- start --scenario SPEC` / `scenario SPEC`) that put an account
   *  right before it, when reaching it takes long play: the server keeps the list (`npm run web -- scenarios`) */
  scenarios?: readonly string[];
  /** the end-to-end specs (tests/e2e/) that drive it */
  e2e?: readonly string[];
  /** a feature of the game this client does not have yet */
  missing?: true;
}

const tap = (path: string, tree?: number): Step => (tree === undefined ? { path } : { path, tree });
const settings = [tap(HUD_SETTINGS, 1)];
const battle = [tap(HOME_BATTLE, 0)];

export const FEATURES: readonly Feature[] = [
  // --- web only ---
  { name: "Connect screen", section: "web", where: "the page itself (`/play/`) in a new tab; it goes on into the game by itself when opened with `?connect` (the desktop program) and when a tab already playing is reloaded (a refresh, or the game's start over: a linked account, RETRY)", screens: ["connect"], e2e: ["content.setup.ts", "home.spec.ts", "served-content.spec.ts", "link-device.spec.ts"] },
  { name: "Content set import", section: "web", where: "Connect screen → Content set: **Import a content set (.zip)**, checked against the release of the server in the Server field when it answers (else on Connect); the status line says whether the browser has one for this server", screens: [], e2e: ["content.setup.ts", "content-update.spec.ts", "content-release.spec.ts"] },
  { name: "App package import", section: "web", where: "Connect screen → Content set: **Import your app package (.apk)**, after the content set (the global backdrop, the title)", screens: [] },
  { name: "Account id", section: "web", where: "Connect screen → Account: the id this browser keeps per server, **Copy**; another account's id entered here plays that account", screens: [], e2e: ["link-device.spec.ts"] },
  { name: "Connect", section: "web", where: "Connect screen, the **Connect** button: checks the content set against the server's release (another release's set is refused; a language not as the server pins it shows in English), logs in, then the Title screen over the first screen", screens: [], e2e: ["home.spec.ts", "content-release.spec.ts"] },
  { name: "Entry deep link", section: "web", where: "the page opened with `?link=app://deeplink/<location>[?param]`: home follows it once entered", screens: [], e2e: ["home-entry.spec.ts"] },

  // --- starting the game ---
  { name: "Title screen", section: "start", where: "over the first screen after Connect (TAP TO UNLOCK THE MAGIC); Settings → INTRO plays it again", screens: ["title"], e2e: ["title.spec.ts"] },
  { name: "Tutorial battle", section: "start", where: "a new account's first screen after Connect", screens: ["tutorial"], e2e: ["tutorial.spec.ts"] },
  { name: "Name prompt", section: "start", where: "the next change of screen once the server asks for the player's name (during the tutorial)", screens: ["name-prompt"], e2e: ["tutorial.spec.ts"] },
  { name: "Home screen", section: "start", where: "after the Title screen; the home icon (top right) of every screen", screens: ["home"], route: { taps: [], shows: "home" }, link: "Home", e2e: ["home.spec.ts", "home-sync.spec.ts", "home-entry.spec.ts"] },
  { name: "Daily Login", section: "start", where: "over the home screen after login while today's reward is unclaimed; home → Inbox → DAILY LOGIN tab", screens: ["daily-login"], route: { taps: [tap(HOME_INBOX, 0), tap(INBOX.dailyLoginTab)], shows: "daily-login" }, link: "DailyLogin", e2e: ["daily-login.spec.ts"] },
  { name: "Streak reward", section: "start", where: "Daily Login → a streak calendar → CLAIM", screens: ["streak-reward"], e2e: ["daily-login.spec.ts"] },
  { name: "Card unlock tracker", section: "start", where: "over the home screen on entry when a card became unlockable", screens: ["card-unlock-tracker"], e2e: ["home-entry.spec.ts"] },
  { name: "Special offer", section: "start", where: "over the home screen on entry (a placement's offer)", screens: ["special-offer"], e2e: ["special-offers.spec.ts"] },
  { name: "Passholder upsell", section: "start", where: "over the home screen near a season's end (a placement)", screens: ["passport-upsell"], e2e: ["passport-upsell.spec.ts"] },

  // --- home ---
  { name: "Player profile", section: "home", where: "home, top left (PLAYER LEVEL)", screens: ["profile"], route: { taps: [tap(HOME_PROFILE, 0)], shows: "profile" }, e2e: ["social-settings.spec.ts"] },
  { name: "VIP", section: "home", where: "home, top (JOIN NOW, or the VIP's time left; from level 12): the store on its VIP tab (on its first tab while the server's store has no VIP tab)", screens: [], route: { taps: [tap(HOME_VIP.button, 0)], shows: "store" }, e2e: ["vip.spec.ts"] },
  { name: "Inbox", section: "home", where: "home, top (envelope)", screens: ["inbox"], route: { taps: [tap(HOME_INBOX, 0)], shows: "inbox" }, link: "Inbox", e2e: ["inbox-quests.spec.ts"] },
  { name: "News page", section: "home", where: "home → Inbox → NEWS", screens: ["news"], route: { taps: [tap(HOME_INBOX, 0), tap(INBOX.newsletter)], shows: "news" }, e2e: ["news.spec.ts"] },
  { name: "Settings", section: "home", where: "home, top right (gear)", screens: ["settings"], route: { taps: settings, shows: "settings" }, e2e: ["settings-privacy.spec.ts", "social-settings.spec.ts", "sound.spec.ts"] },
  { name: "Collection", section: "home", where: "home, left column", screens: ["roster"], route: { taps: [tap(HOME_COLLECTION, 0)], shows: "roster" }, link: "UnitInventory", e2e: ["collection.spec.ts", "collection-tabs.spec.ts"] },
  { name: "Store", section: "home", where: "home, left column", screens: ["store"], route: { taps: [tap(HOME_STORE, 0)], shows: "store" }, link: "Store", e2e: ["store.spec.ts", "store-groups.spec.ts"] },
  { name: "Exchange", section: "home", where: "home, left column (the store's exchange tab; locked until its feature opens); a purchase whose items were converted (tokens past a unit's last star) opens what they became", screens: ["item-conversion"], route: { taps: [tap(HOME_EXCHANGE, 0)], shows: "store" }, link: "Shipments", e2e: ["exchange.spec.ts"] },
  { name: "Passholder", section: "home", where: "home, left column (also the big card on the right)", screens: ["passport"], route: { taps: [tap(HOME_PASSPORT.button, 0)], shows: "passport" }, link: "PassportSeason", e2e: ["passport.spec.ts"] },
  { name: "Sorcerer's Tournament", section: "home", where: "home, island tile", screens: ["koth"], route: { taps: [tap(HOME_KOTH.tile, 0)], shows: "koth" }, link: "KothLobby", e2e: ["koth-challenge.spec.ts", "rank-boards.spec.ts"] },
  { name: "Towers of Endurance", section: "home", where: "home, island tile", screens: ["towers"], route: { taps: [tap(HOME_TOWER.tile, 0)], shows: "towers" }, link: "Tower", e2e: ["towers.spec.ts", "tower-event-instant.spec.ts"] },
  { name: "Club adventures", section: "home", where: "home, island tile (the running raid's name); INFO: the raid rules; a raid's REWARDS tab, a tier's chest: its contents", screens: ["raids", "raid-info", "loot-info"], route: { taps: [tap(HOME_RAIDS.tile, 0)], shows: "raids" }, link: "Raids", e2e: ["raids.spec.ts"] },
  { name: "Event", section: "home", where: "home, island tile (the running event, with its ENDS countdown)", screens: ["events"], route: { taps: [tap(HOME_EVENTS.event, 0)], shows: "events" }, link: "ScheduledEvents", e2e: ["events.spec.ts", "events-auto-win-all.spec.ts"] },
  { name: "Summoner Challenges", section: "home", where: "home, island tile (the daily events)", screens: [], route: { taps: [tap(HOME_EVENTS.challenges, 0)], shows: "events" }, link: "DailyEvents", e2e: ["events.spec.ts", "instant-battles.spec.ts"] },
  { name: "Social", section: "home", where: "home, island tile: the club lobby in a club, else the club list", screens: [], route: { taps: [tap(HOME_SOCIAL, 0)], shows: "clubs" }, link: "ClubHub", e2e: ["clubs.spec.ts", "social-settings.spec.ts"] },
  { name: "Club Conquest", section: "home", where: "home, island tile (locked outside a club)", screens: ["club-war"], route: { taps: [tap(HOME_CLUB_WAR.tile, 0)], shows: "club-war" }, link: "ClubWar", e2e: ["club-war.spec.ts", "club-war-chests.spec.ts", "club-war-defenses.spec.ts", "club-war-defense-prefill.spec.ts"] },
  { name: "Chat", section: "home", where: "home, the chat preview bottom left; Social → CHAT tab", screens: ["club-chat"], e2e: ["chat-misc.spec.ts", "clubs.spec.ts"] },
  { name: "Daily Quests", section: "home", where: "home, right (DAILY QUESTS)", screens: ["quests"], route: { taps: [tap(HOME_QUESTS.tile, 0)], shows: "quests" }, link: "DailyActivities", e2e: ["inbox-quests.spec.ts"] },
  { name: "BATTLE", section: "home", where: "home, bottom right: the BATTLE menu over home", screens: ["battle-select"], route: { taps: battle, shows: "battle-select" }, e2e: ["battle.spec.ts"] },

  // --- settings ---
  { name: "Time settings", section: "settings", where: "Settings → TIME SETTINGS (shown once its feature unlocks)", screens: ["time-settings"], route: { taps: [...settings, tap(SETTINGS.timeSettings)], shows: "time-settings" }, e2e: ["social-settings.spec.ts"] },
  { name: "Link Accounts", section: "settings", where: "Settings → LINK ACCOUNTS (GENERATE CODE / ENTER CODE): links another browser to this account", screens: [], route: { taps: [...settings, tap(SETTINGS.accountLink)], shows: "settings" }, e2e: ["link-device.spec.ts"] },
  { name: "Privacy settings", section: "settings", where: "Settings → PRIVACY SETTINGS", screens: ["privacy-settings"], route: { taps: [...settings, tap(SETTINGS.privacySettings)], shows: "privacy-settings" }, e2e: ["settings-privacy.spec.ts"] },
  { name: "Privacy / Terms", section: "settings", where: "Settings → PRIVACY / TERMS", screens: ["privacy-links"], route: { taps: [...settings, tap(SETTINGS.privacyPolicy)], shows: "privacy-links" }, e2e: ["settings-privacy.spec.ts"] },
  { name: "Language", section: "settings", where: "Settings → LANGUAGE (a list in the settings popup)", screens: [] },
  { name: "About", section: "settings", where: "Settings → ABOUT (credits, in the settings popup)", screens: [] },
  { name: "Email", section: "settings", where: "Settings → EMAIL (UPDATE EMAIL once an address is verified; shown once its feature unlocks): an address and the opt-in → SUBMIT, the PIN sent to it → ENTER PIN; the first time the sign-up gift goes to the inbox", screens: ["email-connect"], route: { taps: [...settings, tap(SETTINGS.emailConnect)], shows: "email-connect" }, e2e: ["email.spec.ts"] },
  { name: "Redeem code", section: "settings", where: "Settings → REDEEM CODE (the field and SUBMIT under the buttons): what the code grants opens as a pack", screens: [], e2e: ["redeem-code.spec.ts"] },

  // --- collection ---
  { name: "Unit details", section: "collection", where: "Collection → a character card", screens: ["unit-details"], link: "UnitDetails", scenarios: ["unit-star-up"], e2e: ["collection.spec.ts", "enemy-details.spec.ts"] },
  { name: "Gear", section: "collection", where: "Collection → a character → GEAR", screens: ["unit-gear"], e2e: ["collection.spec.ts"] },
  { name: "Ability upgrade", section: "collection", where: "Collection → a character → an ability; Collection → SPELLS → a spell (spell upgrade)", screens: ["ability-upgrade"], link: "UnitAbilityUpgrade", e2e: ["collection-tabs.spec.ts"] },
  { name: "Sorcerer stones", section: "collection", where: "Collection → a character → SORCERER STONES", screens: ["sorcerer-stone"], link: "SorcererStone", e2e: ["sorcerer-stones.spec.ts"] },
  { name: "Where to find", section: "collection", where: "FIND on an item (a character's tokens, a skin, an ability's ingredient)", screens: ["item-find"], e2e: ["collection.spec.ts", "sorcerer-stones.spec.ts"] },

  // --- store ---
  { name: "Pack opening", section: "store", where: "after a pack is bought or granted (store, chests, rewards, a claimed raid / expedition chest)", screens: ["pack-opening"], scenarios: ["expedition-floor-chest", "raid-reward:raid=ursula"], e2e: ["store.spec.ts", "special-offers.spec.ts"] },
  { name: "Friend gift", section: "store", where: "Store → a gift pack: who gets it", screens: ["friend-gift"], e2e: ["store.spec.ts"] },
  { name: "Friend gift pack for a friend", section: "store", where: "Friends → a friend's gift pack button: the pack's details with the friend's card", screens: ["friend-gift-details"], e2e: ["store.spec.ts"] },
  { name: "Stamps info", section: "store", where: "Store → the stamp card's (i)", screens: ["stamps-info"], e2e: ["stamps.spec.ts"] },
  { name: "Passholder season preview", section: "store", where: "Passholder → the season's preview", screens: ["passport-preview"] },
  { name: "Passholder tier reached", section: "store", where: "after Passholder points reach a tier (over home, a pack opening or the Passholder)", screens: ["passport-level-up"], e2e: ["passport.spec.ts"] },

  // --- battle ---
  { name: "Adventures", section: "battle", where: "home → BATTLE → Adventures: the Campaigns list (Main / Side tabs)", screens: ["campaigns"], route: { taps: [...battle, tap(SELECT.adventure)], shows: "campaigns" }, link: "Campaign", e2e: ["campaign-more.spec.ts", "campaign-elite.spec.ts"] },
  { name: "Campaign map", section: "battle", where: "Adventures → a campaign card", screens: ["campaign"], e2e: ["campaign-more.spec.ts", "battle.spec.ts"] },
  { name: "Bonus loot details", section: "battle", where: "Campaign map → the bonus loot info button (shown while a bonus loot runs there; tiles that drop the boosted item wear BONUS); also the club expedition's", screens: ["bonus-loot"] },
  { name: "Campaign entry requirements", section: "battle", where: "Adventures → a locked campaign (LOCKED: TAP FOR INFO)", screens: ["campaign-requirements"], e2e: ["home-entry.spec.ts"] },
  { name: "Node details", section: "battle", where: "Campaign map → a battle node (1-A, 2-B…); also a tower floor", screens: ["node-details"], e2e: ["battle.spec.ts", "enemy-details.spec.ts"] },
  { name: "PvP Modes", section: "battle", where: "home → BATTLE → PvP Modes", screens: ["pvp-modes"], route: { taps: [...battle, tap(SELECT.pvp)], shows: "pvp-modes" }, link: "Pvp", e2e: ["pvp.spec.ts"] },
  { name: "Arena rank rewards", section: "battle", where: "PvP Modes → the arena's battle result (a rank payout)", screens: ["pvp-rank-rewards"], e2e: ["rank-boards.spec.ts"] },
  { name: "Summoner Showdown celebration", section: "battle", where: "PvP Modes → a Summoner Showdown tile → its rank reward", screens: ["lta-celebrate"], e2e: ["lta.spec.ts"] },
  { name: "Friendly Brawls", section: "battle", where: "home → BATTLE → Friendly Brawls", screens: ["brawl-mode"], route: { taps: [...battle, tap(SELECT.social)], shows: "brawl-mode" }, link: "SocialPvp", e2e: ["brawls.spec.ts"] },
  { name: "Squad select", section: "battle", where: "before every battle (a node's BATTLE, an event tier, the arena, a tower floor…)", screens: ["squad"], e2e: ["battle.spec.ts", "battle-defaults.spec.ts"] },
  { name: "Battle screen", section: "battle", where: "Squad select → BATTLE; its victory / defeat views over it", screens: ["battle"], e2e: ["battle.spec.ts", "battle-ui.spec.ts", "battle-world.spec.ts"] },

  // --- events, towers, tournament ---
  { name: "Tower", section: "events", where: "Towers of Endurance → a tower: its floors", screens: ["tower"], e2e: ["towers.spec.ts"] },
  { name: "Milestone rewards", section: "events", where: "a tower's, a contest's, a raid's or an expedition's milestone rewards", screens: ["milestones"], e2e: ["towers.spec.ts", "contest-contributions.spec.ts"] },
  { name: "Leaderboard contest", section: "events", where: "Event → its contest (also on login while one runs)", screens: ["contest"], e2e: ["contest-contributions.spec.ts", "rank-boards.spec.ts"] },
  { name: "Club contributions", section: "events", where: "Leaderboard contest → a club's row", screens: ["contributions"], e2e: ["contest-contributions.spec.ts"] },
  { name: "Tournament defense log", section: "events", where: "Sorcerer's Tournament → DEFENSE LOG", screens: ["koth-defense-log"], e2e: ["rank-boards.spec.ts"] },
  { name: "Tournament leaderboard", section: "events", where: "Sorcerer's Tournament → LEADERBOARD", screens: ["koth-leaderboard"], e2e: ["rank-boards.spec.ts"] },
  { name: "Tournament rank rewards", section: "events", where: "Sorcerer's Tournament → its rank rewards", screens: ["koth-rank-rewards"], e2e: ["rank-boards.spec.ts"] },
  { name: "Raid details", section: "events", where: "Club adventures → a raid (SUMMARY / DETAILS / REWARDS / UNITS tabs)", screens: ["raid-summary", "raid-details", "raid-rewards", "raid-units"], scenarios: ["raid-in-progress:raid=titans,tier=2,health=40,defeated=1"], e2e: ["raids.spec.ts"] },
  { name: "Raid aura", section: "events", where: "Club adventures → a raid with bosses to choose (Titans) → SUMMARY → a boss card's aura icon (top right); a recommended unit opens its details", screens: ["raid-aura"], scenarios: ["raid-in-progress:raid=titans"] },
  { name: "Raid tier select", section: "events", where: "Club adventures → a raid → SUMMARY → START: its tiers", screens: ["raid-tiers"], e2e: ["raids.spec.ts"] },
  { name: "Raid rewards", section: "events", where: "Club adventures → a raid → a pending reward: its chest (after the Raid cinematic); CLAIM opens its items as a Pack opening", screens: ["raid-chest"], scenarios: ["raid-reward:raid=ursula"] },
  { name: "Raid cinematic", section: "events", where: "Club adventures → a raid → a pending reward: its cinematic, before the Raid rewards", screens: ["raid-cinematic"], scenarios: ["raid-reward:raid=ursula"] },
  { name: "Raid leaderboards", section: "events", where: "Club adventures → a raid → LEADERBOARDS", screens: ["raid-leaderboard"], e2e: ["raids.spec.ts", "club-dungeon.spec.ts"] },
  { name: "Club dungeon", section: "events", where: "Club adventures / the club lobby → the dungeon: its nodes, players and doors", screens: ["club-dungeon", "club-dungeon-node", "club-dungeon-players", "club-dungeon-doors"], link: "ClubDungeon", e2e: ["club-dungeon.spec.ts"] },
  { name: "Club expedition", section: "events", where: "Club adventures → an expedition: floor select, difficulty, board, rewards, INFO, room INFO; a boss room's mutator: the active mutators (also the Summoner Showdown lobby's mutator icon)", screens: ["expedition-floors", "expedition-difficulty", "expedition-board", "expedition-chest", "expedition-info", "expedition-room-info", "active-mutators"], link: "Expeditions", scenarios: ["expedition-floor-chest", "expedition-treasure-room"], e2e: ["expeditions.spec.ts"] },
  { name: "Beacon chamber", section: "events", where: "Club expedition → the board → a beacon chamber", screens: ["deploy-room"], e2e: ["expeditions.spec.ts"] },

  // --- social ---
  { name: "Clubs", section: "social", where: "Social without a club; the club lobby's FIND CLUB", screens: ["clubs"], link: "ClubList", e2e: ["clubs.spec.ts"] },
  { name: "Club lobby", section: "social", where: "Social in a club (CLUB tab)", screens: ["club-hub"], e2e: ["clubs.spec.ts", "koth-challenge.spec.ts"] },
  { name: "Club requests", section: "social", where: "Social → REQUESTS tab; home's club requests gift box (in a club, while a clubmate's request waits)", screens: ["club-requests"], link: "ClubDonations", e2e: ["clubs.spec.ts", "club-support-box.spec.ts"] },
  { name: "Club invites", section: "social", where: "Social → INVITES tab", screens: ["club-invites"], e2e: ["clubs.spec.ts"] },
  { name: "Friends", section: "social", where: "Social → FRIENDS tab (also its brawls tab)", screens: ["friends"], link: "Friends", e2e: ["clubs.spec.ts", "brawls.spec.ts"] },
  { name: "Club quests", section: "social", where: "Daily Quests → CLUB tab", screens: ["club-quests"], e2e: ["clubs.spec.ts"] },
  { name: "Achievements", section: "social", where: "Daily Quests → ACHIEVEMENTS tab", screens: ["achievements"], link: "Achievements", e2e: ["inbox-quests.spec.ts"] },

  // --- over any screen ---
  { name: "Level up", section: "any", where: "after a reward levels the player up", screens: ["level-up"], e2e: ["passport.spec.ts"] },
  { name: "Trophy celebration", section: "any", where: "a trophy just earned, over the screen that earned it", screens: ["trophy-celebration"] },
  { name: "Message bubble", section: "any", where: "the game's message bubble with its text and OK over a screen (a locked store item says what unlocks it)", screens: ["message-bubble"] },
  { name: "Alert", section: "any", where: "an OK alert over any screen (a locked feature a link leads to, a refusal)", screens: ["alert"], e2e: ["link-device.spec.ts", "exchange.spec.ts"] },
  { name: "Maintenance", section: "any", where: "the server's maintenance or a failed content update: the dialog over everything, RETRY", screens: ["maintenance"] },
];

/** the home button the CLI taps to get back home from a screen with the header */
export const HOME_BUTTON = HUD_HOME;

/** the feature named `name` (case and spaces ignored), else undefined */
export function feature(name: string): Feature | undefined {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return FEATURES.find((f) => key(f.name) === key(name));
}

/** the feature that owns screen class `screen` */
export function featureOfScreen(screen: string): Feature | undefined {
  return FEATURES.find((f) => f.screens.includes(screen));
}
