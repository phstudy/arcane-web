import { describe, expect, test } from "vitest";
import { titleEntry, titleTweensOf } from "../../src/motion/recipes";
import { Ease } from "../../src/motion/ease";
import { Motion } from "../../src/motion/tween";
import { titleOpening } from "../../src/screens/title";
import type { UiComponent } from "../../src/ui/tree";
import { build, other } from "../support/ui-tree";

// Home's view and HUD under the launch's title: hidden while it stands, then brought in by their prefabs' title entry
// tweens once its case has opened, as the game's home does.

const group = (alpha = 1): UiComponent => ({ type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha, ignoreParentGroups: false }) as UiComponent;
const F = "_serializedFields.TitleTweens";

function view() {
  const behaviour = other("HomeViewMonoBehaviour", {
    numberRefs: {
      [`${F}.0.Duration`]: 1,
      [`${F}.0.StartAlpha`]: 0,
      [`${F}.0.StartScale`]: 0.75,
      [`${F}.0.Delay`]: 0,
      [`${F}.0.ExtraRandomDelay`]: 0.5,
      [`${F}.0.Ease`]: Ease.OutSine,
      [`${F}.1.Duration`]: 0.6,
      [`${F}.1.StartAlpha`]: 0.2,
      [`${F}.1.StartScale`]: 0.5,
      [`${F}.1.Delay`]: 0.8,
      [`${F}.1.ExtraRandomDelay`]: 0.2,
      [`${F}.1.Ease`]: Ease.InOutSine,
    },
    nodeRefs: { [`${F}.0.UiElements.0`]: "#a", [`${F}.0.UiElements.1`]: "#b", [`${F}.1.UiElements.0`]: "#c" },
  });
  const root = build("Home", { A: [group()], B: [group()], C: [group()] });
  root.components.push(behaviour);
  const at = (name: string) => root.find(name);
  const refs: Record<string, string> = { "#a": "A", "#b": "B", "#c": "C" };
  return { root, at, nodeAt: (key: string) => at(refs[behaviour.nodeRefs![key]!]!) };
}

const alphaOf = (n: ReturnType<ReturnType<typeof view>["at"]>) => (n.component("CanvasGroup") as { alpha: number }).alpha;

describe("the title entry", () => {
  test("the prefab's entries: their timings and the canvas groups they bring in", () => {
    const v = view();
    const tweens = titleTweensOf(v.root, F, v.nodeAt);
    expect(tweens.map((t) => ({ ...t, groups: t.groups.map((g) => g.name) }))).toEqual([
      { duration: 1, startAlpha: 0, startScale: 0.75, delay: 0, extraRandomDelay: 0.5, ease: Ease.OutSine, groups: ["A", "B"] },
      { duration: 0.6, startAlpha: 0.2, startScale: 0.5, delay: 0.8, extraRandomDelay: 0.2, ease: Ease.InOutSine, groups: ["C"] },
    ]);
  });

  test("each group starts at once at its start alpha and scale, comes in from a random point in its delay, eased by its entry; the last start drawn is kept", () => {
    const v = view();
    const draws = [0.5, 1, 0.25];
    const { sequences, last } = titleEntry(titleTweensOf(v.root, F, v.nodeAt), () => draws.shift()!);
    expect(last).toBeCloseTo(0.8 + 0.25 * 0.2);
    expect(sequences.map((s) => s.ease)).toEqual([Ease.OutSine, Ease.OutSine, Ease.InOutSine]);
    expect([alphaOf(v.at("A")), v.at("A").scale.x, alphaOf(v.at("C")), v.at("C").scale.y]).toEqual([0, 0.75, 0.2, 0.5]);
    const m = new Motion();
    for (const s of sequences) m.add(s, "scaled");
    m.update(0.1); // B starts at 0.5 of its 1.5 s (its timeline eased out sine: 0.16 s in)
    expect(alphaOf(v.at("B"))).toBe(0);
    m.update(0.4); // A (from 0.25 of its 1.25 s) has begun
    expect(alphaOf(v.at("A"))).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) m.update(0.05);
    expect([alphaOf(v.at("A")), v.at("A").scale.x, alphaOf(v.at("B")), alphaOf(v.at("C")), v.at("C").scale.x]).toEqual([1, 1, 1, 1, 1]);
  });

  test("no title stands for a session whose launch showed none", () => {
    expect(titleOpening({})).toBeNull();
  });
});
