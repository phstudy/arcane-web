// A canvas a 3D camera films in perspective (a view's world canvas): where the camera sees it (three/unit-details-stage.ts
// filmCanvas), its place in the view (screens/unit-gear.ts worldCanvasPlace), and its parts standing nearer or farther
// than its plane (ui/layout.ts CanvasDepth).
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { filmCanvas, screenCanvasDepth } from "../../src/three/unit-details-stage";
import { worldCanvasPlace } from "../../src/screens/unit-gear";
import { layoutTree } from "../../src/ui/layout";
import { UiNode } from "../../src/ui/tree";
import { build } from "../support/ui-tree";

/** a camera at the origin looking along Unity's +z (three's camera looks along its −z: half a turn) */
function camera(fov = 90, aspect = 2): THREE.PerspectiveCamera {
  const c = new THREE.PerspectiveCamera(fov, aspect, 0.1, 5000);
  c.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  c.updateMatrixWorld();
  return c;
}

describe("a filmed canvas", () => {
  test("the camera sees a canvas facing it at its depth: units shrink with distance, its pivot where it projects", () => {
    const size = { width: 800, height: 400 };
    // 90° vertical field of view: at depth 100 the picture's half height spans 100 world units (200 pixels)
    const f = filmCanvas(camera(), size, { position: [0, 0, 100], scale: 1 });
    expect(f.toScreen[0]).toBeCloseTo(2);
    expect(f.toScreen[3]).toBeCloseTo(-2);
    expect(f.toScreen[4]).toBeCloseTo(400);
    expect(f.toScreen[5]).toBeCloseTo(200);
    expect(f.depth).toMatchObject({ depth: expect.closeTo(100, 6) as number, unit: 1 });
    expect(f.depth.centre.x).toBeCloseTo(400);
    expect(f.depth.centre.y).toBeCloseTo(200);
    // twice as far and half a unit per canvas unit: a quarter of the size; 50 units right (Unity's +x) is 50 px right
    const g = filmCanvas(camera(), size, { position: [50, 0, 200], scale: 0.5 });
    expect(g.toScreen[0]).toBeCloseTo(0.5);
    expect(g.toScreen[4]).toBeCloseTo(450);
  });

  test("a part standing off the canvas's plane scales about the centre of view by the plane's depth over its own", () => {
    const root = build("Canvas", { Near: [], Far: [] });
    root.rect!.sizeDelta = { x: 100, y: 100 };
    for (const [name, z] of [["Near", -50], ["Far", 100]] as const) {
      const n = root.find(name);
      n.rect!.anchorMin = n.rect!.anchorMax = { x: 0.5, y: 0.5 };
      n.rect!.sizeDelta = { x: 10, y: 10 };
      n.rect!.anchoredPosition = { x: 20, y: 0 };
      n.localZ = z;
    }
    // 1 px per canvas unit about (400, 200), the plane 100 world units away, a canvas unit 1 world unit
    const laid = layoutTree({ root, toScreen: [1, 0, 0, -1, 400, 200], depth: { centre: { x: 400, y: 200 }, depth: 100, unit: 1 } }, { w: 800, h: 400 });
    const near = laid.find((l) => l.node.name === "Near")!.rect;
    const far = laid.find((l) => l.node.name === "Far")!.rect;
    // nearer at half the depth: twice the size, twice as far from the centre (drawn flat: 10 px at x 415)
    expect(near.w).toBeCloseTo(20);
    expect(near.x).toBeCloseTo(430);
    // farther at twice the depth: half the size, half as far
    expect(far.w).toBeCloseTo(5);
    expect(far.x).toBeCloseTo(407.5);
    // without its depth the canvas is drawn flat
    const flat = layoutTree({ root, toScreen: [1, 0, 0, -1, 400, 200] }, { w: 800, h: 400 });
    expect(flat.find((l) => l.node.name === "Near")!.rect.w).toBeCloseTo(10);
  });

  test("a screen space camera canvas: its camera's axis through the picture (moved by the lens shift), a pixel's world size at its plane", () => {
    const size = { width: 800, height: 400 };
    // 90° vertical field of view: at depth 100 the picture's 400 px span 200 world units
    const plain = screenCanvasDepth(camera(), size, 100);
    expect(plain.depth).toBe(100);
    expect(plain.unit).toBeCloseTo(0.5);
    expect(plain.centre.x).toBeCloseTo(400);
    expect(plain.centre.y).toBeCloseTo(200);
    // a lens shifted right by a tenth of the picture's width (a projection's x offset of 0.2 in clip space)
    const shifted = camera();
    shifted.projectionMatrix.elements[8] = -0.2;
    expect(screenCanvasDepth(shifted, size, 100).centre.x).toBeCloseTo(480);
  });

  test("a screen space camera canvas covers the screen, its parts off its plane nearer or farther about the camera's axis", () => {
    const root = build("Canvas", { Near: [], Far: [] });
    root.components.push({ type: "Canvas", enabled: true, kind: "Canvas", sortingOrder: 0, overrideSorting: false, planeDistance: 100 });
    for (const [name, z] of [["Near", -100], ["Far", 200]] as const) {
      const n = root.find(name);
      n.rect!.anchorMin = n.rect!.anchorMax = { x: 0.5, y: 0.5 };
      n.rect!.sizeDelta = { x: 10, y: 10 };
      n.rect!.anchoredPosition = { x: 20, y: 0 };
      n.localZ = z;
    }
    // no scaler: one canvas unit per pixel; a pixel half a world unit at the plane; the camera's axis at (400, 200)
    const depth = { centre: { x: 400, y: 200 }, depth: 100, unit: 0.5 };
    const laid = layoutTree({ root, depth }, { w: 800, h: 400 });
    const near = laid.find((l) => l.node.name === "Near")!.rect;
    const far = laid.find((l) => l.node.name === "Far")!.rect;
    // 100 canvas units nearer = 50 world units: half the depth, twice the size and twice as far from the centre
    expect(near.w).toBeCloseTo(20);
    expect(near.x).toBeCloseTo(430);
    // 200 canvas units farther = 100 world units: twice the depth
    expect(far.w).toBeCloseTo(5);
    expect(far.x).toBeCloseTo(407.5);
    // the canvas itself covers the screen, on its plane
    expect(laid.find((l) => l.node === root)!.rect).toMatchObject({ x: 0, y: 0, w: 800, h: 400 });
    // without its depth it is drawn flat
    expect(layoutTree({ root }, { w: 800, h: 400 }).find((l) => l.node.name === "Near")!.rect.w).toBeCloseTo(10);
  });

  test("a world space canvas under a plain transform stands at its anchored position and local z, scaled by its parents", () => {
    const canvas = new UiNode({
      name: "World Canvas",
      active: true,
      rect: { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 53, y: -19 }, sizeDelta: { x: 100, y: 50 } },
      components: [],
      children: [],
      localZ: 900,
      scale: { x: 0.5, y: 0.5 },
    });
    const world = new UiNode({ name: "World", active: true, rect: null, components: [], children: [canvas], localPosition: { x: 1, y: 2 }, localZ: 3, scale: { x: 2, y: 2 } });
    const root = new UiNode({ name: "View", active: true, rect: null, components: [], children: [world], localPosition: { x: 99, y: 99 } });
    // the view's root is the stage's origin: its own place is not counted
    expect(worldCanvasPlace(root, "World/World Canvas")).toEqual({ position: [1 + 2 * 53, 2 - 2 * 19, 3 + 2 * 900], scale: 1 });
  });
});
