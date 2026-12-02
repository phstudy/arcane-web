// The unit details' skin preview: the skins button opens it over the details (their cycle buttons, stone, gear slots
// and lock give way) and shows one of the unit's skins at a time on the stage: its name, the cycle buttons and the pips
// when there is more than one, and either how many of its item are owned of how many it needs (with FIND) or, once
// owned, WEAR (while another look is worn) / REMOVE (while it is worn). Paths start below the details view's root and
// were read from the v29 prefab.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import { setInteractable } from "./button-state";
import type { Owned } from "./unit-upgrades";

const O = "Overlay Canvas";
const S = `${O}/Skins Container`;
export const SKINS = {
  button: `${O}/Skins Button`,
  closeIndicator: `${O}/Skins Button/Close Indicator`,
  container: S,
  pips: `${S}/Carousel Nav`,
  left: `${S}/Cycle Left Button (1)`,
  right: `${S}/Cycle Right Button (1)`,
  name: `${S}/Skin Name`,
  unowned: `${S}/Unowned`,
  count: `${S}/Unowned/Count Container/Skin Item Count`,
  icon: `${S}/Unowned/Count Container/Skin Item Icon`,
  find: `${S}/Unowned/FindButton`,
  owned: `${S}/Owned`,
  equip: `${S}/Owned/Equip Button`,
  unequip: `${S}/Owned/Unequip Button`,
} as const;

/** the details' parts that give way to the preview while it is open */
export const HIDDEN_WHILE_SKINS = [
  `${O}/Cycle Buttons`,
  `${O}/Sorcerer Stone Container/Sorcerer Stone SubContainer`,
  `${O}/Gear Container/Count BG`,
  `${O}/Lock Icon Parent/Lock Icon`,
  `${O}/Gear Container/Equip All Button Container`,
  `${O}/Gear Container/Gear Slot Container`,
  `${O}/Gear Container/Tier Up`,
];

export interface SkinRow {
  skinItemId: number;
  nameKey: string;
  prefab: string;
  required: number;
  /** the skin item's shard picture (shown with the count while not owned) */
  shard: string;
}

export function skinsOf(def: Row, gd: Gamedata): SkinRow[] {
  const items = gd.byId("inventoryItem");
  return ((def.skins as Row[] | undefined) ?? []).map((s) => ({
    skinItemId: Number(s.skinItemId ?? 0),
    nameKey: String(s.nameKey ?? ""),
    prefab: String(s.prefab ?? ""),
    required: Math.max(1, Number(s.skinItemRequiredCount ?? 1)),
    shard: String(items.get(Number(s.skinItemId ?? 0))?.shardsMaterial ?? ""),
  }));
}

export interface SkinPreview {
  index: number;
  count: number;
  name: string;
  owned: boolean;
  /** "owned / needed" */
  progress: string;
  shard: string;
  /** the unit wears this skin */
  worn: boolean;
  /** WEAR works (the unit is the player's) */
  canEquip: boolean;
}

/** The preview's index after a step left (-1) or right (+1), wrapping around. */
export const stepSkin = (index: number, step: number, count: number): number => (count ? (((index + step) % count) + count) % count : 0);

export function skinPreview(skins: readonly SkinRow[], index: number, unit: Unit | undefined, owned: Owned, loc: Loc): SkinPreview | null {
  const s = skins[index];
  if (!s) return null;
  const have = owned(s.skinItemId);
  return {
    index,
    count: skins.length,
    name: loc.t(s.nameKey),
    owned: have >= s.required,
    progress: fraction(have, s.required),
    shard: s.shard,
    worn: !!unit && Number(unit.skinItemId) === s.skinItemId,
    canEquip: !!unit,
  };
}

/** each part's state as the prefab has it, taken the first time the preview sees it (what closing restores) */
const prefabState = new WeakMap<UiNode, boolean>();

/** Opens (preview) or closes (null) the skin preview over the details. */
export function bindSkins(view: UiTree, p: SkinPreview | null): void {
  const at = (path: string) => view.root.find(path);
  setActive(at(SKINS.container), p !== null);
  setActive(at(SKINS.closeIndicator), p !== null);
  for (const path of HIDDEN_WHILE_SKINS) {
    // none of these parts is bound by the details themselves: closed, each shows as the prefab has it
    const n = at(path);
    if (!prefabState.has(n)) prefabState.set(n, n.active);
    setActive(n, p ? false : prefabState.get(n)!);
  }
  if (!p) return;
  const many = p.count > 1;
  setActive(at(SKINS.left), many);
  setActive(at(SKINS.right), many);
  const pips = at(SKINS.pips);
  setActive(pips, many);
  const pip = pips.children[0];
  if (pip) {
    pips.children = Array.from({ length: p.count }, (_, i) => {
      const c = pip.clone();
      const fill = c.children.find((n) => n.name === "Fill");
      if (fill) setActive(fill, i === p.index);
      return c;
    });
  }
  setText(at(SKINS.name), p.name);
  setActive(at(SKINS.owned), p.owned);
  setActive(at(SKINS.unowned), !p.owned);
  setText(at(SKINS.count), p.progress);
  setActive(at(SKINS.equip), p.owned && !p.worn);
  setInteractable(at(SKINS.equip), p.canEquip);
  setActive(at(SKINS.unequip), p.worn);
}

export function skinTexts(view: UiTree) {
  const at = (path: string) => view.root.find(path);
  if (!at(SKINS.container).active) return null;
  const t = (path: string) => at(path).component("Text")?.text ?? "";
  return { name: t(SKINS.name), owned: at(SKINS.owned).active, progress: at(SKINS.unowned).active ? t(SKINS.count) : null, equip: at(SKINS.equip).active, unequip: at(SKINS.unequip).active };
}
