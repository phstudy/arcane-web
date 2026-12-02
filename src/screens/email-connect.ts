// Settings > EMAIL (ui_view_emailconnectview): the player signs up with an email address. The popup shows one state
// at a time, as the client does:
//
// - send: the address field, the opt-in toggle (off) and SUBMIT, pressable while the toggle is on and the field holds
//   an address. Its header says UPDATE EMAIL once the account has a verified address, else EMAIL SIGN UP; the line
//   about the sign-up rewards shows until the player holds the sign-up reward. SUBMIT keeps the address (this player's
//   last address sent, in this browser) and asks the server's email verification service for a PIN; the server is
//   told the new state (set_last_known_email_connect_state REQUESTED) and the PIN state shows. ALREADY HAVE A PIN?
//   goes to the PIN state without asking for one.
// - PIN: the PIN field and ENTER, pressable while the field holds more than five digits and nothing else. ENTER
//   verifies the PIN for the last address sent; the server is told the state the service answered; VERIFIED shows
//   the confirmation (with the gift in the inbox the first time, without it once the player holds the sign-up
//   reward), any other answer the error. RESEND PIN goes back to the send state.
// - the error (over the state it came from): PIN IS INCORRECT, PIN IS EXPIRED, else the state's own error text;
//   OK or its close button hide it.
//
// The states' close buttons and the confirmations' OK close the popup (the prefab's close handlers).
// Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import { EmailConnectState, SetLastKnownEmailConnectStateRequestSchema, SetLastKnownEmailConnectStateResponseSchema, type Player } from "../gen/serverproto_pb";
import { EmailVerification } from "../net/email-verification";
import { readPlayerPref, writePlayerPref } from "../prefs";
import { LIGHT_SCRIM, sendOnce, type Sender } from "../server-requests";
import { tappedCloseHandler, within } from "../ui/hit";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { isInteractable, setInteractable } from "./button-state";
import { popupView, type Nav } from "./nav";
import { closeTextEntry, editText } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the email popup, on pages opened with ?e2e */
    __arcaneEmail?: ReturnType<typeof emailTexts>;
  }
}

export const EMAIL_CONNECT_VIEW = "ui_view_emailconnectview";

const P = "Overlay Canvas/Popup";
const S = `${P}/SendEmailState`;
const V = `${P}/VerifyPinState`;
const E = `${P}/ErrorPopUpState`;
export const EMAIL = {
  send: S,
  sendHeader: `${S}/Header Label`,
  sendDesc: `${S}/Desc Label`,
  emailInput: `${S}/Email input - submittable`,
  emailText: `${S}/Email input - submittable/Text Area/Text`,
  emailPlaceholder: `${S}/Email input - submittable/Text Area/Placeholder`,
  optIn: `${S}/OptInToggle`,
  optInOn: `${S}/OptInToggle/BG/On Icon`,
  optInOff: `${S}/OptInToggle/BG/Off Icon`,
  submit: `${S}/Send button`,
  havePin: `${S}/Enter Pin Shorcut button`,
  verify: V,
  pinInput: `${V}/PIN input - submittable`,
  pinText: `${V}/PIN input - submittable/Text Area/Text`,
  pinPlaceholder: `${V}/PIN input - submittable/Text Area/Placeholder`,
  enter: `${V}/EnterButton`,
  resend: `${V}/ResendPinButton`,
  finish: `${P}/FinishConfirmationState`,
  finishOk: `${P}/FinishConfirmationState/ConfirmButton`,
  finish2: `${P}/Finish2ndTimeConfirmationState`,
  finish2Ok: `${P}/Finish2ndTimeConfirmationState/ConfirmButton`,
  error: E,
  errorText: `${E}/Desc Label`,
  errorOk: `${E}/OK button`,
  errorClose: `${E}/Close Button`,
} as const;

/** the popup's states (one shows at a time) */
export const EMAIL_STATES = { send: EMAIL.send, verify: EMAIL.verify, finish: EMAIL.finish, finish2: EMAIL.finish2 } as const;
export type EmailStep = keyof typeof EMAIL_STATES;

/** the per-player setting holding the last address a PIN was asked for */
export const LAST_SENT_EMAIL = "LAST_SENT_VERIFY_EMAIL";

/** SUBMIT can be pressed: the opt-in toggle is on and the field holds an address */
export const emailSendable = (optIn: boolean, email: string): boolean => optIn && email !== "";

/** ENTER can be pressed: the field holds more than five characters, digits only */
export const pinEnterable = (pin: string): boolean => pin.length > 5 && /^\p{Nd}+$/u.test(pin);

