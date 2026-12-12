import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { TILE_GLOW } from "../../src/screens/campaign-marker";
import type { CampaignCard, CampaignMap, MapNode } from "../../src/screens/campaign-data";
import {
  applyCampaignBindings,
  applySelectorBindings,
  CARD,
  CARD_HIDDEN,
  campaignTexts,
  MAP_BUTTON,
  mapStartOffset,
  SELECTOR,
  selectorTexts,
  SHOWCASE_HIDDEN,
  TILE,
  TILE_HIDDEN,
  TILE_PLATFORM,
  tileOf,
  VIEW,
  SUPPORT,
  BONUS_INFO,
  TILE_BONUS,
  WORLD,
} from "../../src/screens/campaign-bindings";
import type { ImageRef, UiNode } from "../../src/ui/tree";
import { CHEST, chestTexts, chestTileOf, type Chest } from "../../src/screens/campaign-chests";
import { build, image, label, other, raw, view } from "../support/ui-tree";

// The campaign selector and a campaign's map bound to gamedata and progress: synthetic views with the paths of the v29
// prefabs (ui_view_campaignselectorview, ui_view_campaignview, a campaign world cmp_*/world and its tile prefab).

const loc = new Loc(new Map([["CAMPAIGNS", "CAMPAIGNS"], ["HEROCAMPAIGN_NAME", "HERO CAMPAIGN"], ["GRANDCAMPAIGN_NAME", "GRAND CAMPAIGN"], ["CAMPAIGN_GROUP_MAIN", "MAIN"], ["CAMPAIGN_GROUP_SIDE", "SIDE"], ["CAMPAIGN_MAP_TITLE", "STAGE {0}"], ["CAMPAIGN_REQUIRES_LEVEL", "REQUIRES LEVEL {0}"], ["VILLAINCAMPAIGN_NAME", "VILLAINS"], ["1-A", "1-A"], ["1-B", "1-B"], ["2-A", "2-A"], ["2-BOSS", "2-B"]]));
const ref = (n: number): ImageRef => ({ bundle: "icons", pathId: BigInt(n) });
const ICONS = new Map<string, ImageRef>([
  ["img/hero", ref(1)],
  ["img/grand", ref(2)],
  ["item/xp", ref(3)],
  ["star/main", ref(4)],
  ["star/side", ref(5)],
  ["group/main", ref(6)],
  ["energy/pve", ref(7)],
]);
const textOf = (n: UiNode) => (n.component("Text") as { text: string }).text;
const tex = (n: UiNode) => n.component("RawImage")?.texture?.pathId;

