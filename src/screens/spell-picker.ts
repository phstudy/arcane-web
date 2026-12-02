// The spell list popup over the squad select, opened by a tap on a spell slot: the spells the battle lets in, then the
// ones it does not (marked ineligible), each with its level, the squad's marked as selected and those the squad has
// made no longer eligible marked so. A tap on a spell hands it to the squad select (squad-spells.ts pickSpell says what
// happens); a tap outside the panel closes the list. Scrolled by drag or wheel.
import { answerPointAt } from "./guide-targets";
import type { Session } from "../app";
import type { Loc } from "../content/loc";
import type { LaidOut } from "../ui/layout";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, showTexture, type Hidden } from "./bind";
import type { SpellCard } from "./squad-bindings";
import { sceneImages, type Scene } from "./view-canvas";

import type { ListView } from "./squad-target";

export const SPELL_LIST_VIEW = "ui_view_spelllistview";

export const SPELL_LIST = {
  scrim: "Overlay Canvas/Scrim",
  /** the panel: a tap on it is not outside */
  panel: "Overlay Canvas/BG (1)",
  scrollView: "Overlay Canvas/Scroll View Canvas/Scroll View",
  viewport: "Overlay Canvas/Scroll View Canvas/Scroll View/Viewport",
  content: "Overlay Canvas/Scroll View Canvas/Scroll View/Viewport/Content",
} as const;

/** below each spell list item */
export const SPELL_LIST_ITEM = {
  icon: "Spell Icon",
  level: "Level Label Number (1)",
  selected: "Selected",
  ineligible: "Ineligible Container",
  noLongerEligible: "No Longer Eligible Container",
  hidden: [
    { path: "Active Bonus Container", why: "spell bonuses show only in an event's squad select" },
    { path: "Required Container", why: "no battle of the content set requires a spell by kind" },
  ] satisfies Hidden[] as readonly Hidden[],
} as const;

/** one row of the list */
export interface SpellListEntry {
  card: SpellCard;
  /** the battle lets it in */
  eligible: boolean;
  /** in the squad */
  selected: boolean;
  /** the squad's other spells keep it out */
  noLongerEligible: boolean;
}

/** Fills the spell list view: one copy of its list item per entry, in order. */
export function applySpellListBindings(view: UiTree, entries: readonly SpellListEntry[], icons: ReadonlyMap<string, ImageRef>): void {
  const template = listItemOf(view, SPELL_LIST.scrollView);
  view.root.find(SPELL_LIST.content).children = entries.map((e) => {
    const item = template.clone();
    setActive(item, true);
    showTexture(item.find(SPELL_LIST_ITEM.icon), icons.get(e.card.icon));
    setText(item.find(SPELL_LIST_ITEM.level), String(e.card.level));
    setActive(item.find(SPELL_LIST_ITEM.selected), e.selected);
    setActive(item.find(SPELL_LIST_ITEM.ineligible), !e.eligible);
    setActive(item.find(SPELL_LIST_ITEM.noLongerEligible), e.noLongerEligible);
    hide(item, SPELL_LIST_ITEM.hidden);
    return item;
  });
  // a guide step points at the first spell of the list the squad does not hold
  answerPointAt(view, "SpellListView", () => view.root.find(SPELL_LIST.content).children[entries.findIndex((e) => !e.selected)]);
}

/** what the list shows, read back for the test hook */
export function spellListTexts(view: UiTree): { level: string; selected: boolean; ineligible: boolean; noLongerEligible: boolean }[] {
  return view.root.find(SPELL_LIST.content).children.map((item) => ({
    level: textOf(item.find(SPELL_LIST_ITEM.level)),
    selected: item.find(SPELL_LIST_ITEM.selected).active,
    ineligible: item.find(SPELL_LIST_ITEM.ineligible).active,
    noLongerEligible: item.find(SPELL_LIST_ITEM.noLongerEligible).active,
  }));
}

/** what the popup needs of the squad select */
export interface SpellPickerHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
}

export class SpellPicker {
  private tree: UiTree | null = null;
  private entries: SpellListEntry[] = [];
  private scroll: VerticalScroll | null = null;
  private opening = false;
  /** the slot the list is open for */
  slot = -1;
  /** the panel parts of the list view open (a tap on them is not outside) */
  private panel: readonly string[] = [SPELL_LIST.panel];

  constructor(
    private readonly session: Pick<Session, "assets"> & { loc: Loc },
    private readonly host: SpellPickerHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  /** the list as shown (null: closed), for the test hook */
  texts(): ReturnType<typeof spellListTexts> | null {
    return this.tree ? spellListTexts(this.tree) : null;
  }

  /** opens the list for `slot` with these rows (`list`: a mode's own spell list view, else the standard one) */
  async show(slot: number, entries: SpellListEntry[], icons: ReadonlyMap<string, ImageRef>, list: ListView = { prefab: SPELL_LIST_VIEW, panel: [SPELL_LIST.panel] }): Promise<void> {
    if (this.tree || this.opening) return;
    this.opening = true;
    try {
      const tree = await this.session.assets.prefab(list.prefab);
      applySpellListBindings(tree, entries, icons);
      const scene = this.host.scene;
      if (!scene) return;
      for (const [k, v] of await sceneImages(this.session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
      scene.trees.push(tree);
      this.tree = tree;
      this.entries = entries;
      this.slot = slot;
      this.panel = list.panel;
      this.scroll = new VerticalScroll(tree.root.find(SPELL_LIST.viewport), tree.root.find(SPELL_LIST.content));
      this.host.invalidate();
    } finally {
      this.opening = false;
    }
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    this.tree = null;
    this.scroll = null;
    this.slot = -1;
    this.host.invalidate();
  }

  measure(laid: readonly LaidOut[][]): void {
    const scene = this.host.scene;
    if (!this.tree || !this.scroll || !scene) return;
    const i = scene.trees.indexOf(this.tree);
    if (i >= 0 && laid[i]) this.scroll.measure(laid[i]);
  }

  scrollBy(pixels: number): boolean {
    return !!this.scroll?.byPixels(pixels);
  }

  /**
   * A tap while open (`hitsIn(tree index)` gives a tree's hits): the spell tapped (its definition id), "outside" when
   * the tap closes the list, or null.
   */
  tap(hitsIn: (tree: number) => UiNode[]): bigint | "outside" | null {
    const scene = this.host.scene;
    if (!this.tree || !scene) return null;
    const on = hitsIn(scene.trees.indexOf(this.tree));
    const root = this.tree.root;
    const i = root.find(SPELL_LIST.content).children.findIndex((item) => on.includes(item));
    const entry = this.entries[i];
    if (entry) return entry.card.definitionId;
    return tappedOutside(on, root.find(SPELL_LIST.scrim), ...this.panel.map((p) => root.find(p))) ? "outside" : null;
  }
}
