// The look of an event timer plate (the EventUiTimer widget: a plate with a clock, a prefix and the time left). The
// widget lists looks for the time before an event opens ("OPENS IN") and while it runs ("ENDS IN"), each for up to so
// many minutes left: it takes the list's first look, then any look whose limit holds the minutes left and is tighter
// than the one taken. The look colours the plate and both labels and shows its own clock (the others hide).
import { refNode, setActive, type Rgba, type UiComponent, type UiNode } from "../ui/tree";

/** before the event opens (counting to its start) or while it runs (counting to its end) */
export type TimerPhase = "preview" | "active";

export interface TimerLook {
  background: Rgba;
  text: Rgba;
  /** the look's clock field (resolve with refNode) */
  clock: string;
}

const widgetOf = (timer: UiNode): UiComponent | undefined => timer.components.find((c) => c.type === "EventUiTimer");

/** The look the widget takes for the minutes left in a phase (null: the widget lists none). */
export function timerLook(timer: UiNode, phase: TimerPhase, minutesLeft: number): TimerLook | null {
  const w = widgetOf(timer);
  if (!w) return null;
  const list = `_${phase}States.`;
  let chosen: { i: number; max: number } | null = null;
  for (let i = 0; ; i++) {
    const max = w.numberRefs?.[`${list}${i}.MaxTimeRemainingMinutes`];
    if (max === undefined) break;
    if (!chosen || (minutesLeft <= max && max < chosen.max)) chosen = { i, max };
  }
  if (!chosen) return null;
  const at = `${list}${chosen.i}`;
  return {
    background: w.colorRefs?.[`${at}.BackgroundColor`] ?? [1, 1, 1, 1],
    text: w.colorRefs?.[`${at}.TextColor`] ?? [1, 1, 1, 1],
    clock: `${at}.ClockIcon`,
  };
}

/** Gives a timer plate the look for the minutes left in a phase: plate and label colours, its clock alone shown. */
export function bindTimerLook(timer: UiNode, phase: TimerPhase, minutesLeft: number): void {
  const w = widgetOf(timer);
  const look = timerLook(timer, phase, minutesLeft);
  if (!w || !look) return;
  const ref = (field: string) => refNode(timer, timer, field);
  for (const field of Object.keys(w.nodeRefs ?? {})) {
    const clock = field.endsWith(".ClockIcon") ? ref(field) : undefined;
    if (clock) setActive(clock, false);
  }
  const clock = ref(look.clock);
  if (clock) setActive(clock, true);
  const plate = ref("_background");
  const bg = plate?.component("Image") ?? plate?.component("RawImage");
  if (bg) bg.color = [...look.background];
  for (const label of ["_timerPrefixLabel", "_timeLabel"]) {
    const text = ref(label)?.component("Text");
    if (text) text.color = [...look.text];
  }
}
