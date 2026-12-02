import { describe, expect, test } from "vitest";
import { PopupLayer } from "../../src/screens/popup-layer";
import type { Scene } from "../../src/screens/view-canvas";
import type { UiTree } from "../../src/ui/tree";
import { build, image, other, view } from "../support/ui-tree";

describe("a popup over a screen", () => {
  test("goes on top with its images; a popup listing no close handler closes on the next tap, which it takes", () => {
    const base = view("base", build("Base", {}));
    const scene: Scene = { trees: [base], images: new Map() };
    let drawn = 0;
    const layer = new PopupLayer({ scene, invalidate: () => drawn++ });
    expect(layer.tap([])).toBe(false);
    const popup: UiTree = view("popup", build("Popup", {}));
    const bitmap = { close() {} } as ImageBitmap;
    layer.open(popup, new Map([["k", { bitmap, w: 1, h: 1 } as never]]));
    expect(scene.trees).toEqual([base, popup]);
    expect(scene.images.has("k")).toBe(true);
    expect(layer.tree).toBe(popup);
    expect(layer.tap([])).toBe(true);
    expect(scene.trees).toEqual([base]);
    expect(layer.tree).toBeNull();
    expect(drawn).toBe(2);
  });

  test("a popup whose view lists close handlers closes only on them; other taps are taken", () => {
    const base = view("base", build("Base", {}));
    const scene: Scene = { trees: [base], images: new Map() };
    const layer = new PopupLayer({ scene, invalidate: () => {} });
    const root = build("Popup", { Scrim: [image()], Window: [image()] });
    root.components.push(other("PopupView", { nodeRefs: { "_serializedFields.CloseHandlers.0": "7" } } as never));
    root.find("Scrim").refIds = ["7"];
    const popup: UiTree = view("popup", root);
    layer.open(popup, new Map());
    expect(layer.tap([root.find("Window"), root])).toBe(true);
    expect(layer.tree).toBe(popup);
    expect(layer.tap([root.find("Scrim"), root])).toBe(true);
    expect(layer.tree).toBeNull();
  });
});
