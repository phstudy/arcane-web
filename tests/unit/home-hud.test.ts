import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import { Loc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import { applyHomeVip, HOME_VIP } from "../../src/screens/home-hud";
import { bindPlayerXp, playerXpModel, xpContainers, xpProgress } from "../../src/screens/player-xp";
import { textOf, type ImageRef } from "../../src/ui/tree";
import { build, label, other, raw, view } from "../support/ui-tree";

// The home screen's player widgets: the XP bar, the VIP button (the chat preview is chat-preview.ts).

const PVE = 900;
const GRAND = 901;
const tables = {
  constants: [
    {
      energyIds: { pve: { itemId: PVE, energyConstants: 1 }, grandCampaign: { itemId: GRAND, energyConstants: 2 } },
      playerLevelTable: { xpInventoryItem: 30, levels: [{ xpRequired: 0 }, { xpRequired: 0 }, { xpRequired: 8 }, { xpRequired: 20 }] },
    },
  ],
  energyConstants: [
    { id: 1, levelConstants: [{ generatedCap: 0 }, { generatedCap: 50 }, { generatedCap: 60 }, { generatedCap: 150 }] },
    { id: 2, levelConstants: [{ generatedCap: 5 }, { generatedCap: 10 }] },
  ],
};
const gd = () => Gamedata.load({ tables: async () => tables }, new Loc(new Map()), ["constants", "energyConstants"]);
const player = (fields: { level?: number; features?: string[]; items?: Record<number, number>; vip?: number; clubId?: string } = {}): Player =>
  create(PlayerSchema, {
    level: BigInt(fields.level ?? 1),
    unlockedFeatures: (fields.features ?? []).map((f) => BigInt(featureId(f))),
    itemInventory: Object.entries(fields.items ?? {}).map(([id, count]) => create(InventoryItemSchema, { id: BigInt(id), count: BigInt(count) })),
    vipExpireTimestamp: BigInt(fields.vip ?? 0),
    clubId: fields.clubId ?? "",
  });

test("the XP bar fills with the XP held of the next level's need, full at the last level", async () => {
  const g = await gd();
  expect(xpProgress(g, player({ level: 1, items: { 30: 4 } }))).toEqual({ fill: 0.5, next: { held: 4, needed: 8 } });
  expect(xpProgress(g, player({ level: 2, items: { 30: 5 } })).fill).toBe(0.25);
  expect(xpProgress(g, player({ level: 3, items: { 30: 5 } }))).toEqual({ fill: 1, next: null });
});

test("an XP container shows the avatar and frame its fields name, the fill and the XP label; the profile shows its progress", async () => {
  const g = await gd();
  const img = () => ({ ...other("Image"), kind: "Image", fillAmount: 1 }) as never;
  const root = build("V", {
    "-Info/Progress BG/Progress Fill": [img()],
    "Info/Xp Label": [label("")],
    "Info/Level": [label("")],
    "Info/PlayerAvatar/Avatar": [raw()],
    "Info/PlayerAvatar/Frame": [raw()],
  });
  const info = root.find("Info");
  const ids: Record<string, string> = { _progressBar: "Progress BG", _playerLevelProgressFillImage: "Progress BG/Progress Fill", _xpProgressLabel: "Xp Label", _playerLevelLabel: "Level", _playerAvatar: "PlayerAvatar" };
  info.components.push(other("PlayerXpContainer", { nodeRefs: Object.fromEntries(Object.keys(ids).map((f) => [f, `#${f}`])) }));
  for (const [f, path] of Object.entries(ids)) info.find(path).refIds = [`#${f}`];
  const avatar = info.find("PlayerAvatar");
  avatar.components.push(other("PlayerAvatar", { nodeRefs: { _avatar: "#a", _frame: "#f" } }));
  avatar.find("Avatar").refIds = ["#a"];
  avatar.find("Frame").refIds = ["#f"];
  expect(xpContainers(root)).toEqual([info]);
  const pic = { bundle: "icons", pathId: 7n } as unknown as ImageRef;
  const m = { ...playerXpModel(g, player({ level: 1, items: { 30: 2 } }), new Map()), avatar: pic };
  bindPlayerXp(root, info, m, new Loc(new Map([["PLAYER_LEVEL_MAX", "MAX"]])), true);
  expect(textOf(info.find("Xp Label"))).toBe("2 / 8");
  expect(info.find("Progress BG").active).toBe(true);
  expect((info.find("Progress BG/Progress Fill").components[0] as { fillAmount: number }).fillAmount).toBe(0.25);
  expect(info.find("PlayerAvatar/Avatar").active).toBe(true);
  expect(info.find("PlayerAvatar/Frame").active).toBe(false); // no frame: its image stays off
  bindPlayerXp(root, info, { ...m, xp: { fill: 1, next: null } }, new Loc(new Map([["PLAYER_LEVEL_MAX", "MAX"]])), false);
  expect([textOf(info.find("Xp Label")), info.find("Xp Label").active, info.find("Progress BG").active]).toEqual(["MAX", false, false]);
});

const loc = new Loc(new Map([["TIME_DAYS_HOURS", "{0}d {1}h"]]));
const homeView = () =>
  view("ui_view_homeview", build("HomeView", { [HOME_VIP.container]: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never)], [HOME_VIP.button]: [], [HOME_VIP.timer]: [label("00d 00h")], [HOME_VIP.get]: [label("JOIN NOW")] }));

test("VIP: hidden while locked; JOIN NOW at half opacity without VIP; the time left at full with it", () => {
  const v = homeView();
  applyHomeVip(v, player(), 1000, loc);
  expect(v.root.find(HOME_VIP.container).active).toBe(false);
  applyHomeVip(v, player({ features: ["VIP"] }), 1000, loc);
  expect(v.root.find(HOME_VIP.container).active).toBe(true);
  expect(v.root.find(HOME_VIP.get).active).toBe(true);
  expect(v.root.find(HOME_VIP.timer).active).toBe(false);
  expect((v.root.find(HOME_VIP.container).components[0] as { alpha: number }).alpha).toBe(0.5);
  applyHomeVip(v, player({ features: ["VIP"], vip: 1000 + 86400 + 3600 }), 1000, loc);
  expect(v.root.find(HOME_VIP.get).active).toBe(false);
  expect(v.root.find(HOME_VIP.timer).active).toBe(true);
  expect((v.root.find(HOME_VIP.container).components[0] as { alpha: number }).alpha).toBe(1);
});
