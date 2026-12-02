import { describe, expect, test } from "vitest";
import type { VisualAction, VisualSequence } from "../../src/content/visuals";
import { ViewSequences } from "../../src/screens/view-sequencer";
import type { UiNode } from "../../src/ui/tree";
import { build, image, label, other } from "../support/ui-tree";

const act = (kind: string, fields: VisualAction["fields"], mode = 0, time = 0): VisualAction => ({ kind, mode, time, fields });
const B = (i: number) => ({ node: `_bindings.${i}._objectValue` });

function view(sequence: VisualSequence) {
  const root = build("View", {
    Sequencer: [other("ViewSequencer", { nodeRefs: { "_bindings.0._objectValue": "#glow", "_bindings.1._objectValue": "#count", "_bindings.2._objectValue": "#card" }, sequence })],
    Glow: [image()],
    Count: [label("0")],
    Card: [],
  });
  root.find("Glow").refIds = ["#glow"];
  root.find("Count").refIds = ["#count"];
  root.find("Card").refIds = ["#card"];
  return root;
}
const textOf = (n: UiNode) => (n.component("Text") as { text: string }).text;

describe("view sequences", () => {
  test("switch, colour, count and move the view's nodes the sequence names", () => {
    const seq: VisualSequence = {
      name: "reveal",
      exitDuration: 0,
      actions: [
        act("SetActiveAction", { _gameObject: B(0), _active: 0 }),
        act("MaterialSetFloatAction", { _gameObject: B(0), _name: { value: "_Glow" }, _value: { value: 1 }, _durationS: { value: 1 }, _easing: 0 }),
        act("TallyLabelAction", { _gameObject: B(1), _duration: { value: 1 } }),
        act("ScaleToAction", { _gameObject: B(2), _targetScale: { value: [-2, 2, 2] }, _duration: { value: 1 }, _easing: 0 }),
        act("SetActiveAction", { _gameObject: { runtime: "view" }, _active: 1 }, 1, 0.1),
      ],
    };
    const root = view(seq);
    const vs = new ViewSequences(root);
    vs.setTally(root.find("Count"), 0, 100);
    expect(vs.sequencers().map((n) => n.name)).toEqual(["Sequencer"]);
    vs.play(root.find("Sequencer"), {}, 1);
    expect(root.find("Glow").active).toBe(false);
    vs.update(0.5);
    expect(root.find("Glow").component("Image")!.materialProps).toEqual({ _Glow: 0.5 });
    expect(root.find("Card").scale.x).toBeCloseTo(1.5);
    // out circ at half time: 1 − √(1 − 0.5²)… of the way, in whole steps
    expect(Number(textOf(root.find("Count")))).toBe(Math.trunc(100 * Math.sqrt(1 - 0.25)));
    vs.update(0.6);
    expect(textOf(root.find("Count"))).toBe("100");
    expect(vs.busy).toBe(false);
    // the sequence ended: the material's own values back
    expect(root.find("Glow").component("Image")!.materialProps).toBeUndefined();
  });
});

describe("a view sequence's time scale action", () => {
  test("a view's sequencer sets the game's time while the action lasts, and its stop ends it", async () => {
    const { gameTime } = await import("../../src/motion/time-scale");
    const seq: VisualSequence = { name: "slow", exitDuration: 0, actions: [act("TimeScaleAction", { _timeScale: { value: 0.5 }, _duration: { value: 1 } })] };
    const root = view(seq);
    const vs = new ViewSequences(root);
    vs.play(root.find("Sequencer"), {}, 2);
    expect(gameTime.value).toBe(0.5);
    vs.update(1.1);
    expect(gameTime.value).toBe(1);
    vs.play(root.find("Sequencer"), {}, 2);
    expect(gameTime.value).toBe(0.5);
    vs.stop();
    expect(gameTime.value).toBe(1);
  });
});

