import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { featureId } from "../../src/content/lockable-features";
import { HomeBattleSelectResponseSchema, LimitedTimeArenaSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyHomeBanners, arenaTimerEnd, bonusLootExpiry, HOME_BANNERS, homeBannerTexts, offerWallSpecial } from "../../src/screens/home-banners";
import { homeAsks, HOME_REQUEST_GATES } from "../../src/screens/home-requests";
import { READ_ONLY_RPCS } from "../../src/server-requests";
import { build, label, view } from "../support/ui-tree";

// The banners around the store and BATTLE on home, and which home answers home asks for.

const NOW = 1_000_000;
const DAY = 86_400;
const player = (features: string[], clubId = "") => create(PlayerSchema, { clubId, unlockedFeatures: features.map((f) => BigInt(featureId(f))) });
const loc = { t: (k: string) => k };
const arena = (start: number, end: number, closed: [number, number][] = []) =>
  create(LimitedTimeArenaSchema, { startTime: BigInt(start), endTime: BigInt(end), closedTimes: closed.map(([a, b]) => ({ closedStartTime: BigInt(a), closedEndTime: BigInt(b) })) });

describe("home's tile requests", () => {
  test("each only while its feature is unlocked, the club ones only in a club", () => {
    const p = player(["KOTH", "TOWER", "CLUB_WAR"]);
    expect(homeAsks(p, "home_koth")).toBe(true);
    expect(homeAsks(p, "home_get_raid_statuses")).toBe(false);
    expect(homeAsks(p, "home_club_war")).toBe(false); // no club
    expect(homeAsks(player(["CLUB_WAR"], "c1"), "home_club_war")).toBe(true);
    expect(homeAsks(player([], "c1"), "home_club_war")).toBe(false);
    expect(homeAsks(player([]), "home_battle_select")).toBe(true);
  });

  test("every gated request is one the client reads", () => {
    for (const [rpc, gate] of Object.entries(HOME_REQUEST_GATES)) expect(READ_ONLY_RPCS as readonly string[], rpc).toContain("inHome" in gate ? "home" : rpc);
  });
});

describe("the banners", () => {
  const tree = () =>
    view(
      "ui_view_homeview",
      build("HomeView", {
        [HOME_BANNERS.free]: [],
        [HOME_BANNERS.offerWallText]: [label("*2x OFFERS")],
        [HOME_BANNERS.bonusLootTimer]: [label("00d 00h")],
        [HOME_BANNERS.arenaTimer]: [label("00d 00h")],
      }),
    );

  test("the offer wall special running now", () => {
    const specials = [{ specialTextKey: "A", startTimestampS: NOW - 10, endTimestampS: NOW }, { specialTextKey: "B", startTimestampS: NOW - 10, endTimestampS: NOW + 10 }];
    expect(offerWallSpecial(specials, NOW)?.specialTextKey).toBe("B");
    expect(offerWallSpecial(specials, NOW + 10)).toBeNull();
  });

  test("bonus loot: its expiry when a mode has bonus loot, PvP's only with PvP unlocked", () => {
    const r = (modes: number, pvp: boolean) => create(HomeBattleSelectResponseSchema, { bonusLootExpireTimestamp: BigInt(NOW + DAY), bonusLootGameModeIds: Array.from({ length: modes }, (_, i) => BigInt(i + 1)), pvpHasBonusLoot: pvp });
    expect(bonusLootExpiry(r(1, false), player([]))).toBe(NOW + DAY);
    expect(bonusLootExpiry(r(0, false), player([]))).toBe(0);
    expect(bonusLootExpiry(r(0, true), player([]))).toBe(0);
    expect(bonusLootExpiry(r(0, true), player(["PVP"]))).toBe(NOW + DAY);
  });

  test("the arena timer: a running arena not regrouping, to its next regroup, else its end; none while the arenas are locked", () => {
    const p = player(["LIMITED_TIME_ARENA"]);
    expect(arenaTimerEnd([arena(NOW - DAY, NOW + 3 * DAY)], p, NOW)).toBe(NOW + 3 * DAY);
    expect(arenaTimerEnd([arena(NOW - DAY, NOW + 3 * DAY, [[NOW + DAY, NOW + 2 * DAY]])], p, NOW)).toBe(NOW + DAY);
    expect(arenaTimerEnd([arena(NOW - DAY, NOW + 3 * DAY, [[NOW - 10, NOW + 10]])], p, NOW)).toBeNull(); // regrouping
    expect(arenaTimerEnd([arena(NOW + 10, NOW + DAY)], p, NOW)).toBeNull(); // not started
    expect(arenaTimerEnd([arena(NOW - DAY, NOW + 3 * DAY)], player([]), NOW)).toBeNull();
  });

  test("bound: the offer wall's text, the timers while due; hidden until their answers come", () => {
    const t = tree();
    const p = player(["BONUS_LOOT_UI", "LIMITED_TIME_ARENA"]);
    applyHomeBanners(t, {}, p, NOW, loc);
    expect(homeBannerTexts(t)).toEqual({ free: false, offerWall: null, bonusLoot: null, arena: null });
    applyHomeBanners(t, { offerWall: { specialTextKey: "STORE_2X_OFFER_WALL" }, bonusLoot: NOW + DAY, arenas: [arena(NOW - DAY, NOW + 2 * DAY)] }, p, NOW, loc);
    const shown = homeBannerTexts(t);
    expect(shown.free).toBe(false); // no store answer yet
    applyHomeBanners(t, { store: { numAvailableFreeItems: 2 } }, p, NOW, loc);
    expect(homeBannerTexts(t).free).toBe(true);
    applyHomeBanners(t, { store: { numAvailableFreeItems: 0 } }, p, NOW, loc);
    expect(homeBannerTexts(t).free).toBe(false);
    expect(shown.offerWall).toBe("STORE_2X_OFFER_WALL");
    expect(shown.bonusLoot).not.toBeNull();
    expect(shown.arena).not.toBeNull();
    // past its time the bonus loot goes; without the feature it never shows
    applyHomeBanners(t, { bonusLoot: NOW - 1 }, p, NOW, loc);
    expect(homeBannerTexts(t).bonusLoot).toBeNull();
    applyHomeBanners(t, { bonusLoot: NOW + DAY }, player([]), NOW, loc);
    expect(homeBannerTexts(t).bonusLoot).toBeNull();
  });
});
