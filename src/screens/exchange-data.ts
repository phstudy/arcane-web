// The exchanges (shipments) as the store's exchange tab shows them: the exchanges in their sort order with the one to
// open on, what each sells (the item with its count and how many the player owns, or a store pack; its price; sold
// out, locked, on sale), the exchange's footer (its refresh or none, the time to its next rotation, the VIP BUY ALL)
// and what a tap on an offer does (a locked offer says why, a VIP-only one leads to the VIP offer, the others open
// the buy popup).
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Player, Shipment, ShipmentItem } from "../gen/serverproto_pb";
import { abbreviated, fraction, grouped } from "../ui/number-format";
import { isVip, ownedBy, promotionTable, type PromotionTable } from "./unit-upgrades";
import { listSort } from "../dotnet-sort";

export const EXCHANGE_TABLES = ["inventoryItem", "unit", "constants", "unitPromotionTable", "shipmentNameMap", "vipPerks"];

/** an exchange's name: the name map's entry for its definition */
export function shipmentName(gd: Gamedata, loc: Pick<Loc, "t">, id: bigint): string {
  for (const map of gd.table("shipmentNameMap"))
    for (const n of (map.names as Row[] | undefined) ?? []) if (Number(n.shipmentDef) === Number(id)) return loc.t(String(n.nameKey ?? ""));
  return "";
}

/** The exchanges in their sort order, sorted as the game sorts its lists (not stable). */
export function sortShipments(list: readonly Shipment[]): Shipment[] {
  return listSort([...list], (a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0));
}

/** The tab the exchange opens on: the asked-for exchange, else the first. */
export function initialShipment(list: readonly Shipment[], wanted: bigint | undefined): number {
  const i = wanted === undefined ? -1 : list.findIndex((s) => s.defId === wanted);
  return Math.max(0, i);
}

/** a unit's tokens: the unit (its definition) whose promotion material the item is */
function unitOfTokens(gd: Gamedata, itemId: number): Row | undefined {
  return gd.table("unit").find((u) => Number(u.promotionMaterial ?? 0) === itemId);
}

/** tokens from rarity `from` (exclusive) up to `to` (inclusive) */
const tokensBetween = (t: PromotionTable, from: number, to: number): number => t.recipe.slice(from + 1, to + 1).reduce((n, r) => n + r.tokens, 0);

/**
 * How many the player owns of an item as the owned lines show it (the exchange's YOU OWN, the buy popup's): with the
 * next goal ("12 / 50": a unit's tokens for its next star, or for unlocking it), or the plain count; once the item's
 * maximum is reached (all stars of the unit, an item cap) the maximum ("Max", or `maxKey`'s text when given).
 */
export function ownedText(itemId: number, player: Player, gd: Gamedata, loc: Pick<Loc, "t">, maxKey = ""): { text: string; maxed: boolean } {
  const owned = ownedBy(player)(itemId);
  let goal = 0;
  let max = -1;
  const unit = unitOfTokens(gd, itemId);
  if (unit) {
    const t = promotionTable(gd);
    const top = t.recipe.length - 1;
    const mine = player.unitInventory.find((u) => Number(u.definitionId) === Number(unit.id));
    const rarity = mine ? Number(mine.rarity) : 0;
    if (mine) goal = rarity + 1 <= top ? t.recipe[rarity + 1]!.tokens : 0;
    else goal = tokensBetween(t, 0, Math.max(1, Number(unit.unlockRarity ?? 1)));
    max = tokensBetween(t, rarity, top);
  } else {
    const caps = (gd.single("constants").itemCaps as Row[] | undefined) ?? [];
    const cap = caps.find((c) => Number(c.item) === itemId);
    if (cap) max = Number(cap.cap ?? 0);
  }
  if (max < 0 || owned < max) return { text: goal ? fraction(owned, goal) : abbreviated(owned, "millions"), maxed: false };
  if (maxKey) return { text: loc.t(maxKey), maxed: true };
  return { text: max ? fraction(owned, max) : loc.t("ITEM_OWNED_MAX_SHORT"), maxed: true };
}

/** one offer of an exchange as its card shows it */
export interface OfferView {
  id: string;
  /** the item's name, or the store pack's */
  name: string;
  /** the item sold (0: a store pack) */
  itemId: number;
  count: string;
  icon: string;
  /** the store pack's picture ("" for an item) */
  packImage: string;
  /** YOU OWN's count (null: a store pack, none shown) */
  owned: string | null;
  exclusive: boolean;
  sale: boolean;
  purchased: boolean;
  /** locked (by the exchange's rule, or VIP-only without VIP) */
  locked: boolean;
  /** the arena stamina the player cannot hold more of: not for sale now */
  maxed: boolean;
  costId: number;
  cost: string;
  costIcon: string;
}

const iconOf = (gd: Gamedata, id: number) => String(gd.byId("inventoryItem").get(id)?.icon ?? "");
const stamina = (gd: Gamedata) => Number((gd.single("constants").currencyIds as Row | undefined)?.ltaStamina ?? 0);

