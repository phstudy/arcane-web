// An inventory item's details popup (ui_view_inventoryitemdetailsview), opened by a tap on an item of a reward list:
// the item's icon, name and description, how many the player holds (a club item: the club's count against its cap
// instead, and the player's own amount earned today against its daily limit with the time to its daily reset), FIND (item find, while that feature is unlocked; the lock while it is not) for
// the item kinds item find has, GO for an item with a deep link (a club item: FIND and GO in a club, whatever its kind
// and link), JOIN CLUB for a club item without a club, and the VIP
// marker of a VIP-only item. Its close button and scrim close it. FIND opens item find, GO follows the deep link, JOIN
// CLUB the club list. REQUEST (a donatable item, in a club, where the popup may lead away) asks the club for the item
// (club-item-request.ts): pressable once the player's next request is due, its timer counting to it until then; a tap
// on it while it waits opens the club's requests. A gear piece lists the player's units whose current gear still needs it
// (as their slot's gear or in its recipe), strongest first, or says no other unit can use it; a unit there opens its
// details (where the popup may lead away).
// Paths start below the view's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { abbreviated } from "../ui/number-format";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { formatTimeLeft } from "../ui/time-format";
import { listItemOf, showTexture } from "./bind";
import { bindCard, rosterCards, type RosterCard, type RosterLook } from "./roster-bindings";
import { unitsNeedingGear } from "./unit-crafting";
import { setInteractable } from "./button-state";
import { emotePrefabOf } from "./battle-emotes";
import { serverNow } from "../net/server-clock";

export const ITEM_DETAILS_VIEW = "ui_view_inventoryitemdetailsview";
/** the game data the popup reads */
export const ITEM_DETAILS_TABLES = ["inventoryItem", "constants", "unit"];
const W = "Overlay Canvas/Window";
export const ITEM_DETAILS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  icon: `${W}/Item Button/InventoryItemIconWidget/Icon`,
  overlays: [`${W}/Item Button/InventoryItemIconWidget/Overlay 1`, `${W}/Item Button/InventoryItemIconWidget/Overlay 2`],
  clubLock: `${W}/Item Button/InventoryItemIconWidget/Lock`,
  name: `${W}/Item Name`,
  personal: `${W}/Player Own Container`,
  owned: `${W}/Player Own Container/Owned Count Label`,
  club: `${W}/Club Own Container`,
  clubOwned: `${W}/Club Own Container/Club Owned Count`,
  clubLimit: `${W}/Club Own Container/Personal limit count`,
  clubReset: `${W}/Club Own Container/Reset Container`,
  description: `${W}/Description`,
  find: `${W}/Button Container/Find Button`,
  findLock: `${W}/Button Container/Find Button/Lock`,
  request: `${W}/Button Container/Request Button`,
  requestText: `${W}/Button Container/Request Button/Text`,
  requestTimer: `${W}/Button Container/Request Button/Timer`,
  go: `${W}/Button Container/Deep Link Button`,
  joinClub: `${W}/Button Container/Join Club Button`,
  gearIndicator: `${W}/CanUseGearIndicator`,
  vip: `${W}/VIP Container`,
  clubResetTimer: `${W}/Club Own Container/Reset Container/Reset Timer`,
  usedBy: "Overlay Canvas/Unit Gear Used By Widget",
  usedByScroll: "Overlay Canvas/Unit Gear Used By Widget/Scroll Canvas/Scroll View",
  usedByContent: "Overlay Canvas/Unit Gear Used By Widget/Scroll Canvas/Scroll View/Viewport/Content",
  usedByEmpty: "Overlay Canvas/Unit Gear Used By Widget/No other units label",
} as const;

/** the item types item find has no page for (the game's list) */
const NOT_FOUND_BY_FIND = new Set(["CURRENCY", "PLAYER_XP_MATERIAL", "ENERGY", "ACHIEVEMENT_PIN", "LIMITED_PIN", "SEASONAL_PASSPORT", "SEASONAL_PASSPORT_PIN", "MILESTONE_POINT"]);

