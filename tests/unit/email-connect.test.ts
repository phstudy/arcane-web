import { expect, test } from "vitest";
import { EmailConnectState as S, type Player } from "../../src/gen/serverproto_pb";
import { EmailVerification, requestAnswer, stateNamed, statusAnswer, verifyAnswer } from "../../src/net/email-verification";
import {
  applyEmailBindings,
  EMAIL,
  emailErrorKey,
  emailSendable,
  emailTap,
  emailTexts,
  finishStep,
  linkedBefore,
  pinEnterable,
  sendStep,
  verifyStep,
  type EmailPopupState,
} from "../../src/screens/email-connect";
import { bindEmailButton, emailButtonKey, emailButtonTexts, SETTINGS } from "../../src/screens/settings-bindings";
import { build, image, label, other, view } from "../support/ui-tree";

// Settings > EMAIL: the service's answers as the client's states, the button's label, when SUBMIT and ENTER can be
// pressed, which error and which confirmation show, and what a tap does.

test("the service's answers: request, verify (401 incorrect, 410 expired, else invalid), status", () => {
  expect(requestAnswer(200)).toBe(S.EMAIL_CONNECT_REQUESTED);
  for (const status of [0, 400, 403, 404, 429, 502]) expect(requestAnswer(status)).toBe(S.EMAIL_CONNECT_INVALID);
  expect(verifyAnswer(200, { state: "VERIFIED" })).toBe(S.EMAIL_CONNECT_VERIFIED);
  expect(verifyAnswer(200, { state: "AWARDED" })).toBe(S.EMAIL_CONNECT_VERIFIED);
  expect(verifyAnswer(200, { state: "EXPIRED_PIN" })).toBe(S.EMAIL_CONNECT_EXPIRED_PIN);
  expect(verifyAnswer(200, { state: "SOMETHING" })).toBe(S.EMAIL_CONNECT_INVALID);
  expect(verifyAnswer(200, null)).toBe(S.EMAIL_CONNECT_INVALID);
  expect(verifyAnswer(401, null)).toBe(S.EMAIL_CONNECT_INCORRECT_PIN);
  expect(verifyAnswer(410, null)).toBe(S.EMAIL_CONNECT_EXPIRED_PIN);
  for (const status of [0, 400, 403, 404, 500]) expect(verifyAnswer(status, null)).toBe(S.EMAIL_CONNECT_INVALID);
  expect(statusAnswer(200, [])).toBe(S.EMAIL_CONNECT_INVALID);
  expect(statusAnswer(200, [{ state: "PENDING" }, { state: "VERIFIED", address: "a@b.co" }])).toBe(S.EMAIL_CONNECT_VERIFIED);
  expect(statusAnswer(200, { state: "VERIFIED" })).toBe(S.EMAIL_CONNECT_INVALID);
  expect(statusAnswer(403, [{ state: "VERIFIED" }])).toBe(S.EMAIL_CONNECT_INVALID);
  expect(stateNamed("INCORRECT_PIN")).toBe(S.EMAIL_CONNECT_INCORRECT_PIN);
  expect(stateNamed(7)).toBe(S.EMAIL_CONNECT_INVALID);
});

test("the service's paths and bodies, on the game server's origin; a failed request is INVALID", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const answers: (Response | Error)[] = [Response.json({ state: "REQUESTED" }), new Response("{}", { status: 401 }), Response.json([{ state: "VERIFIED" }]), new Error("offline")];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const a = answers.shift()!;
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof fetch;
  const evs = new EmailVerification("http://h:1", "p 1", fetchFn);
  expect(await evs.requestPin("a+b@c.co")).toBe(S.EMAIL_CONNECT_REQUESTED);
  expect(await evs.verifyPin("123456", "a+b@c.co")).toBe(S.EMAIL_CONNECT_INCORRECT_PIN);
  expect(await evs.state()).toBe(S.EMAIL_CONNECT_VERIFIED);
  expect(await evs.state()).toBe(S.EMAIL_CONNECT_INVALID);
  expect(calls.map((c) => [c.init.method, c.url])).toEqual([
    ["POST", "http://h:1/gevs/v1/verifications/request/web/p%201/email?address=a%2Bb%40c.co"],
    ["POST", "http://h:1/gevs/v1/verifications/verify/web/p%201/email?address=a%2Bb%40c.co"],
    ["GET", "http://h:1/gevs/v1/verifications/status/web/p%201"],
    ["GET", "http://h:1/gevs/v1/verifications/status/web/p%201"],
  ]);
  expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ verificationPin: "123456" });
});

