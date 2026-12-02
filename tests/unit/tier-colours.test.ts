import { describe, expect, test } from "vitest";
import { restartTier, stepTier, tierColours, tierMaterialColour, tierView, type Rgba, type TierTween } from "../../src/three/tier-colours";

const TWEEN: TierTween = { level: 0, fadeSpeed: 1, card: [0.04, 0.6, 1, 1], arcane: [0.04, 0.59, 1, 0.2], platform: [0, 0, 0, 1], background: [0.1, 0.09, 0.16, 1] };
const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 4));
/** the rest colours: the card at 0.3 of its colour, the platform its tint in grey */
const REST_CARD: Rgba = [0.012, 0.18, 0.3, 1];
const REST_PLATFORM: Rgba = [0, 0, 0, 1];

describe("the unit stage's tier colours", () => {
  test("a new effect: the card's glow rises to the effect's card colour, then settles at 0.3 of it", () => {
    const s = tierColours();
    restartTier(s, TWEEN);
    let peak = 0;
    for (let i = 0; i < 60 * 12; i++) {
      stepTier(s, TWEEN, 1 / 60);
      peak = Math.max(peak, s.card[2]);
    }
    expect(peak).toBeGreaterThan(0.9);
    close(s.card, REST_CARD);
    close(s.arcane, TWEEN.arcane);
    close(s.platform, REST_PLATFORM);
    expect(s.time).toBe(0);
  });

  test("the first frames: the effect still fades in, the card has not lit yet", () => {
    const s = tierColours();
    restartTier(s, TWEEN);
    stepTier(s, TWEEN, 1 / 60);
    expect(s.card[2]).toBeLessThan(0.01);
  });

  test("the view's 2D colours: the background eases from its own colour while the pulse rises and holds after; the arcane circle pulses and comes back", () => {
    const s = tierColours();
    restartTier(s, TWEEN);
    let shown: Rgba = [0.5, 0.5, 0.5, 1];
    let arcaneTop = 0;
    const seen: Rgba[] = [];
    for (let i = 0; i < 60 * 12; i++) {
      stepTier(s, TWEEN, 1 / 60);
      const v = tierView(s, TWEEN, shown);
      shown = v.background;
      seen.push(shown);
      arcaneTop = Math.max(arcaneTop, v.arcane[3]);
    }
    // eased, not jumped: the first frame is still near the view's own colour
    expect(seen[0]![0]).toBeGreaterThan(0.49);
    close(shown, TWEEN.background);
    // at the top the arcane circle goes towards the card colour at alpha 0.7
    expect(arcaneTop).toBeGreaterThan(0.5);
    close(tierView(s, TWEEN, shown).arcane, TWEEN.arcane);
    // at rest nothing changes from frame to frame
    stepTier(s, TWEEN, 1 / 60);
    expect(tierView(s, TWEEN, shown)).toEqual({ arcane: TWEEN.arcane, background: shown });
  });

  test("the effect's own meshes: their material colour fades in from clear with the effect and holds", () => {
    const s = tierColours();
    restartTier(s, TWEEN);
    const colour: Rgba = [0.08, 0.16, 0.34, 1];
    close(tierMaterialColour(s, colour), [0, 0, 0, 0]);
    for (let i = 0; i < 30; i++) stepTier(s, TWEEN, 1 / 60);
    close(tierMaterialColour(s, colour), [0.04, 0.08, 0.17, 0.5]);
    for (let i = 0; i < 60 * 3; i++) stepTier(s, TWEEN, 1 / 60);
    close(tierMaterialColour(s, colour), colour);
  });
});
