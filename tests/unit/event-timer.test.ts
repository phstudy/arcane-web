import { describe, expect, it } from "vitest";
import { bindTimerLook, timerLook } from "../../src/screens/event-timer";
import { UiNode, type Rgba, type UiComponent } from "../../src/ui/tree";

const GREEN: Rgba = [0, 1, 0, 1];
const YELLOW: Rgba = [1, 1, 0, 1];
const ORANGE: Rgba = [1, 0.5, 0, 1];
const RED: Rgba = [1, 0, 0, 1];
const WHITE: Rgba = [1, 1, 1, 1];
const label = (): UiComponent => ({ type: "Label", enabled: true, kind: "Text", text: "", font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [0, 0, 0, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] });
const raw = (): UiComponent => ({ type: "RawImage", enabled: true, kind: "RawImage", texture: null, color: [0.4, 0.4, 0.6, 1], uvRect: { x: 0, y: 0, w: 1, h: 1 } });
const leaf = (name: string, id: string, c: UiComponent[] = []) => new UiNode({ name, active: true, rect: null, components: c, children: [], refIds: [id] });

/** a timer plate as the event cards carry it: preview looks 1440 min green, 60 min yellow; active 999999 orange, 720 red */
function plate(): UiNode {
  const widget: UiComponent = {
    type: "EventUiTimer",
    enabled: true,
    kind: "Other",
    colorRefs: {
      "_previewStates.0.BackgroundColor": GREEN,
      "_previewStates.0.TextColor": WHITE,
      "_previewStates.1.BackgroundColor": YELLOW,
      "_previewStates.1.TextColor": WHITE,
      "_activeStates.0.BackgroundColor": ORANGE,
      "_activeStates.0.TextColor": WHITE,
      "_activeStates.1.BackgroundColor": RED,
      "_activeStates.1.TextColor": WHITE,
    },
    numberRefs: { "_previewStates.0.MaxTimeRemainingMinutes": 1440, "_previewStates.1.MaxTimeRemainingMinutes": 60, "_activeStates.0.MaxTimeRemainingMinutes": 999999, "_activeStates.1.MaxTimeRemainingMinutes": 720 },
    nodeRefs: { _background: "bg", _timerPrefixLabel: "prefix", _timeLabel: "time", "_previewStates.0.ClockIcon": "calm", "_previewStates.1.ClockIcon": "calm", "_activeStates.0.ClockIcon": "moderate", "_activeStates.1.ClockIcon": "heavy" },
  } as UiComponent;
  return new UiNode({
    name: "Event Ui Timer",
    active: true,
    rect: null,
    components: [widget],
    children: [leaf("BG", "bg", [raw()]), new UiNode({ name: "Clocks", active: true, rect: null, components: [], children: [leaf("calm", "calm"), leaf("moderate", "moderate"), leaf("heavy", "heavy")] }), leaf("prefix", "prefix", [label()]), leaf("time", "time", [label()])],
  });
}

describe("event timer plate", () => {
  it("takes the first look, then a tighter one that holds the minutes left", () => {
    const p = plate();
    expect(timerLook(p, "preview", 5000)?.background).toEqual(GREEN);
    expect(timerLook(p, "preview", 600)?.background).toEqual(GREEN);
    expect(timerLook(p, "preview", 30)?.background).toEqual(YELLOW);
    expect(timerLook(p, "active", 6 * 24 * 60)?.background).toEqual(ORANGE);
    expect(timerLook(p, "active", 7 * 60)?.background).toEqual(RED);
  });
  it("colours the plate and the labels and shows the look's clock alone", () => {
    const p = plate();
    bindTimerLook(p, "active", 100);
    expect(p.find("BG").component("RawImage")?.color).toEqual(RED);
    expect(p.find("prefix").component("Text")?.color).toEqual(WHITE);
    expect(p.find("time").component("Text")?.color).toEqual(WHITE);
    expect(p.find("Clocks").children.map((c) => c.active)).toEqual([false, false, true]);
  });
  it("leaves a node without the widget alone", () => {
    expect(timerLook(new UiNode({ name: "x", active: true, rect: null, components: [], children: [] }), "active", 1)).toBeNull();
  });
});
