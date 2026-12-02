// Where an item is found (FIND): the server's answer to item_find made into the list the gear view shows beside an
// item without a recipe, and the find view shows on its own (a unit's tokens, a skin, an ability ingredient). One row per
// source in the original's order: store packs sold for money or for a limited time, store packs sold for gems, active
// exchange offers, campaign battles, the arena, the tournament, club
// expeditions, exchanges that sometimes sell it, summoner challenges, limited time events, event towers, raid tiers,
// the club dungeon, quests, passholder tiers, club conquest, the arena pack, the towers, campaign rewards, the other
// store packs. A store pack's row shows the pack as the store does (its name, previews, timer, purchase limit and buy
// button, which buys it as the store's does: item-find-flow.ts RowBuyer). Each row has
// its title and, where the browser client has the place, GO that opens it. An event's row shows the event's status
// while it runs and "AVAILABLE IN" with the time left before it begins (GO waits for it). A campaign battle's row shows its battle
// container instead: the battle's name, its stars, up to four rewards (first-time rewards first while the battle was
// never won, marked FIRST TIME), BATTLE and AUTO-WIN with the battle's entry cost. BATTLE can be pressed once the battle
// is open and the collection can field a squad for it; AUTO-WIN once it also has three stars (its lock shows while the
// feature is closed). A battle with daily attempts shows them (hearts left, the VIP heart, the reset timer), and with
// none left REFRESH ATTEMPTS in place of the buttons (it opens the battle's details, where the attempts are refreshed). Paths start below the list item prefab's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { PlayerActivityType, type Event, type EventStatus, type ItemCountRange, type ItemFindResponse, type Player, type StoreItem } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type SpriteRef, type UiNode } from "../ui/tree";
import { setTexture, showTexture } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { battleRow, campaignRow, restrictionPasses, type Ident } from "./campaign-data";
import { abbreviated } from "../ui/number-format";
import { markReward, rangeText, REWARD } from "./reward-items";
import { entryCost, INSTANT_FEATURE } from "./instant-battle";
import { bindItemIcon } from "./item-icon";
import { isVip } from "./unit-upgrades";
import { shipmentName } from "./exchange-data";
import { hasBegun, isActive, statusGutter, statusOf } from "./events-data";
import { attemptInfo, normalLeft, outOfAttempts, vipLeft, VIP_FEATURE, type AttemptInfo } from "./campaign-attempts";
import { bindBuyButtons, buyButtonsOf } from "./store-bindings";
import { itemView, soldOut, type ItemView } from "./store-data";
import { formatTimeLeft } from "../ui/time-format";

export const ITEM_FIND_VIEW = "ui_view_itemfindview";

/** below each row (the list item prefab) */
export const FIND_ROW = {
  title: "Title",
  battleTitle: "Battle Title",
  battle: "Battle Container",
  go: "Go Button",
  /** an event's status (as the event screens' gutter shows it) */
  status: "Event Status",
  remaining: "Event Status/Battles Remaining ",
  remainingLabel: "Event Status/Battles Remaining /Battles Remaining Label",
  cooldown: "Event Status/Battle Cooldown Label",
  cooldownTimer: "Event Status/Battle Cooldown Label/Battle Cooldown Timer",
  refreshLabel: "Event Status/Battle Refresh Label",
  refreshTimer: "Event Status/Battle Refresh Label/Battle Refresh Timer",
  /** an exchange (shipment): the item it sells, its price, whether it sells now */
  shipments: "Shipments Container",
  shipmentActive: "Shipments Container/Shipment Active",
  shipmentInactive: "Shipments Container/Shipment Inactive",
  shipmentItem: "Shipments Container/ShipmentItem",
  shipmentIcon: "Shipments Container/ShipmentItem/InventoryItemIconWidget",
  shipmentCount: "Shipments Container/ShipmentItem/Label",
  buy: "Shipments Container/DirectBuyButton",
  buyCost: "Shipments Container/DirectBuyButton/CostButton",
  buyPrice: "Shipments Container/DirectBuyButton/CostButton/Cost Text",
  buyPriceIcon: "Shipments Container/DirectBuyButton/CostButton/Cost Text/Cost Image",
  buyConfirm: "Shipments Container/DirectBuyButton/CostButton/confirm text",
  sale: "Shipments Container/Sale",
  saleText: "Shipments Container/Sale/Sale Text",
  /** an event not begun yet: when it opens */
  availableIn: "Available In Label",
  availableInTimer: "Available In Label/Available In Timer",
} as const;

