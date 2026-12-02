// A button that cannot be pressed now, drawn as the original draws a non-interactable button: the graphic its colour
// tint targets in the button's own disabled colour (UiComponent.tint), or the image its sprite swap targets showing the
// button's disabled sprite (UiComponent.swap, its colour untouched), its labels in the button's disabled label colour
// (its LabelButton's; a cost button's icon too, white again when enabled); a button whose prefab gives neither has its images tinted with uGUI's default disabled colour.
// Enabled again, they take back their normal colours.
import { refNode, tinted, type Rgba, type UiComponent, type UiNode } from "../ui/tree";

/** a cost button's field naming its icon image */
const ICON_FIELD = "_iconImage";

/** uGUI's default ColorBlock.disabledColor (a non-interactable Selectable tints its graphic with it) */
export const DISABLED_TINT: Rgba = [0.784, 0.784, 0.784, 0.5];
/** the labels' disabled colour when the button names none */
const DISABLED_LABEL: Rgba = [0.388, 0.369, 0.408, 1];

const kept = new WeakMap<object, Rgba>();
const off = new WeakSet<UiNode>();

function tint(c: { color: Rgba }, to: Rgba | null): void {
  if (!kept.has(c)) kept.set(c, [...c.color]);
  const base = kept.get(c)!;
  c.color = to ? [base[0] * to[0], base[1] * to[1], base[2] * to[2], base[3] * to[3]] : [...base];
}

/**
 * The colour a tinted graphic has before its state's tint: its colour now (which a screen may have changed since the
 * prefab gave it) divided by the state colour it is drawn in; a channel the state colour zeroes keeps its old base.
 */
function untinted(c: { color: Rgba; tint: NonNullable<UiComponent["tint"]> }): Rgba {
  const state = c.tint.on ? c.tint.normal : c.tint.disabled;
  const now = c.color;
  const drawn = tinted(c.tint.base, state);
  if (now.every((v, i) => Math.abs(v - drawn[i]!) < 1e-6)) return c.tint.base;
  return now.map((v, i) => (state[i]! > 0 ? v / state[i]! : c.tint.base[i]!)) as Rgba;
}

/** Shows `button` (and the images and labels below it) as pressable or not. */
export function setInteractable(button: UiNode, interactable: boolean): void {
  const labelColor = button.components.find((c) => c.colorRefs?._disabledLabelColor)?.colorRefs?._disabledLabelColor ?? DISABLED_LABEL;
  /** the tints this control itself applies (a control inside it keeps its own) */
  const own = new Set(button.components.flatMap((c) => (c.selectable ? [c.selectable] : [])));
  const walk = (n: UiNode, nested: boolean) => {
    // a node with a control of its own (not this one) is another control: its graphics are its own
    const other = n !== button && n.components.some((c) => c.selectable && !own.has(c.selectable));
    const inside = nested || other;
    for (const c of n.components) {
      if (c.kind === "Image" && c.swap) {
        if (!own.has(c.swap.by)) continue;
        c.swap.on = interactable;
        c.sprite = interactable ? c.swap.normal : c.swap.disabled;
      } else if ((c.kind === "Image" || c.kind === "RawImage" || c.kind === "Text") && c.tint) {
        if (!own.has(c.tint.by)) continue;
        // a label drawn in the disabled label colour has no tint to take off: its base stays
        const base = c.kind === "Text" && !c.tint.on ? c.tint.base : untinted(c as typeof c & { tint: NonNullable<UiComponent["tint"]> });
        c.tint.base = base;
        c.tint.on = interactable;
        c.color = c.kind === "Text" && !interactable ? [...labelColor] : tinted(base, interactable ? c.tint.normal : c.tint.disabled);
      } else if (inside) continue;
      else if (c.kind === "Image" || c.kind === "RawImage") {
        if (!own.size) tint(c, interactable ? null : DISABLED_TINT);
      } else if (c.kind === "Text") {
        if (!kept.has(c)) kept.set(c, [...c.color]);
        c.color = interactable ? [...kept.get(c)!] : [...labelColor];
      }
    }
    for (const ch of n.children) walk(ch, inside);
  };
  walk(button, false);
  // a cost button's icon (its `_iconImage`): in the disabled label colour while it cannot be pressed, white otherwise
  const icon = button.components.some((c) => c.nodeRefs?.[ICON_FIELD]) ? refNode(button, button, ICON_FIELD) : undefined;
  const iconImage = icon?.components.find((c): c is Extract<UiComponent, { kind: "Image" }> => c.kind === "Image");
  if (iconImage) iconImage.color = interactable ? [1, 1, 1, 1] : [...labelColor];
  if (interactable) off.delete(button);
  else off.add(button);
}

/** whether a button was last set pressable (a button never set is) */
export const isInteractable = (button: UiNode): boolean => !off.has(button);
