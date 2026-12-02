import { expect, test } from "vitest";
import { ResponseCode } from "../../src/gen/serverproto_pb";
import { applyRedeemBindings, REDEEM, redeemErrorKey, redeemTexts, redeemTyped } from "../../src/screens/redeem-code";
import { build, image, label, other, view } from "../support/ui-tree";

// Settings > REDEEM CODE: what the field takes, when SUBMIT can be pressed, what a refusal says.

test("the field takes letters and digits only, as typed", () => {
  expect(redeemTyped("Spring-Gift 2024!")).toBe("SpringGift2024");
  expect(redeemTyped("äb c")).toBe("bc");
  expect(redeemTyped("")).toBe("");
});

test("a refusal: ERROR says the server's message, anything else the unknown error's", () => {
  expect(redeemErrorKey(ResponseCode.ERROR)).toBe("CODE_REDEMPTION_SERVER_ERROR");
  expect(redeemErrorKey(ResponseCode.INVALID_AUTH_TOKEN)).toBe("CODE_REDEMPTION_UNKNOWN_ERROR");
  expect(redeemErrorKey(-1)).toBe("CODE_REDEMPTION_UNKNOWN_ERROR");
});

const settingsView = () =>
  view(
    "ui_view_settingsview",
    build("SettingsView", {
      [REDEEM.container]: [],
      [REDEEM.input]: [image()],
      [REDEEM.text]: [label("​")],
      [REDEEM.placeholder]: [label("*ENTER CODE")],
      [REDEEM.button]: [image(), other("LabelButton")],
    }),
  );

test("the redeem row shows; the field shows what was typed (its placeholder while empty); SUBMIT waits for a code", () => {
  const v = settingsView();
  v.root.find(REDEEM.container).active = false; // inactive in the prefab
  applyRedeemBindings(v, "", true);
  expect(v.root.find(REDEEM.container).active).toBe(true);
  expect(redeemTexts(v)).toEqual({ shown: true, code: "", placeholder: true, submit: true });
  applyRedeemBindings(v, "ABC123", true);
  expect(redeemTexts(v)).toEqual({ shown: true, code: "ABC123", placeholder: false, submit: true });
  applyRedeemBindings(v, "", false);
  expect(redeemTexts(v).submit).toBe(false);
});