/** below the battle container */
export const FIND_BATTLE = {
  rewardsTitle: "Rewards Title",
  stars: "Completion Stars",
  /** the reward slots: "InventoryItemListItem", "InventoryItemListItem (1)" … */
  reward: "InventoryItemListItem",
  battle: "Battle Button",
  battleText: "Battle Button/Text",
  battleCost: "Battle Button/Cost Text",
  battleCostIcon: "Battle Button/Cost Text/Cost Image",
  instant: "Instant Battle Button",
  instantText: "Instant Battle Button/Text",
  instantCost: "Instant Battle Button/Cost Text",
  instantCostIcon: "Instant Battle Button/Cost Text/Cost Image",
  instantLock: "Instant Battle Button/Instant battle Lock",
  attempts: "Limited Attempts",
  attemptsLabel: "Limited Attempts/Label",
  heart: "Limited Attempts/Hearts/Heart 1",
  heartCount: "Limited Attempts/Hearts/Heart 1/LimitedCountLabel",
  vipHeart: "Limited Attempts/Hearts/VIP Button",
  vipHeartCount: "Limited Attempts/Hearts/VIP Button/VipCountLabel",
  resetTimer: "Limited Attempts/Reset Timer",
  clubSupport: "Limited Attempts/ClubSupportRequestButton",
  refresh: "Attempts Refresh Button",
  refreshText: "Attempts Refresh Button/Text",
} as const;

/** below a store pack's row */
const ST = "Store Container";
export const FIND_STORE = {
  container: ST,
  name: `${ST}/Store Title`,
  overflow: `${ST}/Content Preview Overflow`,
  overflowLabel: `${ST}/Content Preview Overflow/Label`,
  info: `${ST}/Info Button Container`,
  previews: `${ST}/Store Content Previews`,
  timer: `${ST}/Timer Container`,
  timerLabel: `${ST}/Timer Container/Timer Label`,
  overrideCost: `${ST}/CostOverrideInfo`,
  limit: `${ST}/Purchase Limt Label`,
  buttons: `${ST}/StoreBuyButtons`,
} as const;

/** A campaign battle's container. */
export interface FindBattle {
  ident: Ident;
  stars: number;
  rewards: { itemId: bigint; vip: boolean; icon: string; count: string; firstTime: boolean }[];
  cost: { icon: string; count: string } | null;
  /** BATTLE can be pressed */
  battle: boolean;
  /** AUTO-WIN can be pressed */
  instant: boolean;
  /** the auto-win feature is closed (its lock shows) */
  instantLocked: boolean;
  /** the battle's daily attempts (null: no limit) and whose VIP marks show */
  attempts: { info: AttemptInfo; vipUnlocked: boolean; vip: boolean } | null;
}

/** An exchange's row: one selling the item now can be bought from the row (its price button, CONFIRM first). */
export interface FindShipment {
  active: boolean;
  /** the exchange item to buy (buy_shipment_item); "" for an inactive one */
  id: string;
  icon: string;
  count: string;
  /** the price (its item and amount for the cost check, its icon and count shown); null: no buy button (VIP only without VIP) */
  price: { item: bigint; cost: bigint; icon: string; count: string } | null;
  /** the price button can be pressed (the item is not locked) */
  buyable: boolean;
  sale: boolean;
}

/** Where a row's button leads (the screens that exist in this client). */
export type FindTarget =
  | { kind: "battle"; ident: Ident }
  | { kind: "campaigns" }
  | { kind: "arena" }
  | { kind: "koth" }
  | { kind: "expeditions" }
  | { kind: "raids" }
  | { kind: "events"; scheduled: boolean }
  | { kind: "towers" }
  | { kind: "quests" }
  | { kind: "passport" }
  | { kind: "clubWar" }
  | { kind: "store"; item: bigint };

export interface FindRow {
  title: string;
  /** a campaign battle's node name */
  battle: string | null;
  /** the button's place (null: none here, the row only says where) */
  go: FindTarget | null;
  /** a campaign battle's container (in place of GO) */
  campaign?: FindBattle;
  /** an exchange: selling now (its item, count, price, sale) or sometimes */
  shipment?: FindShipment;
  /** a daily or scheduled event: the event and the player's status in it (its status, when it opens) */
  event?: { event: Event; status: EventStatus | undefined };
  /** a store pack, as the store shows it */
  store?: ItemView;
  /** the store pack's purchase limit is used up */
  soldOut?: boolean;
}

/** the key of a store pack's buy button that waits for its confirming tap (the rows' `confirming`) */
export const storeRowKey = (id: bigint): string => `store ${id}`;