/** the deep link locations in the game's order (gamedata names them; GO follows the number) */
const DEEP_LINKS = ["INVALID", "UNIT_INVENTORY", "UNIT_DETAILS", "CAMPAIGN", "DAILY_ACTIVITIES", "FRIENDS", "ACHIEVEMENTS", "DAILY_EVENTS", "SCHEDULED_EVENTS", "SHIPMENTS", "STORE", "PVP", "TOWER", "HOME", "DAILY_LOGIN", "CLUB_LIST", "CLUB_HUB", "CLUB_DONATIONS", "SPELL_INVENTORY", "UNIT_ABILITY_UPGRADE", "SPELL_UPGRADE", "CLUB_DUNGEON", "INBOX", "PASSPORT_SEASON", "KOTH_LOBBY", "SORCERER_STONE", "CLUB_WAR", "STORE_TAB", "EMAIL_CONNECT", "RAIDS", "SORCERER_TOME", "EXPEDITIONS", "SOCIAL_PVP"];

/** a deep link location as the game data names it (a number, or the location's name) as a number (0: none) */
export const linkLocationOf = (v: unknown): number => (typeof v === "number" ? v : Math.max(0, DEEP_LINKS.indexOf(String(v ?? "INVALID"))));

/** an item's deep link location as a number (0: none) */
export const deepLinkOf = (row: Row): number => linkLocationOf(row.deepLinkLocation);

/** What the popup shows for an item. */
export interface ItemDetails {
  itemId: number;
  icon: string;
  name: string;
  description: string;
  /** the club's item (counted in the club's inventory) */
  club: boolean;
  /** the player's count, or the club's (with its cap) for a club item */
  owned: string;
  /** a club item: the player's amount earned today against its daily limit ("3 / 5"; the amount alone without a limit) */
  limit: string;
  /** a club item: seconds until the player's daily amount resets (null: no reset running) */
  reset: number | null;
  /** a gear piece: the player's units whose current gear needs it (null: not a gear piece) */
  usedBy: RosterCard[] | null;
  /** a unit there opens its details (the popup may lead away) */
  openUnits: boolean;
  find: { shown: boolean; unlocked: boolean };
  /** GO: shown, and the deep link it follows (0: none, the tap leads nowhere) */
  go: { shown: boolean; link: number };
  joinClub: boolean;
  vip: boolean;
  /** REQUEST: shown, and the seconds until the player's next request is due (0: pressable) */
  request: { shown: boolean; wait: number };
  /** an emote item: the emote's prefab ("<bundle>/<asset>"), played over its icon on a loop */
  emote?: string;
}

