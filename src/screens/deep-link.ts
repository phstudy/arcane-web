// Where a GO button leads (a mail's, a quest's): the game's deep link locations, the ones the browser client has a
// screen for. A location without one yet is refused (the caller says so).
import { achievementsScreen } from "./achievements";
import { campaignMapScreen, campaignRequirementsPopup, campaignSelectorScreen } from "./campaign";
import { CAMPAIGN_TABLES, type Ident } from "./campaign-data";
import { featureDisabled, featureUnlocked, gamedataFeatureId, lockedMessageKey } from "../content/lockable-features";
import { alertPopup } from "./alert-popup";
import type { Gamedata } from "../content/gamedata";
import type { Player } from "../gen/serverproto_pb";
import { PassportTab } from "./passport-bindings";
import { clubScreen } from "./club-hub";
import { clubListScreen } from "./club-list";
import { clubRequestsScreen } from "./club-requests";
import { friendsScreen } from "./friends";
import { inboxScreen } from "./inbox";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { passportScreen } from "./passport";
import { questsScreen } from "./quests";
import { rosterScreen } from "./roster";

/** the game's deep link locations (the values servers send) */
export const DeepLink = {
  UnitInventory: 1,
  UnitDetails: 2,
  Campaign: 3,
  DailyActivities: 4,
  Friends: 5,
  Achievements: 6,
  DailyEvents: 7,
  ScheduledEvents: 8,
  Shipments: 9,
  Store: 10,
  Pvp: 11,
  Tower: 12,
  Home: 13,
  DailyLogin: 14,
  ClubList: 15,
  ClubHub: 16,
  ClubDonations: 17,
  SpellInventory: 18,
  UnitAbilityUpgrade: 19,
  SpellUpgrade: 20,
  ClubDungeon: 21,
  Inbox: 22,
  PassportSeason: 23,
  KothLobby: 24,
  SorcererStone: 25,
  ClubWar: 26,
  StoreTab: 27,
  EmailConnect: 28,
  Raids: 29,
  Expeditions: 31,
  SocialPvp: 32,
} as const;

/** a parameter of one whole number (the store's item or tab: "<id>", nothing after a colon), else null */
const singleId = (param: string): bigint | null => (param.split(":").length === 1 ? idOf(param) : null);

/**
 * The screens loaded when followed (their modules load the store, the events, the towers…), by location, for the
 * parameter as the game reads it; null: the link leads nowhere (a parameter the game refuses):
 * - unit details: the unit's definition id (else nothing);
 * - daily / scheduled events: the event of that content id with its tiers open (a scheduled one also a group by
 *   "event_group:<id>", its events), else the list;
 * - shipments: the exchange tab on that exchange (else the first); store: on the store item "<id>" (else the first
 *   tab); store tab: on the tab "<id>" (else the first);
 * - tower: "<tower id>:<map id>" that tower, else the tower select;
 * - ability upgrade: "<unit id>[:<ability index>]" (a unit the game data has; an index past its abilities is 0);
 *   spell upgrade: a spell the game data has; sorcerer stone: the unit's definition id;
 * - the arena, the showdown lobby, the club war, the raids, the club expeditions (both their locations), the brawls,
 *   the collection's spells: no parameter;
 * - email connect: home (the game opens home with its account connect; not here).
 */
