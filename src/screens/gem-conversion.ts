// What a button whose cost the player cannot pay does (the insufficient-funds flow): an item the player may buy with
// gems opens the gem conversion popup (the missing amount, its gem price, the gems owned, a cost button and CANCEL);
// any other item shows its own "not enough" text. The popup's cost button converts once (convert_gems_to_currency
// with the whole cost, as the original sends it) when the gems are there, else it closes; after a conversion the
// player taps the action again. Paths start below the popup's root and were read from the v29 prefab.
import type { Assets } from "../content/assets";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { grouped } from "../ui/number-format";
import { setText, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedCloseHandler } from "../ui/hit";
import { locateIcons, setTexture } from "./bind";
import { gemItem, gemPrice } from "./lta-data";
import { linkLocationOf } from "./item-details";
import type { Owned } from "./unit-upgrades";

export const GEM_CONVERSION_VIEW = "ui_view_gemtocurrencyconversionview";

const B = "Overlay Canvas/Background";
export const GEM_CONVERSION = {
  scrim: "Overlay Canvas/Scrim",
  window: B,
  message: `${B}/Text`,
  missingImage: `${B}/MissingCount/MissingImage`,
  missingCount: `${B}/MissingCount/MissingCountLabel`,
  cancel: `${B}/Button Layout/Cancel`,
  buy: `${B}/Button Layout/CostButton`,
  price: `${B}/Button Layout/CostButton/Cost Text`,
  priceIcon: `${B}/Button Layout/CostButton/Cost Text/Cost Image`,
  owned: `${B}/Owned Cost Item Text`,
  ownedIcon: `${B}/Owned Gem Item Image`,
} as const;

/** Whether the player may buy an item with gems when short: its own gem price, or one of the conversion rates' items. */
export function canConvert(gd: Gamedata, itemId: number): boolean {
  if (Number(gd.byId("inventoryItem").get(itemId)?.gemConvertCost ?? 0) > 0) return true;
  const conv = gd.single("constants").gemToCurrencyConversions as { currencyItems?: Row[] } | undefined;
  return (conv?.currencyItems ?? []).some((c) => Number(c.item) === itemId);
}

/** What a tap on a button costing `cost` of an item does when the player holds less. */
export type ShortOf =
  /** the conversion popup: the full cost (what the request names), what is missing and its gem price */
  | { kind: "convert"; item: number; cost: number; missing: number; gems: number; gemItem: number }
  /** the item's own "not enough" text, with GO TO STORE following `getMore` (its "get more" deep link; null: none, an OK alert) */
  | { kind: "alert"; key: string; getMore: { location: number; param: string } | null }
  /** convertible, but no conversion rate prices the amount: nothing shows (logged) */
  | { kind: "unpriced"; item: number };

/** null: the player holds enough (the button's action goes ahead). */
export function shortOf(gd: Gamedata, owned: Owned, item: number, cost: number): ShortOf | null {
  const have = owned(item);
  if (have >= cost) return null;
  const row = gd.byId("inventoryItem").get(item);
  if (canConvert(gd, item)) {
    const gems = gemPrice(gd, item, cost - have);
    // no price found: the original logs it and shows nothing
    if (gems <= 0) return { kind: "unpriced", item };
    return { kind: "convert", item, cost, missing: cost - have, gems, gemItem: Number(gemItem(gd)) };
  }
  const key = String(row?.insufficientCountKey ?? "") || "INSUFFICIENT_CURRENCY";
  const location = row ? linkLocationOf(row.getMoreDeepLinkLocation) : 0;
  return { kind: "alert", key, getMore: location !== 0 ? { location, param: String(row?.getMoreDeepLinkSublocation ?? "") } : null };
}

/** What the popup shows. */
export interface ConversionModel {
  message: string;
  missing: string;
  missingIcon: string;
  price: string;
  owned: string;
  gemIcon: string;
  /** the gems are there: the cost button converts (else it closes the popup) */
  affordable: boolean;
}

export function conversionModel(gd: Gamedata, loc: Loc, owned: Owned, s: Extract<ShortOf, { kind: "convert" }>): ConversionModel {
  const items = gd.byId("inventoryItem");
  const row = items.get(s.item);
  const gems = owned(s.gemItem);
  return {
    message: loc.t("INSUFFICIENT_CURRENCY_CONVERSION_MSG", loc.t(String(row?.nameKey ?? ""))),
    missing: grouped(s.missing),
    missingIcon: String(row?.icon ?? ""),
    price: grouped(s.gems),
    owned: grouped(gems),
    gemIcon: String(items.get(s.gemItem)?.icon ?? ""),
    affordable: gems >= s.gems,
  };
}

export const conversionIcons = (m: ConversionModel): string[] => [m.missingIcon, m.gemIcon].filter(Boolean);

export function bindConversion(view: UiTree, m: ConversionModel, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  setText(at(GEM_CONVERSION.message), m.message);
  setText(at(GEM_CONVERSION.missingCount), m.missing);
  setTexture(at(GEM_CONVERSION.missingImage), icons.get(m.missingIcon));
  setText(at(GEM_CONVERSION.price), m.price);
  setTexture(at(GEM_CONVERSION.priceIcon), icons.get(m.gemIcon));
  setText(at(GEM_CONVERSION.owned), m.owned);
  setTexture(at(GEM_CONVERSION.ownedIcon), icons.get(m.gemIcon));
}

/** What a tap on the popup does: close it, convert, or nothing (a tap inside the window off its buttons). */
export function conversionTap(view: UiTree, m: ConversionModel, on: readonly UiNode[]): "close" | "convert" | null {
  const hit = (p: string) => on.includes(view.root.find(p));
  if (hit(GEM_CONVERSION.buy)) return m.affordable ? "convert" : "close";
  if (hit(GEM_CONVERSION.cancel)) return "close";
  if (tappedCloseHandler(view, on)) return "close";
  return null;
}

/** What the popup shows, read back (the test hook and the end-to-end test). */
export function conversionTexts(view: UiTree) {
  const t = (p: string) => view.root.find(p).component("Text")?.text ?? "";
  return { message: t(GEM_CONVERSION.message), missing: t(GEM_CONVERSION.missingCount), price: t(GEM_CONVERSION.price), owned: t(GEM_CONVERSION.owned) };
}

/** The popup for a conversion, bound (its icons located through the assets). */
export async function loadConversion(
  assets: Pick<Assets, "prefab" | "named">,
  gd: Gamedata,
  loc: Loc,
  owned: Owned,
  s: Extract<ShortOf, { kind: "convert" }>,
): Promise<{ tree: UiTree; model: ConversionModel; short: Extract<ShortOf, { kind: "convert" }> }> {
  const tree = await assets.prefab(GEM_CONVERSION_VIEW);
  const model = conversionModel(gd, loc, owned, s);
  bindConversion(tree, model, await locateIcons(assets, conversionIcons(model)));
  return { tree, model, short: s };
}
