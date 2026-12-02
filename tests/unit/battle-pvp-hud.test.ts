import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyPvpHud, PVP_HUD, PVP_PLAYER, pvpHudPlayer, pvpHudTexts } from "../../src/screens/battle-pvp-hud";
import { build, label, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["PVP_BATTLE_HUD_NO_CLUB", "<color=#b0a6b9>NO CLUB"]]));

describe("the players' HUD", () => {
  test("names, clubs (NO CLUB without one) and avatar images of both players", async () => {
    const gd = await Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 5, icon: "icons/pin5" }, { id: 9, icon: "", subData: { frameIcon: "icons/frame9" } }] }) }, loc, ["inventoryItem"]);
    const me = pvpHudPlayer(create(PlayerSchema, { username: "Me", clubName: "Club A", avatarId: 5n, profileFrameId: 9n }), loc, gd);
    const them = pvpHudPlayer(create(PlayerSchema, { username: "Them" }), loc, gd);
    expect(me).toEqual({ name: "Me", club: "Club A", avatar: "icons/pin5", frame: "icons/frame9" });
    expect(them).toEqual({ name: "Them", club: "<color=#b0a6b9>NO CLUB", avatar: "", frame: "" }); // drawn in its colour

    const spec: Record<string, ReturnType<typeof raw>[]> = {};
    for (const c of [PVP_HUD.one, PVP_HUD.two]) {
      spec[`${c}/${PVP_PLAYER.avatar}`] = [raw()];
      spec[`${c}/${PVP_PLAYER.frame}`] = [raw()];
      spec[`${c}/${PVP_PLAYER.name}`] = [label("PLAYERNAME1234")];
      spec[`${c}/${PVP_PLAYER.club}`] = [label("CLUBNAMEHERE1234")];
    }
    const v = view("ui_view_pvpbattlehudview", build("PvpBattleHudView", spec));
    applyPvpHud(v, { one: me, two: them }, new Map([["icons/pin5", { bundle: "b", pathId: 1n }]]));
    expect(pvpHudTexts(v)).toEqual({ one: { name: "Me", club: "Club A" }, two: { name: "Them", club: "NO CLUB" } });
    expect(v.root.find(`${PVP_HUD.one}/${PVP_PLAYER.avatar}`).active).toBe(true);
    expect(v.root.find(`${PVP_HUD.one}/${PVP_PLAYER.frame}`).active).toBe(false);
    expect(v.root.find(`${PVP_HUD.two}/${PVP_PLAYER.avatar}`).active).toBe(false);
  });
});