const LAZY: Record<number, (param: string, nav: Nav) => Promise<ScreenFactory | null>> = {
  [DeepLink.UnitDetails]: async (param) => {
    const id = idOf(param);
    if (id === null) return null;
    const { unitDetailsScreen } = await import("./unit-details");
    return (n) => unitDetailsScreen(n, [id], 0);
  },
  [DeepLink.DailyEvents]: async (param) => {
    const eventId = param ? idOf(param) : null;
    const { eventScreen } = await import("./events");
    return (n) => eventScreen(n, "daily", eventId === null ? {} : { link: { eventId } });
  },
  [DeepLink.ScheduledEvents]: async (param) => {
    const eventId = param ? idOf(param) : null;
    const parts = param.split(":");
    const groupId = eventId === null && parts.length === 2 && parts[0] === "event_group" ? idOf(parts[1]!) : null;
    const { eventScreen } = await import("./events");
    return (n) => eventScreen(n, "scheduled", eventId !== null ? { link: { eventId } } : groupId !== null ? { link: { groupId } } : {});
  },
  [DeepLink.Shipments]: async (param) => {
    const { storeScreen } = await import("./store");
    return (n) => storeScreen(n, { shipment: idOf(param) ?? 0n });
  },
  [DeepLink.Store]: async (param) => {
    const item = singleId(param);
    const { storeScreen } = await import("./store");
    return (n) => storeScreen(n, item === null ? {} : { item });
  },
  [DeepLink.StoreTab]: async (param) => {
    const tab = singleId(param);
    const { storeScreen } = await import("./store");
    return (n) => storeScreen(n, tab === null ? {} : { tab });
  },
  [DeepLink.Pvp]: async () => {
    const { arenaScreen } = await import("./pvp");
    return keepingContent((n) => arenaScreen(n));
  },
  [DeepLink.Tower]: async (param) => {
    const parts = param.split(":");
    const [towerId, mapId] = parts.length === 2 ? [idOf(parts[0]!), idOf(parts[1]!)] : [null, null];
    const { towerScreen, towerSelectScreen } = await import("./towers");
    return towerId !== null && mapId !== null ? (n) => towerScreen(n, { towerId, mapId }) : (n) => towerSelectScreen(n);
  },
  [DeepLink.SpellInventory]: async () => {
    const { InventoryTab } = await import("./inventory-tabs");
    return (n) => rosterScreen(n, { start: { tab: InventoryTab.Spells, choices: [], scroll: 0 } });
  },
  [DeepLink.UnitAbilityUpgrade]: async (param, nav) => {
    const parts = param.split(":");
    const id = idOf(parts[0] ?? "");
    if (id === null) return null;
    const def = (await nav.session.gamedata("unit")).byId("unit").get(Number(id));
    if (!def) return null;
    const asked = parts.length > 1 && /^[+-]?\d+$/.test(parts[1]!.trim()) ? Number(parts[1]) : 0;
    const index = asked < ((def.abilities as unknown[] | undefined) ?? []).length ? asked : 0;
    const { abilityUpgradeScreen } = await import("./ability-upgrade");
    return (n) => abilityUpgradeScreen(n, id, index);
  },
  [DeepLink.SpellUpgrade]: async (param, nav) => {
    const id = idOf(param);
    if (id === null || !(await nav.session.gamedata("spell")).byId("spell").get(Number(id))) return null;
    const { spellUpgradeScreen } = await import("./ability-upgrade");
    return (n) => spellUpgradeScreen(n, [id], 0);
  },
  [DeepLink.ClubDungeon]: async () => {
    const { expeditionFloorScreen } = await import("./expeditions");
    return (n) => expeditionFloorScreen(n);
  },
  [DeepLink.Expeditions]: async () => {
    const { expeditionFloorScreen } = await import("./expeditions");
    return (n) => expeditionFloorScreen(n);
  },
  [DeepLink.KothLobby]: async () => {
    const { kothScreen } = await import("./koth");
    return (n) => kothScreen(n);
  },
  [DeepLink.SorcererStone]: async (param) => {
    const id = idOf(param);
    if (id === null) return null;
    const { sorcererStoneScreen } = await import("./sorcerer-stone");
    return (n) => sorcererStoneScreen(n, [id], 0);
  },
  [DeepLink.ClubWar]: async () => {
    const { clubWarScreen } = await import("./club-war");
    return (n) => clubWarScreen(n);
  },
  [DeepLink.Raids]: async () => {
    const { raidSelectScreen } = await import("./raids");
    return (n) => raidSelectScreen(n);
  },
  [DeepLink.SocialPvp]: async () => {
    const { brawlModeScreen } = await import("./brawl-mode");
    return (n) => brawlModeScreen(n);
  },
};

/** a parameter that is a whole number (an activity's, a campaign's id), else null */
const idOf = (param: string): bigint | null => (/^\d+$/.test(param) ? BigInt(param) : null);

/**
 * The screen of a location for its parameter (a deep link's sub-location), as the game reads it:
 * - daily quests, achievements: the quest's definition id selected;
 * - daily login: the inbox, the daily login opened over it;
 * - passholder season: "activities" its quests tab, a quest's id that tab with the quest selected, else its rewards;
 * - campaign: "<id>[:map[:node[:battle]]]" (each index a number or "next"): see campaignLinkTarget;
 * - friends: "<friend id>:<invite token>" adds that friend by their invite link as the list opens; else the list.
 */
