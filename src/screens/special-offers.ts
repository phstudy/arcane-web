// The special offers the server pushes (its latest list, the first the most important) and which one a placement's
// popup shows. A placement (a point of the game such as home's entry, "home_screen") shows the first offer that names
// it among its triggers and that was not silenced this session: while fewer than the limit of popups were shown in the
// current cooldown window, an offer never shown or last shown at least its frequency ago; otherwise (or when shown too
// recently) an offer in the last moments before its end (its "before expiry" seconds), unless shown within its
// frequency. The window starts when first asked and again once it has passed (the count then starts over). Closing the
// popup counts it, moves the offer to the end of the list, and keeps when it was shown (an offer that shows again before
// its end is kept as shown just early enough to show at the start of those last moments); an offer that shows only once
// (frequency 0) is silenced for the session. The counts and times are kept per account in the browser. Times are epoch
// seconds.
import type { StoreItem } from "../gen/serverproto_pb";

/** the server's special offers and the ones silenced this session */
export class SpecialOffers {
  list: StoreItem[] = [];
  readonly silenced = new Set<bigint>();

  /** the server's new list (a push) */
  set(items: readonly StoreItem[]): void {
    this.list = [...items];
  }
}

/** what the account keeps about the popups */
export interface OfferPrefs {
  /** popups shown in the current window */
  count: number;
  /** when the current window started; null: never asked */
  windowStart: number | null;
  /** when each offer (its store item id) last showed */
  seen: Record<string, number>;
}

export interface PopupLimits {
  /** popups per window (gamedata constants.specialOfferPopupLimit) */
  limit: number;
  /** the window, seconds (constants.specialOfferPopupLimitCooldownS) */
  windowS: number;
}

const KEY = "arcane.specialOffers";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readOfferPrefs(account: string, store: Storage | undefined = storage()): OfferPrefs {
  const out: OfferPrefs = { count: 0, windowStart: null, seen: {} };
  try {
    const v = JSON.parse(store?.getItem(`${KEY}.${account}`) ?? "{}") as Partial<Record<keyof OfferPrefs, unknown>>;
    if (typeof v.count === "number") out.count = v.count;
    if (typeof v.windowStart === "number") out.windowStart = v.windowStart;
    if (v.seen && typeof v.seen === "object") for (const [k, t] of Object.entries(v.seen)) if (typeof t === "number") out.seen[k] = t;
  } catch {
    // unreadable: nothing kept
  }
  return out;
}

export function writeOfferPrefs(account: string, prefs: OfferPrefs, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(`${KEY}.${account}`, JSON.stringify(prefs));
  } catch {
    // nothing kept
  }
}

const endOf = (item: StoreItem) => Number(BigInt.asIntN(64, item.expiry));

/**
 * The offer a placement's popup shows, or null. Updates `prefs`' window (a window not started, started in the future
 * or passed starts now; a passed one also starts the count over).
 */
export function offerForPopup(offers: SpecialOffers, prefs: OfferPrefs, placement: string, limits: PopupLimits, now: number): StoreItem | null {
  if (!placement) return null;
  if (prefs.windowStart === null || prefs.windowStart > now) prefs.windowStart = now;
  if (prefs.windowStart + limits.windowS < now) {
    prefs.windowStart = now;
    prefs.count = 0;
  }
  for (const item of offers.list) {
    if (offers.silenced.has(item.id)) continue;
    if (!item.specialOfferVgpPlacementTriggers.includes(placement)) continue;
    const seen = prefs.seen[String(item.id)];
    const frequency = item.specialOfferPopupFrequencyS;
    if (prefs.count < limits.limit) {
      if (seen === undefined || now - seen >= frequency) return item;
    }
    const before = item.specialOfferPopupBeforeExpireS;
    if (before === 0 || (seen !== undefined && now - seen < frequency)) continue;
    const end = endOf(item);
    if (now >= end - before && now < end) return item;
  }
  return null;
}

/** The popup of `item` closed: counted, the offer moved to the end, its time kept (and a one-time offer silenced). */
export function offerShown(offers: SpecialOffers, prefs: OfferPrefs, item: StoreItem, now: number): void {
  prefs.count += 1;
  const at = offers.list.indexOf(item);
  if (at >= 0) offers.list.push(...offers.list.splice(at, 1));
  let seen = now;
  const before = item.specialOfferPopupBeforeExpireS;
  if (before !== 0) {
    const lastStart = endOf(item) - before;
    if (now < lastStart) seen = Math.min(now, lastStart - item.specialOfferPopupFrequencyS);
  }
  prefs.seen[String(item.id)] = seen;
  if (item.specialOfferPopupFrequencyS === 0) offers.silenced.add(item.id);
}