const identOf = (c: { campaignId: bigint; mapIndex: bigint; nodeIndex: bigint; battleIndex: bigint } | undefined): Ident => ({
  campaignId: Number(c?.campaignId ?? 0n),
  mapIndex: Number(c?.mapIndex ?? 0n),
  nodeIndex: Number(c?.nodeIndex ?? 0n),
  battleIndex: Number(c?.battleIndex ?? 0n),
});

/** the events the event screens serve now (get_daily_events / get_scheduled_events), by content id */
export interface KnownEvents {
  daily: ReadonlyMap<number, Event>;
  scheduled: ReadonlyMap<number, Event>;
}

/** the gamedata tables the rows read */
export const FIND_TABLES = ["campaign", "shipmentNameMap", "inventoryItem", "unit", "battleRestriction", "spell", "constants", "vipPerks"];

/** how many reward slots a battle container has */
const REWARD_SLOTS = 4;

const rangeOf = (r: ItemCountRange) => rangeText(r.countMin, r.countMax);

/** A campaign battle's container for the player: stars, rewards, cost, which buttons can be pressed. */
export function findBattle(preview: ItemFindResponse["campaigns"][number], gd: Gamedata, player: Player, now = 0): FindBattle {
  const ident = identOf(preview.campaignIdentifier);
  const progress = player.campaignProgress.find((p) => {
    const c = p.campaignIdentifier;
    return !!c && Number(c.campaignId) === ident.campaignId && Number(c.mapIndex) === ident.mapIndex && Number(c.nodeIndex) === ident.nodeIndex && Number(c.battleIndex) === ident.battleIndex;
  });
  const stars = progress ? Number(progress.starLevel) : 0;
  const items = gd.byId("inventoryItem");
  const icon = (id: bigint | number) => String(items.get(Number(id))?.icon ?? "");
  // first-time rewards first while the battle was never won, then the possible ones, as many as there are slots
  const ranges = [...(progress ? [] : preview.firstTimeRewardRanges.map((r) => ({ r, firstTime: true }))), ...preview.possibleRewardRanges.map((r) => ({ r, firstTime: false }))];
  const battle = battleRow(gd, ident);
  const cost = entryCost(battle);
  const open = !!progress && restrictionPasses(gd, player, Number(battle.battleRestriction ?? 0));
  return {
    ident,
    stars,
    rewards: ranges.slice(0, REWARD_SLOTS).map(({ r, firstTime }) => ({ itemId: r.itemId, vip: r.vipExclusive, icon: icon(r.itemId), count: rangeOf(r), firstTime })),
    cost: cost ? { icon: icon(cost.itemId), count: abbreviated(BigInt(cost.count)) } : null,
    battle: open,
    instant: open && stars > 2,
    instantLocked: !featureUnlocked(player, featureId(INSTANT_FEATURE)),
    attempts: attemptsOf(gd, player, ident, now),
  };
}

function attemptsOf(gd: Gamedata, player: Player, ident: Ident, now: number): FindBattle["attempts"] {
  const vip = isVip(player, now);
  const info = attemptInfo(gd, player, ident, vip, now);
  return info ? { info, vipUnlocked: featureUnlocked(player, featureId(VIP_FEATURE)), vip } : null;
}

/** where the find list puts a store pack: first (sold for money or for a limited time), after it (for gems), last */
export function storePackPlace(item: StoreItem, premium: bigint): "top" | "gems" | "bottom" {
  if (item.expiry !== 0n || item.iapProductIdAndroid !== "") return "top";
  return item.cost?.itemId === premium ? "gems" : "bottom";
}

/** The icons a list's rows show (battle rewards, entry costs, exchange items and prices). */
export function findIcons(rows: readonly FindRow[]): string[] {
  return rows.flatMap((r) => [
    ...(r.campaign ? [...r.campaign.rewards.map((x) => x.icon), ...(r.campaign.cost ? [r.campaign.cost.icon] : [])] : []),
    ...(r.shipment?.active ? [r.shipment.icon, ...(r.shipment.price ? [r.shipment.price.icon] : [])] : []),
    ...(r.store ? [...r.store.previews.map((p) => p.icon), ...(r.store.priceIcon ? [r.store.priceIcon] : [])] : []),
  ]);
}

