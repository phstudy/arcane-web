// A pack's cards (screens/pack-cards.ts): dealt along the arc on the stage, front and back switched on the card's
// canvas and on the stage, and the card's world-space canvas laid out where the camera sees it (ui/layout.ts).
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaData } from "../../src/content/arena";
import type { CinematicData, RigNode } from "../../src/content/cinematic";
import { arcPivot, CARD_CANVAS, PackCard, rarityEffectFor } from "../../src/screens/pack-cards";
import { Motion } from "../../src/motion/tween";
import { image, label, raw } from "../support/ui-tree";
import { StageTree } from "../../src/three/view-stage";
import { UnityEnv } from "../../src/three/unity-material";
import { layoutTree } from "../../src/ui/layout";
import { UiNode } from "../../src/ui/tree";
import { build, other, view } from "../support/ui-tree";

const SCENE = { name: "s", geometries: [], meshes: [], materials: [], textures: [], lightmaps: [], rim: null, lights: [], particles: [], cameras: [], lines: [], shaders: [], post: null, skipped: [], camera: null, environment: {} } as unknown as ArenaData;
const node = (name: string, parent: number, position: [number, number, number] = [0, 0, 0]): RigNode => ({ name, key: `f:${name}`, parent, position, rotation: [0, 0, 0, 1], scale: [1, 1, 1], active: true });
const cinematic = (nodes: RigNode[]) => ({ rig: { nodes, cameras: [], groups: [], paths: [], carts: [], brain: null }, directors: [], clips: [], components: [], scene: SCENE }) as unknown as CinematicData;

function card() {
  const root = build("PackOpeningCard", { [`${CARD_CANVAS}/Ui Back`]: [], [`${CARD_CANVAS}/Ui Front`]: [] });
  root.components.push(other("PackOpeningCardWidget", { nodeRefs: { _uiFrontRoot: "#front", _uiBackRoot: "#back", _worldFrontRoot: "#wfront" } }));
  root.find(`${CARD_CANVAS}/Ui Front`).refIds = ["#front"];
  root.find(`${CARD_CANVAS}/Ui Back`).refIds = ["#back"];
  // the 3D front: a plain transform of the card's world
  const offset = root.find("PO_Card/translation/Offset Root");
  offset.children.push(Object.assign(new UiNode({ name: "World Front", active: true, rect: null, components: [], children: [] }), { refIds: ["#wfront"] }));
  return root;
}