describe("promotion celebration", () => {
  test("the power and stats count from before to now when the celebration's sequence counts them", async () => {
    const { CELEBRATION, CELEBRATION_SEQUENCER, playCelebration } = await import("../../src/screens/unit-celebration");
    const rows = CELEBRATION.rows;
    const tally = (path: string, d: number) => act("TallyLabelAction", { _gameObject: { node: path }, _duration: { value: d } });
    const seq: VisualSequence = { name: "celebration", exitDuration: 0, actions: [tally("_power", 1), tally("_offense", 1)] };
    const root = build(CELEBRATION_SEQUENCER, {
      [CELEBRATION.power]: [label("")],
      [`${rows.offense}/Now`]: [label("")],
      [`${rows.defense}/Now`]: [label("")],
      [`${rows.health}/Now`]: [label("")],
    });
    root.components.push(other("ViewSequencer", { nodeRefs: { _power: "#p", _offense: "#o" }, sequence: seq }));
    root.find(CELEBRATION.power).refIds = ["#p"];
    root.find(`${rows.offense}/Now`).refIds = ["#o"];
    const seqs = new ViewSequences(root);
    const unit = (power: number, offense: number) => ({ powerRating: BigInt(power), offense, defense: 5, health: 9 }) as never;
    playCelebration(seqs, { root, bundle: "v", prefabs: {} } as never, unit(1000, 10), unit(2500, 20));
    expect(textOf(root.find(CELEBRATION.power))).toBe("1,000");
    seqs.update(1);
    expect(textOf(root.find(CELEBRATION.power))).toBe("2,500");
    expect(textOf(root.find(`${rows.offense}/Now`))).toBe("20");
    // defense stayed: not counted (its now label is the binding's, hidden)
    expect(textOf(root.find(`${rows.defense}/Now`))).toBe("");
  });
});

describe("a sequence's target named by a sub-object reference of the view", () => {
  test("the view's reference component names the label its tally counts (the promotion's power and stats)", () => {
    const seq: VisualSequence = { name: "celebration", exitDuration: 0, actions: [act("TallyLabelAction", { _gameObject: { sub: { runtime: "view" }, id: "power_tally" }, _duration: { value: 1 } })] };
    const root = build("View", { Power: [label("")] });
    root.components.push(other("SubObjectReferences", { subObjectIds: ["power_tally"], nodeRefs: { "_references.0.Object": "#p" } }));
    root.components.push(other("ViewSequencer", { sequence: seq }));
    root.find("Power").refIds = ["#p"];
    const seqs = new ViewSequences(root);
    seqs.setTally(root.find("Power"), 100, 200, String);
    seqs.play(root);
    seqs.update(1);
    expect(textOf(root.find("Power"))).toBe("200");
  });
});

describe("promotion celebration of a stat that did not go up", () => {
  test("its hidden now label is not counted (a promotion that leaves defense as it was plays)", async () => {
    const { bindCelebration, CELEBRATION, CELEBRATION_SEQUENCER, playCelebration } = await import("../../src/screens/unit-celebration");
    const rows = CELEBRATION.rows;
    const parts: Record<string, ReturnType<typeof label>[]> = { [CELEBRATION.power]: [label("")], [CELEBRATION.oldPower]: [label("")], [CELEBRATION.level]: [label("")], [CELEBRATION.noChange]: [] };
    for (const r of Object.values(rows)) Object.assign(parts, { [`${r}/Before`]: [label("")], [`${r}/Now`]: [label("")], [`${r}/Carat`]: [] });
    for (const p of CELEBRATION.stars) parts[p] = [];
    const root = build(CELEBRATION_SEQUENCER, parts);
    const view = { root, bundle: "v", prefabs: {} } as never;
    const unit = (power: number, offense: number) => ({ powerRating: BigInt(power), offense, defense: 0, health: 9 + offense, level: 1, rarity: 2 }) as never;
    bindCelebration(view, unit(60, 10), unit(75, 20), { t: (k: string) => k } as never);
    expect(() => playCelebration(new ViewSequences(root), view, unit(60, 10), unit(75, 20))).not.toThrow();
    expect(textOf(root.find(`${rows.offense}/Now`))).toBe("10");
  });
});