/** The rows for an answer, in the original's order (`player`: a campaign battle's row shows its battle container). */
export function findRows(res: ItemFindResponse, gd: Gamedata, loc: Loc, events: KnownEvents, player?: Player, now = 0): FindRow[] {
  const rows: FindRow[] = [];
  const row = (title: string, go: FindTarget | null, battle: string | null = null) => rows.push({ title, battle, go });
  const eventRow = (ev: Event, scheduled: boolean) => rows.push({ title: loc.t(ev.name), battle: null, go: { kind: "events", scheduled }, event: { event: ev, status: player && statusOf(player, ev.contentId) } });
  // store packs: those sold for money or for a limited time, then those sold for gems (the rest come last)
  const premium = BigInt(Number((gd.single("constants").currencyIds as Row | undefined)?.premium ?? 0));
  const held = (id: bigint) => (player?.itemInventory ?? []).filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
  const storeRow = (item: StoreItem) => rows.push({ title: "", battle: null, go: { kind: "store", item: item.id }, store: itemView(item, gd, loc, held, now), soldOut: soldOut(item) });
  for (const place of ["top", "gems"] as const) for (const item of res.storeItems) if (storePackPlace(item, premium) === place) storeRow(item);
  const icon = (id: bigint) => String(gd.byId("inventoryItem").get(Number(id))?.icon ?? "");
  for (const s of res.activeShipments) {
    row(loc.t("ITEM_FIND_SHIPMENTS_ACTIVE", shipmentName(gd, loc, s.shipmentId)), null);
    const vipOk = !s.vipOnly || (!!player && isVip(player, now));
    rows[rows.length - 1]!.shipment = {
      active: true,
      id: s.id,
      icon: icon(s.itemDefId),
      count: abbreviated(s.itemCount),
      price: vipOk ? { item: s.costDefId, cost: s.costCount, icon: icon(s.costDefId), count: abbreviated(s.costCount) } : null,
      buyable: !s.isLocked,
      sale: s.onSale,
    };
  }
  for (const c of res.campaigns) {
    const ident = identOf(c.campaignIdentifier);
    row(loc.t(String(campaignRow(gd, ident.campaignId).nameKey ?? "")), { kind: "battle", ident }, loc.t(String(battleRow(gd, ident).nameKey ?? "")));
    if (player) rows[rows.length - 1]!.campaign = findBattle(c, gd, player, now);
  }
  if (res.arena) row(loc.t("ITEM_FIND_ARENA"), { kind: "arena" });
  if (res.koth) row(loc.t("ITEM_FIND_KOTH"), { kind: "koth" });
  if (res.expeditions) row(loc.t("ITEM_FIND_EXPEDITION"), { kind: "expeditions" });
  for (const id of res.shipmentDefIds)
    if (!res.activeShipmentDefIds.includes(id)) {
      row(loc.t("ITEM_FIND_SHIPMENTS", shipmentName(gd, loc, id)), null);
      rows[rows.length - 1]!.shipment = { active: false, id: "", icon: "", count: "", price: null, buyable: false, sale: false };
    }
  // events the event screens do not serve now are left out (as the original drops identifiers it does not know)
  for (const e of res.dailyEvents) {
    const ev = events.daily.get(Number(e.eventContentId));
    if (ev) eventRow(ev, false);
  }
  for (const e of res.scheduledEvents) {
    const ev = events.scheduled.get(Number(e.eventContentId));
    if (ev) eventRow(ev, true);
  }
  for (const _ of res.towerEvents) row(loc.t("ITEM_FIND_TOWER_EVENT"), { kind: "events", scheduled: true });
  for (const r of res.raids) row(`${loc.t(r.raidName)} ${loc.t("RAID_TIER_N", (r.raidId?.tierIndex ?? 0) + 1)}`.trim(), { kind: "raids" });
  if (res.clubDungeon) row(loc.t("ITEM_FIND_CLUB_DUNGEON"), null);
  for (const t of res.playerActivityLocations) {
    if (t === PlayerActivityType.LIFETIME_PLAYER_ACTIVITY) row(loc.t("ITEM_FIND_ACHIEVEMENTS"), { kind: "quests" });
    else if (t === PlayerActivityType.SEASONAL_PLAYER_ACTIVITY) row(loc.t("ITEM_FIND_PASSPORT_ACTIVITIES"), { kind: "passport" });
    else row(loc.t("ITEM_FIND_DAILY_ACTIVITIES"), { kind: "quests" });
  }
  if (res.passportSeasonLevelRewards) row(loc.t("ITEM_FIND_PASSPORT_LEVELS"), { kind: "passport" });
  if (res.clubWar) row(loc.t("ITEM_FIND_CLUB_WAR"), { kind: "clubWar" });
  if (res.pvpPack) row(loc.t("ITEM_FIND_ARENA_PACK"), null);
  for (const _ of res.towers) row(loc.t("ITEM_FIND_TOWER"), { kind: "towers" });
  for (const id of res.campaignsWithMapRewards) row(loc.t("ITEM_FIND_CAMPAIGN_REWARD", loc.t(String(campaignRow(gd, Number(id)).nameKey ?? ""))), { kind: "campaigns" });
  for (const item of res.storeItems) if (storePackPlace(item, premium) === "bottom") storeRow(item);
  return rows;
}

