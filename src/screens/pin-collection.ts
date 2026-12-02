// The collection's TALISMANS tab (ui_view_pincollectionview): the talisman pages of the gamedata, each page's pins in
// order. Two pages list what the player owns instead of their own pins: the passholder season page (owned seasonal
// pins) and the limited page (owned limited pins); they are left out while empty and come after the others. The
// other pages come by their sort order and are left out when they list no pin. A pin shows its icon, in white when
// owned and in the view's mystery colour with the lock when not; a pin marked obscured shows "(???)" in place of its
// icon. The filter popup lists the pages (by title) and keeps the chosen one. Opening the tab clears the new-pin
// marks and the talismans' newly-unlocked mark.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { setBadgeContext } from "../badges/apply";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { templateOf } from "./collection-bindings";
import type { Owned } from "./unit-upgrades";
import { badgeLit } from "./badge";

export const PIN_VIEW = "ui_view_pincollectionview";
/** the gamedata tables the tab reads */
export const PIN_TABLES = ["pinPageCollection", "inventoryItem", "constants"];

export const PINS = {
  filterButton: "Overlay Canvas/Filter Sort Button",
  empty: "Overlay Canvas/No Spells Label",
  filterName: "Overlay Canvas/Fitler Sort Container/Filter Name",
  viewport: "Overlay Canvas/Pin Scroll View Canvas/Scroll View/Viewport",
  content: "Overlay Canvas/Pin Scroll View Canvas/Scroll View/Viewport/Content",
} as const;
export const PIN_TEMPLATE = "PinPageItem";
export const PIN = {
  image: "Pin Image",
  lock: "Lock",
  progress: "Achievement Progress BG",
  obscured: "Obscured Icon (Label)",
  badge: "Badge",
} as const;

const SEASONAL_PIN = "SEASONAL_PASSPORT_PIN";
const LIMITED_PIN = "LIMITED_PIN";

/** One page of talismans as the tab lists it. */
export interface PinPage {
  id: number;
  titleKey: string;
  pins: { id: number; icon: string; owned: boolean; obscured: boolean }[];
}

const pinItemsOf = (page: Row): Row[] => ((page.pages as Row[] | undefined) ?? []).flatMap((p) => (p.pinItems as Row[] | undefined) ?? []);

/** The pages in the tab's order, each with its pins. */
export function pinPages(gd: Gamedata, owned: Owned): PinPage[] {
  const items = gd.byId("inventoryItem");
  const c = gd.single("constants");
  const ownedOfType = (type: string) => gd.table("inventoryItem").filter((r) => r.type === type && owned(Number(r.id)) > 0);
  const ownedSets = new Map<number, Row[]>([
    [Number(c.passportSeasonPinPageCollection ?? 0), ownedOfType(SEASONAL_PIN)],
    [Number(c.limitedPinPageCollection ?? 0), ownedOfType(LIMITED_PIN)],
  ]);
  const pin = (id: number, obscured: boolean) => ({ id, icon: String(items.get(id)?.icon ?? ""), owned: owned(id) > 0, obscured });
  return gd
    .table("pinPageCollection")
    .map((page) => {
      const set = ownedSets.get(Number(page.id));
      return {
        page,
        set: set !== undefined,
        out: {
          id: Number(page.id),
          titleKey: String(page.title ?? ""),
          pins: set ? set.map((r) => pin(Number(r.id), false)) : pinItemsOf(page).map((p) => pin(Number(p.pin ?? 0), Boolean(p.obscureIcon))),
        },
      };
    })
    .filter((p) => p.out.pins.length > 0)
    .sort((a, b) => (a.set !== b.set ? (a.set ? 1 : -1) : Number(a.page.sortOrder ?? 0) - Number(b.page.sortOrder ?? 0)))
    .map((p) => p.out);
}

/** The filter popup's options: the pages' titles. */
export const pinFilters = (pages: readonly PinPage[]): string[] => pages.map((p) => p.titleKey);

/** The pages a filter keeps (NONE: all). */
export function filterPins(pages: readonly PinPage[], filter: number): PinPage[] {
  const key = pages[filter]?.titleKey;
  return key === undefined ? [...pages] : pages.filter((p) => p.titleKey === key);
}

function mysteryColor(item: UiNode): Rgba | undefined {
  return item.components.find((x) => x.colorRefs?._mysteryColor)?.colorRefs?._mysteryColor;
}

/** Fills the view: every kept page's pins, the active filter's name, the empty notice. */
export function bindPins(view: UiTree, pages: readonly PinPage[], filterKey: string | null, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const pins = pages.flatMap((p) => p.pins);
  setActive(root.find(PINS.empty), pins.length === 0);
  setActive(root.find(PINS.filterName), filterKey !== null);
  if (filterKey !== null) setText(root.find(PINS.filterName), loc.t(filterKey));
  const template = templateOf(view, PINS.content, PIN_TEMPLATE);
  root.find(PINS.content).children = pins.map((p) => {
    const item = template.clone();
    setActive(item, true);
    const image = item.find(PIN.image);
    setActive(image, !p.obscured && setTexture(image, icons.get(p.icon)));
    const raw = image.component("RawImage");
    const color = p.owned ? ([1, 1, 1, 1] as Rgba) : mysteryColor(item);
    if (raw && color) raw.color = color;
    setActive(item.find(PIN.obscured), p.obscured);
    setActive(item.find(PIN.lock), !p.owned);
    setActive(item.find(PIN.progress), false); // no v29 page names an achievement for its pins
    setBadgeContext(item.find(PIN.badge), { id: BigInt(p.id) });
    return item;
  });
}

/** What the tab shows (tests, the end-to-end hook). */
export function pinTexts(view: UiTree): { empty: boolean; filter: string | null; pins: { locked: boolean; obscured: boolean; badge: boolean }[] } {
  const root = view.root;
  return {
    empty: root.find(PINS.empty).active,
    filter: root.find(PINS.filterName).active ? textOf(root.find(PINS.filterName)) : null,
    pins: root.find(PINS.content).children.map((i) => ({ locked: i.find(PIN.lock).active, obscured: i.find(PIN.obscured).active, badge: badgeLit(i.find(PIN.badge)) })),
  };
}
