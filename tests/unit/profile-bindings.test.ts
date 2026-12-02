import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { avatarIcon, frameIcon } from "../../src/screens/avatar";
import { profileIcons, challengeMode, collectionCounts, editAcceptable, editDirty, groupedId, LIFETIME_CLUB_DONATIONS, ownedChoices, profileDecks, PVP_HIGHEST_SEASON_POINTS, pvpRankName, type EditModel } from "../../src/screens/profile-bindings";
import { challengeOpponent } from "../../src/screens/koth-challenge";

const loc = new Loc(new Map([["BRONZE", "Bronze"], ["GOLD", "Gold"]]));
const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        constants: [{}],
        unit: [{ id: 1, obtainable: true }, { id: 2, obtainable: true }, { id: 3, obtainable: false }, { id: 4, obtainable: true, isHidden: true }],
        spell: [{ id: 10, obtainable: true }, { id: 11, obtainable: true }],
        pvpRank: [{ id: 2, minScore: 1000, rankNameKey: "GOLD", icon: "icons_pvp/gold" }, { id: 1, minScore: 75, rankNameKey: "BRONZE", icon: "icons_pvp/bronze" }],
        inventoryItem: [
          { id: 100, type: "LIMITED_PIN", icon: "icons_pins/a" },
          { id: 101, type: "ACHIEVEMENT_PIN", icon: "icons_pins/b" },
          { id: 102, type: "LIMITED_PIN", icon: "icons_pins/c" },
          { id: 200, type: "PROFILE_FRAME", icon: "icons_misc/f", subData: { frameIcon: "profile_frames/f" } },
          { id: 13, type: "CURRENCY" },
          { id: 300, type: "CLUB_AVATAR", icon: "icons_clubs/owl" },
        ],
      }),
    },
    loc,
    ["unit", "spell", "pvpRank", "inventoryItem", "constants"],
  );

describe("profile", () => {
  test("the icons a profile shows: the club's badge (in a club) and the league the season's trophies reach (with trophies)", async () => {
    const gd = await gamedata();
    const p = (init: Parameters<typeof create<typeof PlayerSchema>>[1]) => create(PlayerSchema, init);
    expect(profileIcons(gd, p({ clubName: "Owls", clubAvatarId: 300n, pvpScore: { currentSeasonScore: 1200n } }))).toEqual({ club: "icons_clubs/owl", league: "icons_pvp/gold" });
    expect(profileIcons(gd, p({ clubAvatarId: 300n, pvpScore: { currentSeasonScore: 80n } }))).toEqual({ club: "", league: "icons_pvp/bronze" });
    expect(profileIcons(gd, p({}))).toEqual({ club: "", league: "" });
  });

  test("a player id in groups of four", () => {
    expect(groupedId("1A2B3C4D")).toBe("1A2B 3C4D");
    expect(groupedId("ABC")).toBe("ABC");
  });

  test("the league a score reaches; none below the lowest", async () => {
    const gd = await gamedata();
    expect(pvpRankName(gd, 0n, loc)).toBeNull();
    expect(pvpRankName(gd, 75n, loc)).toBe("Bronze");
    expect(pvpRankName(gd, 5000n, loc)).toBe("Gold");
  });

  test("collection counts: owned of the obtainable characters and spells, talismans owned of all", async () => {
    const gd = await gamedata();
    const p = create(PlayerSchema, {
      unitInventory: [{ definitionId: 1n }],
      spellInventory: [{ definitionId: 10n }, { definitionId: 11n }],
      itemInventory: [{ id: 100n, count: 1n }, { id: 102n, count: 0n }, { id: 200n, count: 1n }],
    });
    expect(collectionCounts(gd, p)).toEqual({ units: "1 / 2", spells: "2 / 2", pins: "1 / 3" });
    expect(ownedChoices(gd, p, "avatars")).toEqual([100n]);
    expect(ownedChoices(gd, p, "frames")).toEqual([200n]);
    expect(avatarIcon(gd, 100n)).toBe("icons_pins/a");
    expect(frameIcon(gd, 200n)).toBe("profile_frames/f");
    expect(avatarIcon(gd, 999n)).toBeUndefined();
  });

  test("ACCEPT only after a change", () => {
    const m: EditModel = { name: "Ann", avatarId: 1n, frameId: 0n, tab: "avatars", avatars: [], frames: [], saved: { name: "Ann", avatarId: 1n, frameId: 0n } };
    expect(editDirty(m)).toBe(false);
    m.avatarId = 2n;
    expect(editDirty(m)).toBe(true);
    expect(editAcceptable(m)).toBe(false); // "Ann": under 4 characters
    for (const [name, ok] of [["Anne", true], ["x".repeat(14), true], ["x".repeat(15), false], ["x".repeat(20), false]] as const) expect(editAcceptable({ ...m, name })).toBe(ok);
  });

  test("the profile's stats: the best arena score this season and the club donations (the game's stat numbers)", () => {
    expect(PVP_HIGHEST_SEASON_POINTS).toBe(36n);
    expect(LIFETIME_CLUB_DONATIONS).toBe(37n);
  });

  test("saved squads: one deck per game mode with units, in the squad's order, with the units' and spells' power", async () => {
    const gd = await gamedata();
    const p = create(PlayerSchema, {
      unitInventory: [
        { definitionId: 1n, powerRating: 100n, level: 3n },
        { definitionId: 2n, powerRating: 200n, level: 5n },
      ],
      spellInventory: [{ definitionId: 10n, powerRating: 7n, level: 2n }],
      squadSelections: [
        { gameMode: 9, slot: 0n, unitIds: [2n, 1n], spellIds: [10n], leaderUnitId: 1n },
        { gameMode: 8, slot: 0n, unitIds: [1n], spellIds: [] },
        { gameMode: 4, slot: 0n, unitIds: [], spellIds: [10n] },
      ],
    });
    const decks = profileDecks(p, gd);
    expect([...decks.keys()].sort()).toEqual([8, 9]);
    expect(decks.get(9)!.units.map((u) => u.definitionId)).toEqual([2n, 1n]);
    expect(decks.get(9)!.power).toBe(307n);
    expect(decks.get(8)!.power).toBe(100n);
    // the challenge row marks the squad's leader and shows no rank
    const row = challengeOpponent(p, 9, gd)!;
    expect(row.units.map((u) => u.leader)).toEqual([false, true]);
    expect(row.rank).toBeNull();
    expect(row.power).toBe(307n);
  });

  test("CHALLENGE: a friend's or club mate's tournament defense, else their tournament attack", () => {
    const both = create(PlayerSchema, { squadSelections: [{ gameMode: 8 }, { gameMode: 9 }] });
    const attack = create(PlayerSchema, { squadSelections: [{ gameMode: 4 }, { gameMode: 8 }] });
    const none = create(PlayerSchema, { squadSelections: [{ gameMode: 4 }] });
    expect(challengeMode(both, true)).toBe(9);
    expect(challengeMode(attack, true)).toBe(8);
    expect(challengeMode(none, true)).toBeNull();
    expect(challengeMode(both, false)).toBeNull();
  });
});