function bindFindBattle(container: UiNode, b: FindBattle, loc: Loc, icons: ReadonlyMap<string, ImageRef>, spriteOf: (full: boolean) => SpriteRef | undefined, now: number): void {
  setActive(container, true);
  setText(container.find(FIND_BATTLE.rewardsTitle), loc.t("ITEM_FIND_POSSIBLE_REWARDS"));
  container.find(FIND_BATTLE.stars).children.forEach((star, i) => {
    const img = star.component("Image");
    const sprite = spriteOf(i < b.stars);
    if (img && sprite) img.sprite = sprite;
  });
  container.children
    .filter((c) => c.name.startsWith(FIND_BATTLE.reward))
    .forEach((slot, i) => {
      const r = b.rewards[i];
      setActive(slot, !!r);
      if (!r) return;
      showTexture(slot.find(REWARD.icon), icons.get(r.icon));
      setText(slot.find(REWARD.label), r.count);
      // the slot's markers (converted, chance, boost, the item overlays) are not set for a preview; a first-time
      // reward has its banner
      for (const c of slot.children) if (c.name !== "BG" && c.name !== "InventoryItemIconWidget" && c.name !== "Label") setActive(c, false);
      for (const c of slot.find("InventoryItemIconWidget").children) setActive(c, c.name === "Icon");
      setActive(slot.find(REWARD.firstTime), r.firstTime);
      if (r.firstTime) setText(slot.find(REWARD.firstTimeLabel), loc.t("ITEM_REWARD_FIRST_TIME"));
      // (a find row's reward slot has no VIP marker of its own: the details popup shows it)
      markReward(slot, r);
    });
  for (const [button, text, cost, costIcon, key, usable] of [
    [FIND_BATTLE.battle, FIND_BATTLE.battleText, FIND_BATTLE.battleCost, FIND_BATTLE.battleCostIcon, "ITEM_FIND_BATTLE_BUTTON", b.battle],
    [FIND_BATTLE.instant, FIND_BATTLE.instantText, FIND_BATTLE.instantCost, FIND_BATTLE.instantCostIcon, "INSTANT_BATTLE_BUTTON", b.instant],
  ] as const) {
    setText(container.find(text), loc.t(key));
    setActive(container.find(cost), b.cost !== null);
    if (b.cost) {
      setText(container.find(cost), b.cost.count);
      const icon = container.find(costIcon);
      setActive(icon, setTexture(icon, icons.get(b.cost.icon)));
    }
    setInteractable(container.find(button), usable);
  }
  setActive(container.find(FIND_BATTLE.instantLock), b.instantLocked);
  bindFindAttempts(container, b.attempts, loc, now);
}

/**
 * A battle's daily attempts: the hearts left and the reset timer; none left: REFRESH ATTEMPTS and the club support
 * button in place of the buttons.
 */
function bindFindAttempts(container: UiNode, a: FindBattle["attempts"], loc: Loc, now: number): void {
  const at = (p: string) => container.find(p);
  setActive(at(FIND_BATTLE.attempts), a !== null);
  const out = a !== null && outOfAttempts(a.info, now);
  setActive(at(FIND_BATTLE.refresh), out);
  setActive(at(FIND_BATTLE.battle), !out);
  setActive(at(FIND_BATTLE.instant), !out);
  if (!a) return;
  setText(at(FIND_BATTLE.attemptsLabel), loc.t(out ? "NODE_DETAILS_ATTEMPTS_RESET_IN" : "NODE_DETAILS_ATTEMPTS_REMAINING"));
  setActive(at(FIND_BATTLE.resetTimer), out);
  if (out) setText(at(FIND_BATTLE.resetTimer), formatTimeLeft(a.info.resetTime - now, loc));
  setText(at(FIND_BATTLE.refreshText), loc.t("NODE_DETAILS_REFRESH_ATTEMPTS"));
  // the club support button beside REFRESH ATTEMPTS: the club's free refresh (item-find-battles.ts binds and takes it)
  setActive(at(FIND_BATTLE.clubSupport), out);
  const normal = normalLeft(a.info);
  setActive(at(FIND_BATTLE.heart), normal > 0);
  setText(at(FIND_BATTLE.heartCount), loc.t("HARD_ATTEMPT_COUNT", normal));
  const upsell = a.vipUnlocked && !a.vip;
  setActive(at(FIND_BATTLE.vipHeart), vipLeft(a.info) > 0 || upsell);
  setText(at(FIND_BATTLE.vipHeartCount), loc.t("HARD_ATTEMPT_COUNT", vipLeft(a.info)));
}

