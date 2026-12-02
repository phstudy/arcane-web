// The collection's tab view (ui_view_inventorytabview): the panel behind the collection's pages, its title by the
// back button (COLLECTION, the view's own label) and the four tabs on its right, CHARACTERS, SPELLS, EMOTES and
// TALISMANS. The chosen tab takes its selected look (tab-look.ts). TALISMANS shows its lock while the feature is
// closed (a tap then says the feature's locked text). Each tab's red dot is a badge of the prefab (the badge model
// counts it).
import { setActive, type UiNode, type UiTree } from "../ui/tree";
import { applyTabLook } from "./tab-look";

export const TABS_VIEW = "ui_view_inventorytabview";

/** the tabs, in the original's order */
export enum InventoryTab {
  Characters = 0,
  Spells = 1,
  Emotes = 2,
  Pins = 3,
}

const GROUP = "Overlay Canvas/Tabs";
/** each tab's button */
export const TAB_BUTTONS: Record<InventoryTab, string> = {
  [InventoryTab.Characters]: `${GROUP}/Tab 1`,
  [InventoryTab.Spells]: `${GROUP}/Tab 2`,
  [InventoryTab.Emotes]: `${GROUP}/Tab 3`,
  [InventoryTab.Pins]: `${GROUP}/Tab4`,
};
export const PINS_LOCK = `${GROUP}/Tab4/Pins Lock`;

/** Shows the chosen tab as selected and the talismans' lock while that feature is closed. */
export function bindInventoryTabs(view: UiTree, tab: InventoryTab, pinsOpen: boolean): void {
  for (const [t, path] of Object.entries(TAB_BUTTONS)) {
    const node = view.root.find(path);
    const on = Number(t) === tab;
    applyTabLook(view.root, node, on);
  }
  setActive(view.root.find(PINS_LOCK), !pinsOpen);
}

/** The tab under a tap (the tab view's nodes hit), or null. */
export function tabAt(view: UiTree, on: readonly UiNode[]): InventoryTab | null {
  for (const [t, path] of Object.entries(TAB_BUTTONS)) if (on.includes(view.root.find(path))) return Number(t) as InventoryTab;
  return null;
}

/** The chosen tab (tests, the end-to-end hook): the tab whose glow shows. */
export function selectedTab(view: UiTree): InventoryTab | null {
  for (const [t, path] of Object.entries(TAB_BUTTONS)) if (view.root.find(path).children.some((c) => c.name.startsWith("glow") && c.active)) return Number(t) as InventoryTab;
  return null;
}
