import { describe, expect, test } from "vitest";
import { bubblePlacement, drawnTarget, pointAtNode, pointerAngle, stepTarget } from "../../src/screens/guide-runner";
import { answerPointAt } from "../../src/screens/guide-targets";
import { build, view } from "../support/ui-tree";

const SIZE = { w: 1000, h: 500 };

describe("the guide's pointer", () => {
  test("turns towards its place from the canvas centre", () => {
    expect(pointerAngle({ x: 100, y: 0 })).toBe(0);
    expect(pointerAngle({ x: 0, y: 100 })).toBe(90);
    expect(pointerAngle({ x: -100, y: 0 })).toBe(180);
  });

  test("near the middle its text hangs from the centre by its top-left corner", () => {
    expect(bubblePlacement({ x: 50, y: -20 }, SIZE, 100)).toEqual({ anchor: { x: 0.5, y: 0.5 }, pivot: { x: 0, y: 1 }, position: { x: 0, y: 0 } });
  });

  test("near an edge its text is anchored at the pointer, pivoted towards that edge, pushed back towards the centre", () => {
    const b = bubblePlacement({ x: 400, y: 0 }, SIZE, 100);
    expect(b.anchor).toEqual({ x: 0.9, y: 0.5 });
    expect(b.pivot).toEqual({ x: 1, y: 0.5 });
    expect(b.position).toEqual({ x: -250, y: -0 });
    expect(bubblePlacement({ x: -400, y: -200 }, SIZE, 100).pivot).toEqual({ x: 0, y: 0 });
  });

  test("points at the node a view field of that name names", () => {
    const home = view("home", build("HomeView", { "Overlay Canvas/Store": [], "Overlay Canvas/Battle": [] }));
    home.root.find("Overlay Canvas/Store").fieldIds = ["StoreButton"];
    expect(pointAtNode(home, "StoreButton")?.name).toBe("Store");
    expect(pointAtNode(home, "*unit:39")).toBeUndefined();
    expect(pointAtNode(home, "")).toBeUndefined();
  });

  test("an id the view answers itself is asked of the screen that bound it, which then names its node by it", () => {
    const list = view("towers", build("TowerSelectView", { "Overlay Canvas/Card A": [], "Overlay Canvas/Card B": [] }));
    const asked: string[] = [];
    answerPointAt(list, "TowerSelectView", (t) => (asked.push(`${t.tower}:${t.map}`), t.tower === 7n && t.map === 1n ? list.root.find("Overlay Canvas/Card B") : undefined));
    expect(stepTarget(list, "*tower:7:1")?.name).toBe("Card B");
    expect(asked).toEqual(["7:1"]);
    expect(list.root.find("Overlay Canvas/Card B").fieldIds).toEqual(["*tower:7:1"]);
    // found by the layouts from then on, as a field's node is
    const node = list.root.find("Overlay Canvas/Card B");
    const laid = [{ node: list.root, rect: { x: 0, y: 0, w: 100, h: 100 } }, { node, alpha: 1, matrix: [1, 0, 0, 1, 10, 20], size: { w: 4, h: 6 } }] as unknown as Parameters<typeof drawnTarget>[0];
    expect(drawnTarget(laid, "*tower:7:1")?.at).toEqual({ x: 12, y: 23 });
    // an id it does not read, or a plain field id, never asks
    expect(stepTarget(list, "*tower:7:2")).toBeUndefined();
    expect(stepTarget(list, "*towers:7:1")).toBeUndefined();
    expect(stepTarget(list, "NoSuchField")).toBeUndefined();
    expect(stepTarget(list, "*tower:7:1")?.name).toBe("Card B"); // named now
    expect(asked).toEqual(["7:1", "7:2"]);
  });
});

// --- what a step on screen holds back ---------------------------------------------------------------------------

import { create } from "@bufbuild/protobuf";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { BUBBLE, GuideRunner } from "../../src/screens/guide-runner";
import { DIALOG } from "../../src/screens/guide-dialog";
import type { GuideMessage } from "../../src/screens/guide-data";
import type { GuidedCanvas } from "../../src/screens/guide-hooks";
import { layoutTree, type LaidOut } from "../../src/ui/layout";
import { UiNode, type UiComponent, type UiTree } from "../../src/ui/tree";

const SCREEN = { w: 1000, h: 500 };
const canvasComp = { kind: "Canvas", type: "Canvas", enabled: true, sortingOrder: 0, overrideSorting: false } as unknown as UiComponent;
/** a node of `size` with its centre at (x, y) from the screen's centre (y up) */
const at = (name: string, x: number, y: number, children: UiNode[] = [], size = 100) =>
  new UiNode({ name, active: true, rect: { anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x, y }, sizeDelta: { x: size, y: size } }, components: [], children });
const full = (name: string, children: UiNode[]) =>
  new UiNode({ name, active: true, rect: { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 } }, components: [], children });