/** A store pack's row: the pack's name, its previews (the overflow counted), timer, purchase limit and buy button. */
function bindFindStore(item: UiNode, v: ItemView, loc: Loc, icons: ReadonlyMap<string, ImageRef>, now: number, confirming: boolean): void {
  const at = (p: string) => item.find(p);
  setActive(at(FIND_STORE.container), true);
  setText(at(FIND_STORE.name), v.name);
  const row = at(FIND_STORE.previews);
  const slots = row.children;
  slots.forEach((slot, i) => {
    const p = v.previews[i];
    setActive(slot, !!p);
    if (!p) return;
    for (const c of slot.children) if (c.name === "Emote" || c.name === "Chance Icon" || c.name === "CanUseGearIndicator") setActive(c, false);
    for (const c of slot.find("InventoryItemIconWidget").children) setActive(c, c.name === "Icon");
    showTexture(slot.find("InventoryItemIconWidget/Icon"), icons.get(p.icon));
    setText(slot.find("Preview Label"), p.range);
  });
  const more = v.previews.length - slots.length;
  setActive(at(FIND_STORE.overflow), more > 0);
  if (more > 0) setText(at(FIND_STORE.overflowLabel), loc.t("STORE_ITEM_CONTENT_PREVIEW_OVERFLOW", more));
  setActive(at(FIND_STORE.info), false); // the pack's details popup is the store's (open the store on it)
  setActive(at(FIND_STORE.timer), v.expiry !== null);
  if (v.expiry !== null) setText(at(FIND_STORE.timerLabel), formatTimeLeft(v.expiry - now, loc));
  setActive(at(FIND_STORE.overrideCost), false);
  setActive(at(FIND_STORE.limit), v.limit !== null);
  if (v.limit !== null) setText(at(FIND_STORE.limit), v.limit);
  const buttons = buyButtonsOf(at(ST));
  if (buttons) bindBuyButtons(buttons, v, { confirming, now }, icons, loc);
}

/** the row's star sprites (the list item's own fields) */
function starSprites(item: UiNode): (full: boolean) => SpriteRef | undefined {
  const refs = item.components.find((c) => c.spriteRefs?._fullStarSprite)?.spriteRefs ?? {};
  return (full) => refs[full ? "_fullStarSprite" : "_emptyStarSprite"];
}

/**
 * An event row's status and timer: the status (attempts used, cooldown, when the attempts reset) while the event runs;
 * "AVAILABLE IN" with the time left before it begins, its GO not pressable until then.
 */
function bindFindEvent(item: UiNode, e: NonNullable<FindRow["event"]>, loc: Loc, now: number): void {
  const at = (p: string) => item.find(p);
  const g = statusGutter(e.event, e.status, now);
  setActive(at(FIND_ROW.status), isActive(e.event, now));
  setText(at(FIND_ROW.refreshLabel), loc.t(g.refreshKey));
  setText(at(FIND_ROW.refreshTimer), formatTimeLeft(g.refreshAt - now, loc));
  setActive(at(FIND_ROW.remaining), g.completed !== null);
  if (g.completed !== null) setText(at(FIND_ROW.remainingLabel), g.completed);
  setActive(at(FIND_ROW.cooldown), g.cooldownUntil !== null);
  setText(at(FIND_ROW.cooldownTimer), g.cooldownUntil !== null ? formatTimeLeft(g.cooldownUntil - now, loc) : "");
  const begun = hasBegun(e.event, now);
  setActive(at(FIND_ROW.availableIn), !begun);
  if (!begun) setText(at(FIND_ROW.availableInTimer), formatTimeLeft(Number(e.event.beginTimestamp) - now, loc));
  const go = goButtonOf(item);
  if (go) setInteractable(go, begun);
}

/** An exchange's row: active / inactive marker, the item with its count, the price button (CONFIRM while confirming), SALE. */
function bindFindShipment(item: UiNode, sh: FindShipment, loc: Loc, icons: ReadonlyMap<string, ImageRef>, confirming: boolean): void {
  const at = (p: string) => item.find(p);
  setActive(at(FIND_ROW.shipments), true);
  setActive(at(FIND_ROW.shipmentActive), sh.active);
  setActive(at(FIND_ROW.shipmentInactive), !sh.active);
  setActive(at(FIND_ROW.shipmentItem), sh.active);
  setActive(at(FIND_ROW.buy), sh.active);
  setActive(at(FIND_ROW.sale), sh.active && sh.sale);
  if (!sh.active) return;
  bindItemIcon(at(FIND_ROW.shipmentIcon), sh.icon, icons);
  setText(at(FIND_ROW.shipmentCount), sh.count);
  if (sh.sale) setText(at(FIND_ROW.saleText), loc.t("SHIPMENT_SALE"));
  const cost = at(FIND_ROW.buyCost);
  for (const c of at(FIND_ROW.buy).children) setActive(c, c === cost && sh.price !== null);
  if (!sh.price) return;
  setActive(at(FIND_ROW.buyPrice), !confirming);
  setActive(at(FIND_ROW.buyConfirm), confirming);
  setText(at(FIND_ROW.buyPrice), sh.price.count);
  const priceIcon = at(FIND_ROW.buyPriceIcon);
  setActive(priceIcon, setTexture(priceIcon, icons.get(sh.price.icon)));
  setInteractable(cost, sh.buyable);
}

