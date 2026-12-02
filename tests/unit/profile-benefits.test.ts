import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { InventoryItemSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyBenefits, badgeTap, benefitIcons, benefitsOf, BENEFITS, benefitTexts, passTappable } from "../../src/screens/profile-benefits";
import type { Season } from "../../src/screens/passport-data";
import { build, label, view } from "../support/ui-tree";

// The profile's VIP and passholder badges.

const NOW = 1_000_000;
const GOLD = 9001;
const PLATINUM = 9002;
const season = { passportItem: GOLD, platinumItem: PLATINUM, end: NOW + 3 * 86_400 } as Season;
const gd = { byId: () => new Map([[GOLD, { icon: "icons/gold" }], [PLATINUM, { icon: "icons/platinum" }]]) } as never;
const loc = { t: (k: string) => k };
const player = (o: { vip?: number; items?: number[]; visible?: boolean } = {}) =>
  create(PlayerSchema, { vipExpireTimestamp: BigInt(o.vip ?? 0), areActiveBenefitsVisible: o.visible ?? false, itemInventory: (o.items ?? []).map((id) => create(InventoryItemSchema, { id: BigInt(id), count: 1n })) });

const side = (root: string) => ({
  [`${root}/${BENEFITS.vip}/${BENEFITS.expiresIn}`]: [label()],
  [`${root}/${BENEFITS.vip}/${BENEFITS.expiry.vip}`]: [label()],
  [`${root}/${BENEFITS.vip}/${BENEFITS.expired}`]: [label()],
  [`${root}/${BENEFITS.passport}/${BENEFITS.expiresIn}`]: [label()],
  [`${root}/${BENEFITS.passport}/${BENEFITS.expiry.passport}`]: [label()],
  [`${root}/${BENEFITS.passport}/${BENEFITS.expired}`]: [label()],
  [`${root}/${BENEFITS.toggle}/BG/On Icon`]: [],
  [`${root}/${BENEFITS.toggle}/BG/Off Icon`]: [],
  [`${root}/${BENEFITS.toggle}/ON Text`]: [label("ON")],
  [`${root}/${BENEFITS.toggle}/OFF Text`]: [label("OFF")],
  [`${root}/${BENEFITS.places[0]}`]: [],
  [`${root}/${BENEFITS.places[1]}`]: [],
});
const tree = () => {
  const t = view("ui_view_playerprofileview", build("PlayerProfileView", { ...side(BENEFITS.local), ...side(BENEFITS.remote) }));
  t.root.find(`${BENEFITS.local}/${BENEFITS.places[1]}`).rect!.anchoredPosition = { x: 200, y: 0 };
  return t;
};

describe("the profile's benefit badges", () => {
  test("VIP while its time runs; the season's platinum pass when held, else its gold one", () => {
    expect(benefitsOf(player({ vip: NOW + 10 }), season, gd, NOW)).toEqual({ vipEnds: NOW + 10, pass: null });
    expect(benefitsOf(player({ vip: NOW - 10, items: [GOLD] }), season, gd, NOW).pass).toEqual({ item: GOLD, icon: "icons/gold", ends: season.end, gold: true });
    expect(benefitsOf(player({ items: [PLATINUM] }), season, gd, NOW).pass?.item).toBe(PLATINUM);
    expect(benefitsOf(player({ items: [GOLD] }), null, gd, NOW).pass).toBeNull();
    expect(benefitIcons(benefitsOf(player({ items: [GOLD] }), season, gd, NOW))).toEqual(["icons/gold"]);
    expect(passTappable(benefitsOf(player({ items: [GOLD] }), season, gd, NOW))).toBe(false);
    expect(passTappable(benefitsOf(player({ items: [PLATINUM] }), season, gd, NOW))).toBe(true);
  });

  test("own: both badges with their times, side by side from the first place, and the toggle; none: no toggle", () => {
    const t = tree();
    const textured: string[] = [];
    const b = benefitsOf(player({ vip: NOW + 86_400, items: [GOLD] }), season, gd, NOW);
    applyBenefits(t, b, true, true, NOW, loc, (_n, icon) => textured.push(icon));
    const shown = benefitTexts(t);
    expect(shown.side).toBe("local");
    expect(shown.vip).not.toBeNull();
    expect(shown.pass).not.toBeNull();
    expect(shown.toggle).toBe(true);
    expect(textured).toEqual(["icons/gold"]);
    expect(t.root.find(`${BENEFITS.local}/${BENEFITS.passport}`).rect!.anchoredPosition.x).toBe(200); // the second place
    // the pass alone takes the first place
    applyBenefits(t, benefitsOf(player({ items: [GOLD] }), season, gd, NOW), true, false, NOW, loc, () => {});
    expect(t.root.find(`${BENEFITS.local}/${BENEFITS.passport}`).rect!.anchoredPosition.x).toBe(0);
    expect(benefitTexts(t).toggle).toBe(false);
    applyBenefits(t, { vipEnds: null, pass: null }, true, true, NOW, loc, () => {});
    expect(benefitTexts(t)).toEqual({ side: "local", vip: null, pass: null, toggle: null });
  });

  test("another player's: shown only while that player lets them be seen", () => {
    const t = tree();
    const b = benefitsOf(player({ vip: NOW + 10 }), season, gd, NOW);
    applyBenefits(t, b, false, false, NOW, loc, () => {});
    expect(benefitTexts(t)).toMatchObject({ side: "remote", vip: null });
    applyBenefits(t, b, false, true, NOW, loc, () => {});
    expect(benefitTexts(t)).toMatchObject({ side: "remote", vip: "" });
  });
});

describe("a badge's tap", () => {
  test("VIP: the store's VIP offer; the pass: the upgrade preview (Gold's for a Platinum holder), nothing while the player holds Gold", () => {
    expect(badgeTap("vip", player(), season)).toEqual({ kind: "vipStore" });
    expect(badgeTap("passport", player({ items: [PLATINUM] }), season)).toEqual({ kind: "upgrade", platinum: false });
    expect(badgeTap("passport", player({ items: [] }), season)).toEqual({ kind: "upgrade", platinum: true });
    expect(badgeTap("passport", player({ items: [GOLD] }), season)).toBeNull();
    expect(badgeTap("passport", player({ items: [GOLD, PLATINUM] }), season)).toBeNull();
    expect(badgeTap("passport", player(), null)).toBeNull();
  });
});