const tree = (root: UiNode): UiTree => ({ bundle: root.name, path: "", root, prefabs: {} });
const withCanvas = (name: string, children: UiNode[]) => {
  const c = full("Overlay Canvas", children);
  c.components.push(canvasComp);
  return tree(new UiNode({ name, active: true, rect: null, components: [], children: [c] }));
};

const msg = (type: GuideMessage["type"], extra: Partial<GuideMessage> = {}): GuideMessage => ({ type, viewTriggers: ["HomeView"], viewHiddenTriggers: [], pointAtId: "", tapAnywhere: false, body: "", title: "", deepLink: "NONE", deepLinkSub: "", ...extra });

/** a message as gamedata holds it */
const row = (m: GuideMessage) => ({ type: m.type, viewTriggers: m.viewTriggers, viewHiddenTriggers: m.viewHiddenTriggers, pointAtId: m.pointAtId, pointAtTapAnywhere: m.tapAnywhere, bodyText: m.body, titleText: m.title, deepLinkLocation: m.deepLink });

/** home with STORE at the left and COLLECTION at the right; the guide's views as the real ones are laid out */
function stand(message: GuideMessage, second = msg("SIMPLE_MESSAGE")) {
  const store = at("Store", -300, 0);
  store.fieldIds = ["StoreButton"];
  const collection = at("Collection", 300, 0);
  const home = withCanvas("HomeView", [store, collection]);
  const scene = { trees: [home], images: new Map() };
  const canvas: GuidedCanvas & { relayout(): void } = {
    scene: scene as never,
    laid: [] as LaidOut[][],
    invalidate() {},
    relayout() {
      (this as unknown as { laid: LaidOut[][] }).laid = scene.trees.map((t) => layoutTree(t, SCREEN));
    },
  };
  const views = {
    pointer: () => withCanvas("TutorialPointAtView", [full("Click Catcher", []), at("Info Bubble", 0, 0, [at("Message", 0, 0)]), at("Pointer", 0, 0, [at("Tween Root", 0, 0, [at("Arrow", 0, 0), at("Tap Hand", 0, 0)])])]),
    bubble: () => withCanvas("TutorialMessageBubbleView", [at("Info Bubble", 0, 100, [at("Message", 0, 0), at("Button Holder", 0, -50, [at("ActionButton", 0, 0, [at("Text", 0, 0)], 40)])], 300)]),
    dialog: () => withCanvas("TutorialDialogView", [full("Scrim", []), at("Background", 0, 0, [at("Title", 0, 50), at("Text", 0, 0), at("Button Layout", 0, -100, [at("Cancel", -100, 0, [at("Text", 0, 0)], 40), at("Button One", 100, 0, [at("Text", 0, 0)], 40)])], 400)]),
  };
  let release = () => {};
  const loaded = new Promise<void>((r) => (release = r));
  const player = create(PlayerSchema, { unlockedContextualMessageGroupIds: [7n] });
  const dismissed: bigint[] = [];
  const session = {
    gamedata: async () => ({ table: () => [{ id: 7, priority: 1, displayConditionType: "NONE", messages: [message, second].map(row) }], byId: () => new Map() }),
    player: async () => player,
    onPlayerChange: () => () => {},
    loc: { t: (k: string) => k },
  };
  const nav = { session, log: (e: unknown) => { throw e; } } as never;
  const runner = new GuideRunner(nav, async (step) => {
    await loaded;
    const kind = step.message.type === "POINT_AT" ? "pointer" : step.message.type === "SIMPLE_MESSAGE" ? "bubble" : "dialog";
    return { tree: views[kind](), images: new Map() };
  });
  // steps advance without the server: the second message has its own kind
  const frame = async () => {
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
      canvas.relayout();
      runner.drawn(canvas);
    }
  };
  /** a tap at (x, y) from the screen's centre, y up: whether the guide took it */
  const tapAt = (x: number, y: number) => runner.tap(canvas, SCREEN.w / 2 + x, SCREEN.h / 2 - y);
  return { runner, canvas, home, store, collection, frame, tapAt, release, dismissed, step: () => runner.state?.step ?? null };
}

async function ready(s: ReturnType<typeof stand>) {
  await s.runner.start();
  await s.frame();
  s.release();
  await s.frame();
}