/**
 * Fills one row (a copy of the list item prefab); `now` (epoch seconds) for an event row's timers, `confirming` the
 * exchange item whose price button asks to confirm.
 */
export function bindFindRow(item: UiNode, r: FindRow, loc: Loc, icons: ReadonlyMap<string, ImageRef> = new Map(), now = 0, confirming: string | null = null): void {
  const at = (p: string) => item.children.find((c) => c.name === p);
  const title = at(FIND_ROW.title);
  if (title) setText(title, r.title);
  const battleTitle = at(FIND_ROW.battleTitle);
  if (battleTitle) {
    setActive(battleTitle, r.battle !== null);
    if (r.battle !== null) setText(battleTitle, r.battle);
  }
  const battle = at(FIND_ROW.battle);
  if (battle && r.campaign) bindFindBattle(battle, r.campaign, loc, icons, starSprites(item), now);
  else if (battle) setActive(battle, false);
  const go = goButtonOf(item);
  if (go) {
    // a battle's row has its BATTLE button instead (without the player's state GO stands for it)
    setActive(go, r.go !== null && !r.campaign && !r.store);
    const label = go.children.find((c) => c.component("Text"));
    if (label) setText(label, loc.t(r.go?.kind === "battle" ? "ITEM_FIND_BATTLE_BUTTON" : "ITEM_FIND_GO_BUTTON"));
  }
  if (r.event) bindFindEvent(item, r.event, loc, now);
  if (r.shipment) bindFindShipment(item, r.shipment, loc, icons, confirming !== null && confirming === r.shipment.id);
  const store = item.children.find((c) => c.name === ST);
  if (r.store) bindFindStore(item, r.store, loc, icons, now, confirming === storeRowKey(r.store.id));
  else if (store) setActive(store, false);
}

/** the row's GO button: the prefab's button named for GO */
export function goButtonOf(item: UiNode): UiNode | undefined {
  return item.children.find((c) => /^go/i.test(c.name) && c.components.some((k) => k.type === "LabelButton" || k.type === "Button"));
}

export function findRowTexts(item: UiNode) {
  const text = (n: UiNode | undefined) => n?.component("Text")?.text ?? "";
  const go = goButtonOf(item);
  const battle = item.children.find((c) => c.name === FIND_ROW.battle);
  const status = item.children.find((c) => c.name === FIND_ROW.status);
  const availableIn = item.children.find((c) => c.name === FIND_ROW.availableIn);
  return {
    title: text(item.children.find((c) => c.name === FIND_ROW.title)),
    go: go?.active ?? false,
    /** an exchange row: selling now (its item's count, the price button's text) or sometimes */
    shipment: item.children.some((c) => c.name === FIND_ROW.shipments && c.active)
      ? item.find(FIND_ROW.shipmentActive).active
        ? { active: true, count: textOf(item.find(FIND_ROW.shipmentCount)), button: item.find(FIND_ROW.buyCost).active ? textOf(item.find(item.find(FIND_ROW.buyConfirm).active ? FIND_ROW.buyConfirm : FIND_ROW.buyPrice)) : null }
        : { active: false, count: "", button: null }
      : null,
    /** an event row: its status line ("used / limit", the cooldown) while running, "AVAILABLE IN" before it begins */
    event: status?.active
      ? { remaining: item.find(FIND_ROW.remaining).active ? textOf(item.find(FIND_ROW.remainingLabel)) : null, cooldown: item.find(FIND_ROW.cooldown).active, availableIn: null as string | null }
      : availableIn?.active
        ? { remaining: null, cooldown: false, availableIn: textOf(item.find(FIND_ROW.availableInTimer)) }
        : null,
    battle: battle?.active
      ? {
          rewards: battle.children.filter((c) => c.name.startsWith(FIND_BATTLE.reward) && c.active).map((c) => (c.find(REWARD.firstTime).active ? `${textOf(c.find(REWARD.firstTimeLabel))} ` : "") + textOf(c.find("Label"))),
          cost: battle.find(FIND_BATTLE.battleCost).active ? textOf(battle.find(FIND_BATTLE.battleCost)) : null,
          instantLocked: battle.find(FIND_BATTLE.instantLock).active,
          /** the daily attempts ("x3" hearts; "out" with the reset timer) */
          attempts: battle.find(FIND_BATTLE.attempts).active ? (battle.find(FIND_BATTLE.refresh).active ? "out" : textOf(battle.find(FIND_BATTLE.heartCount))) : null,
          /** the club support button shows (out of attempts) */
          clubSupport: battle.find(FIND_BATTLE.attempts).active && battle.find(FIND_BATTLE.clubSupport).active,
        }
      : null,
    /** a store pack's row: its name, previews, limit and buy button's text */
    store: item.children.some((c) => c.name === ST && c.active)
      ? { name: textOf(item.find(FIND_STORE.name)), previews: item.find(FIND_STORE.previews).children.filter((c) => c.active).length, limit: item.find(FIND_STORE.limit).active ? textOf(item.find(FIND_STORE.limit)) : null }
      : null,
  };
}

