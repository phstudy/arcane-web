import { describe, expect, test } from "vitest";
import type { BattleUnit } from "../../src/battle/state";
import type { UiComponent } from "../../src/ui/tree";
import { EFFECTS, expeditionEffects, ImportantEffectsPopup, MutatorStrip, RaidEffectsLit, raidEffects, STRIP } from "../../src/screens/battle-mutators";
import { build, image, label, other, raw, view } from "../support/ui-tree";

// The important mutators strip (raid boss HUD, expedition battle view) and its popup, on synthetic views with the
// v29 prefabs' paths.

const ACTIVE = [0.9, 0.8, 0.1, 1] as const;
const INACTIVE = [0.3, 0.3, 0.3, 1] as const;
const TINT = [0.5, 0.5, 0.5, 1] as const;

/** an icon widget under `p` named by refs `w<i>-*` */
function widget(p: string, i: number): Record<string, UiComponent[]> {
  return {
    [p]: [other("RaidImportantMutatorWidget", { nodeRefs: { _image: `w${i}-icon`, _outline: `w${i}-outline`, _glow: `w${i}-glow`, _arrow: `w${i}-arrow` }, colorRefs: { _activeColor: [...ACTIVE], _inactiveColor: [...INACTIVE], _inactiveIconTint: [...TINT] } } as Partial<UiComponent>)],
    [`${p}/icon`]: [raw()],
    [`${p}/Outline`]: [image()],
    [`${p}/Active Glow`]: [image()],
    [`${p}/Arrow`]: [image()],
  };
}
function tag(root: ReturnType<typeof build>, p: string, i: number) {
  root.find(p).refIds = [`w${i}`];
  root.find(`${p}/icon`).refIds = [`w${i}-icon`];
  root.find(`${p}/Outline`).refIds = [`w${i}-outline`];
  root.find(`${p}/Active Glow`).refIds = [`w${i}-glow`];
  root.find(`${p}/Arrow`).refIds = [`w${i}-arrow`];
}

function stripView(n: number) {
  const paths = Array.from({ length: n }, (_, i) => `${STRIP.root}/W${i}`);
  const root = build("ExpeditionBattleView", Object.assign({ [STRIP.button]: [image()] }, ...paths.map((p, i) => widget(p, i))));
  root.find(STRIP.root).components.push(other("RaidImportantMutatorsWidget", { nodeRefs: Object.fromEntries(paths.map((_, i) => [`${STRIP.list}.${i}`, `w${i}`])) } as Partial<UiComponent>));
  paths.forEach((p, i) => tag(root, p, i));
  return { tree: view("ui_view_expeditionbattleview", root), paths };
}

const unit = (id: number, iconTypes: number[]): BattleUnit =>
  ({ id, effects: iconTypes.map((t) => ({ iconType: t, stackId: 0, permanent: true, turns: 0, stacks: 1 })) }) as unknown as BattleUnit;
const icons = new Map([["raids/fire", { bundle: "raids", pathId: 4n }]]);

