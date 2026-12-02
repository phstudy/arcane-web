import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { BattleLib_BootstrapSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { CAMPAIGN_MODE } from "../../src/screens/battle";
import { BATTLE_DEFAULTS, BATTLE_SPEEDS, battleScreenRules, keptAfter, PVE_RULES, PVP_RULES, quitAllowed, RETREAT, startsOnAuto, startSpeed } from "../../src/screens/battle-rules";
import { clubWarMode } from "../../src/screens/club-war-data";
import { eventMode } from "../../src/screens/events-data";
import { expeditionMode } from "../../src/screens/expeditions-data";
import { kothMode } from "../../src/screens/koth-data";
import { ltaMode } from "../../src/screens/lta-data";
import { pvpMode } from "../../src/screens/pvp-data";
import { raidMode } from "../../src/screens/raids-data";
import { towerMode } from "../../src/screens/towers-data";

describe("battle rules", () => {
  test("the adventure rules: rounds, speed, menu, forfeit (behind the adventure retreat feature) and pause, no emotes", () => {
    expect(PVE_RULES).toEqual({ showRounds: true, speedToggle: true, allowMenu: true, allowQuit: true, quitFeature: RETREAT.pve, quitReason: "", allowPause: true, allowEmotes: false, bossHud: false });
  });

  test("a battle against another player: no rounds, never paused, emotes", () => {
    expect(PVP_RULES).toMatchObject({ showRounds: false, allowPause: false, allowEmotes: true, quitFeature: RETREAT.pvp });
  });

  test("every mode names its rules; the modes against another player never pause", () => {
    const modes = {
      campaign: CAMPAIGN_MODE,
      event: eventMode({ eventId: 1n, tierId: 1n } as never),
      tower: towerMode(false),
      towerEvent: towerMode(true),
      raid: raidMode({} as never, { nonseqRaidEnemies: [] } as never, 0),
      expedition: expeditionMode(false),
      expeditionBoss: expeditionMode(true),
      arena: pvpMode(() => ""),
      tournament: kothMode(() => ""),
      showdown: ltaMode(() => ""),
      clubWar: clubWarMode(() => ""),
    };
    const rules = Object.fromEntries(Object.entries(modes).map(([k, m]) => [k, m.rules]));
    const own = { campaign: "campaign", event: "event", tower: "tower", towerEvent: "towerEvent", expedition: "clubExpedition" } as const;
    for (const [k, d] of Object.entries(own)) expect(rules[k], k).toEqual({ ...PVE_RULES, defaults: BATTLE_DEFAULTS[d] });
    // the boss HUD: raids and club adventure boss rooms
    expect(rules.raid).toEqual({ ...PVE_RULES, bossHud: true, defaults: BATTLE_DEFAULTS.raid });
    expect(rules.expeditionBoss).toEqual({ ...PVE_RULES, bossHud: true, defaults: BATTLE_DEFAULTS.clubExpedition });
    expect(PVE_RULES.bossHud).toBe(false);
    expect(PVP_RULES.bossHud).toBe(false);
    expect(rules.arena).toEqual(PVP_RULES);
    expect(rules.tournament).toEqual({ ...PVP_RULES, allowEmotes: false, quitFeature: RETREAT.koth, defaults: BATTLE_DEFAULTS.koth });
    expect(rules.showdown).toEqual({ ...PVP_RULES, speedToggle: false, quitFeature: RETREAT.lta, quitReason: "LTA_BATTLE_QUIT_DISABLED", defaults: BATTLE_DEFAULTS.lta });
    expect(rules.clubWar).toEqual({ ...PVP_RULES, allowQuit: false, allowEmotes: false, quitFeature: RETREAT.pve, defaults: BATTLE_DEFAULTS.clubWar });
    for (const k of ["arena", "tournament", "showdown", "clubWar"]) expect(rules[k]!.allowPause, k).toBe(false);
  });

  test("forfeiting needs the mode's retreat feature unlocked for the player (not disabled)", () => {
    const p = (unlocked: number[], disabled: number[] = []) => create(PlayerSchema, { unlockedFeatures: unlocked.map(BigInt), disabledFeatures: disabled.map(BigInt) });
    expect(RETREAT).toEqual({ pve: 26, pvp: 46, koth: 47, lta: 59, socialPvp: 67 });
    expect(quitAllowed(PVE_RULES, p([RETREAT.pve], [RETREAT.pve]))).toBe(false);
    expect(quitAllowed(PVE_RULES, p([]))).toBe(false);
    expect(quitAllowed(PVE_RULES, p([RETREAT.pve]))).toBe(true);
    expect(quitAllowed({ ...PVP_RULES, allowQuit: false }, p([RETREAT.pvp]))).toBe(false);
  });

  test("a battle with more than one human player never pauses, whatever its mode names; nor one with an opponent", () => {
    const humans = (n: number) => create(BattleLib_BootstrapSchema, { players: [{ playerId: 1, isHuman: true }, { playerId: 2, isHuman: n > 1 }] });
    expect(battleScreenRules(PVE_RULES, humans(2)).allowPause).toBe(false);
    expect(battleScreenRules(PVE_RULES, humans(1))).toEqual(PVE_RULES);
    expect(battleScreenRules(PVE_RULES, humans(1), create(PlayerSchema, { username: "them" })).allowPause).toBe(false);
  });
});

describe("battle defaults", () => {
  const store = (v: Record<string, unknown>) => (k: string) => v[k];

  test("auto battle starts as last left where the mode keeps it; the modes against another side always start it off", () => {
    expect(startsOnAuto(BATTLE_DEFAULTS.campaign, store({ "autobattle-enabled": true }))).toBe(true);
    expect(startsOnAuto(BATTLE_DEFAULTS.event, store({ "autobattle-enabled": true }))).toBe(false);
    expect(startsOnAuto(BATTLE_DEFAULTS.pvp, store({ "autobattle-enabled-pvp": true }))).toBe(false);
    expect(startsOnAuto(BATTLE_DEFAULTS.raid, store({ "autobattle-enabled-raid": true }))).toBe(false);
    expect(keptAfter(BATTLE_DEFAULTS.pvp, true, true, 2)).toEqual([["autobattle-speed-pvp", 2]]);
    expect(keptAfter(BATTLE_DEFAULTS.tower, true, true, 1)).toEqual([["autobattle-enabled-tower", true], ["autobattle-speed-tower", 1]]);
  });

  test("the speed: the kept one with the speed button, else the mode's (the tournament of champions at the highest)", () => {
    expect(startSpeed(BATTLE_DEFAULTS.koth, true, store({}))).toBe(0);
    expect(startSpeed(BATTLE_DEFAULTS.koth, true, store({ "autobattle-speed-koth": 2 }))).toBe(2);
    expect(startSpeed(BATTLE_DEFAULTS.koth, true, store({ "autobattle-speed-koth": 3 }))).toBe(BATTLE_SPEEDS.length - 1);
    expect(startSpeed(BATTLE_DEFAULTS.koth, true, store({ "autobattle-speed-koth": 7 }))).toBe(0);
    expect(startSpeed(BATTLE_DEFAULTS.lta, false, store({}))).toBe(2);
    expect(keptAfter(BATTLE_DEFAULTS.lta, false, false, 2)).toEqual([]);
  });

  test("a loss plays the winners' victory in the modes against another side only", () => {
    const on = Object.entries(BATTLE_DEFAULTS).filter(([, d]) => d.victoryOnDefeat).map(([k]) => k).sort();
    expect(on).toEqual(["clubWar", "koth", "lta", "pvp"]);
  });
});