describe("campaign selector", () => {
  function selector() {
    const card = build("CampaignSelectorListItem", {
      [CARD.image]: [raw()],
      [CARD.locked]: [],
      [CARD.lockBar]: [image()],
      [`-${CARD.lockText}`]: [label("LOCKED REASON")],
      [CARD.starsLabel]: [label("000 / 000")],
      [CARD.starIcon]: [raw()],
      [CARD.name]: [label()],
      ...Object.fromEntries(CARD_HIDDEN.map((h) => [h.path, []])),
      [CARD.bonusOpen]: [],
      [CARD.bonusLocked]: [],
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`${CARD.rewards}/Showcase Item ${i}/InventoryItemIconWidget/Icon`, [raw()]])),
      ...Object.fromEntries([0, 1, 2, 3].flatMap((i) => SHOWCASE_HIDDEN.map((h) => [`${CARD.rewards}/Showcase Item ${i}/${h.path}`, [image()]]))),
    });
    const tab = build("CampaignGroupTab", { [`${"Text Layout"}/Title`]: [label("ADVENTURE")], "Text Layout/Small Icon": [raw()] });
    const root = build("CampaignSelectorView", {
      [SELECTOR.title]: [label("*CAMPAIGNS")],
      [SELECTOR.tabs]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "v:2" } })],
      [`${SELECTOR.tabs}/Viewport/Content`]: [],
      [SELECTOR.cards]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "v:1" } })],
      [`${SELECTOR.cards}/Viewport/Content`]: [],
      [`${SELECTOR.stars}/BG`]: [],
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`${SELECTOR.stars}/CurrentStarsWidget${i ? ` (${i})` : ""}`, [other("StarCountWidget")]])),
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`${SELECTOR.stars}/CurrentStarsWidget${i ? ` (${i})` : ""}/Icon`, [raw()]])),
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`${SELECTOR.stars}/CurrentStarsWidget${i ? ` (${i})` : ""}/Count`, [label("0000")]])),
    });
    return view("ui_view_campaignselectorview", root, { "v:1": card, "v:2": tab });
  }
  const cards: CampaignCard[] = [
    { id: 7, nameKey: "GRANDCAMPAIGN_NAME", image: "img/grand", showcaseItems: [], world: "cmp_grand_campaign/world", unlocked: false, requiredLevel: 65, stars: 0, maxStars: 3, bonus: true },
    { id: 8, nameKey: "VILLAINCAMPAIGN_NAME", image: "img/grand", showcaseItems: [], world: "cmp_villain/world", unlocked: false, requiredLevel: 0, stars: 0, maxStars: 3 },
    { id: 16, nameKey: "HEROCAMPAIGN_NAME", image: "img/hero", showcaseItems: [30, 99], world: "cmp_hero/world", unlocked: true, requiredLevel: 0, stars: 5, maxStars: 12, bonus: true },
  ];
  const data = {
    groups: [
      { id: 1, nameKey: "CAMPAIGN_GROUP_MAIN", icon: "group/main" },
      { id: 2, nameKey: "CAMPAIGN_GROUP_SIDE", icon: "group/side" },
    ],
    cards,
    totals: [
      { starType: 10, icon: "star/main", count: 6 },
      { starType: 11, icon: "star/side", count: 0 },
    ],
    starIcon: () => "star/main",
    itemIcon: (id: number) => (id === 30 ? "item/xp" : undefined),
  };

  test("one card per campaign: name, picture, stars won of all, the lock, the showcase rewards; placeholders hidden", () => {
    const v = selector();
    applySelectorBindings(v, data, loc, ICONS);
    expect(textOf(v.root.find(SELECTOR.title))).toBe("CAMPAIGNS");
    expect(selectorTexts(v)).toEqual([
      { name: "GRAND CAMPAIGN", stars: "0 / 3", locked: true },
      { name: "VILLAINS", stars: "0 / 3", locked: true },
      { name: "HERO CAMPAIGN", stars: "5 / 12", locked: false },
    ]);
    const [grand, villains, hero] = v.root.find(`${SELECTOR.cards}/Viewport/Content`).children as [UiNode, UiNode, UiNode];
    // a locked campaign's banner says the level it needs; one locked by the server's own rule shows the lock alone
    expect([grand.find(CARD.lockText).active, textOf(grand.find(CARD.lockText)), grand.find(CARD.lockBar).active]).toEqual([true, "REQUIRES LEVEL 65", true]);
    expect([villains.find(CARD.lockText).active, villains.find(CARD.lockBar).active]).toEqual([false, false]);
    expect(tex(hero.find(CARD.image))).toBe(1n);
    expect(tex(hero.find(CARD.starIcon))).toBe(4n);
    const rewards = hero.find(CARD.rewards).children;
    expect(rewards.map((r) => r.active)).toEqual([true, false, false, false]); // the second item has no icon: hidden
    expect(tex(rewards[0]!.find("InventoryItemIconWidget/Icon"))).toBe(3n);
    for (const h of CARD_HIDDEN) expect(hero.find(h.path).active, h.path).toBe(false);
    // a bonus loot: the first banner on an open campaign, the second on a locked one; none without
    expect([hero, grand, villains].map((c) => [c.find(CARD.bonusOpen).active, c.find(CARD.bonusLocked).active])).toEqual([[true, false], [false, true], [false, false]]);
    for (const r of rewards) for (const h of SHOWCASE_HIDDEN) expect(r.find(h.path).active, h.path).toBe(false);
  });

  test("one tab per group, and the star totals per star type (the widgets left over hidden)", () => {
    const v = selector();
    applySelectorBindings(v, data, loc, ICONS);
    const tabs = v.root.find(`${SELECTOR.tabs}/Viewport/Content`).children;
    expect(tabs.map((t) => textOf(t.find("Text Layout/Title")))).toEqual(["MAIN", "SIDE"]);
    expect(tex(tabs[0]!.find("Text Layout/Small Icon"))).toBe(6n);
    expect(tabs[1]!.find("Text Layout/Small Icon").active).toBe(false); // icon not located
    const widgets = v.root.find(SELECTOR.stars).children.slice(1);
    expect(widgets.map((w) => [w.active, textOf(w.find("Count"))])).toEqual([
      [true, "6"],
      [true, "0"],
      [false, "0000"],
      [false, "0000"],
    ]);
  });
});

