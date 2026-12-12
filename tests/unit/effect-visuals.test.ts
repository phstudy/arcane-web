// The ability effects a battle loads, by id as the original decides it (src/battle/effect-visuals.ts): the common
// effects, every battle unit's (squad units, the units their abilities add, the units spells add and the units those add), every spell's and
// the bootstrap's own; an effect of a unit's bundle that none of them lists is not loaded.
import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { battleEffectAssets, battleUnits, effectAssetsById } from "../../src/battle/effect-visuals";
import { BattleLib_BootstrapSchema } from "../../src/gen/serverproto_pb";

const ROWS = [
  { id: 1, assetId: "unit_shared_common_effects/e_polymorph_end" },
  { id: 2, assetId: "unit_shared_impact_generic/e_hit" },
  { id: 10, assetId: "unit_evil_queen/e_evil_queen_basic" },
  { id: 11, assetId: "unit_evil_queen_hag/e_evil_queen_hag_basic" },
  { id: 12, assetId: "unit_evil_queen/e_evil_queen_unlisted" },
  { id: 20, assetId: "unit_mirror/e_mirror_spawn" },
  { id: 30, assetId: "spell_clock_tower/e_polymorph_pumpkin" },
  { id: 31, assetId: "spell_clock_tower/e_clock_tower_spawn" },
  { id: 40, assetId: "spell_clock_tower/e_clock_tower_tick" },
  { id: 41, assetId: "spell_clock_tower/e_pumpkin_seed" },
  { id: 50, assetId: "env_raid/e_raid_intro" },
  { id: 60 },
];

const unit = (assetId: string, effectDefIds: bigint[], addUnit?: { assetId: string; effectDefIds: bigint[] }) => ({ assetId, effectDefIds, abilities: addUnit ? [{ addUnit }] : [] });

const bootstrap = create(BattleLib_BootstrapSchema, {
  players: [
    {
      squads: [{ units: [unit("unit_evil_queen/u_hr_evil_queen", [10n, 11n], { assetId: "unit_mirror/u_mirror", effectDefIds: [20n] })] }],
      spells: [{ effectDefIds: [30n, 31n, 60n], ability: { addUnit: { assetId: "spell_clock_tower/u_clock_tower", effectDefIds: [40n], abilities: [{ addUnit: { assetId: "spell_clock_tower/u_seed", effectDefIds: [41n] } }] } } }],
    },
  ],
  visualEffectIds: [50n],
});

describe("battle effect visuals", () => {
  it("walks the units the original does: squad units, their abilities' add units, the spells' add units and theirs", () => {
    expect(battleUnits(bootstrap).map((u) => u.assetId)).toEqual(["unit_evil_queen/u_hr_evil_queen", "unit_mirror/u_mirror", "spell_clock_tower/u_clock_tower", "spell_clock_tower/u_seed"]);
  });

  it("loads the common effects and every listed effect, wherever its bundle; nothing a list leaves out", () => {
    const got = battleEffectAssets(bootstrap, [1], effectAssetsById(ROWS));
    expect(new Set(got)).toEqual(
      new Set([
        "unit_shared_common_effects/e_polymorph_end",
        "unit_evil_queen/e_evil_queen_basic",
        "unit_evil_queen_hag/e_evil_queen_hag_basic",
        "unit_mirror/e_mirror_spawn",
        "spell_clock_tower/e_polymorph_pumpkin",
        "spell_clock_tower/e_clock_tower_spawn",
        "spell_clock_tower/e_clock_tower_tick",
        "spell_clock_tower/e_pumpkin_seed",
        "env_raid/e_raid_intro",
      ]),
    );
  });
});
