import { describe, expect, test } from "vitest";
import { applyBrawlPlayersBindings, BRAWL_PLAYERS, brawlPlayersTexts } from "../../src/screens/brawl-result";
import { textOf } from "../../src/ui/tree";
import { build, label, raw, view } from "../support/ui-tree";

const tree = () =>
  view(
    "ui_view_socialpvpbattleresultsview",
    build(
      "V",
      Object.fromEntries(BRAWL_PLAYERS.flatMap((p) => [[p.avatar, [raw()]], [p.frame, [raw()]], [p.level, [label()]], [p.name, [label()]], [p.win, []], [p.lose, []]])),
    ),
  );

describe("friendly brawl result: the players view", () => {
  test("the player first, then the friend; the winner's shield on the winner, the loser's on the other", () => {
    const v = tree();
    const loc = { t: (k: string, ...a: unknown[]) => `${k}(${a.join(",")})` };
    applyBrawlPlayersBindings(v, { name: "Me", level: 30n }, { name: "Fay", level: 12n }, true, loc);
    expect(brawlPlayersTexts(v)).toEqual({ names: ["Me", "Fay"], winners: [true, false] });
    expect(textOf(v.root.find(BRAWL_PLAYERS[1].level))).toBe("HOME_PLAYER_LEVEL(12)");
    expect(v.root.find(BRAWL_PLAYERS[0].lose).active).toBe(false);
    applyBrawlPlayersBindings(v, { name: "Me", level: 30n }, { name: "Fay", level: 12n }, false, loc);
    expect(brawlPlayersTexts(v).winners).toEqual([false, true]);
    expect([v.root.find(BRAWL_PLAYERS[0].lose).active, v.root.find(BRAWL_PLAYERS[1].lose).active]).toEqual([true, false]);
  });
});