export function offerView(o: ShipmentItem, player: Player, gd: Gamedata, loc: Pick<Loc, "t">): OfferView {
  const itemId = Number(o.item?.itemId ?? 0);
  const row = gd.byId("inventoryItem").get(itemId);
  const isStamina = itemId !== 0 && itemId === stamina(gd);
  const owned = itemId ? ownedText(itemId, player, gd, loc, isStamina ? "EXCHANGE_MAX" : "") : null;
  const costId = Number(o.cost?.itemId ?? 0);
  return {
    id: o.id,
    name: itemId ? loc.t(String(row?.nameKey ?? "")) : loc.t(o.storeItem?.nameKey ?? ""),
    itemId,
    count: itemId ? grouped(o.item!.count) : "",
    icon: itemId ? String(row?.icon ?? "") : "",
    packImage: itemId ? "" : (o.storeItem?.mainImage ?? ""),
    owned: owned?.text ?? null,
    exclusive: row?.isExclusive === true,
    sale: o.onSale,
    purchased: o.purchased,
    locked: o.isVipLocked || o.isLocked,
    maxed: isStamina && !!owned?.maxed,
    costId,
    cost: grouped(o.cost?.count ?? 0n),
    costIcon: iconOf(gd, costId),
  };
}

/** the exchange tab as it shows */
export interface ExchangeView {
  tabs: { icon: string; locked: boolean }[];
  selected: number;
  /** the header's title: the exchange's name */
  title: string;
  /** an exchange open for a while only: when it closes (epoch s) */
  closes: number | null;
  /** BUY ALL: shown (VIP feature open and the exchange allows it); with VIP the cost, otherwise GO VIP */
  buyAll: { shown: boolean; vip: boolean };
  refreshable: boolean;
  /** the next rotation (epoch s) */
  resets: number;
  refresh: { count: string; icon: string; itemId: number };
  offers: OfferView[];
}

export function exchangeView(list: readonly Shipment[], selected: number, player: Player, gd: Gamedata, loc: Pick<Loc, "t">, now: number): ExchangeView {
  const s = list[selected]!;
  const refreshId = Number(s.refreshCost?.itemId ?? 0);
  const buyAll = s.allowVipBuyAll && featureUnlocked(player, featureId("VIP"));
  return {
    tabs: list.map((x) => ({ icon: x.iconAsset, locked: x.isLocked })),
    selected,
    title: shipmentName(gd, loc, s.defId),
    closes: s.occasionExpireTimestamp ? Number(s.occasionExpireTimestamp) : null,
    buyAll: { shown: buyAll, vip: buyAll && isVip(player, now) },
    refreshable: s.allowRefresh,
    resets: Number(s.resetTimestamp),
    refresh: { count: grouped(s.refreshCost?.count ?? 0n), icon: iconOf(gd, refreshId), itemId: refreshId },
    offers: s.items.map((o) => offerView(o, player, gd, loc)),
  };
}

/** what a tap on an offer's price does */
export type OfferTap = { kind: "locked"; text: string } | { kind: "vip" } | { kind: "buy" } | { kind: "pack" } | { kind: "none" };

export function offerTap(o: ShipmentItem, loc: Pick<Loc, "t">): OfferTap {
  if (o.purchased) return { kind: "none" };
  if (o.isLocked) return { kind: "locked", text: loc.t(o.lockedKey) };
  if (o.isVipLocked) return { kind: "vip" };
  if (o.item && o.item.itemId !== 0n) return { kind: "buy" };
  return o.storeItem && o.storeItem.id !== 0n ? { kind: "pack" } : { kind: "none" };
}

/** Tokens for a unit's every star are already owned: buying more from the token exchange is refused (ITEM_OWNED_MAX). */
export function tokensMaxed(itemId: number, player: Player, gd: Gamedata): boolean {
  const unit = unitOfTokens(gd, itemId);
  if (!unit) return false;
  const t = promotionTable(gd);
  const mine = player.unitInventory.find((u) => Number(u.definitionId) === Number(unit.id));
  return ownedBy(player)(itemId) >= tokensBetween(t, mine ? Number(mine.rarity) : 0, t.recipe.length - 1);
}

/** the exchange has rotated (its reset time and the original's three seconds' grace passed): it is asked for again */
export const rotated = (s: Shipment, now: number): boolean => !s.isLocked && s.resetTimestamp !== 0n && Number(s.resetTimestamp) + 3 <= now;

/** the token shop's tokens (constants.currencyIds.shardShop): its buy popup refuses tokens already enough for every star */
export const shardShopCurrency = (gd: Gamedata): number => Number((gd.single("constants").currencyIds as Row | undefined)?.shardShop ?? 0);

/** the exchange a feature's EXCHANGE button opens (gamedata constants.shipmentIds: club, pvp, tower, raid, koth, titans) */
export function shipmentIdFor(gd: Gamedata, place: "club" | "pvp" | "tower" | "raid" | "koth" | "titans"): bigint {
  const ids = (gd.single("constants").shipmentIds as Row | undefined) ?? {};
  return BigInt(Number(ids[place] ?? 0));
}
