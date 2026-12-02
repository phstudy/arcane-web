import { describe, expect, test } from "vitest";
import { cameraCanvasesOf, filmedWorld } from "../../src/screens/view-stage-mount";
import type { UiComponent } from "../../src/ui/tree";
import { build, view } from "../support/ui-tree";

// The screen space camera canvases of a view's tree, as a stage pins them to their camera's view plane: every canvas
// whose camera is a node of the tree, found in the tree (no screen names them), and the one a result-like view films.

const canvas = (camera: string | null, planeDistance = 100): UiComponent =>
  ({ type: "Canvas", enabled: true, kind: "Canvas", sortingOrder: 0, overrideSorting: false, planeDistance, ...(camera ? { nodeRefs: { m_Camera: camera } } : {}) }) as UiComponent;
const overlay: UiComponent = { type: "Canvas", enabled: true, kind: "Canvas", sortingOrder: 0, overrideSorting: false };
const scaler: UiComponent = { type: "CanvasScaler", enabled: true, kind: "Scaler", mode: 1, ref: { x: 1920, y: 1080 }, match: 1, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 };

/** a view with three world roots (one shown), an overlay canvas and a camera canvas naming no camera */
function tree() {
  const root = build("ResultsView", {
    "Overlay Canvas": [overlay],
    "-Victory": [],
    "Victory/World Camera": [],
    "Victory/World Canvas": [canvas("#v"), scaler],
    "Draw/World Camera": [],
    "Draw/World Canvas": [canvas("#d", 90)],
    "Backdrop Canvas": [canvas(null)],
  });
  root.find("Victory/World Camera").refIds = ["#v"];
  root.find("Draw/World Camera").refIds = ["#d"];
  return view("ui_view_results", root);
}

describe("camera canvases", () => {
  test("every camera canvas naming a camera of the tree, with its camera, plane distance and scaler", () => {
    const found = cameraCanvasesOf(tree());
    expect(found.map(({ path, camera, planeDistance }) => ({ path, camera, planeDistance }))).toEqual([
      { path: "Victory/World Canvas", camera: "Victory/World Camera", planeDistance: 100 },
      { path: "Draw/World Canvas", camera: "Draw/World Camera", planeDistance: 90 },
    ]);
    expect(found[0]!.scaler).toBeDefined();
  });

  test("the world a view films: its shown camera canvas and that canvas's camera", () => {
    const t = tree();
    expect(filmedWorld(t)).toEqual({ camera: "Draw/World Camera", canvas: "Draw/World Canvas" });
    t.root.find("Draw").active = false;
    t.root.find("Victory").active = true;
    expect(filmedWorld(t)).toEqual({ camera: "Victory/World Camera", canvas: "Victory/World Canvas" });
    t.root.find("Victory").active = false;
    expect(filmedWorld(t)).toBeNull();
  });
});
