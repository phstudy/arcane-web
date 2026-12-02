// A node's press feedback (its `Squish` component): pressed, the node scales up (or down) to its press scale with
// an elastic ease over a quarter second; released, or when the pointer leaves it, it eases back from the press scale
// to its resting scale (its selected scale while selected). The press scale is the node's own scale times 1.15
// (0.85 for a scale-down squish) and the selected scale its scale times 1.075, unless the prefab sets them. A squish
// may scale another node of the view (its override target). A press reacts on the squish of the node the event
// system gives the press to (ui/hit.ts): the first node from the graphic hit upwards that takes presses.
//
// Each change starts a quarter-second tween on the motion clock (so the clock's pose covers it); a squish's state
// lives with its component, so a screen selecting a tab (selectSquish) and the canvas pressing it share it.
import { pressReceiver } from "../ui/hit";
import type { UiNode, UiOf } from "../ui/tree";
import { motion as appMotion } from "./clock";
import { Ease } from "./ease";
import { type Motion, Tween } from "./tween";

/** seconds the scale takes to settle */
export const SQUISH_S = 0.25;
const PRESS_UP = 1.15;
const PRESS_DOWN = 0.85;
const SELECTED = 1.075;

type SquishComponent = UiOf<"Squish">;

interface State {
  /** the node pressed (the squish's own) */
  node: UiNode;
  /** the node it scales */
  target: UiNode;
  rest: [number, number];
  press: [number, number];
  selected: [number, number];
  pressed: boolean;
  over: boolean;
  isSelected: boolean;
  /** settling now (null: settled, or stopped where it was) */
  settle: SquishTween | null;
}

/** A squish settling: its target's scale from one scale to another, the elastic ease with amplitude 1. */
class SquishTween extends Tween {
  constructor(
    private readonly s: State,
    private readonly from: readonly [number, number],
    private readonly to: readonly [number, number],
  ) {
    super();
    this.duration = SQUISH_S;
    // amplitude 1: a quarter-period shift (the engine's out-elastic with an overshoot below 1)
    this.setEase(Ease.OutElastic, 0, 0).setTarget(s.target);
  }
  protected apply(): void {
    const e = this.easeAt(this.position);
    this.s.target.scale.x = this.from[0] + (this.to[0] - this.from[0]) * e;
    this.s.target.scale.y = this.from[1] + (this.to[1] - this.from[1]) * e;
  }
}

const states = new WeakMap<SquishComponent, State>();
/** squishes settling, on any clock */
const settling = new Set<State>();

/** the node a squish scales: its override target (found by its node reference) or its own */
function targetOf(node: UiNode, c: SquishComponent, root: UiNode): UiNode {
  const id = c.overrideTarget ? c.nodeRefs?._overrideTransformValue : undefined;
  if (!id) return node;
  const walk = (n: UiNode): UiNode | undefined => (n.refIds?.includes(id) ? n : n.children.reduce<UiNode | undefined>((f, ch) => f ?? walk(ch), undefined));
  return walk(root) ?? node;
}

function stateOf(node: UiNode, c: SquishComponent, root: UiNode): State {
  let s = states.get(c);
  if (!s) {
    const target = targetOf(node, c, root);
    const rest: [number, number] = [target.scale.x, target.scale.y];
    const k = c.scaleDown ? PRESS_DOWN : PRESS_UP;
    s = {
      node,
      target,
      rest,
      press: c.pressScale ? [c.pressScale[0], c.pressScale[1]] : [rest[0] * k, rest[1] * k],
      selected: c.selectedScale ? [c.selectedScale[0], c.selectedScale[1]] : [rest[0] * SELECTED, rest[1] * SELECTED],
      pressed: false,
      over: false,
      isSelected: false,
      settle: null,
    };
    states.set(c, s);
  }
  return s;
}

function stop(s: State): void {
  s.settle?.kill();
  s.settle = null;
  settling.delete(s);
}

/** Starts the squish settling from its state now (the original's timer back to 0). */
function restart(s: State, clock: Motion): void {
  stop(s);
  const base = s.isSelected ? s.selected : s.rest;
  const pressing = s.pressed && s.over;
  const t = new SquishTween(s, pressing ? base : s.press, pressing ? s.press : base);
  t.onCompleted(() => {
    if (s.settle === t) stop(s);
  });
  // a squish settles on real time (it moves while the game's time is stopped)
  s.settle = clock.add(t, "unscaled");
  settling.add(s);
  t.goto(0, true); // at its start before the frame draws
}

/**
 * Selects or deselects the squish on `node` (its tab, its list item) as a screen shows its selected tab: eased, it
 * settles from the press scale to its new resting scale; `immediate`, it stops where it is and keeps the selection
 * for its next settle. `root`: the view's root, where an override target is found.
 */
export function selectSquish(node: UiNode, selected: boolean, immediate: boolean, root: UiNode = node, clock: Motion = appMotion): void {
  const c = node.components.find((x): x is SquishComponent => x.kind === "Squish");
  if (!c) return;
  const s = stateOf(node, c, root);
  s.isSelected = selected;
  if (immediate) stop(s);
  else restart(s, clock);
}

/**
 * A tab group's tab shown selected or not: the newly selected tab keeps its scale (selected at once), the tab that
 * was selected settles back to its own scale; a tab already in that state is left alone.
 */
export function selectTabSquish(node: UiNode, selected: boolean, root: UiNode = node): void {
  const c = node.components.find((x): x is SquishComponent => x.kind === "Squish");
  if (!c) return;
  if (selected) selectSquish(node, true, true, root);
  else if (states.get(c)?.isSelected) selectSquish(node, false, false, root);
}

/** The squishes one canvas presses: what is pressed now; the settling runs on the motion clock. */
export class Squishes {
  private active: State | null = null;

  constructor(private readonly clock: Motion = appMotion) {}

  /** the squish a press on `path` (ui/hit.ts raycast: the graphic hit, then its ancestors) presses: the enabled squish
   *  of the node the press is given to (a control between the graphic and a squish above it takes the press itself) */
  static find(path: readonly UiNode[]): { node: UiNode; squish: SquishComponent } | null {
    const node = pressReceiver(path);
    const squish = node?.components.find((c): c is SquishComponent => c.kind === "Squish" && c.enabled);
    return node && squish ? { node, squish } : null;
  }

  /** a press began on `node`'s squish (`root`: the view's root, where its override target is found) */
  down(node: UiNode, c: SquishComponent, root: UiNode): void {
    const s = stateOf(node, c, root);
    s.pressed = s.over = true;
    this.active = s;
    restart(s, this.clock);
  }

  /** the press ended (released over the node or not) */
  up(): void {
    const s = this.active;
    if (!s) return;
    const over = s.over;
    s.pressed = s.over = false;
    this.active = null;
    if (over) restart(s, this.clock);
  }

  /** the pointer left the pressed node: it lets go */
  exit(): void {
    const s = this.active;
    if (!s || !s.pressed) return;
    s.pressed = s.over = false;
    this.active = null;
    restart(s, this.clock);
  }

  /** the node pressed now, if any */
  get pressedNode(): UiNode | null {
    return this.active?.node ?? null;
  }

  /** Whether any squish is settling (a frame is wanted); the motion clock moves them. */
  update(): boolean {
    return settling.size > 0;
  }
}