/** The details of item `itemId` for `player` (null: gamedata does not know it); `gd` holds ITEM_DETAILS_TABLES. */
export function itemDetails(
  gd: Gamedata,
  player: Pick<Player, "itemInventory" | "unlockedFeatures" | "disabledFeatures" | "clubId" | "nextClubItemRequestTimestamp" | "clubInventoryItemTrackers" | "unitInventory">,
  itemId: number,
  loc: Pick<Loc, "t">,
  opts: { allowNavigateAway?: boolean; vip?: boolean; clubCount?: bigint; now?: number; ignoreUnit?: bigint } = {},
): ItemDetails | null {
  const row = gd.byId("inventoryItem").get(itemId);
  if (!row) return null;
  const navigate = opts.allowNavigateAway ?? true;
  const findUnlocked = featureUnlocked(player, featureId("ITEM_FIND"));
  const club = !!row.isClubInventoryExclusive;
  const inClub = !!player.clubId;
  const held = player.itemInventory.filter((i) => Number(i.id) === itemId).reduce((n, i) => n + i.count, 0n);
  const cap = Number(((gd.single("constants").itemCaps ?? []) as Row[]).find((c) => Number(c.item) === itemId)?.cap ?? -1);
  const clubCount = opts.clubCount ?? 0n;
  const findShown = !NOT_FOUND_BY_FIND.has(String(row.type ?? "")) && navigate;
  const link = deepLinkOf(row);
  const now = opts.now ?? serverNow();
  // a club item's personal daily amount: earned against the club currency's personal limit (a plain count without one)
  const tracker = player.clubInventoryItemTrackers.find((t) => Number(t.id) === itemId);
  const earned = tracker?.personalDailyLimitedAmountEarned ?? 0n;
  const daily = ((gd.single("constants").currencyIds as Row | undefined)?.clubCurrencies as Row[] | undefined)?.find((c) => Number(c.itemId) === itemId)?.maxPersonalDailyLimit;
  let resetAt = Number(tracker?.personalDailyLimitedAmountExpirationTimestamp ?? 0n);
  // the reset comes every day after the one the tracker names
  if (resetAt) while (resetAt < now) resetAt += 86400;
  return {
    itemId,
    icon: String(row.icon ?? ""),
    name: loc.t(String(row.nameKey ?? "")),
    description: loc.t(String(row.descriptionKey ?? "")),
    club,
    owned: club ? (cap > 0 ? `${abbreviated(clubCount)} / ${abbreviated(cap)}` : abbreviated(clubCount)) : abbreviated(held),
    limit: club ? (daily === undefined ? abbreviated(earned) : `${abbreviated(earned)} / ${abbreviated(Number(daily))}`) : "",
    reset: club && resetAt ? resetAt - now : null,
    usedBy: row.type === "UNIT_GEAR" ? rosterCards(unitsNeedingGear(player, gd, itemId, opts.ignoreUnit ?? 0n), gd) : null,
    openUnits: navigate,
    // a club item: FIND and GO shown in a club (whatever else would show them), JOIN CLUB without one
    find: { shown: club ? inClub : findShown, unlocked: findUnlocked },
    go: { shown: club ? inClub : findUnlocked && navigate && link !== 0, link },
    joinClub: club && !inClub,
    vip: !!opts.vip,
    ...(emotePrefabOf(row) ? { emote: emotePrefabOf(row)! } : {}),
    request: { shown: !!row.canBeDonated && inClub && navigate, wait: Math.max(0, Number(player.nextClubItemRequestTimestamp) - now) },
  };
}

/** REQUEST: shown or not; pressable once the next request is due, its timer counting to it until then */
export function bindRequestButton(root: UiNode, request: ItemDetails["request"], loc?: Pick<Loc, "t">): void {
  const button = root.find(ITEM_DETAILS.request);
  setActive(button, request.shown);
  if (!request.shown) return;
  setInteractable(button, request.wait <= 0);
  setActive(root.find(ITEM_DETAILS.requestTimer), request.wait > 0);
  setActive(root.find(ITEM_DETAILS.requestText), request.wait <= 0);
  if (request.wait > 0 && loc) setText(root.find(ITEM_DETAILS.requestTimer), formatTimeLeft(request.wait, loc));
}

/** the icons the popup draws: the item's, and its used-by units' portraits and stones */
export const itemDetailsIcons = (d: ItemDetails): string[] => [d.icon, ...(d.usedBy ?? []).flatMap((c) => (c.stone ? [c.portrait, c.stone] : [c.portrait]))];