/** the error's text key for a state the service answered, shown over `step` */
export function emailErrorKey(state: EmailConnectState, step: EmailStep): string {
  if (state === EmailConnectState.EMAIL_CONNECT_INCORRECT_PIN) return "EMAIL_CONNECT_INCORRECT_PIN_ERROR";
  if (state === EmailConnectState.EMAIL_CONNECT_EXPIRED_PIN) return "EMAIL_CONNECT_EXPIRED_PIN_ERROR";
  return step === "send" ? "EMAIL_CONNECT_SEND_EMAIL_INVALID_ERROR" : "EMAIL_CONNECT_SEND_PIN_INVALID_ERROR";
}

/** whether the player signed up before: they hold the sign-up reward (constants.emailConnectLifetimeReward) */
export function linkedBefore(player: Pick<Player, "itemInventory">, gd: Pick<Gamedata, "single">): boolean {
  const reward = String(gd.single("constants").emailConnectLifetimeReward ?? "");
  return reward !== "" && player.itemInventory.some((i) => String(i.id) === reward && i.count > 0n);
}

export interface EmailPopupState {
  step: EmailStep;
  /** the error's text key, shown over the step; null: none */
  error: string | null;
  email: string;
  optIn: boolean;
  pin: string;
  /** the account's state when the popup opened */
  initial: EmailConnectState;
  /** the player holds the sign-up reward */
  linkedBefore: boolean;
}

/** The send state as it opens (and as RESEND PIN shows it again): field empty, opt-in off. */
export const sendStep = (s: EmailPopupState): EmailPopupState => ({ ...s, step: "send", error: null, email: "", optIn: false });
/** The PIN state as it opens: field empty. */
export const verifyStep = (s: EmailPopupState): EmailPopupState => ({ ...s, step: "verify", error: null, pin: "" });
/** The confirmation: the first time's (gift in the inbox) unless the player signed up before. */
export const finishStep = (s: EmailPopupState): EmailPopupState => ({ ...s, step: s.linkedBefore ? "finish2" : "finish", error: null });

function setField(root: UiNode, text: string, placeholder: string, typed: string): void {
  setText(root.find(text), typed);
  setActive(root.find(placeholder), typed === "");
}

export function applyEmailBindings(view: UiTree, s: EmailPopupState, t: (key: string) => string): void {
  const root = view.root;
  for (const [step, path] of Object.entries(EMAIL_STATES)) setActive(root.find(path), step === s.step);
  setActive(root.find(EMAIL.error), s.error !== null);
  if (s.error !== null) setText(root.find(EMAIL.errorText), t(s.error));
  setText(root.find(EMAIL.sendHeader), t(s.initial === EmailConnectState.EMAIL_CONNECT_VERIFIED ? "EMAIL_CONNECT_EDIT_EMAIL_HEADER" : "EMAIL_CONNECT_SEND_EMAIL_HEADER"));
  setActive(root.find(EMAIL.sendDesc), !s.linkedBefore);
  setField(root, EMAIL.emailText, EMAIL.emailPlaceholder, s.email);
  setActive(root.find(EMAIL.optInOn), s.optIn);
  setActive(root.find(EMAIL.optInOff), !s.optIn);
  setInteractable(root.find(EMAIL.submit), emailSendable(s.optIn, s.email));
  setField(root, EMAIL.pinText, EMAIL.pinPlaceholder, s.pin);
  setInteractable(root.find(EMAIL.enter), pinEnterable(s.pin));
}

/** what the popup shows (tests, the end-to-end hooks) */
export function emailTexts(view: UiTree): { step: EmailStep; error: string | null; header: string; email: string; optIn: boolean; submit: boolean; pin: string; enter: boolean } {
  const root = view.root;
  return {
    step: (Object.entries(EMAIL_STATES).find(([, p]) => root.find(p).active)?.[0] ?? "send") as EmailStep,
    error: root.find(EMAIL.error).active ? textOf(root.find(EMAIL.errorText)) : null,
    header: textOf(root.find(EMAIL.sendHeader)),
    email: textOf(root.find(EMAIL.emailText)),
    optIn: root.find(EMAIL.optInOn).active,
    submit: isInteractable(root.find(EMAIL.submit)),
    pin: textOf(root.find(EMAIL.pinText)),
    enter: isInteractable(root.find(EMAIL.enter)),
  };
}

/** What a tap does in the popup. */
export type EmailTap = "close" | "hideError" | "optIn" | "email" | "submit" | "havePin" | "pin" | "enter" | "resend" | null;

export function emailTap(view: UiTree, s: EmailPopupState, hits: readonly UiNode[]): EmailTap {
  const at = (p: string) => within(view.root.find(p), hits);
  if (s.error !== null) return at(EMAIL.errorOk) || at(EMAIL.errorClose) ? "hideError" : null;
  if (tappedCloseHandler(view, hits)) return "close";
  if (s.step === "send") {
    if (at(EMAIL.submit)) return "submit";
    if (at(EMAIL.havePin)) return "havePin";
    if (at(EMAIL.optIn)) return "optIn";
    if (at(EMAIL.emailInput)) return "email";
  } else if (s.step === "verify") {
    if (at(EMAIL.enter)) return "enter";
    if (at(EMAIL.resend)) return "resend";
    if (at(EMAIL.pinInput)) return "pin";
  }
  return null;
}

