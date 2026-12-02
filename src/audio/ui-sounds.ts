// The views' own sounds, as their components' events play them (SoundHook): a control's click (a button's, a
// toggle's change) when the player taps it, and an object's enable, start and disable events as the screen's views
// show and hide it (a view's music, a popup's sound).
import { CODE_CLICK, type SoundHook, type UiNode, type UiTree } from "../ui/tree";

/** the events a tap on a control raises */
const CLICK_EVENTS = new Set(["m_OnClick", "onValueChanged"]);
const ENABLED = "_enabledEvent";
const DISABLED = "_disabledEvent";
const STARTED = "_startEvent";

const soundsOf = (n: UiNode): SoundHook[] => n.components.flatMap((c) => (c.enabled ? (c.sounds ?? []) : []));

/** a control: a component that takes taps (a colour-tinted selectable, one with a click sound, or a list item that handles a tap on itself) */
const isControl = (n: UiNode) =>
  n.components.some((c) => c.selectable !== undefined || c.sounds?.some((s) => CLICK_EVENTS.has(s.event) || (s.event === CODE_CLICK && !s.button)));

const refersTo = (id: string | undefined, n: UiNode) => id !== undefined && !!n.refIds?.includes(id);

/**
 * The sounds a click on `control` makes its list item's code play: the nearest object at or above it (its parent
 * links) with such a sound whose button is `control` (or that is `control` itself when it names no button).
 */
function itemClickSounds(control: UiNode): SoundHook[] {
  for (let n: UiNode | null = control; n; n = n.parent) {
    const hit = n.components.flatMap((c) =>
      c.enabled ? (c.sounds ?? []).filter((s) => s.event === CODE_CLICK && (s.button ? refersTo(c.nodeRefs?.[s.button], control) : n === control)) : [],
    );
    if (hit.length) return hit;
  }
  return [];
}

/**
 * The click sounds of a tap: those of the topmost control under it (the hits topmost first), when it takes the tap
 * (`interactable`, and not drawn in its disabled state), then its list item's own click sound.
 */
export function clickSounds(hits: readonly UiNode[], interactable: (n: UiNode) => boolean): SoundHook[] {
  const control = hits.find(isControl);
  if (!control) return [];
  // a button that takes taps while drawn non-interactable clicks all the same (its handler refuses)
  const tapsWhenOff = control.components.some((c) => c.enabled && c.tapsWhenOff);
  if (!tapsWhenOff && !interactable(control)) return [];
  const off = control.components.some((c) => c.selectable !== undefined && control.components.some((g) => (g.tint !== undefined && g.tint.by === c.selectable && !g.tint.on) || (g.swap !== undefined && g.swap.by === c.selectable && !g.swap.on)));
  if (off && !tapsWhenOff) return [];
  return [...soundsOf(control).filter((s) => CLICK_EVENTS.has(s.event)), ...itemClickSounds(control)];
}

/**
 * The enable / start / disable sounds of a screen's views: `update` after each draw compares which objects with such
 * sounds are active (themselves and every parent) with the draw before; `leave` when the screen goes.
 */
export class ViewSounds {
  /** the objects with event sounds and their parent chains, per tree */
  private readonly watched = new Map<UiTree, { node: UiNode; chain: UiNode[]; hooks: SoundHook[] }[]>();
  private readonly active = new Set<UiNode>();
  private readonly started = new Set<UiNode>();

  constructor(private readonly run: (hooks: SoundHook[], event: string) => void) {}

  private watch(tree: UiTree): { node: UiNode; chain: UiNode[]; hooks: SoundHook[] }[] {
    let w = this.watched.get(tree);
    if (w) return w;
    w = [];
    const walk = (n: UiNode, chain: UiNode[]) => {
      const here = [...chain, n];
      const hooks = soundsOf(n).filter((s) => s.event === ENABLED || s.event === DISABLED || s.event === STARTED);
      if (hooks.length) w!.push({ node: n, chain: here, hooks });
      for (const c of n.children) walk(c, here);
    };
    walk(tree.root, []);
    this.watched.set(tree, w);
    return w;
  }

  update(trees: readonly UiTree[]): void {
    const now = new Set<UiNode>();
    for (const t of trees) for (const w of this.watch(t)) if (w.chain.every((n) => n.active)) now.add(w.node);
    for (const t of trees)
      for (const w of this.watch(t)) {
        const on = now.has(w.node);
        if (on && !this.active.has(w.node)) {
          this.run(w.hooks, ENABLED);
          if (!this.started.has(w.node)) {
            this.started.add(w.node);
            this.run(w.hooks, STARTED);
          }
        } else if (!on && this.active.has(w.node)) this.run(w.hooks, DISABLED);
      }
    // a tree no longer drawn: its active objects are disabled
    for (const [t, ws] of this.watched)
      if (!trees.includes(t)) {
        for (const w of ws) if (this.active.has(w.node)) this.run(w.hooks, DISABLED);
        this.watched.delete(t);
      }
    this.active.clear();
    for (const n of now) this.active.add(n);
  }

  /** the screen goes: its active objects are disabled */
  leave(): void {
    this.update([]);
  }
}