describe("campaign map", () => {
  const node = (mapIndex: number, nodeIndex: number, nameKey: string, unlocked: boolean, stars: number, finalBoss = false, bossMarker = false): MapNode => ({
    ident: { campaignId: 16, mapIndex, nodeIndex, battleIndex: 0 },
    nameKey,
    unlocked,
    stars,
    energy: { itemId: 1, count: 6 },
    finalBoss,
    bossMarker,
    restriction: 0,
    attempts: nameKey === "1-B" ? 2 : null,
  });
  const maps: CampaignMap[] = [
    { index: 0, nodes: [node(0, 0, "1-A", true, 3), node(0, 1, "1-B", true, 1, false, true)], unlocked: true, stars: 4, maxStars: 6 },
    { index: 1, nodes: [node(1, 0, "2-A", true, 0), node(1, 1, "2-BOSS", false, 0, true)], unlocked: true, stars: 0, maxStars: 6 },
    { index: 2, nodes: [node(2, 0, "3-A", false, 0)], unlocked: false, stars: 0, maxStars: 3 },
  ];
  function tile(name: string) {
    return build(name, {
      [TILE.title]: [label("00-E\nELITE")],
      [TILE.lock]: [],
      [TILE.boss]: [],
      [TILE_GLOW]: [image()],
      [TILE_PLATFORM]: [raw()],
      [TILE.energy]: [],
      [TILE.attemptsLabel]: [label("9")],
      ...Object.fromEntries(TILE.emptyStars.map((p) => [p, [image()]])),
      ...Object.fromEntries(TILE.stars.map((p) => [p, [raw()]])),
      ...Object.fromEntries(TILE_HIDDEN.map((h) => [h.path, []])),
      [TILE_BONUS]: [],
    });
  }
  function chestTile() {
    const spec: Record<string, ReturnType<typeof raw>[]> = { [CHEST.title]: [label("PRIZE")] };
    for (const r of [CHEST.unclaimed, CHEST.claimable, CHEST.claimed]) for (const p of [CHEST.chest, CHEST.custom]) spec[`${r}/${p}`] = [raw()];
    for (const p of ["Main Container/Campaign3DReward", "Main Container/Node", "Main Container/vfx_ui_tile_reward_collect_01", "Main Container/Claimable/vfx_ui_tile_reward_l_01", "Main Container/Claimed/Node"]) spec[p] = [];
    return build("CampaignRewardTile", spec);
  }
  function views() {
    const button = build("Map Button Archetype", { [MAP_BUTTON.stage]: [label("STAGE 1")], [MAP_BUTTON.stars]: [label("000 / 100")], [MAP_BUTTON.starIcon]: [raw()], [MAP_BUTTON.lock]: [], [MAP_BUTTON.lockNumber]: [label("8")] });
    const campaign = build("CampaignView", {
      [VIEW.title]: [label("HERO CAMPAIGN / HARD")],
      [VIEW.mapButtons]: [],
      [BONUS_INFO]: [],
      [VIEW.store]: [],
      [VIEW.roster]: [],
      [SUPPORT.root]: [],
      [`${SUPPORT.request}/Text`]: [label("*REQUEST REFRESH")],
      [SUPPORT.claim]: [],
      [SUPPORT.timer]: [],
    });
    campaign.find(VIEW.mapButtons).children = [button];
    const markers = ["1-1", "1-2", "1-Reward", "1-1 H", "2-1", "2-2", "3-1", "-2-7"];
    const world = build("world", {
      ...Object.fromEntries(markers.map((m) => [`${m.startsWith("-") ? "-" : ""}${WORLD.content}/${m.replace(/^-/, "")}`, [other("CampaignBattleTileMarker")]])),
      [WORLD.lockIndicator]: [],
    });
    world.components.push(other("CampaignWorld", { prefabRefs: { _campaignWorldBattleNodeArchetype: "s:1", _campaignWorldBossBattleNodeArchetype: "s:2", _campaignWorldRewardNodeArchetype: "s:3" } }));
    world.find(`${WORLD.content}/1-1`).rect!.anchoredPosition.x = 277;
    world.find(`${WORLD.content}/2-1`).rect!.anchoredPosition.x = 2683;
    return { campaign: view("ui_view_campaignview", campaign), world: view("cmp_hero", world, { "s:1": tile("CampaignBattleTile"), "s:2": tile("CampaignBossBattleTile"), "s:3": chestTile() }) };
  }
  const data = { nameKey: "HEROCAMPAIGN_NAME", maps, selected: 1, starIcon: "star/main", energyIcon: "energy/pve" };

  test("the Elite path's tiles stand on the \"… H\" markers; a map's chest on its reward marker, in its state", () => {
    const { campaign, world } = views();
    const elite: CampaignMap[] = [{ index: 0, nodes: [{ ...node(0, 0, "1-A", true, 2), elite: true }], unlocked: true, stars: 2, maxStars: 3 }];
    const chests: Chest[] = [{ mapIndex: 0, elite: false, activityId: 5n, state: "claimable", rewardAsset: "" }];
    applyCampaignBindings(campaign, world, { ...data, elite, chests }, loc, ICONS);
    const h = tileOf(world, elite[0]!.nodes[0]!.ident, true);
    expect(TILE.stars.filter((p) => h.find(p).active).length).toBe(2);
    expect(chestTexts(world, WORLD.content, chests)).toEqual([{ marker: "1-Reward", state: "claimable" }]);
    // the chest's marker is a tile marker too: the battle tiles read back leave it out
    expect(campaignTexts(campaign, world).tiles.map((t) => t.marker)).not.toContain("1-Reward");
    const t = chestTileOf(world, WORLD.content, chests[0]!)!;
    // the state's chest picture is the reward camera's render target (the 3D chest drawn under the view), not the view's 3D object
    const chest = t.find(`${CHEST.claimable}/${CHEST.chest}`);
    expect([chest.active, chest.component("RawImage")?.renderTarget, chest.component("RawImage")?.texture, t.find("Main Container/Campaign3DReward").active]).toEqual([true, true, null, false]);
    expect(h.find(TILE_PLATFORM).component("RawImage")?.renderTarget).toBe(true);
  });

  test("the title, one map button per map (stage, stars, or the lock for a map not reached), placeholders hidden", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, data, loc, ICONS);
    const t = campaignTexts(campaign, world);
    expect(t.title).toBe("HERO CAMPAIGN");
    expect(t.maps).toEqual([
      { stage: "STAGE 1", stars: "4 / 6", locked: false },
      { stage: "STAGE 2", stars: "0 / 6", locked: false },
      { stage: "STAGE 3", stars: "0 / 3", locked: true },
    ]);
    // no bonus loot running: no info button
    expect(campaign.root.find(BONUS_INFO).active).toBe(false);
    expect(world.root.find(WORLD.lockIndicator).active).toBe(false);
  });

  test("the store button shows only for a campaign with a store tab the store has now (most campaigns: none, as the game hides it)", () => {
    const none = views();
    applyCampaignBindings(none.campaign, none.world, data, loc, ICONS);
    expect(none.campaign.root.find(VIEW.store).active).toBe(false);
    const empty = views();
    applyCampaignBindings(empty.campaign, empty.world, { ...data, storeTabs: [] }, loc, ICONS);
    expect(empty.campaign.root.find(VIEW.store).active).toBe(false);
    const some = views();
    applyCampaignBindings(some.campaign, some.world, { ...data, storeTabs: [7n] }, loc, ICONS);
    expect(some.campaign.root.find(VIEW.store).active).toBe(true);
  });

  test("the club support button asks for the campaign's energy (its request button, no claim, no timer); none for a campaign whose energy has no club support", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, { ...data, supportRequest: "CLUB_SUPPORT_REQUEST_BTN_GRAND_ENERGY_REQUEST" }, loc, ICONS);
    expect(campaignTexts(campaign, world).supportRequest).toBe("CLUB_SUPPORT_REQUEST_BTN_GRAND_ENERGY_REQUEST");
    expect([SUPPORT.claim, SUPPORT.timer].map((p) => campaign.root.find(p).active)).toEqual([false, false]);
    const none = views();
    applyCampaignBindings(none.campaign, none.world, { ...data, supportRequest: null }, loc, ICONS);
    expect(campaignTexts(none.campaign, none.world).supportRequest).toBeNull();
  });

  test("a tile on each node's marker (the boss tile for a boss): name, stars, lock, energy; other markers stay empty", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, data, loc, ICONS);
    expect(campaignTexts(campaign, world).tiles).toEqual([
      { marker: "1-1", name: "1-A", stars: 3, locked: false },
      { marker: "1-2", name: "1-B", stars: 1, locked: false },
      { marker: "2-1", name: "2-A", stars: 0, locked: false },
      { marker: "2-2", name: "2-B", stars: 0, locked: true },
      { marker: "3-1", name: "3-A", stars: 0, locked: true },
    ]);
    const boss = tileOf(world, maps[1]!.nodes[1]!.ident);
    expect(boss.name).toBe("CampaignBossBattleTile");
    expect(tileOf(world, maps[0]!.nodes[0]!.ident).name).toBe("CampaignBattleTile");
    // the daily attempts left show on an attempt-limited node only
    const limited = tileOf(world, maps[0]!.nodes[1]!.ident);
    expect([limited.find(TILE.attempts).active, textOf(limited.find(TILE.attemptsLabel)), tileOf(world, maps[0]!.nodes[0]!.ident).find(TILE.attempts).active]).toEqual([true, "2", false]);
    for (const h of TILE_HIDDEN) expect(boss.find(h.path).active, h.path).toBe(false);
    for (const m of ["1-Reward", "1-1 H"]) expect(world.root.find(`${WORLD.content}/${m}`).children).toHaveLength(0);
  });

  test("bonus loot: the BONUS banner on the tiles whose preview drops a boosted item, the info button while one runs", () => {
    const { campaign, world } = views();
    const withBonus = maps.map((m, i) => (i === 0 ? { ...m, nodes: m.nodes.map((n, j) => ({ ...n, bonusLoot: j === 1 })) } : m));
    applyCampaignBindings(campaign, world, { ...data, maps: withBonus, bonusLoot: true }, loc, ICONS);
    expect(withBonus[0]!.nodes.map((n) => tileOf(world, n.ident).find(TILE_BONUS).active)).toEqual([false, true]);
    expect(campaign.root.find(BONUS_INFO).active).toBe(true);
  });

  test("a filled star is the campaign's star icon (the prefab's star is an empty RawImage, which draws white); without the icon no star shows", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, data, loc, ICONS);
    const first = tileOf(world, maps[0]!.nodes[0]!.ident);
    expect(TILE.stars.map((p) => tex(first.find(p)))).toEqual([4n, 4n, 4n]);
    const second = tileOf(world, maps[0]!.nodes[1]!.ident);
    expect(second.find(TILE.stars[0]).active).toBe(true);
    expect(tex(second.find(TILE.stars[0]))).toBe(4n);

    const bare = views();
    applyCampaignBindings(bare.campaign, bare.world, data, loc, new Map());
    expect(campaignTexts(bare.campaign, bare.world).tiles.every((t) => t.stars === 0)).toBe(true);
  });

  test("the boss marker follows the server's preview, not the final boss tile", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, data, loc, ICONS);
    const marker = (m: number, n: number) => tileOf(world, maps[m]!.nodes[n]!.ident).find(TILE.boss).active;
    expect([marker(0, 0), marker(0, 1), marker(1, 1)]).toEqual([false, true, false]);
  });

  test("earned stars filled over the always-shown empty ones; a locked tile shows the lock and no stars at all; the energy cost locked or not", () => {
    const { campaign, world } = views();
    applyCampaignBindings(campaign, world, data, loc, ICONS);
    const t = (m: number, n: number) => tileOf(world, maps[m]!.nodes[n]!.ident);
    const one = t(0, 1);
    expect(one.find(TILE.starsRoot).active).toBe(true);
    expect(TILE.stars.map((p) => one.find(p).active)).toEqual([true, false, false]);
    expect(TILE.emptyStars.map((p) => one.find(p).active)).toEqual([true, true, true]);
    expect(one.find(TILE.lock).active).toBe(false);
    const locked = t(1, 1);
    expect(locked.find(TILE.starsRoot).active).toBe(false);
    expect(locked.find(TILE.lock).active).toBe(true);
    expect(locked.find(TILE.energy).active).toBe(true);
    expect(one.find(TILE.energy).active).toBe(true);
  });

  test("a map starts where its first marker is, counted from the first map's", () => {
    const { world } = views();
    expect(mapStartOffset(world, 0)).toBe(0);
    expect(mapStartOffset(world, 1)).toBe(2683 - 277);
  });
});