interface EmailScene extends Scene {
  trees: [UiTree];
  state: EmailPopupState;
  player: Player;
  service: EmailVerification;
}

/** The popup, opened with the account's state as the settings just read it. */
export const emailConnectPopup = (initial: EmailConnectState) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const t = (k: string) => session.loc.t(k);
    const view = new ViewCanvas<EmailScene>("email-connect", "email", true);
    let disposed = false;

    const show = (scene: EmailScene, next: EmailPopupState) => {
      if (disposed) return;
      scene.state = next;
      const tree = scene.trees[0];
      applyEmailBindings(tree, next, t);
      if (exposeForTests()) window.__arcaneEmail = emailTexts(tree);
      view.draw();
      void fetchMissingImages(session.assets, scene, [tree]).then(() => !disposed && view.invalidate()); // a state shown the first time
    };

    /** tells the server the state the service answered (as the client does); a refusal is only logged */
    const tellServer = async (send: Sender, state: EmailConnectState) => {
      try {
        await send.call("set_last_known_email_connect_state", create(SetLastKnownEmailConnectStateRequestSchema, { state }), SetLastKnownEmailConnectStateResponseSchema);
      } catch (e) {
        nav.log(e);
      }
    };

    const submit = (scene: EmailScene) => {
      const email = scene.state.email;
      if (email === "") return;
      writePlayerPref(scene.player.id, LAST_SENT_EMAIL, email);
      void sendOnce(session, "email connect", LIGHT_SCRIM, async (send) => {
        const state = await scene.service.requestPin(email);
        if (state !== EmailConnectState.EMAIL_CONNECT_REQUESTED) return show(scene, { ...scene.state, error: emailErrorKey(EmailConnectState.EMAIL_CONNECT_INVALID, scene.state.step) });
        await tellServer(send, state);
        show(scene, verifyStep(scene.state));
      }).catch((e: unknown) => nav.log(e));
    };

    const enter = (scene: EmailScene) => {
      const pin = scene.state.pin;
      const email = readPlayerPref(scene.player.id, LAST_SENT_EMAIL);
      if (pin === "" || typeof email !== "string" || email === "") return;
      void sendOnce(session, "email connect", LIGHT_SCRIM, async (send) => {
        const state = await scene.service.verifyPin(pin, email);
        if (state !== EmailConnectState.EMAIL_CONNECT_INVALID) await tellServer(send, state);
        show(scene, state === EmailConnectState.EMAIL_CONNECT_VERIFIED ? finishStep(scene.state) : { ...scene.state, error: emailErrorKey(state, scene.state.step) });
      }).catch((e: unknown) => nav.log(e));
    };

    const type = (scene: EmailScene, field: string, key: "email" | "pin") => {
      void editText(view.el, view.canvas, view.laid[0] ?? [], scene.trees[0].root.find(field), { value: scene.state[key] }).then((text) => {
        if (text !== null) show(scene, { ...scene.state, [key]: text });
      });
    };

    view.run(
      async () => {
        const [tree, gd, player] = await Promise.all([session.assets.prefab(EMAIL_CONNECT_VIEW), session.gamedata("constants"), session.player()]);
        const state = sendStep({ step: "send", error: null, email: "", optIn: false, pin: "", initial, linkedBefore: linkedBefore(player, gd) });
        applyEmailBindings(tree, state, t);
        return { trees: [tree], images: await sceneImages(session.assets, [tree]), state, player, service: new EmailVerification(session.conn.server, player.id) };
      },
      "the email sign up",
      (e) => nav.log(e),
      (scene) => show(scene, scene.state),
    );

    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const s = scene.state;
        switch (emailTap(scene.trees[0], s, view.hits(x, y))) {
          case "close":
            return nav.back();
          case "hideError":
            return show(scene, { ...s, error: null });
          case "optIn":
            return show(scene, { ...s, optIn: !s.optIn });
          case "email":
            return type(scene, EMAIL.emailInput, "email");
          case "submit":
            return void (emailSendable(s.optIn, s.email) && submit(scene));
          case "havePin":
            return show(scene, verifyStep(s));
          case "pin":
            return type(scene, EMAIL.pinInput, "pin");
          case "enter":
            return void (pinEnterable(s.pin) && enter(scene));
          case "resend":
            return show(scene, sendStep(s));
          case null:
            return;
        }
      },
    });
    return {
      el: view.el,
      dispose() {
        disposed = true;
        closeTextEntry();
        view.dispose();
        delete window.__arcaneEmail;
      },
    };
  });
