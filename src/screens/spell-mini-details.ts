// A spell's mini details popup (ui_view_miniabilitydetailsview), opened by a filled spell slot's info button in the squad
// select: the spell's card (its icon in the spell frame, locked at level 0), its name, its level, and its description
// at the player's level with the level's values. The view's unit parts, custom header and game mode note stay hidden.
// Its close button or its scrim closes it. Paths start below the view's root and were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { formatText } from "./ability-upgrade-bindings";
import { showTexture } from "./bind";
import { PopupLayer, type PopupHost } from "./popup-layer";

export const MINI_DETAILS_VIEW = "ui_view_miniabilitydetailsview";
const W = "Overlay Canvas/Window";
const ITEM = `${W}/Ability List/Ability List Item`;
const CARD = `${ITEM}/Offset Container/AbilityCardWidget`;
export const MINI_DETAILS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  customHeader: `${W}/CustomHeaderbanner`,
  unitName: `${W}/Unit Name`,
  unitInfo: `${W}/Unit Info`,
  item: ITEM,
  card: CARD,
  image: `${CARD}/Ability Content Container/Ability Image`,
  frame: `${CARD}/Ability Content Container/Frame`,
  pips: `${CARD}/Ability Content Container/Charge Root`,
  pipBg: `${CARD}/Ability Content Container/Pip Bg`,
  special: `${CARD}/Ability Content Container/Special Image`,
  scrimCard: `${CARD}/Ability Content Container/Scrim`,
  locked: `${ITEM}/Offset Container/Locked Icon`,
  leader: `${ITEM}/Offset Container/Leader Icon`,
  selected: `${ITEM}/Selected Icon`,
  name: `${W}/Ability Name`,
  level: `${W}/Ability Level`,
  type: `${W}/Ability Type`,
  description: `${W}/Scroll View/Viewport/Ability Description`,
  exclusion: `${W}/Game Mode Exclusion`,
} as const;

/** what the popup shows of a spell */
export interface SpellDetails {
  name: string;
  /** "LEVEL 3", or the locked text at level 0 */
  level: string;
  description: string;
  icon: string;
  locked: boolean;
}

/**
 * A spell's details at the player's `level`: its level's description (the levels clamped to the last) with each balance
 * var's value at that level (0 past the var's values).
 */
export function spellDetails(gd: Gamedata, loc: Pick<Loc, "t">, spellId: bigint, level: number): SpellDetails | null {
  const def = gd.byId("spell").get(Number(spellId));
  if (!def) return null;
  const levels = (def.levels as Row[] | undefined) ?? [];
  const at = Math.min(Math.max(level - 1, 0), Math.max(levels.length - 1, 0));
  const values = ((def.balanceVars as Row[] | undefined) ?? []).map((v) => {
    const vs = (v.values as number[] | undefined) ?? [];
    return level - 1 >= 0 && level - 1 < vs.length ? Math.fround(vs[level - 1]!) : 0;
  });
  const key = String(levels[at]?.description ?? "");
  return {
    name: loc.t(String(def.nameKey ?? "")),
    level: level === 0 ? loc.t("UNIT_ABILITY_LOCKED") : loc.t("UNIT_ABILITY_LEVEL", level),
    description: key ? formatText(loc.t(key), values) : "",
    icon: String(def.icon ?? ""),
    locked: level === 0,
  };
}

/** Fills the popup with a spell. */
export function applySpellDetails(view: UiTree, d: SpellDetails, icons: ReadonlyMap<string, ImageRef>): void {
  const at = (p: string) => view.root.find(p);
  for (const p of [MINI_DETAILS.customHeader, MINI_DETAILS.unitInfo, MINI_DETAILS.exclusion, MINI_DETAILS.pips, MINI_DETAILS.pipBg, MINI_DETAILS.special, MINI_DETAILS.scrimCard, MINI_DETAILS.leader]) setActive(at(p), false);
  setActive(at(MINI_DETAILS.item), true);
  setText(at(MINI_DETAILS.unitName), d.name);
  showTexture(at(MINI_DETAILS.image), icons.get(d.icon));
  // the card's frame: the spell frame of the card widget
  const widget = at(MINI_DETAILS.card).components.find((c) => c.type === "AbilityCardWidget");
  const frame = at(MINI_DETAILS.frame).component("Image");
  const sprite = widget?.spriteRefs?._spellFrameSprite;
  if (frame && sprite) frame.sprite = sprite;
  setActive(at(MINI_DETAILS.locked), d.locked);
  setActive(at(MINI_DETAILS.selected), true); // the one card is the selected one
  setText(at(MINI_DETAILS.name), d.name);
  setText(at(MINI_DETAILS.type), "");
  setText(at(MINI_DETAILS.level), d.level);
  setText(at(MINI_DETAILS.description), d.description);
}

/** What the popup shows (tests and the end-to-end hook). */
export function spellDetailsTexts(view: UiTree): { name: string; level: string; description: string; locked: boolean } {
  const at = (p: string) => view.root.find(p);
  return { name: textOf(at(MINI_DETAILS.name)), level: textOf(at(MINI_DETAILS.level)), description: textOf(at(MINI_DETAILS.description)), locked: at(MINI_DETAILS.locked).active };
}

/** What a tap on the open popup does: close it (its close button, the scrim), or nothing. */
export function spellDetailsTap(view: UiTree, on: readonly UiNode[]): "close" | null {
  if (on.includes(view.root.find(MINI_DETAILS.close))) return "close";
  return tappedOutside(on, view.root.find(MINI_DETAILS.scrim), view.root.find(MINI_DETAILS.window)) ? "close" : null;
}

/** what the popup needs of its screen */
export interface SpellDetailsHost extends PopupHost {
  hitsIn(i: number, x: number, y: number): UiNode[];
}

/** The popup over a screen. */
export class SpellDetailsPopup {
  private readonly layer: PopupLayer;
  constructor(private readonly host: SpellDetailsHost) {
    this.layer = new PopupLayer(host);
  }
  get tree(): UiTree | null {
    return this.layer.tree;
  }
  open(tree: UiTree, images: Parameters<PopupLayer["open"]>[1]): void {
    this.layer.open(tree, images);
  }
  close(): void {
    this.layer.close();
  }
  /** a tap: true when the popup was open (it took the tap) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    if (spellDetailsTap(tree, this.host.hitsIn(scene.trees.lastIndexOf(tree), x, y)) === "close") this.close();
    return true;
  }
}