test("the settings' EMAIL label: none while asked for, UPDATE EMAIL once requested or verified, else EMAIL", () => {
  expect(emailButtonKey(null)).toBeNull();
  expect(emailButtonKey(S.EMAIL_CONNECT_REQUESTED)).toBe("EMAIL_CONNECT_FINISHED");
  expect(emailButtonKey(S.EMAIL_CONNECT_VERIFIED)).toBe("EMAIL_CONNECT_FINISHED");
  for (const s of [S.EMAIL_CONNECT_INVALID, S.EMAIL_CONNECT_INCORRECT_PIN, S.EMAIL_CONNECT_EXPIRED_PIN]) expect(emailButtonKey(s)).toBe("EMAIL_CONNECT_NOT_FINISHED");
  const v = view("ui_view_settingsview", build("SettingsView", { [SETTINGS.emailConnect]: [image(), other("LabelButton")], [`${SETTINGS.emailConnect}/Text`]: [label("*AD SETTINGS")] }));
  const t = (k: string) => `<${k}>`;
  bindEmailButton(v, true, null, t);
  expect(emailButtonTexts(v)).toEqual({ label: "", pressable: false });
  bindEmailButton(v, true, S.EMAIL_CONNECT_VERIFIED, t);
  expect(emailButtonTexts(v)).toEqual({ label: "<EMAIL_CONNECT_FINISHED>", pressable: true });
  bindEmailButton(v, false, S.EMAIL_CONNECT_VERIFIED, t);
  expect(emailButtonTexts(v)).toBeNull();
});

test("SUBMIT: opt-in on and an address typed; ENTER: more than five digits, nothing else", () => {
  expect(emailSendable(true, "a@b.co")).toBe(true);
  expect(emailSendable(false, "a@b.co")).toBe(false);
  expect(emailSendable(true, "")).toBe(false);
  expect(emailSendable(true, " ")).toBe(true); // empty only, as the client checks
  expect(pinEnterable("123456")).toBe(true);
  expect(pinEnterable("1234567")).toBe(true);
  expect(pinEnterable("12345")).toBe(false);
  expect(pinEnterable("12345a")).toBe(false);
  expect(pinEnterable("123 456")).toBe(false);
  expect(pinEnterable("")).toBe(false);
});

test("the error: incorrect and expired PINs by name, anything else the state's own text", () => {
  expect(emailErrorKey(S.EMAIL_CONNECT_INCORRECT_PIN, "verify")).toBe("EMAIL_CONNECT_INCORRECT_PIN_ERROR");
  expect(emailErrorKey(S.EMAIL_CONNECT_EXPIRED_PIN, "verify")).toBe("EMAIL_CONNECT_EXPIRED_PIN_ERROR");
  expect(emailErrorKey(S.EMAIL_CONNECT_INVALID, "verify")).toBe("EMAIL_CONNECT_SEND_PIN_INVALID_ERROR");
  expect(emailErrorKey(S.EMAIL_CONNECT_INVALID, "send")).toBe("EMAIL_CONNECT_SEND_EMAIL_INVALID_ERROR");
});

const REWARD = 8689784361957873n;
const gd = { single: () => ({ emailConnectLifetimeReward: Number(REWARD) }) };
const player = (count: bigint) => ({ itemInventory: count ? [{ id: REWARD, count }] : [] }) as unknown as Player;

test("signed up before: the player holds the sign-up reward; the confirmation follows it", () => {
  expect(linkedBefore(player(0n), gd)).toBe(false);
  expect(linkedBefore(player(1n), gd)).toBe(true);
  expect(linkedBefore(player(1n), { single: () => ({}) })).toBe(false);
  const s: EmailPopupState = { step: "verify", error: null, email: "", optIn: false, pin: "123456", initial: S.EMAIL_CONNECT_INVALID, linkedBefore: false };
  expect(finishStep(s).step).toBe("finish");
  expect(finishStep({ ...s, linkedBefore: true }).step).toBe("finish2");
  expect(verifyStep({ ...s, step: "send", pin: "9" })).toMatchObject({ step: "verify", pin: "" });
  expect(sendStep({ ...s, email: "a@b.co", optIn: true })).toMatchObject({ step: "send", email: "", optIn: false });
});

