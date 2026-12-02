import { describe, expect, it } from "vitest";
import { Fireworks, fireworkPlayTime } from "../../src/audio/fireworks";
import { build, other, view } from "../support/ui-tree";

const victory = (every: number) => {
  const root = build("V", {});
  root.components.push(other("BattleVictoryViewMonoBehaviour", { numberRefs: { "_serializedFields.FireworkAudioPlayTimeS": every } }));
  return view("ui_view_battlevictoryview", root);
};

describe("fireworks", () => {
  it("play each time the view's play time runs out while it is shown, the first one play time after it shows", () => {
    const played: string[] = [];
    const f = new Fireworks((b) => played.push(b));
    f.show([victory(1.5), view("ui_view_other", build("O", {}))]);
    f.tick(1);
    expect(played).toEqual([]);
    f.tick(0.5);
    expect(played).toEqual(["ui_view_battlevictoryview"]);
    f.tick(1.25);
    expect(played).toHaveLength(1);
    f.tick(0.25);
    expect(played).toHaveLength(2);
    f.stop();
    f.tick(10);
    expect(played).toHaveLength(2);
  });

  it("a view without a firework play time (or none above zero) has none", () => {
    expect(fireworkPlayTime(view("x", build("X", {})))).toBeNull();
    const played: string[] = [];
    const f = new Fireworks((b) => played.push(b));
    f.show([victory(0)]);
    f.tick(5);
    expect(played).toEqual([]);
  });
});
