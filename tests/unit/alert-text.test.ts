import { describe, expect, test } from "vitest";
import { ALERT_TEXT, ALERT_TEXT_VIEW, AlertText, AlertTextLayer } from "../../src/screens/alert-text";
import { Motion } from "../../src/motion/tween";
import { build, label, view } from "../support/ui-tree";

/** the view's behaviour with its timing fields (the prefab's: 1.5 s, 0.6 s, 30 units a second) */
const behaviour = () => ({ type: "AlertTextViewMonoBehaviour", enabled: true, kind: "Other", numberRefs: { "_serializedFields.FadeOutDelay": 1.5, "_serializedFields.FadeOutDuration": 0.6, "_serializedFields.MoveSpeed": 30 } }) as never;
const alertView = () => {
  const root = build("AlertTextView", { "Overlay Canvas/Text Root": [{ type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never], "Overlay Canvas/Text Root/BG": [], "Overlay Canvas/Text Root/BG (1)": [], "Overlay Canvas/Text Root/Default Style Label": [label()], "Overlay Canvas/Text Root/Battle Style Label": [label()] });
  root.components.push(behaviour());
  return view(ALERT_TEXT_VIEW, root);
};

describe("alert text", () => {
  test("its view's timing: fully visible for the fade delay, fading over the fade duration, rising to (delay + duration) × speed (out cubic)", () => {
    const tree = alertView();
    const m = new Motion();
    const a = new AlertText(tree, m);
    a.show("Blocked");
    const root = tree.root.find(ALERT_TEXT.root);
    m.update(1);
    expect(root.component("CanvasGroup")!.alpha).toBe(1);
    expect(root.rect!.anchoredPosition.y).toBeCloseTo(63 * (1 - (1 - 1 / 2.1) ** 3), 6);
    m.update(0.8);
    expect(root.component("CanvasGroup")!.alpha).toBeCloseTo(0.25, 6); // out quad half way through the fade
    m.update(1);
    expect(root.rect!.anchoredPosition.y).toBe(63);
    expect(a.shown).toBe(false);
  });
});

describe("alert text layer", () => {
  test("drawn on top while an alert shows, gone after its fade (a fake clock and frames)", async () => {
    const tree = alertView();
    const other = view("x", build("X", {}));
    const scene = { trees: [other], images: new Map() };
    let t = 0;
    let last = 0;
    const frames: (() => void)[] = [];
    const m = new Motion();
    const clock = { frame: (fn: () => void) => void frames.push(fn), motion: m, tick: () => (m.update((t - last) / 1000), (last = t)) };
    const layer = new AlertTextLayer({ prefab: async () => tree, image: async () => ({}) as never }, { scene, invalidate() {} }, clock, async () => new Map());
    await layer.show("Friend request sent");
    expect([scene.trees.at(-1), layer.text]).toEqual([tree, "Friend request sent"]);
    t += 1800;
    frames.shift()!();
    expect(tree.root.find(ALERT_TEXT.root).component("CanvasGroup")?.alpha).toBeCloseTo(0.25, 6); // out quad half way through the fade
    t += 400;
    frames.shift()!();
    expect([scene.trees, layer.text, frames.length]).toEqual([[other], null, 0]);
  });
  test("an alert asked for before the view's scene is ready is dropped, the next one still shows", async () => {
    const tree = alertView();
    const host: { scene: { trees: unknown[]; images: Map<string, never> } | undefined; invalidate(): void } = { scene: undefined, invalidate() {} };
    const layer = new AlertTextLayer({ prefab: async () => tree, image: async () => ({}) as never }, host as never, { frame() {}, motion: new Motion(), tick() {} }, async () => new Map() as never);
    await layer.show("too early");
    expect(layer.text).toBeNull();
    host.scene = { trees: [], images: new Map<string, never>() };
    await layer.show("now");
    expect(layer.text).toBe("now");
  });
  test("an alert plays the view's sound for its kind: the default one unless asked otherwise, none for none", async () => {
    const tree = alertView();
    const played: string[] = [];
    const scene = { trees: [], images: new Map<string, never>() };
    const layer = new AlertTextLayer({ prefab: async () => tree, image: async () => ({}) as never }, { scene, invalidate() {} } as never, { frame() {}, motion: new Motion(), tick() {} }, async () => new Map() as never, (f) => played.push(f));
    await layer.show("sent");
    await layer.show("not enough gold", "negative");
    await layer.show("quiet", "none");
    await layer.show("final", "finalEncounter");
    expect(played).toEqual(["DefaultAudio", "NegativeAudio", "BattleFinalEncounterAudio"]);
  });
});