/** Fills a list's content with one copy of `proto` per row. */
export function bindFindList(content: UiNode, proto: UiNode, rows: readonly FindRow[], loc: Loc, icons: ReadonlyMap<string, ImageRef> = new Map(), now = 0, confirming: string | null = null): void {
  content.children = rows.map((r) => {
    const item = proto.clone();
    setActive(item, true);
    bindFindRow(item, r, loc, icons, now, confirming);
    return item;
  });
}

/**
 * What a tap on the list hit: a row's GO, a battle row's BATTLE or AUTO-WIN (its place in the list and which), or
 * null. A button that cannot be pressed is not hit, except AUTO-WIN (greyed, it says why).
 */
export function findTap(content: UiNode, on: readonly UiNode[]): { row: number; button: "go" | "battle" | "instant" | "buy" | "refresh" | "store" } | null {
  for (const [row, item] of content.children.entries()) {
    const store = item.children.find((c) => c.name === ST && c.active);
    const buttons = store && buyButtonsOf(store);
    if (buttons && buttons.children.some((b) => b.active && on.includes(b))) return { row, button: "store" };
    const go = goButtonOf(item);
    if (go?.active && on.includes(go)) return isInteractable(go) ? { row, button: "go" } : null;
    const cost = item.children.some((c) => c.name === FIND_ROW.shipments && c.active) ? item.find(FIND_ROW.buyCost) : undefined;
    if (cost?.active && on.includes(cost)) return isInteractable(cost) ? { row, button: "buy" } : null;
    const battle = item.children.find((c) => c.name === FIND_ROW.battle);
    if (!battle?.active) continue;
    for (const button of ["battle", "instant", "refresh"] as const) {
      const node = battle.find(FIND_BATTLE[button]);
      // AUTO-WIN takes the tap greyed out too: its press says why it does not auto-win
      if (node.active && on.includes(node)) return isInteractable(node) || button === "instant" ? { row, button } : null;
    }
  }
  return null;
}

/**
 * Where a tap on the list leads: GO's place, or a battle row's battle (BATTLE and AUTO-WIN open the battle's details,
 * where the player battles or auto-wins it).
 */
export function findTapTarget(rows: readonly FindRow[], tap: ReturnType<typeof findTap>): FindTarget | null {
  if (!tap) return null;
  const r = rows[tap.row];
  if (!r) return null;
  if (tap.button === "go") return r.go;
  if (tap.button === "buy") return null;
  if (tap.button === "store") return null; // the row's buy button buys the pack (RowBuyer)
  return r.campaign ? { kind: "battle", ident: r.campaign.ident } : null;
}

const S = "Overlay Canvas";
export const FIND_VIEW = {
  image: `${S}/Item Image`,
  name: `${S}/Item Name`,
  none: `${S}/No Locations Label`,
  scrollView: `${S}/Scroll View Canvas/Scroll View`,
  viewport: `${S}/Scroll View Canvas/Scroll View/Viewport`,
  content: `${S}/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;

/** The rows' club support buttons shown now (rows out of attempts), with their battles. */
export function findSupportButtons(content: UiNode, rows: readonly FindRow[]): { root: UiNode; ident: Ident }[] {
  return content.children.flatMap((item, i) => {
    const ident = rows[i]?.campaign?.ident;
    const battle = item.children.find((c) => c.name === FIND_ROW.battle);
    const root = battle?.active ? battle.find(FIND_BATTLE.clubSupport) : undefined;
    return ident && root?.active ? [{ root, ident }] : [];
  });
}
