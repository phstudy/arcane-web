import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { BattleLib_BootstrapSchema, BattleLib_UpdateResult_BattleEnded_Reason_ac53 } from "../../src/gen/serverproto_pb";
import { battleReport } from "../../src/screens/battle";

// What a battle reports at its end for the end requests that carry it: the player's own units by their persistent id
// (units the bootstrap gave none, summons and the enemies left out), alive or not with their health, and a forfeit.

test("the player's units by persistent id, the fallen at no health; a forfeit is a quit", () => {
  const bootstrap = create(BattleLib_BootstrapSchema, {
    players: [{ squads: [{ units: [{ bootstrapUniqueId: 1, persistentId: 11 }, { bootstrapUniqueId: 2, persistentId: 12 }, { bootstrapUniqueId: 3, persistentId: 0 }] }] }, { squads: [{ units: [{ bootstrapUniqueId: 9, persistentId: 99 }] }] }],
  });
  const unit = (id: number, team: number, bootstrapId: number, alive: boolean, healthPercent: number) => [id, { id, team, bootstrapId, alive, healthPercent }] as const;
  const state = {
    team: 0,
    units: new Map([unit(1, 0, 1, true, 0.4), unit(2, 0, 2, false, 0.2), unit(3, 0, 3, true, 1), unit(4, 1, 9, true, 1), unit(5, 0, 0, true, 1)]),
    ended: { winningTeam: 1, reason: BattleLib_UpdateResult_BattleEnded_Reason_ac53.FORFEIT, stars: new Map(), won: false },
  };
  expect(battleReport(bootstrap, state as never)).toEqual({
    units: [
      { persistentId: 11n, alive: true, health: 0.4 },
      { persistentId: 12n, alive: false, health: 0 },
    ],
    quit: true,
  });
});