describe("important mutators", () => {
  const constants = { importantEffects: [{ raid: 7, effects: [{ effectType: 78, iconPath: "raids/fire", title: "FIRE", description: "FIRE_DESC" }, { effectType: 79, iconPath: "raids/snow", title: "SNOW", description: "SNOW_DESC" }] }] };

  test("a raid's effects come from its raid constants entry; another raid has none", () => {
    expect(raidEffects(constants, 7n)).toEqual([
      { icon: "raids/fire", titleKey: "FIRE", descKey: "FIRE_DESC", effectType: 78 },
      { icon: "raids/snow", titleKey: "SNOW", descKey: "SNOW_DESC", effectType: 79 },
    ]);
    expect(raidEffects(constants, 8n)).toBeNull();
  });

  test("a raid effect lights once a unit carries an effect of its type, and stays lit", () => {
    const lit = new RaidEffectsLit(raidEffects(constants, 7n)!);
    expect(lit.update([unit(1, [3])]).map((e) => e.active)).toEqual([false, false]);
    expect(lit.update([unit(1, [79])]).map((e) => e.active)).toEqual([false, true]);
    expect(lit.update([unit(1, [])]).map((e) => e.active)).toEqual([false, true]);
  });

  test("an expedition battle's effects: its active auras lit, then its inactive ones", () => {
    const auras = new Map([[5, { assetId: "exp/boss", auraNameLocKey: "B", auraDescriptionLocKey: "BD" }], [6, { assetId: "exp/beacon", auraNameLocKey: "C", auraDescriptionLocKey: "CD" }]]);
    expect(expeditionEffects([5n], [6n], auras)).toEqual([
      { icon: "exp/boss", titleKey: "B", descKey: "BD", active: true },
      { icon: "exp/beacon", titleKey: "C", descKey: "CD", active: false },
    ]);
  });

  test("the strip binds lit and dimmed widgets; an expedition's turns off the unused ones", () => {
    const { tree, paths } = stripView(3);
    const strip = new MutatorStrip(tree);
    strip.apply([{ icon: "raids/fire", titleKey: "", descKey: "", active: true }, { icon: "raids/fire", titleKey: "", descKey: "", active: false }], icons, true);
    const w = paths.map((p) => tree.root.find(p));
    expect(w.map((n) => n.active)).toEqual([true, true, false]);
    expect(w[0]!.find("icon").component("RawImage")!.texture?.pathId).toBe(4n);
    expect(w[0]!.find("Outline").component("Image")!.color).toEqual([...ACTIVE]);
    expect(w[1]!.find("Outline").component("Image")!.color).toEqual([...INACTIVE]);
    expect(w[1]!.find("icon").component("RawImage")!.color).toEqual([...TINT]);
    expect([w[0]!.find("Arrow").active, w[1]!.find("Arrow").active]).toEqual([true, false]);
    expect(strip.tapped([tree.root.find(STRIP.button)])).toBe(true);
    strip.apply(null, icons, false);
    expect(tree.root.find(STRIP.root).active).toBe(false);
  });

  test("the popup shows the first effect's details, another icon's on its tap, and closes on exit or the scrim", () => {
    const paths = [0, 1].map((i) => `Overlay Canvas/Area/Effects/E${i}`);
    const root = build("ImportantEffectsView", Object.assign({ [EFFECTS.scrim]: [image()], [EFFECTS.exit]: [image()], [EFFECTS.title]: [label()], [EFFECTS.description]: [label()] }, ...paths.map((p, i) => widget(p, i))));
    root.components.push(other("ImportantEffectsViewMonoBehaviour", { nodeRefs: Object.fromEntries(paths.map((_, i) => [`${EFFECTS.list}.${i}`, `w${i}`])) } as Partial<UiComponent>));
    paths.forEach((p, i) => tag(root, p, i));
    const popup = new ImportantEffectsPopup(view(IMPORTANT, root), { t: (k: string, ...a: unknown[]) => (a.length ? `${k.toLowerCase()}(${a.join(",")})` : k.toLowerCase()) }, icons);
    popup.show([{ icon: "raids/fire", titleKey: "FIRE", descKey: "FIRE_DESC", active: true }]);
    // the title says whether the effect is active (the game's "{0}: Active" / "{0}: Inactive" texts)
    expect(popup.texts()).toEqual({ title: "important_effect_active_title(fire)", description: "fire_desc", icons: 1 });
    popup.show([{ icon: "raids/fire", titleKey: "FIRE", descKey: "FIRE_DESC", active: true }, { icon: "", titleKey: "SNOW", descKey: "SNOW_DESC", active: false }]);
    expect(popup.tap([root.find(paths[1]!)])).toBe(true);
    expect(popup.texts().title).toBe("important_effect_inactive_title(snow)");
    expect(popup.tap([root.find(EFFECTS.exit)])).toBe(true);
    expect(popup.open).toBe(false);
    expect(popup.tap([root.find(EFFECTS.exit)])).toBe(false);
  });
});

const IMPORTANT = "ui_view_importanteffectsview";
