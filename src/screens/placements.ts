// A placement: a point of the game that may show a popup of its own (home's entry is "home_screen"). Nothing while a
// guide message is on screen; else the passholder upsell when it shows there (passport-upsell.ts); else the special
// offer the placement picks (special-offers.ts), when the placement may lead elsewhere.
import type { StoreItem } from "../gen/serverproto_pb";
import type { Nav } from "./nav";
import { passportUpsellPopup, shouldShowUpsell, upsellFacts, type UpsellFacts } from "./passport-upsell";
import { specialOfferPopup } from "./special-offer-popup";
import { offerForPopup, readOfferPrefs, writeOfferPrefs, type SpecialOffers } from "./special-offers";
import { serverNow } from "../net/server-clock";

/** home's entry, when nothing else of home's own opened */
export const HOME_PLACEMENT = "home_screen";

export type PlacementPopup = { kind: "upsell" } | { kind: "offer"; item: StoreItem } | null;

export interface PlacementFacts {
  guideShowing: boolean;
  /** the placement may open a popup that leads elsewhere */
  redirect: boolean;
  offers: SpecialOffers;
  account: string;
  constants: Record<string, unknown>;
  /** the passholder upsell's facts */
  upsell: UpsellFacts;
  /** epoch seconds */
  now: number;
}

/** The popup `placement` shows (the account's popup counts updated). */
export function placementPopup(placement: string, f: PlacementFacts): PlacementPopup {
  if (!placement || f.guideShowing) return null;
  if (shouldShowUpsell(placement, f.upsell)) return { kind: "upsell" };
  const prefs = readOfferPrefs(f.account);
  const limits = { limit: Number(f.constants.specialOfferPopupLimit ?? 0), windowS: Number(f.constants.specialOfferPopupLimitCooldownS ?? 0) };
  const item = offerForPopup(f.offers, prefs, placement, limits, f.now);
  writeOfferPrefs(f.account, prefs);
  return item && f.redirect ? { kind: "offer", item } : null;
}

/** Shows `placement`'s popup, if any; the kind shown. */
export async function openPlacement(nav: Nav, placement: string, guideShowing: boolean, redirect = true): Promise<"upsell" | "offer" | null> {
  const s = nav.session;
  const now = serverNow();
  const [gd, player] = await Promise.all([s.gamedata("constants"), s.player()]);
  const upsell = await upsellFacts(nav, player, now);
  const popup = placementPopup(placement, { guideShowing, redirect, offers: s.specialOffers, account: String(player.id), constants: gd.single("constants"), upsell, now });
  if (popup?.kind === "upsell") nav.push(passportUpsellPopup);
  if (popup?.kind === "offer") nav.push(specialOfferPopup(popup.item));
  return popup?.kind ?? null;
}