describe("the guide's step on screen and the screen's taps", () => {
  test("a pointer holds back every tap but its node's; that one goes through and the guide goes on", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton" }));
    await ready(s);
    expect(s.step()?.index).toBe(0);
    expect(s.tapAt(300, 0)).toBe(true); // COLLECTION: held back
    expect(s.step()?.index).toBe(0);
    expect(s.tapAt(-300, 0)).toBe(false); // STORE: does what it does
    expect(s.step()?.index).toBe(1);
  });

  test("nothing is held back while the step's view loads", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton" }));
    await s.runner.start();
    await s.frame();
    expect(s.step()?.index).toBe(0);
    expect(s.tapAt(300, 0)).toBe(false);
  });

  test("a pointer whose node the view does not name, or whose node is not drawn, holds nothing back", async () => {
    const unknown = stand(msg("POINT_AT", { pointAtId: "*buy_button" }));
    await ready(unknown);
    expect(unknown.tapAt(300, 0)).toBe(false);

    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton" }));
    await ready(s);
    s.store.active = false; // hidden by the screen's bindings
    await s.frame();
    expect(s.tapAt(300, 0)).toBe(false);
    expect(s.canvas.scene!.trees[1]!.root.active).toBe(false); // the pointer is hidden too
    s.store.active = true;
    await s.frame();
    expect(s.tapAt(300, 0)).toBe(true);
  });

  test("an id the screen answers for only once it laid out (after the step showed) is pointed at from then on", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "*unit:2" }));
    await ready(s);
    expect(s.tapAt(-300, 0)).toBe(false); // nothing to point at yet: nothing held back
    // the screen's list is up: it answers for its card (the collection button stands in for it)
    answerPointAt(s.home, "UnitInventoryView", (t) => (t.kind === "unit" && t.unitId === 2n ? s.collection : undefined));
    await s.frame();
    expect(s.tapAt(-300, 0)).toBe(true); // held back now
    expect(s.tapAt(300, 0)).toBe(false); // the card does what it does
    expect(s.step()?.index).toBe(1);
  });

  test("a node the screen replaced (a list rebuilt) is found again; an inactive template that names it first is passed over", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton" }));
    await ready(s);
    const content = s.home.root.children[0]!;
    const template = s.store.clone();
    template.active = false;
    const fresh = s.store.clone();
    content.children = [template, fresh, s.collection];
    await s.frame();
    expect(s.tapAt(300, 0)).toBe(true);
    expect(s.tapAt(-300, 0)).toBe(false);
    expect(s.step()?.index).toBe(1);
  });

  test("a tap-anywhere pointer goes on with any tap and takes it", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton", tapAnywhere: true }));
    await ready(s);
    expect(s.tapAt(300, 0)).toBe(true);
    expect(s.step()?.index).toBe(1);
  });

  test("a message bubble takes every tap; only OK goes on", async () => {
    const s = stand(msg("SIMPLE_MESSAGE"), msg("POINT_AT", { pointAtId: "StoreButton" }));
    await ready(s);
    const okAt = { x: 0, y: 50 }; // the bubble at (0, 100), its button 50 below
    expect(s.tapAt(-300, 0)).toBe(true);
    expect(s.step()?.index).toBe(0);
    expect(s.tapAt(okAt.x, okAt.y)).toBe(true);
    expect(s.step()?.index).toBe(1);
    void BUBBLE;
  });

  test("a dialog takes every tap: its button goes on, a two-button dialog's cancel ends the group", async () => {
    const s = stand(msg("DIALOG_TWO_BUTTON"));
    await ready(s);
    expect(s.tapAt(-300, 0)).toBe(true);
    expect(s.step()?.index).toBe(0);
    expect(s.tapAt(100, -100)).toBe(true); // Button One
    expect(s.step()?.index).toBe(1);
    void DIALOG;
  });
});

describe("the pointer's text bubble", () => {
  test("is moved back inside the screen by what sticks out (canvas units, y up)", async () => {
    const { clampShift } = await import("../../src/screens/guide-runner");
    const screen = { x: 0, y: 0, w: 1000, h: 500 };
    expect(clampShift({ x: 100, y: 100, w: 200, h: 100 }, screen, 2)).toEqual({ x: 0, y: -0 });
    expect(clampShift({ x: 100, y: -60, w: 200, h: 100 }, screen, 2)).toEqual({ x: 0, y: -30 }); // above the top: down 60 px
    expect(clampShift({ x: 900, y: 450, w: 200, h: 100 }, screen, 2)).toEqual({ x: -50, y: 25 }); // right and below
    expect(clampShift({ x: 100, y: -50, w: 200, h: 700 }, screen, 1)).toEqual({ x: 0, y: -50 }); // taller than the screen: its top inside
  });
});

describe("the guide across screens", () => {
  test("a step on the next screen's view shows once that screen draws (its views are told on its first draw)", async () => {
    const s = stand(msg("POINT_AT", { pointAtId: "StoreButton" }), { ...msg("SIMPLE_MESSAGE"), viewTriggers: ["StoreView"] });
    await ready(s);
    expect(s.tapAt(-300, 0)).toBe(false); // STORE: the guide goes on to the store's message
    s.runner.left(s.canvas);
    const store = withCanvas("StoreView", [at("Info Bubble", 0, 0)]);
    const next: GuidedCanvas & { laid: LaidOut[][] } = { scene: { trees: [store], images: new Map() } as never, laid: [], invalidate() {} };
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
      next.laid = next.scene!.trees.map((t) => layoutTree(t, SCREEN));
      s.runner.drawn(next);
    }
    expect(s.step()?.view).toBe("StoreView");
    expect(next.scene!.trees.length).toBe(2); // the bubble over the store
  });
});
