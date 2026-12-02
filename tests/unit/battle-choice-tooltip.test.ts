import { describe, expect, test } from "vitest";
import { choiceTooltip } from "../../src/screens/battle-auras";

const loc = { t: (k: string, ...a: unknown[]) => (a.length ? `${k}(${a.join("|")})` : k) };
const choice = { icon: "icons/c", name: "N", description: "D", progressDescription: "P", expireDescription: "E", progressCurrent: 7, progressGoal: 5, expireRemaining: 3 };

describe("a running battle choice's tooltip", () => {
  test("its icon and name; its description with progress (current at most the goal) and time left", () => {
    expect(choiceTooltip(choice, loc)).toEqual({ icon: "icons/c", name: "N", description: "BATTLE_CHOICE_TWO_STATUS(D|P(5|5)|E(3))", pips: null });
  });

  test("one status line when only one applies; the description alone with none", () => {
    expect(choiceTooltip({ ...choice, progressGoal: 0 }, loc).description).toBe("BATTLE_CHOICE_ONE_STATUS(D|E(3))");
    expect(choiceTooltip({ ...choice, expireDescription: "" }, loc).description).toBe("BATTLE_CHOICE_ONE_STATUS(D|P(5|5))");
    expect(choiceTooltip({ ...choice, progressDescription: "", expireRemaining: 0 }, loc).description).toBe("D");
  });
});