describe("pack summary reveal", () => {
  test("each item's reveal starts the view's delay after the one before, on that item's own nodes", async () => {
    const { revealSummary } = await import("../../src/screens/pack-opening");
    const { PACK } = await import("../../src/screens/store-bindings");
    const seq: VisualSequence = { name: "reveal", exitDuration: 0, actions: [act("SetScaleAction", { _gameObject: { node: "_icon" }, _scaleRef: { value: [-2, 2, 2] } })] };
    const item = () => {
      const n = build("Item", { RevealSequencer: [other("ViewSequencer", { nodeRefs: { _icon: "#icon" }, sequence: seq })], Icon: [] });
      n.find("Icon").refIds = ["#icon"];
      return n;
    };
    const root = build("View", { [PACK.content]: [] });
    root.components.push(other("PackOpeningView", { numberRefs: { "_serializedFields.AllItemsSequencerDelay": 0.2 } }));
    const items = [item(), item()];
    root.find(PACK.content).children = items;
    const seqs = new ViewSequences(root);
    revealSummary(seqs, { root, bundle: "v", prefabs: {} } as never);
    seqs.update(0.01);
    expect(items.map((i) => i.find("Icon").scale.x)).toEqual([2, 1]);
    seqs.update(0.2);
    expect(items.map((i) => i.find("Icon").scale.x)).toEqual([2, 2]);
  });
});

describe("moves between parents", () => {
  test("a copy onto a node of another parent lands where the source is drawn (through the canvas's space)", async () => {
    const { layoutTree } = await import("../../src/ui/layout");
    const seq: VisualSequence = {
      name: "copy",
      exitDuration: 0,
      actions: [act("CopyTransformAction", { _copyFrom: { node: "_from" }, _copyTo: { node: "_to" }, _position: 1, _rotation: 0, _scale: 0, _everyFrame: 0 })],
    };
    const root = build("View", { Sequencer: [other("ViewSequencer", { nodeRefs: { _from: "#a", _to: "#b" }, sequence: seq })], "Left/A": [], "Right/B": [] });
    root.find("Left/A").refIds = ["#a"];
    root.find("Right/B").refIds = ["#b"];
    for (const [p, x] of [["Left", -200], ["Right", 300]] as const) root.find(p).rect!.anchoredPosition = { x, y: 0 };
    root.find("Left/A").rect!.anchoredPosition = { x: 10, y: 20 };
    const tree = { root, bundle: "v", prefabs: {} };
    const laidAt = () => [layoutTree(tree as never, { w: 1000, h: 1000 }, () => ({ w: 0, h: 0 }))];
    const drawnAt = (laid: ReturnType<typeof laidAt>, n: UiNode) => laid[0]!.find((l) => l.node === n)!.rect;
    const seqs = new ViewSequences(root);
    seqs.update(0, laidAt());
    seqs.play(root.find("Sequencer"), {}, 1);
    const laid = laidAt();
    const a = drawnAt(laid, root.find("Left/A"));
    const b = drawnAt(laid, root.find("Right/B"));
    expect(b.x).toBeCloseTo(a.x);
    expect(b.y).toBeCloseTo(a.y);
  });
});

describe("celebration star", () => {
  test("hidden at its start scale, shown after the delay and grown to its end scale", async () => {
    const { newStarSequence } = await import("../../src/motion/celebration-star");
    const { Motion } = await import("../../src/motion/tween");
    const star = build("Star", {});
    const m = new Motion();
    const shown: boolean[] = [];
    m.add(newStarSequence(star, { delay: 0.5, duration: 1, startScale: 3, endScale: 1, ease: 1 }, (on) => shown.push(on)), "scaled");
    m.update(0.1);
    expect(shown).toEqual([false]);
    expect(star.scale.x).toBe(3);
    m.update(0.9); // 0.5 into the growth, linear
    expect(shown).toEqual([false, true]);
    expect(star.scale.x).toBeCloseTo(2);
  });
});