const SCREENS: Record<number, (param: string) => ScreenFactory> = {
  [DeepLink.UnitInventory]: () => (n) => rosterScreen(n),
  [DeepLink.DailyActivities]: (param) => {
    const selected = idOf(param);
    return (n) => questsScreen(n, selected === null ? {} : { selected });
  },
  [DeepLink.Friends]: (param) => {
    const parts = param.split(":");
    return parts.length === 2 ? (n) => friendsScreen(n, { inviteLink: { friendId: parts[0]!, token: parts[1]! } }) : (n) => friendsScreen(n);
  },
  [DeepLink.Achievements]: (param) => {
    const selected = idOf(param);
    return (n) => achievementsScreen(n, selected === null ? {} : { selected });
  },
  [DeepLink.Inbox]: () => (n) => inboxScreen(n),
  // the inbox, with the daily login opened over it
  [DeepLink.DailyLogin]: () => (n) => inboxScreen(n, { dailyLogin: true }),
  [DeepLink.PassportSeason]: (param) => {
    const selected = idOf(param);
    if (param === "activities") return (n) => passportScreen(n, { tab: PassportTab.Activities });
    if (selected !== null) return (n) => passportScreen(n, { tab: PassportTab.Activities, selected });
    return (n) => passportScreen(n);
  },
  [DeepLink.ClubList]: () => (n) => clubListScreen(n),
};

/** where a campaign link leads: the selector (on a group), a campaign's map at an address, a locked campaign's entry requirements */
export type CampaignLink = { group?: number } | { campaign: number; address: Ident; details: boolean } | { requirements: number };

/** the highest index the player's progress entries of campaign `id` reach (0 when none): of maps, a map's nodes, a node's battles */
function highest(player: Pick<Player, "campaignProgress">, id: bigint, of: "mapIndex" | "nodeIndex" | "battleIndex", map?: number, node?: number): number {
  let top = 0;
  for (const p of player.campaignProgress) {
    const c = p.campaignIdentifier;
    if (!c || c.campaignId !== id || (map !== undefined && Number(c.mapIndex) !== map) || (node !== undefined && Number(c.nodeIndex) !== node)) continue;
    top = Math.max(top, Number(c[of]));
  }
  return top;
}

/** an index part of a campaign link: "next" (the player's highest), a whole number, else 0 */
const indexOf = (part: string, next: () => number): number => (part === "next" ? next() : /^[+-]?\d+$/.test(part.trim()) ? Number(part) : 0);

/**
 * The campaign location's target for its parameter "<id>[:map[:node[:battle]]]", as the game reads it: none → the
 * selector; a campaign group's id → the selector on it; a campaign whose lockable feature is locked → nothing; one the
 * player has no progress in (not active) → its entry requirements popup (`showLocked`), else nothing; otherwise its map
 * at the address (map, node, battle: each a number, "next" for the player's highest, 0 when left out), with the node's
 * details opened at once when a node (or battle) index was given. An id that is neither → nothing.
 */
export function campaignLinkTarget(gd: Gamedata, player: Pick<Player, "campaignProgress" | "unlockedFeatures" | "disabledFeatures">, param: string, showLocked = true): CampaignLink | null {
  const parts = param.split(":");
  const id = idOf(parts[0] ?? "");
  if (id === null) return param ? null : {};
  if (gd.table("campaignGroup").some((g) => BigInt(g.id as number) === id)) return { group: Number(id) };
  const row = gd.table("campaign").find((c) => BigInt(c.id as number) === id);
  if (!row) return null;
  if (!featureUnlocked(player, gamedataFeatureId(String(row.lockableFeature ?? "")))) return null;
  if (!player.campaignProgress.some((p) => p.campaignIdentifier?.campaignId === id)) return showLocked ? { requirements: Number(id) } : null;
  const mapIndex = parts.length > 1 ? indexOf(parts[1]!, () => highest(player, id, "mapIndex")) : 0;
  const nodeIndex = parts.length > 2 ? indexOf(parts[2]!, () => highest(player, id, "nodeIndex", mapIndex)) : 0;
  const battleIndex = parts.length > 3 ? indexOf(parts[3]!, () => highest(player, id, "battleIndex", mapIndex, nodeIndex)) : 0;
  return { campaign: Number(id), address: { campaignId: Number(id), mapIndex, nodeIndex, battleIndex }, details: parts.length > 2 };
}

/** the feature a location needs (the game's table; a location not listed needs none) */
export const LINK_FEATURES: Readonly<Partial<Record<number, string>>> = {
  [DeepLink.Friends]: "FRIENDS",
  [DeepLink.DailyEvents]: "DAILY_EVENTS",
  [DeepLink.ScheduledEvents]: "SCHEDULED_EVENTS",
  [DeepLink.Shipments]: "SHIPMENTS",
  [DeepLink.Store]: "STORE",
  [DeepLink.Pvp]: "PVP",
  [DeepLink.Tower]: "TOWER",
  [DeepLink.ClubDungeon]: "CLUB_DUNGEON",
  [DeepLink.Raids]: "RAIDS",
  [DeepLink.Expeditions]: "EXPEDITIONS",
  [DeepLink.SocialPvp]: "SOCIAL_PVP",
};

