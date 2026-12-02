import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { StoreItemSchema, StoreItemSize, type StoreItem } from "../../src/gen/serverproto_pb";
import { offerForPopup, offerShown, readOfferPrefs, SpecialOffers, writeOfferPrefs, type OfferPrefs } from "../../src/screens/special-offers";
import { offerInfo, offerWindow } from "../../src/screens/special-offer-popup";
import { placementPopup } from "../../src/screens/placements";

const NOW = 1_800_000_000;
const limits = { limit: 2, windowS: 43200 };
const offer = (id: number, extra: MessageInitShape<typeof StoreItemSchema> = {}): StoreItem =>
  create(StoreItemSchema, { id: BigInt(id), specialOfferVgpPlacementTriggers: ["home_screen"], specialOfferPopupFrequencyS: 3600, expiry: BigInt(NOW + 86400), ...extra });
const fresh = (): OfferPrefs => ({ count: 0, windowStart: null, seen: {} });
const offersOf = (...items: StoreItem[]) => {
  const o = new SpecialOffers();
  o.set(items);
  return o;
};

describe("which special offer a placement shows", () => {
  test("the first offer naming the placement; none for another placement or none named", () => {
    const o = offersOf(offer(1, { specialOfferVgpPlacementTriggers: ["store"] }), offer(2), offer(3));
    expect(offerForPopup(o, fresh(), "home_screen", limits, NOW)?.id).toBe(2n);
    expect(offerForPopup(o, fresh(), "inbox", limits, NOW)).toBeNull();
    expect(offerForPopup(o, fresh(), "", limits, NOW)).toBeNull();
  });

  test("an offer shown within its frequency waits; after it, it shows again", () => {
    const o = offersOf(offer(1));
    const prefs = fresh();
    expect(offerForPopup(o, prefs, "home_screen", limits, NOW)?.id).toBe(1n);
    offerShown(o, prefs, o.list[0]!, NOW);
    expect(prefs.count).toBe(1);
    expect(offerForPopup(o, prefs, "home_screen", limits, NOW + 60)).toBeNull();
    expect(offerForPopup(o, prefs, "home_screen", limits, NOW + 3600)?.id).toBe(1n);
  });

  test("at the window's limit only offers in their last moments show; a passed window starts the count over", () => {
    const ending = offer(2, { specialOfferPopupBeforeExpireS: 600, expiry: BigInt(NOW + 300) });
    const o = offersOf(offer(1), ending);
    const prefs: OfferPrefs = { count: 2, windowStart: NOW - 100, seen: {} };
    expect(offerForPopup(o, prefs, "home_screen", limits, NOW)?.id).toBe(2n);
    const later: OfferPrefs = { count: 2, windowStart: NOW - 100, seen: {} };
    expect(offerForPopup(offersOf(offer(1)), later, "home_screen", limits, NOW)).toBeNull();
    expect(offerForPopup(offersOf(offer(1)), later, "home_screen", limits, NOW + 43200)?.id).toBe(1n);
    expect(later.count).toBe(0);
  });

  test("closing moves the offer last; a one-time offer is silenced; an offer before its last moments is kept as shown early", () => {
    const once = offer(1, { specialOfferPopupFrequencyS: 0 });
    const o = offersOf(once, offer(2));
    const prefs = fresh();
    offerShown(o, prefs, once, NOW);
    expect(o.list.map((i) => i.id)).toEqual([2n, 1n]);
    expect(o.silenced.has(1n)).toBe(true);
    expect(offerForPopup(o, prefs, "home_screen", limits, NOW + 10)?.id).toBe(2n);
    const ending = offer(3, { specialOfferPopupBeforeExpireS: 600, specialOfferPopupFrequencyS: 3600, expiry: BigInt(NOW + 1800) });
    offerShown(offersOf(ending), prefs, ending, NOW);
    // last moments start at NOW + 1200: kept as shown at NOW + 1200 - 3600, so it shows again then
    expect(prefs.seen["3"]).toBe(NOW + 1200 - 3600);
  });

  test("the account's counts are kept in the browser", () => {
    const store = new Map<string, string>();
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } as unknown as Storage;
    writeOfferPrefs("7", { count: 1, windowStart: NOW, seen: { "5": NOW } }, fake);
    expect(readOfferPrefs("7", fake)).toEqual({ count: 1, windowStart: NOW, seen: { "5": NOW } });
    expect(readOfferPrefs("8", fake)).toEqual(fresh());
  });

  test("a placement shows nothing while a guide message is on screen or when it may not lead elsewhere", () => {
    const facts = { guideShowing: false, redirect: true, offers: offersOf(offer(1)), account: "unit-test-placement", constants: { specialOfferPopupLimit: 2, specialOfferPopupLimitCooldownS: 43200 }, upsell: { season: null, gold: false, platinum: false, playerLevel: 1, tier: 0, seen: null, constants: {}, now: NOW }, now: NOW };
    expect(placementPopup("home_screen", { ...facts, guideShowing: true })).toBeNull();
    expect(placementPopup("home_screen", { ...facts, redirect: false })).toBeNull();
    expect(placementPopup("home_screen", facts)).toEqual({ kind: "offer", item: facts.offers.list[0] });
  });
});

describe("the special offer popup", () => {
  test("the window by popup size", () => {
    expect(offerWindow({ popupItemSize: StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE })).toBe("special");
    expect(offerWindow({ popupItemSize: StoreItemSize.HYPER_DRIVE })).toBe("special");
    expect(offerWindow({ popupItemSize: StoreItemSize.MEDIUM_STORE_ITEM_SIZE })).toBe("medium");
    expect(offerWindow({ popupItemSize: StoreItemSize.MAGIC_LEAP })).toBeNull();
  });

  test("info: the details, or the store on the VIP offer (VIP card) or on the bundle itself", () => {
    const gd = { table: () => [{ upgradePreviewDeepLinkStoreDefId: 99 }] } as never;
    expect(offerInfo({ id: 5n, storePackType: 1 }, gd)).toEqual({ kind: "details" });
    expect(offerInfo({ id: 5n, storePackType: 4 }, gd)).toEqual({ kind: "store", item: 99n });
    expect(offerInfo({ id: 5n, storePackType: 9 }, gd)).toEqual({ kind: "store", item: 5n });
  });
});