describe("pack cards", () => {
  test("a card is reset under the cards' root and turned about the arc's centre", () => {
    const env = new UnityEnv();
    const viewTree = new StageTree(cinematic([node("View", -1), node("Cards Root", 0, [0, 5, 0])]), env, null);
    const c = new PackCard(card(), view("v", build("V", {})));
    c.tree = new StageTree(cinematic([node("PackOpeningCard", -1), node("PO_Card", 0), node("translation", 1), node("Offset Root", 2), node("World Front", 3)]), env, { tree: viewTree, node: 1 });
    c.deal(new THREE.Vector3(0, 0, -1), 90);
    // engine (1, 5, -1), the client's space mirrored on x
    expect(c.place.x).toBeCloseTo(-1);
    expect(c.place.y).toBeCloseTo(5);
    expect(c.place.z).toBeCloseTo(-1);
    expect(c.turn.y).toBeCloseTo(90);
    c.setFront(true);
    expect(c.root.find(`${CARD_CANVAS}/Ui Front`).active).toBe(true);
    expect(c.root.find(`${CARD_CANVAS}/Ui Back`).active).toBe(false);
    expect(c.tree.rig.nodes[4]!.active).toBe(true);
    c.setFront(false);
    expect(c.tree.rig.nodes[4]!.active).toBe(false);
  });

  test("the arc's centre is the world camera plus the view's offset: five cards stand in a row wider than a card", () => {
    const env = new UnityEnv();
    // the pack view's own numbers: its camera 11.45 in front of the cards' root, the offset one more unit, 20° at most
    const viewTree = new StageTree(cinematic([node("View", -1), node("Camera", 0, [0, 500, -19.1]), node("Cards Root", 0, [0, 500.15, -7.65])]), env, null);
    const pivot = arcPivot(viewTree, 1, 2, new THREE.Vector3(0, 0, -1));
    expect(pivot.toArray().map((x) => +x.toFixed(3))).toEqual([0, -0.15, -12.45]);
    const xs = [-20, -10, 0, 10, 20].map((deg) => {
      const c = new PackCard(card(), view("v", build("V", {})));
      c.tree = new StageTree(cinematic([node("PackOpeningCard", -1), node("PO_Card", 0)]), env, { tree: viewTree, node: 2 });
      c.deal(pivot, deg);
      return c.place.x;
    });
    // the card is 1.8 units wide: neighbours 2.16 apart (the original's row), not stacked
    for (let i = 1; i < xs.length; i++) expect(Math.abs(xs[i]! - xs[i - 1]!)).toBeGreaterThan(2);
  });

  test("a world-space canvas is laid out by the map of its plane onto the screen", () => {
    const root = build("Canvas", { Child: [] });
    root.rect!.sizeDelta = { x: 100, y: 50 };
    root.rect!.pivot = { x: 0.5, y: 0.5 };
    const child = root.find("Child");
    child.rect!.anchorMin = { x: 0, y: 0 };
    child.rect!.anchorMax = { x: 0, y: 0 };
    child.rect!.sizeDelta = { x: 10, y: 10 };
    child.rect!.pivot = { x: 0, y: 0 };
    // 2 px per canvas unit, the canvas's pivot at (300, 200) on screen, y down
    const laid = layoutTree({ root, toScreen: [2, 0, 0, -2, 300, 200] }, { w: 800, h: 600 });
    const canvas = laid.find((l) => l.node === root)!;
    expect(canvas.rect).toMatchObject({ x: 200, y: 150, w: 200, h: 100 });
    const c = laid.find((l) => l.node === child)!;
    // the child's lower-left corner at the canvas's lower-left corner
    expect(c.rect).toMatchObject({ x: 200, y: 230, w: 20, h: 20 });
  });

  test("a world-space canvas's own scale is in the map of its plane: it is not applied again", () => {
    const root = build("Canvas", {});
    root.rect!.sizeDelta = { x: 100, y: 50 };
    root.rect!.pivot = { x: 0.5, y: 0.5 };
    // a canvas in the world at 0.004 of a unit per canvas unit: its map already holds that scale
    root.scale = { x: 0.004, y: 0.004 };
    const laid = layoutTree({ root, toScreen: [2, 0, 0, -2, 300, 200] }, { w: 800, h: 600 });
    expect(laid.find((l) => l.node === root)!.rect).toMatchObject({ x: 200, y: 150, w: 200, h: 100 });
  });

  test("a grant shows the frame effect of the largest count step it reaches", () => {
    const a = new UiNode({ name: "a", active: false, rect: null, components: [], children: [] });
    const b = new UiNode({ name: "b", active: false, rect: null, components: [], children: [] });
    const effects = [
      { least: 0, node: undefined },
      { least: 7, node: a },
      { least: 15, node: b },
    ];
    expect(rarityEffectFor(effects, 3)).toBeUndefined();
    expect(rarityEffectFor(effects, 7)).toBe(a);
    expect(rarityEffectFor(effects, 40)).toBe(b);
  });

  test("a revealed shard card counts its bar up from the shards owned before to the next step's need", () => {
    const root = build("PackOpeningCard", { [`${CARD_CANVAS}/Ui Front/Bar`]: [image()], [`${CARD_CANVAS}/Ui Front/Fraction`]: [label()], [`${CARD_CANVAS}/Ui Front/Up`]: [] });
    root.components.push(other("PackOpeningCardWidget", { numberRefs: { _tallyDurationS: 0.5, _tallyDelayS: 0.25 }, nodeRefs: { _shardProgressBar: "#bar", _shardProgressCountLabel: "#frac", _upgradeIndicator: "#up" } }));
    const front = root.find(`${CARD_CANVAS}/Ui Front`);
    front.find("Bar").refIds = ["#bar"];
    front.find("Fraction").refIds = ["#frac"];
    front.find("Up").refIds = ["#up"];
    const clock = new Motion();
    const c = new PackCard(root, view("v", root), clock);
    const text = () => (front.find("Fraction").component("Text") as { text: string }).text;
    const fill = () => front.find("Bar").component("Image")!.fillAmount;
    c.setOwned({ before: 10, granted: 30, goal: 50, max: 200 }, "MAX");
    expect(text()).toBe("10/50");
    expect(fill()).toBeCloseTo(0.2);
    expect(front.find("Up").active).toBe(false);
    c.tally();
    clock.update(0.2);
    // still waiting
    expect(text()).toBe("10/50");
    clock.update(0.3);
    // halfway through: the bar evenly, the count eased out (ahead of the bar)
    expect(fill()).toBeCloseTo(0.2 + 0.6 * 0.5);
    expect(Number(text().split("/")[0])).toBeGreaterThan(25);
    clock.update(1);
    expect(text()).toBe("40/50");
    expect(fill()).toBeCloseTo(0.8);
    // a grant reaching the need shows the upgrade mark; nothing left to use: MAX and a full bar, no count
    c.setOwned({ before: 40, granted: 20, goal: 50, max: 200 }, "MAX");
    expect(front.find("Up").active).toBe(true);
    c.setOwned({ before: 300, granted: 5, goal: 0, max: 200 }, "MAX");
    expect(text()).toBe("MAX");
    expect(fill()).toBe(1);
  });

  test("an emote item's card plays the emote on its icon, looping, instead of a still", () => {
    const root = build("PackOpeningCard", { [`${CARD_CANVAS}/Ui Front/Item Root`]: [], [`${CARD_CANVAS}/Ui Front/Item Root/Item Icon`]: [raw()] });
    root.components.push(other("PackOpeningCardWidget", { nodeRefs: { _itemRoot: "#root", _itemIcon: "#icon" } }));
    const front = root.find(`${CARD_CANVAS}/Ui Front/Item Root`);
    front.refIds = ["#root"];
    const icon = front.find("Item Icon");
    icon.refIds = ["#icon"];
    icon.active = false;
    const c = new PackCard(root, view("v", root));
    const tex = () => icon.component("RawImage")!.texture?.pathId;
    c.bindFace({ kind: "item", name: "Wave", icon: undefined, count: 1n, emote: "b/wave" });
    // the icon's image stays for the emote, empty until its frames are here
    expect(icon.active).toBe(true);
    expect(tex()).toBeUndefined();
    const frames = [1n, 2n, 3n].map((pathId) => ({ bundle: "b", pathId }));
    c.playEmote({ fps: 10, duration: 0.3, frames });
    expect(tex()).toBe(1n);
    c.advance(0.15);
    expect(tex()).toBe(2n);
    // the clip ends and starts over
    c.advance(0.2);
    expect(tex()).toBe(1n);
    // an item that is not an emote shows its still (none located: hidden) and stops the emote
    c.bindFace({ kind: "item", name: "Gold", icon: undefined, count: 5n });
    c.advance(0.1);
    expect(icon.active).toBe(false);
  });
});
