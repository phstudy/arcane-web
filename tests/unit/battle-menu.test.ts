import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { applyMenu, MENU, MENU_TOGGLES, menuTap, menuTexts, toggleChange } from "../../src/screens/battle-menu";
import type { UiTree } from "../../src/ui/tree";
import { build, image, label, view } from "../support/ui-tree";

const loc = new Loc(new Map([["BATTLE_QUIT_DISABLED_WAIT", "WAIT FOR YOUR TURN"]]));

function menuView(): UiTree {
  const spec: Record<string, ReturnType<typeof image>[]> = {
    [MENU.scrim]: [image()],
    [MENU.quitDisabled]: [label("FORFEIT IS CURRENTLY DISABLED")],
    [MENU.forfeit]: [image()],
    [MENU.resume]: [image()],
  };
  for (const t of Object.values(MENU_TOGGLES)) {
    spec[t] = [];
    spec[`${t}/BG`] = [image()];
    spec[`${t}/BG/On Icon`] = [image()];
    spec[`${t}/BG/Off Icon`] = [image()];
    spec[`${t}/ON Text`] = [label("ON")];
    spec[`${t}/OFF Text`] = [label("OFF")];
  }
  return view("ui_view_battlemenuview", build("BattleMenuView", spec));
}

const settings = { music: true, sfx: false, damageNumbers: true, abilityCameras: false };

const on = (forfeit: { enabled: boolean; reasonKey: string } | null = null, allowQuit = true, quitReason = "") => ({ allowQuit, quitReason, settings, forfeit });

describe("the battle menu", () => {
  test("each toggle shows its setting with both words, the knob on its side", () => {
    const v = menuView();
    applyMenu(v, on(), loc);
    expect(menuTexts(v).toggles).toEqual(settings);
    const sfx = v.root.find(MENU_TOGGLES.sfx);
    expect([sfx.find("ON Text").active, sfx.find("OFF Text").active, sfx.find("BG/On Icon").active, sfx.find("BG/Off Icon").active]).toEqual([true, true, false, true]);
  });

  test("FORFEIT shows where it is allowed; once the battle disables it, it cannot be pressed and the reason shows", () => {
    const v = menuView();
    applyMenu(v, on(), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: true, forfeitPressable: true, quitDisabled: null });
    applyMenu(v, on({ enabled: false, reasonKey: "BATTLE_QUIT_DISABLED_WAIT" }), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: true, forfeitPressable: false, quitDisabled: "WAIT FOR YOUR TURN" });
    expect(menuTap(v, [v.root.find(MENU.forfeit)])).toBeNull();
    // a reason not given keeps the text shown before
    applyMenu(v, on({ enabled: false, reasonKey: "" }), loc);
    expect(menuTexts(v).quitDisabled).toBe("WAIT FOR YOUR TURN");
    applyMenu(v, on({ enabled: true, reasonKey: "" }), loc);
    expect(menuTexts(v)).toMatchObject({ forfeitPressable: true, quitDisabled: null });
  });

  test("without a word from the battle the generic text stays hidden; a mode that cannot forfeit hides FORFEIT, and shows the text once the battle speaks", () => {
    const v = menuView();
    applyMenu(v, on(null, false), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: false, forfeitPressable: false, quitDisabled: null });
    expect(menuTap(v, [v.root.find(MENU.forfeit)])).toBeNull();
    applyMenu(v, on({ enabled: true, reasonKey: "" }, false), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: false, quitDisabled: "FORFEIT IS CURRENTLY DISABLED" });
  });

  test("a mode's own reason shows from the start while its retreat is locked", () => {
    const v = menuView();
    applyMenu(v, on(null, false, "BATTLE_QUIT_DISABLED_WAIT"), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: false, quitDisabled: "WAIT FOR YOUR TURN" });
    applyMenu(v, on(null, true, "BATTLE_QUIT_DISABLED_WAIT"), loc);
    expect(menuTexts(v)).toMatchObject({ forfeit: true, forfeitPressable: true, quitDisabled: null });
  });

  test("taps: resume (button or the scrim), forfeit, a toggle", () => {
    const v = menuView();
    applyMenu(v, on(), loc);
    expect(menuTap(v, [v.root.find(MENU.resume)])).toBe("resume");
    expect(menuTap(v, [v.root.find(MENU.scrim)])).toBe("resume");
    expect(menuTap(v, [v.root.find(MENU.forfeit)])).toBe("forfeit");
    expect(menuTap(v, [v.root.find(`${MENU_TOGGLES.damageNumbers}/BG`), v.root.find(MENU.scrim)])).toBe("damageNumbers");
    expect(toggleChange("damageNumbers", settings)).toEqual({ damageNumbers: false });
    expect(menuTap(v, [])).toBeNull();
  });
});
