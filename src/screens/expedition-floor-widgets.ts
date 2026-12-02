// The floor widgets of the 3D expedition floor select (the scene's FloorSelectWidget prefab, one per floor): the
// floor's label, its lock while it is not open, the club's progress through it once there is some, and the time until
// it unlocks while that is ahead. Each is pinned over its entrance's widget anchor: the widget's rect shrinks to the
// anchor's place on the screen (its viewport point), in a container stretched over the floor select view's overlay
// and drawn first, under the view's own controls.
import type { Loc } from "../content/loc";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, UiNode, type UiTree } from "../ui/tree";
import type { FloorWidgetState } from "./expedition-floor-select";

export const WIDGETS_CONTAINER = "Floor Widgets";

/** below the widget's root */
export const WIDGET = {
  lock: "Lock",
  button: "Button",
  title: "Title",
  progress: "Progress",
  unlocksIn: "End Time",
  unlocksInLabel: "End Time/Exp End In Label",
  unlocksInTime: "End Time/End Time",
} as const;

/** Adds the widgets' container (empty) as the first child of `overlay`; returns it. */
export function addWidgetContainer(overlay: UiNode): UiNode {
  const c = new UiNode({
    name: WIDGETS_CONTAINER,
    active: true,
    rect: { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 } },
    components: [],
    children: [],
  });
  overlay.children = [c, ...overlay.children.filter((n) => n.name !== WIDGETS_CONTAINER)];
  return c;
}

/** One widget per floor, bound to its state (`now` in epoch seconds), into `container`. */
export function bindFloorWidgets(container: UiNode, widget: UiTree, states: readonly FloorWidgetState[], numFloors: number, loc: Pick<Loc, "t">, now: number): void {
  container.children = states.map((s) => {
    const w = widget.root.clone();
    w.name = `Floor ${s.floor + 1}`;
    bindFloorWidget(w, s, numFloors, loc, now);
    return w;
  });
}

export function bindFloorWidget(w: UiNode, s: FloorWidgetState, numFloors: number, loc: Pick<Loc, "t">, now: number): void {
  setText(w.find(WIDGET.title), loc.t("CLUB_EXPEDITION_FLOOR_LABEL", s.floor + 1, numFloors));
  setActive(w.find(WIDGET.lock), !s.unlocked);
  const progress = w.find(WIDGET.progress);
  setActive(progress, s.progress > 0);
  if (s.progress > 0) setText(progress, loc.t("CLUB_EXPEDITION_FLOOR_PROGRESS", s.progress * 100));
  const timer = w.find(WIDGET.unlocksIn);
  setActive(timer, s.unlocksAt !== null);
  if (s.unlocksAt !== null) {
    // counting down hides the progress
    setActive(progress, false);
    setText(w.find(WIDGET.unlocksInLabel), loc.t("CAMPAIGN_UNLOCKS_IN"));
    setText(w.find(WIDGET.unlocksInTime), s.unlocksAt > now ? formatTimeLeft(s.unlocksAt - now, loc as Loc) : "");
  }
}

/** Shows or hides a floor's lock (an unlock under way hides it, its end shows the floor open). */
export function setWidgetLock(container: UiNode, floor: number, locked: boolean): void {
  const w = container.children[floor];
  if (w) setActive(w.find(WIDGET.lock), locked);
}

/** Pins each widget to its viewport point (x right, y up, 0..1 over the container); null hides it. */
export function placeFloorWidgets(container: UiNode, at: readonly ({ x: number; y: number } | null)[]): void {
  container.children.forEach((w, i) => {
    const p = at[i];
    w.active = !!p;
    if (p && w.rect) w.rect = { ...w.rect, anchorMin: { ...p }, anchorMax: { ...p }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 } };
  });
}

/**
 * The difficulty select scene's widget (the floor widget without a floor): SELECT DIFFICULTY, no lock, the club's
 * progress through the expedition once there is some, no countdown. Its button does nothing (the view's SELECT
 * DIFFICULTY picks the difficulty).
 */
export function difficultyWidget(widget: UiTree, progress: number, loc: Pick<Loc, "t">): UiNode {
  const w = widget.root.clone();
  w.name = "Difficulty Select Widget";
  setText(w.find(WIDGET.title), loc.t("CLUB_EXPEDITION_SELECT_DIFFICULTY"));
  setActive(w.find(WIDGET.lock), false);
  const p = w.find(WIDGET.progress);
  setActive(p, progress > 0);
  if (progress > 0) setText(p, loc.t("CLUB_EXPEDITION_FLOOR_PROGRESS", progress * 100));
  setActive(w.find(WIDGET.unlocksIn), false);
  return w;
}
