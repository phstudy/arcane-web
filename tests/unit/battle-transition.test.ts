import { describe, expect, test } from "vitest";
import { Motion } from "../../src/motion/tween";
import { Wipe, WIPE } from "../../src/screens/battle-transition";
import type { UiComponent } from "../../src/ui/tree";
import { build, image, other, view } from "../support/ui-tree";

/** lets `s` seconds pass in 1/100 s frames */
const run = (m: Motion, s: number) => {
  for (let i = 0; i < Math.round(s * 100); i++) m.update(0.01);
};

describe("the battle wipe", () => {
  test("slides in over 0.4 s (out quad), covers until told to go, waits 0.5 s and slides out over 0.4 s", () => {
    const m = new Motion();
    const w = new Wipe(m);
    expect(w.state).toBe("gone");
    w.show();
    expect(w.offset).toBe(-1);
    run(m, 0.2);
    expect(w.offset).toBeCloseTo(-0.25, 6);
    run(m, 0.2);
    expect(w.state).toBe("covered");
    expect(w.offset).toBe(0);
    run(m, 10);
    expect(w.state).toBe("covered");
    w.hide();
    run(m, 0.49);
    expect(w.covers).toBe(true);
    run(m, 0.21);
    expect(w.covers).toBe(false);
    expect(w.offset).toBeCloseTo(0.75, 6);
    run(m, 0.2);
    expect(w.state).toBe("gone");
  });

  test("told to go while sliding in, it goes once it covers; cover() covers at once", () => {
    const m = new Motion();
    const w = new Wipe(m);
    w.show();
    run(m, 0.1);
    w.hide();
    run(m, 0.3);
    expect(w.state).toBe("out");
    run(m, 0.9);
    expect(w.state).toBe("gone");
    w.show();
    w.cover();
    expect(w.state).toBe("covered");
    expect(w.offset).toBe(0);
  });

  test("the spinner fades in over 0.2 s after 0.2 s, and out over 0.2 s when the wipe goes", () => {
    const m = new Motion();
    const w = new Wipe(m);
    w.show();
    run(m, 0.2);
    expect(w.spinner).toBeCloseTo(0, 9);
    run(m, 0.1);
    expect(w.spinner).toBeCloseTo(0.75, 6); // out quad half way
    run(m, 0.2);
    expect(w.spinner).toBe(1);
    w.hide();
    run(m, 0.2);
    expect(w.spinner).toBe(0);
  });

  test("binds the band's travel (its width plus 1050), its images' gradient colour and the spinner onto the view", () => {
    const fields = "_serializedFields";
    const dark = [0.1, 0.08, 0.15, 1] as const;
    const behaviour = other("BattleStateTransitionViewMonoBehaviour", {
      nodeRefs: { [`${fields}.TweenRect`]: "band", [`${fields}.TweenImages.0`]: "band", [`${fields}.TweenImages.1`]: "trail" },
      colorRefs: { [`${fields}.ShowGradient.key0`]: [...dark], [`${fields}.ShowGradient.key1`]: [...dark] },
      numberRefs: { [`${fields}.ShowGradient.m_NumColorKeys`]: 2, [`${fields}.ShowGradient.m_NumAlphaKeys`]: 2, [`${fields}.ShowGradient.ctime1`]: 65535, [`${fields}.ShowGradient.atime1`]: 65535 },
    } as Partial<UiComponent>);
    const root = build("BattleStateTransitionView", {
      [WIPE.scrim]: [image()],
      [`${WIPE.scrim}/Trail`]: [image()],
      [WIPE.spinner]: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never)],
    });
    root.components.push(behaviour);
    root.find(WIPE.scrim).refIds = ["band"];
    root.find(`${WIPE.scrim}/Trail`).refIds = ["trail"];
    const v = view("ui_view_battlestatetransitionview", root);
    const m = new Motion();
    const w = new Wipe(m);
    expect(w.apply(v, 1000)).toBe(false);
    w.show();
    expect(w.apply(v, 1000)).toBe(true);
    expect(root.find(WIPE.scrim).rect!.anchoredPosition.x).toBe(-2050);
    expect(root.find(`${WIPE.scrim}/Trail`).component("Image")!.color).toEqual([...dark]);
    expect(root.find(WIPE.spinner).active).toBe(false);
    w.loading = true;
    run(m, 0.3);
    w.apply(v, 1000);
    expect(root.find(WIPE.spinner).active).toBe(true);
    expect(root.find(WIPE.spinner).component("CanvasGroup")!.alpha).toBeCloseTo(0.75, 6);
  });
});
