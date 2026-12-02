import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PlayerAvailabilityStatus, PlayerSchema, ReceivePlayerOnlinePopupsStatus } from "../../src/gen/serverproto_pb";
import { readPrefs } from "../../src/prefs";
import {
  applyAccountLinkBindings,
  applyLanguageBindings,
  applySettingsBindings,
  bindFeatureButtons,
  GRAPHICS,
  LANGUAGE,
  languageName,
  languageOf,
  LINK,
  LINK_WINDOWS,
  linkErrorKey,
  linkExpired,
  linkTexts,
  newLink,
  resetLink,
  SETTINGS,
  SETTINGS_HIDDEN,
  settingsTexts,
  toggleStates,
  TOGGLES,
} from "../../src/screens/settings-bindings";
import { build, image, label, view } from "../support/ui-tree";

const prefs = { ...readPrefs(undefined), language: "French", graphics: "medium" as const, music: false };

describe("settings", () => {
  test("toggles: friendly brawls from the player, the rest from this browser", () => {
    const p = create(PlayerSchema, { availibilityStatus: PlayerAvailabilityStatus.PLAYER_UNAVAILABLE, receivePlayerOnlinePopups: ReceivePlayerOnlinePopupsStatus.RECEIVE_ENABLED });
    expect(toggleStates(p, prefs)).toEqual({ socialPvp: false, onlineNotices: true, music: false, sfx: true, chatPreview: true, vibration: true });
  });

  test("the popup: the chosen graphics tab cannot be pressed, the language in its own name, the toggles, the version", () => {
    const spec: Record<string, ReturnType<typeof label>[]> = { [SETTINGS.languageText]: [label()], [SETTINGS.version]: [label()] };
    for (const g of GRAPHICS) spec[`${SETTINGS.graphicsTabs}/${g.tab}`] = [image()];
    for (const t of Object.values(TOGGLES)) {
      for (const c of ["BG/On Icon", "BG/Off Icon"]) spec[`${t}/${c}`] = [image()];
      for (const c of ["ON Text", "OFF Text"]) spec[`${t}/${c}`] = [label("*ON")];
    }
    for (const h of SETTINGS_HIDDEN) spec[h.path] ??= [];
    const v = view("ui_view_settingsview", build("SettingsView", spec));
    const toggles = toggleStates(create(PlayerSchema, {}), prefs);
    applySettingsBindings(v, prefs, toggles, "v29", { on: "AN", off: "AUS" });
    expect((v.root.find(`${TOGGLES.music}/ON Text`).component("Text") as { text: string }).text).toBe("AN");
    expect(settingsTexts(v)).toEqual({ graphics: "medium", language: "Français", toggles, version: "v29" });
    for (const h of SETTINGS_HIDDEN) expect(v.root.find(h.path).active).toBe(false);
  });

  test("ACCOUNT LINK shows while account linking is unlocked, TIME SETTINGS and its label while time settings are", () => {
    const v = view("ui_view_settingsview", build("SettingsView", { [SETTINGS.accountLink]: [image()], [SETTINGS.timeSettings]: [image()], [SETTINGS.timeSettingsLabel]: [label()] }));
    const shown = () => [SETTINGS.accountLink, SETTINGS.timeSettings, SETTINGS.timeSettingsLabel].map((p) => v.root.find(p).active);
    bindFeatureButtons(v, (f) => f === "TIME_SETTINGS");
    expect(shown()).toEqual([false, true, true]);
    bindFeatureButtons(v, (f) => f === "ACCOUNT_LINKING");
    expect(shown()).toEqual([true, false, false]);
  });

  test("the language list: every language in the game's order, the shown one marked", () => {
    const v = view("ui_view_languageselectview", build("LanguageSelectView", { [`${LANGUAGE.grid}/${LANGUAGE.archetype}/Layout/Icon`]: [image()], [`${LANGUAGE.grid}/${LANGUAGE.archetype}/Layout/Text`]: [label()] }));
    applyLanguageBindings(v, "Japanese");
    applyLanguageBindings(v, "Japanese"); // again: the archetype is not listed twice
    const buttons = v.root.find(LANGUAGE.grid).children;
    expect(buttons.map((b) => b.name)).toEqual(["English", "French", "German", "Spanish", "Italian", "PortugueseBrazilian", "Russian", "Japanese", "Korean", "ChineseSimplified", "ChineseTraditional"]);
    expect(buttons.filter((b) => b.find("Layout/Icon").active).map((b) => b.name)).toEqual(["Japanese"]);
    expect(languageOf(v, buttons[2]!)).toBe("German");
    expect(languageName("ChineseTraditional")).toBe("正體中文");
  });

  test("account linking: each step's window, its code and the time it has left; codes run out; refusals by name", () => {
    const spec: Record<string, ReturnType<typeof label>[]> = {};
    for (const w of Object.values(LINK_WINDOWS)) spec[w] = [];
    for (const p of [LINK.generatedCode, LINK.generatedTimer, LINK.verifyCodeLabel, LINK.verifyCodeTimer, LINK.verifyTimer, LINK.inputText, LINK.inputPlaceholder, LINK.verifyText, LINK.verifyPlaceholder]) spec[p] = [label()];
    spec["Overlay Canvas/Enter Code Window/Frame/InputField"] = [];
    const v = view("ui_view_accountlinkview", build("AccountLinkView", spec));
    const loc = { t: (k: string) => ({ TIME_SUFFIX_MINUTE: "m", TIME_SUFFIX_SECOND: "s" })[k] ?? k };
    const t0 = 1_700_000_000;

    applyAccountLinkBindings(v, newLink(), t0, loc);
    expect(linkTexts(v).window).toBe("main");
    for (const w of Object.values(LINK_WINDOWS)) expect(v.root.find(w).active).toBe(false);

    // the primary: its link code with the time left (10 minutes, counting down)
    const primary = { ...newLink(), window: "generated" as const, code: { code: "ARCK7Q2ZD", expires: t0 + 600 } };
    applyAccountLinkBindings(v, primary, t0 + 1, loc);
    expect(linkTexts(v)).toMatchObject({ window: "generated", code: "ARCK7Q2ZD", codeTimer: "9m 59s" });
    expect(v.root.find(LINK.entering).active).toBe(false);
    // told the code was entered: the verification code field, the link code's time beside it
    applyAccountLinkBindings(v, { ...primary, window: "verifyInput", typedVerify: "AB12CD" }, t0 + 125, loc);
    expect(linkTexts(v)).toMatchObject({ window: "verifyInput", codeTimer: "7m 55s" });
    expect((v.root.find(LINK.verifyText).component("Text") as { text: string }).text).toBe("AB12CD");
    expect(v.root.find(LINK.verifyPlaceholder).active).toBe(false);

    // the secondary: the verification code with its own time
    const secondary = { ...newLink(), window: "verifyCode" as const, typedCode: "arck7q2zd", verification: { code: "AB12CD", expires: t0 + 600 } };
    applyAccountLinkBindings(v, secondary, t0 + 590, loc);
    expect(linkTexts(v)).toMatchObject({ window: "verifyCode", verification: "AB12CD", verificationTimer: "10s" });
    expect(v.root.find(LINK.inputPlaceholder).active).toBe(false);

    // a code that ran out: the link code first, then the verification code; a reset forgets both, keeps what was typed
    expect(linkExpired(primary, t0 + 599)).toBeNull();
    expect(linkExpired(primary, t0 + 600)).toBe("ACCOUNT_LINK_CODE_EXPIRED");
    expect(linkExpired(secondary, t0 + 600)).toBe("ACCOUNT_LINK_VERIFICATION_CODE_EXPIRED");
    expect(resetLink(secondary)).toEqual({ window: "main", typedCode: "arck7q2zd", typedVerify: "" });

    expect(linkErrorKey(2037)).toBe("RPC_ERROR_ACCOUNT_LINK_CODE_DOES_NOT_EXIST");
    expect(linkErrorKey(2040)).toBe("RPC_ERROR_ACCOUNT_LINK_VERIFY_CODE_DOES_NOT_EXIST");
    expect(linkErrorKey(2041)).toBe("ACCOUNT_LINK_RPC_ERROR_GENERIC");
    expect(linkErrorKey(-1)).toBe("ACCOUNT_LINK_RPC_ERROR_GENERIC");
  });
});
