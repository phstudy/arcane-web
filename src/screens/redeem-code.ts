// Settings > REDEEM CODE: the row under the settings' buttons (its field and SUBMIT). The field takes letters and
// digits only; SUBMIT can be pressed while the field holds a code (a field emptied again greys it out); SUBMIT sends
// the code to the server (redeem_redemption_code), and what it grants opens as a pack. A refusal says the code is
// invalid or has expired.
//
// The row is inactive in the prefab: the game showed it where its publisher's remote switch turned the feature on.
// This client's server always takes codes (its admin makes them), so the row always shows.
import { ResponseCode } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { isInteractable, setInteractable } from "./button-state";

const ROW = "Overlay Canvas/Frame/Left Container/CodeRedemption_Container";
export const REDEEM = {
  container: ROW,
  input: `${ROW}/Redeem Code Input`,
  text: `${ROW}/Redeem Code Input/Text Area/Text`,
  placeholder: `${ROW}/Redeem Code Input/Text Area/Placeholder`,
  button: `${ROW}/Redeem Code Button`,
} as const;

/** what the field keeps of what was typed: its letters and digits (the game's field drops any other character) */
export const redeemTyped = (typed: string): string => typed.replace(/[^a-zA-Z0-9]/g, "");

/** SUBMIT can be pressed after a change of the field: while it holds more than blanks */
export const redeemSubmittable = (code: string): boolean => code.trim() !== "";

/** what the alert says when the server refuses a code: its refusal (ERROR) or anything else */
export const redeemErrorKey = (code: number): string => (code === ResponseCode.ERROR ? "CODE_REDEMPTION_SERVER_ERROR" : "CODE_REDEMPTION_UNKNOWN_ERROR");

/** Shows the row: the code typed (the placeholder while empty), SUBMIT pressable or greyed out. */
export function applyRedeemBindings(view: UiTree, code: string, submittable: boolean): void {
  const root = view.root;
  setActive(root.find(REDEEM.container), true);
  setText(root.find(REDEEM.text), code);
  setActive(root.find(REDEEM.placeholder), code === "");
  setInteractable(root.find(REDEEM.button), submittable);
}

/** what the row shows (read by the tests) */
export function redeemTexts(view: UiTree): { shown: boolean; code: string; placeholder: boolean; submit: boolean } {
  const root = view.root;
  return {
    shown: root.find(REDEEM.container).active,
    code: textOf(root.find(REDEEM.text)),
    placeholder: root.find(REDEEM.placeholder).active,
    submit: isInteractable(root.find(REDEEM.button)),
  };
}