export function applyItemDetails(view: UiTree, d: ItemDetails, icons: ReadonlyMap<string, ImageRef>, loc?: Pick<Loc, "t">, look?: RosterLook): void {
  const root = view.root;
  showTexture(root.find(ITEM_DETAILS.icon), icons.get(d.icon));
  for (const p of ITEM_DETAILS.overlays) setActive(root.find(p), false);
  setActive(root.find(ITEM_DETAILS.clubLock), d.club && d.joinClub);
  setText(root.find(ITEM_DETAILS.name), d.name);
  setText(root.find(ITEM_DETAILS.description), d.description);
  setActive(root.find(ITEM_DETAILS.personal), !d.club);
  setActive(root.find(ITEM_DETAILS.club), d.club);
  if (d.club) {
    setText(root.find(ITEM_DETAILS.clubOwned), d.owned);
    setText(root.find(ITEM_DETAILS.clubLimit), d.limit);
  } else setText(root.find(ITEM_DETAILS.owned), d.owned);
  setActive(root.find(ITEM_DETAILS.clubReset), d.reset !== null);
  if (d.reset !== null && loc) setText(root.find(ITEM_DETAILS.clubResetTimer), formatTimeLeft(Math.max(0, d.reset), loc));
  setActive(root.find(ITEM_DETAILS.find), d.find.shown);
  setActive(root.find(ITEM_DETAILS.findLock), !d.find.unlocked);
  bindRequestButton(root, d.request, loc);
  setActive(root.find(ITEM_DETAILS.go), d.go.shown);
  setActive(root.find(ITEM_DETAILS.joinClub), d.joinClub);
  setActive(root.find(ITEM_DETAILS.gearIndicator), false);
  setActive(root.find(ITEM_DETAILS.vip), d.vip);
  setActive(root.find(ITEM_DETAILS.usedBy), d.usedBy !== null);
  if (d.usedBy) {
    setActive(root.find(ITEM_DETAILS.usedByEmpty), d.usedBy.length === 0);
    const item = d.usedBy.length ? listItemOf(view, ITEM_DETAILS.usedByScroll) : null;
    root.find(ITEM_DETAILS.usedByContent).children = d.usedBy.map((card) => {
      const copy = item!.clone();
      setActive(copy, true);
      bindCard(copy, card, look ?? { gearTierColors: [], healthColor: () => [1, 1, 1, 1] }, icons);
      return copy;
    });
  }
}

/** What a tap on the popup does (a used-by unit: its definition id). */
export type ItemDetailsTap = "close" | "find" | "go" | "joinClub" | "request" | "vip" | { unit: bigint } | null;

export function itemDetailsTap(view: UiTree, on: readonly UiNode[], d: ItemDetails): ItemDetailsTap {
  const root = view.root;
  const hit = (p: string) => on.includes(root.find(p));
  if (hit(ITEM_DETAILS.close)) return "close";
  // greyed while item find is locked, FIND still opens it (the game checks nothing there)
  if (d.find.shown && hit(ITEM_DETAILS.find)) return "find";
  if (d.go.shown && hit(ITEM_DETAILS.go)) return "go";
  if (d.joinClub && hit(ITEM_DETAILS.joinClub)) return "joinClub";
  // greyed while the next request is not due, its tap still goes (to the club's requests)
  if (d.request.shown && hit(ITEM_DETAILS.request)) return "request";
  // a VIP-only item's marker is a button: the store's VIP offer
  if (d.vip && hit(ITEM_DETAILS.vip)) return "vip";
  // a used-by unit: its details where the popup may lead away, else the popup closes
  const unit = d.usedBy?.[root.find(ITEM_DETAILS.usedByContent).children.findIndex((c) => on.includes(c))];
  if (unit) return d.openUnits ? { unit: unit.definitionId } : "close";
  if (tappedOutside(on, root.find(ITEM_DETAILS.scrim), root.find(ITEM_DETAILS.window))) return "close";
  return null;
}

export const itemDetailsTexts = (view: UiTree) => {
  const root = view.root;
  const club = root.find(ITEM_DETAILS.club).active;
  return {
    name: textOf(root.find(ITEM_DETAILS.name)),
    owned: textOf(root.find(club ? ITEM_DETAILS.clubOwned : ITEM_DETAILS.owned)),
    limit: club ? textOf(root.find(ITEM_DETAILS.clubLimit)) : null,
    reset: club && root.find(ITEM_DETAILS.clubReset).active ? textOf(root.find(ITEM_DETAILS.clubResetTimer)) : null,
    usedBy: root.find(ITEM_DETAILS.usedBy).active ? root.find(ITEM_DETAILS.usedByContent).children.length : null,
    buttons: (["find", "request", "go", "joinClub"] as const).filter((b) => root.find(ITEM_DETAILS[b]).active),
    /** the VIP-only marker */
    vip: root.find(ITEM_DETAILS.vip).active,
  };
};