const popup = () => {
  const P = "Overlay Canvas/Popup";
  const spec: Record<string, ReturnType<typeof label>[]> = {};
  for (const p of [EMAIL.send, EMAIL.verify, EMAIL.finish, EMAIL.finish2, EMAIL.error, EMAIL.emailInput, EMAIL.optIn, EMAIL.optInOn, EMAIL.optInOff, EMAIL.pinInput, EMAIL.havePin, EMAIL.resend, EMAIL.finishOk, EMAIL.finish2Ok, EMAIL.errorClose]) spec[p] = [image()];
  for (const p of [EMAIL.sendHeader, EMAIL.sendDesc, EMAIL.emailText, EMAIL.emailPlaceholder, EMAIL.pinText, EMAIL.pinPlaceholder, EMAIL.errorText]) spec[p] = [label("*")];
  for (const p of [EMAIL.submit, EMAIL.enter, EMAIL.errorOk]) spec[p] = [image(), other("LabelButton")];
  spec[`${EMAIL.send}/Close Button`] = [other("Button")];
  const root = build("EmailConnectView", spec);
  root.components.push(other("EmailConnectViewMonoBehaviour", { nodeRefs: { "_serializedFields.CloseHandlers.0": "#close", "_serializedFields.CloseHandlers.1": "#ok" } }));
  root.find(`${EMAIL.send}/Close Button`).refIds = ["#close"];
  root.find(EMAIL.finishOk).refIds = ["#ok"];
  expect(root.find(P).children.length).toBe(5);
  return view("ui_view_emailconnectview", root);
};
const t = (k: string) => `<${k}>`;

test("the popup shows one state, its fields and buttons; the error over it", () => {
  const v = popup();
  const s = sendStep({ step: "send", error: null, email: "", optIn: false, pin: "", initial: S.EMAIL_CONNECT_INVALID, linkedBefore: false });
  applyEmailBindings(v, s, t);
  expect(emailTexts(v)).toEqual({ step: "send", error: null, header: "<EMAIL_CONNECT_SEND_EMAIL_HEADER>", email: "", optIn: false, submit: false, pin: "", enter: false });
  expect(v.root.find(EMAIL.sendDesc).active).toBe(true);
  expect(v.root.find(EMAIL.emailPlaceholder).active).toBe(true);
  applyEmailBindings(v, { ...s, email: "a@b.co", optIn: true, initial: S.EMAIL_CONNECT_VERIFIED, linkedBefore: true }, t);
  expect(emailTexts(v)).toMatchObject({ header: "<EMAIL_CONNECT_EDIT_EMAIL_HEADER>", email: "a@b.co", optIn: true, submit: true });
  expect(v.root.find(EMAIL.sendDesc).active).toBe(false);
  expect(v.root.find(EMAIL.optInOff).active).toBe(false);
  applyEmailBindings(v, { ...verifyStep(s), pin: "123456", error: "EMAIL_CONNECT_INCORRECT_PIN_ERROR" }, t);
  expect(emailTexts(v)).toMatchObject({ step: "verify", error: "<EMAIL_CONNECT_INCORRECT_PIN_ERROR>", pin: "123456", enter: true });
  expect(v.root.find(EMAIL.send).active).toBe(false);
  applyEmailBindings(v, finishStep(verifyStep(s)), t);
  expect(emailTexts(v)).toMatchObject({ step: "finish", error: null });
});

test("taps: the close handlers close; the error takes every tap (OK and its close hide it); each state's buttons", () => {
  const v = popup();
  const at = (p: string) => [v.root.find(p), v.root];
  const s = sendStep({ step: "send", error: null, email: "", optIn: false, pin: "", initial: S.EMAIL_CONNECT_INVALID, linkedBefore: false });
  expect(emailTap(v, s, at(`${EMAIL.send}/Close Button`))).toBe("close");
  expect(emailTap(v, s, at(EMAIL.submit))).toBe("submit");
  expect(emailTap(v, s, at(EMAIL.havePin))).toBe("havePin");
  expect(emailTap(v, s, at(EMAIL.optInOn))).toBe("optIn");
  expect(emailTap(v, s, at(EMAIL.emailText))).toBe("email");
  expect(emailTap(v, s, at(EMAIL.enter))).toBeNull();
  const p = verifyStep(s);
  expect(emailTap(v, p, at(EMAIL.enter))).toBe("enter");
  expect(emailTap(v, p, at(EMAIL.resend))).toBe("resend");
  expect(emailTap(v, p, at(EMAIL.pinInput))).toBe("pin");
  const e = { ...p, error: "X" };
  expect(emailTap(v, e, at(EMAIL.enter))).toBeNull();
  expect(emailTap(v, e, at(EMAIL.errorOk))).toBe("hideError");
  expect(emailTap(v, e, at(EMAIL.errorClose))).toBe("hideError");
  expect(emailTap(v, finishStep(p), at(EMAIL.finishOk))).toBe("close");
  expect(emailTap(v, { ...finishStep(p), linkedBefore: true, step: "finish2" }, at(EMAIL.finish2Ok))).toBeNull(); // not a close handler here
});