/**
 * Whether a link to `location` may be followed, as the game checks its feature first: open (or no feature needed);
 * "disabled" (nothing happens, nothing said); "locked" (the feature's locked text in an alert).
 */
export function linkGate(player: Pick<Player, "unlockedFeatures" | "disabledFeatures">, location: number): "open" | "disabled" | "locked" {
  const name = LINK_FEATURES[location];
  const id = name ? gamedataFeatureId(name) : 0;
  if (!id) return "open";
  if (featureDisabled(player, id)) return "disabled";
  return featureUnlocked(player, id) ? "open" : "locked";
}

/**
 * Opens the screen of a deep link location (with its parameter, as the game reads it) from the first screen; false
 * when the location has none here. As the game, the location's feature is checked first: a disabled one leads nowhere,
 * a locked one says what unlocks it in an alert over the screen shown. The campaign's and the club's (which need the
 * gamedata or the player) open once those are read, and may then open nothing, as the game's do.
 */
export function followDeepLink(nav: Nav, location: number, param = ""): boolean {
  if (!deepLinkHasScreen(location)) return false;
  if (!LINK_FEATURES[location]) return openLink(nav, location, param);
  const session = nav.session;
  void Promise.all([session.player(), session.gamedata("lockableFeatures")])
    .then(([player, gd]) => {
      const gate = linkGate(player, location);
      if (gate === "open") return void openLink(nav, location, param);
      if (gate === "locked") nav.push(alertPopup(session.loc.t(lockedMessageKey(gd, player, LINK_FEATURES[location]!))));
    })
    .catch((e: unknown) => nav.log(e));
  return true;
}

/** opens a location's screen (its feature open) */
function openLink(nav: Nav, location: number, param: string): boolean {
  if (location === DeepLink.Home) {
    nav.home();
    return true;
  }
  const session = nav.session;
  if (location === DeepLink.Campaign) {
    void Promise.all([session.gamedata(...CAMPAIGN_TABLES), session.player()])
      .then(([gd, player]) => {
        const t = campaignLinkTarget(gd, player, param);
        if (!t) return console.warn(`campaign deep link: nothing to open for "${param}"`);
        // a campaign not open yet: its entry requirements over the screen shown (no other screen opens)
        if ("requirements" in t) return nav.push(campaignRequirementsPopup(t.requirements));
        nav.home();
        nav.push("campaign" in t ? (n) => campaignMapScreen(n, t.campaign, { address: t.address, details: t.details }) : (n) => campaignSelectorScreen(n, t));
      })
      .catch((e: unknown) => nav.log(e));
    return true;
  }
  if (location === DeepLink.ClubHub || location === DeepLink.ClubDonations) {
    // the club's screens: in a club, the club hub or its requests; else the club list (the hub's link) or nothing
    void session
      .player()
      .then((p) => {
        const inClub = p.clubId !== "";
        if (!inClub && location === DeepLink.ClubDonations) return;
        nav.home();
        nav.push(!inClub ? (n) => clubListScreen(n) : location === DeepLink.ClubHub ? (n) => clubScreen(n) : (n) => clubRequestsScreen(n));
      })
      .catch((e: unknown) => nav.log(e));
    return true;
  }
  if (location === DeepLink.EmailConnect) {
    nav.home();
    return true;
  }
  const lazy = LAZY[location];
  if (lazy) {
    void lazy(param, nav)
      .then((screen) => {
        if (!screen) return console.warn(`deep link ${location}: nothing to open for "${param}"`);
        nav.home();
        nav.push(screen);
      })
      .catch((e: unknown) => nav.log(e));
    return true;
  }
  const screen = SCREENS[location];
  if (!screen) return false;
  nav.home();
  nav.push(screen(param));
  return true;
}

/** Whether a deep link location has a screen here (Home included). */
export const deepLinkHasScreen = (location: number): boolean =>
  location === DeepLink.Home || location === DeepLink.Campaign || location === DeepLink.ClubHub || location === DeepLink.ClubDonations || location === DeepLink.EmailConnect || LAZY[location] !== undefined || SCREENS[location] !== undefined;
