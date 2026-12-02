// What the settings popup shows, bound onto ui_view_settingsview: the graphics level (the chosen tab is the one that
// cannot be pressed), the language button, the toggles (friendly brawl availability and online notices from the
// player, music, sound, chat previews and vibration from this browser's settings), the version; and the popups it
// opens: the language list (ui_view_languageselectview: each language in its own name, in the game's order, the shown
// one marked), the about page (ui_view_aboutgameview) and account linking (ui_view_accountlinkview: the server's link
// code and verification code, each with the time it has left, and the fields to enter them); EMAIL's label follows the
// account's email state (the popup: email-connect.ts). Buttons for what a browser cannot do are hidden.
// Paths start below each prefab's root and were read from the v29 prefabs.
import type { Player } from "../gen/serverproto_pb";
import { EmailConnectState, PlayerAvailabilityStatus, ReceivePlayerOnlinePopupsStatus, ResponseCode } from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { formatTimeLeft } from "../ui/time-format";
import type { Graphics, Prefs } from "../prefs";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { hide, type Hidden } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { applyTabLook } from "./tab-look";

export const SETTINGS_VIEW = "ui_view_settingsview";
export const LANGUAGE_VIEW = "ui_view_languageselectview";
export const ABOUT_VIEW = "ui_view_aboutgameview";
export const ACCOUNT_LINK_VIEW = "ui_view_accountlinkview";

const F = "Overlay Canvas/Frame";
const L = `${F}/Left Container`;
const LTA = `${L}/Language_TimeSettings_AccountLink_Container`;
const SC = `${L}/Support_Credits_IntroCinematic_Container`;
const T = `${F}/Right Container/Toggles`;
const PG = `${L}/Privacy_GDPR_EmailConnect_Container`;
export const SETTINGS = {
  scrim: "Overlay Canvas/Scrim",
  frame: F,
  close: `${F}/Close Button`,
  graphicsTabs: `${L}/Graphics Settings/Graphics Tabs`,
  language: `${LTA}/Language Button`,
  languageText: `${LTA}/Language Button/Text`,
  accountLink: `${LTA}/Account Link Button`,
  timeSettings: `${LTA}/Time Settings Button`,
  timeSettingsLabel: `${LTA}/Time Settings Label`,
  credits: `${SC}/Credits Button`,
  /** PRIVACY / TERMS: the privacy links popup (ui_view_ccpaview) */
  privacyPolicy: `${PG}/Privacy Policy Button`,
  privacySettings: `${PG}/Privacy Settings Button`,
  emailConnect: `${PG}/Email Connect Button`,
  /** the intro cinematic again (the app package's title view: only with the app package) */
  intro: `${SC}/Intro Cinematic Button`,
  version: `${F}/Right Container/Version`,
} as const;

/** the toggles and what each stands for */
export const TOGGLES = {
  socialPvp: `${T}/SoicalPvp Toggle`,
  onlineNotices: `${T}/SoicalPvpOnlineNotifs`,
  music: `${T}/Music Toggle`,
  sfx: `${T}/SFX Toggle`,
  chatPreview: `${T}/Global Chat Preview Toggle`,
  vibration: `${T}/Vibration Toggle`,
} as const;
export type ToggleName = keyof typeof TOGGLES;

/** the graphics tabs in their order */
export const GRAPHICS: readonly { level: Graphics; tab: string }[] = [
  { level: "high", tab: "High Button" },
  { level: "medium", tab: "Medium Button" },
  { level: "low", tab: "Low Button" },
];

const BROWSER = "a browser has no such service: nothing to open";
export const SETTINGS_HIDDEN: readonly Hidden[] = [
  { path: `${SC}/Support Button`, why: "CUSTOMER CARE opened the publisher's support service, which no longer exists: left out on purpose (its row's layout closes the gap)" },
  { path: `${L}/AccountDeletion_PrivacySettings`, why: BROWSER },
  { path: `${T}/Push Notes Toggle Container`, why: "local notifications are a mobile platform service" },
];

/** the languages the game offers, in its order, each in its own name */
export const LANGUAGES: readonly { language: string; name: string }[] = [
  { language: "English", name: "English" },
  { language: "French", name: "Français" },
  { language: "German", name: "Deutsch" },
  { language: "Spanish", name: "español" },
  { language: "Italian", name: "Italiano" },
  { language: "PortugueseBrazilian", name: "Português (Brasil)" },
  { language: "Russian", name: "Русский" },
  { language: "Japanese", name: "日本語" },
  { language: "Korean", name: "한국어" },
  { language: "ChineseSimplified", name: "简体中文" },
  { language: "ChineseTraditional", name: "正體中文" },
];

export const languageName = (language: string): string => LANGUAGES.find((l) => l.language === language)?.name ?? language;

/** the toggles' states: from the player (friendly brawls) and this browser's settings */
export function toggleStates(player: Pick<Player, "availibilityStatus" | "receivePlayerOnlinePopups">, prefs: Prefs): Record<ToggleName, boolean> {
  return {
    socialPvp: player.availibilityStatus !== PlayerAvailabilityStatus.PLAYER_UNAVAILABLE,
    onlineNotices: player.receivePlayerOnlinePopups === ReceivePlayerOnlinePopupsStatus.RECEIVE_ENABLED,
    music: prefs.music,
    sfx: prefs.sfx,
    chatPreview: prefs.chatPreview,
    vibration: prefs.vibration,
  };
}

/** the toggles' ON / OFF words (the prefab holds placeholders) */
export interface ToggleWords {
  on: string;
  off: string;
}

function setToggle(toggle: UiNode, on: boolean, words: ToggleWords): void {
  setText(toggle.find("ON Text"), words.on);
  setText(toggle.find("OFF Text"), words.off);
  setActive(toggle.find("BG/On Icon"), on);
  setActive(toggle.find("BG/Off Icon"), !on);
  setActive(toggle.find("ON Text"), on);
  setActive(toggle.find("OFF Text"), !on);
}

export const toggleOn = (toggle: UiNode): boolean => toggle.find("BG/On Icon").active;

/** the graphics level each bound popup shows selected (read back by settingsTexts) */
const shownGraphics = new WeakMap<UiTree, Graphics>();

/** Fills the settings popup: the chosen graphics tab in its selected look (green), the others unselected (purple). */
/** the buttons a lockable feature gates: ACCOUNT LINK while account linking is unlocked, TIME SETTINGS and its label
 *  while time settings are */
export function bindFeatureButtons(view: UiTree, unlocked: (feature: "ACCOUNT_LINKING" | "TIME_SETTINGS") => boolean): void {
  setActive(view.root.find(SETTINGS.accountLink), unlocked("ACCOUNT_LINKING"));
  setActive(view.root.find(SETTINGS.timeSettings), unlocked("TIME_SETTINGS"));
  setActive(view.root.find(SETTINGS.timeSettingsLabel), unlocked("TIME_SETTINGS"));
}

/** The EMAIL button's label key: none while the account's state is asked for, UPDATE EMAIL once a PIN was asked for
 *  or an address verified, else EMAIL. */
export function emailButtonKey(state: EmailConnectState | null): string | null {
  if (state === null) return null;
  return state === EmailConnectState.EMAIL_CONNECT_REQUESTED || state === EmailConnectState.EMAIL_CONNECT_VERIFIED ? "EMAIL_CONNECT_FINISHED" : "EMAIL_CONNECT_NOT_FINISHED";
}

/** EMAIL: shown while its feature is unlocked; while the account's state is asked for (null) it has no label and
 *  cannot be pressed, then its label follows the state. */
export function bindEmailButton(view: UiTree, unlocked: boolean, state: EmailConnectState | null, t: (key: string) => string): void {
  const button = view.root.find(SETTINGS.emailConnect);
  setActive(button, unlocked);
  const key = emailButtonKey(state);
  setText(button.find("Text"), key === null ? "" : t(key));
  setInteractable(button, key !== null);
}

/** what the EMAIL button shows: its label and whether it can be pressed (null: hidden) */
export function emailButtonTexts(view: UiTree): { label: string; pressable: boolean } | null {
  const button = view.root.find(SETTINGS.emailConnect);
  return button.active ? { label: textOf(button.find("Text")), pressable: isInteractable(button) } : null;
}

export function applySettingsBindings(view: UiTree, prefs: Prefs, toggles: Record<ToggleName, boolean>, version: string, words: ToggleWords = { on: "ON", off: "OFF" }): void {
  const root = view.root;
  hide(root, SETTINGS_HIDDEN);
  const tabs = root.find(SETTINGS.graphicsTabs);
  for (const g of GRAPHICS) applyTabLook(root, tabs.find(g.tab), g.level === prefs.graphics);
  shownGraphics.set(view, prefs.graphics);
  setText(root.find(SETTINGS.languageText), languageName(prefs.language));
  for (const [name, path] of Object.entries(TOGGLES) as [ToggleName, string][]) setToggle(root.find(path), toggles[name], words);
  setText(root.find(SETTINGS.version), version);
}

export function settingsTexts(view: UiTree): { graphics: string; language: string; toggles: Record<ToggleName, boolean>; version: string } {
  const root = view.root;
  return {
    graphics: shownGraphics.get(view) ?? "",
    language: textOf(root.find(SETTINGS.languageText)),
    toggles: Object.fromEntries(Object.entries(TOGGLES).map(([k, p]) => [k, toggleOn(root.find(p))])) as Record<ToggleName, boolean>,
    version: textOf(root.find(SETTINGS.version)),
  };
}

// --- the language list ---------------------------------------------------------------------------------------------

export const LANGUAGE = {
  scrim: "Overlay Canvas/Scrim",
  frame: "Overlay Canvas/Frame",
  grid: "Overlay Canvas/Frame/Language Button Layout",
  archetype: "Language Button Archetype",
} as const;

const archetypes = new WeakMap<UiTree, UiNode>();

/** One button per language (the archetype copied, taken out of the grid the first time), the shown one marked. */
export function applyLanguageBindings(view: UiTree, current: string): void {
  const grid = view.root.find(LANGUAGE.grid);
  let proto = archetypes.get(view);
  if (!proto) {
    proto = grid.find(LANGUAGE.archetype);
    archetypes.set(view, proto);
  }
  grid.children = LANGUAGES.map((l) => {
    const b = proto.clone();
    b.name = l.language;
    setActive(b, true);
    setText(b.find("Layout/Text"), l.name);
    setActive(b.find("Layout/Icon"), l.language === current);
    return b;
  });
}

/** the language of a button of the list */
export const languageOf = (view: UiTree, button: UiNode): string | undefined =>
  view.root.find(LANGUAGE.grid).children.includes(button) ? button.name : undefined;

// --- about ------------------------------------------------------------------------------------------------------------

export const ABOUT = {
  scrim: "Overlay Canvas/Scrim",
  frame: "Overlay Canvas/Frame",
  close: "Overlay Canvas/Frame/Close Button",
  viewport: "Overlay Canvas/Frame/Credits Scroll/Scroll View/Viewport",
  content: "Overlay Canvas/Frame/Credits Scroll/Scroll View/Viewport/Content",
} as const;

// --- account linking ------------------------------------------------------------------------------------------------

const O = "Overlay Canvas";
const MW = `${O}/Main Window`;
const GW = `${O}/Generate Code Window/Frame`;
const EW = `${O}/Enter Code Window/Frame`;
const VW = `${O}/Generate Verify Code Window/Frame`;
const IW = `${O}/Verify Code Input Window/Frame`;
export const LINK = {
  scrim: `${O}/Scrim`,
  main: MW,
  close: `${MW}/Close Button`,
  generate: `${MW}/Generate Code Button`,
  enter: `${MW}/Enter Code Button`,
  generated: `${O}/Generate Code Window`,
  generatedCode: `${GW}/Generated Code Label`,
  generatedTimer: `${GW}/Timer Label`,
  generatedCancel: `${GW}/Cancel Button`,
  entering: `${O}/Enter Code Window`,
  input: `${EW}/InputFieldV2`,
  inputText: `${EW}/InputFieldV2/Text Area/Text`,
  inputPlaceholder: `${EW}/InputFieldV2/Text Area/Placeholder`,
  enterCancel: `${EW}/Cancel Button`,
  enterGo: `${EW}/Enter Button`,
  verifyCode: `${O}/Generate Verify Code Window`,
  verifyCodeLabel: `${VW}/Generated Code Label`,
  verifyCodeTimer: `${VW}/Timer Label`,
  verifyCodeCancel: `${VW}/Cancel Button`,
  verifyInput: `${O}/Verify Code Input Window`,
  verifyField: `${IW}/InputField`,
  verifyText: `${IW}/InputField/Text Area/Text`,
  verifyPlaceholder: `${IW}/InputField/Text Area/Placeholder`,
  verifyTimer: `${IW}/Timer Label`,
  verifyCancel: `${IW}/Cancel Button`,
  verifyGo: `${IW}/Enter Button`,
  primaryDone: `${O}/Primary Account Completion Window`,
  primaryDoneButton: `${O}/Primary Account Completion Window/Frame/Primary Account Success Button`,
  secondaryDone: `${O}/Secodary Account Completion Window`,
  secondaryDoneButton: `${O}/Secodary Account Completion Window/Frame/Secondary Account Success Button`,
} as const;

/** the windows over the main one, by what each shows */
export const LINK_WINDOWS = {
  generated: LINK.generated,
  entering: LINK.entering,
  verifyCode: LINK.verifyCode,
  verifyInput: LINK.verifyInput,
  primaryDone: LINK.primaryDone,
  secondaryDone: LINK.secondaryDone,
} as const;
/** "main": no window over the main one */
export type LinkWindow = keyof typeof LINK_WINDOWS | "main";

/**
 * Where a link is. The primary device (the account to share) generates a link code (shown with the time it has left);
 * the secondary device enters it and gets a verification code (shown with its time); the primary is told and enters
 * that code; then the secondary plays the primary's account. Times are in seconds since the epoch.
 */
export interface LinkState {
  window: LinkWindow;
  /** the primary's link code and when it expires (from GENERATE CODE until a reset) */
  code?: { code: string; expires: number };
  /** the secondary's verification code and when it expires (from its ENTER until a reset) */
  verification?: { code: string; expires: number };
  /** what is typed in the link code field (secondary) and in the verification code field (primary) */
  typedCode: string;
  typedVerify: string;
}

export const newLink = (): LinkState => ({ window: "main", typedCode: "", typedVerify: "" });

/** Back to the main window, both codes forgotten (what was typed stays in its field). */
export const resetLink = (s: LinkState): LinkState => ({ window: "main", typedCode: s.typedCode, typedVerify: s.typedVerify });

/** the alert's text key when a code ran out (the link starts over), else null; the link code is checked first */
export function linkExpired(s: LinkState, now: number): "ACCOUNT_LINK_CODE_EXPIRED" | "ACCOUNT_LINK_VERIFICATION_CODE_EXPIRED" | null {
  if (s.code && now >= s.code.expires) return "ACCOUNT_LINK_CODE_EXPIRED";
  if (s.verification && now >= s.verification.expires) return "ACCOUNT_LINK_VERIFICATION_CODE_EXPIRED";
  return null;
}

/** the alert's text key for a refused link code or verification code: the link's own refusals by name, else generic */
export function linkErrorKey(code: number): string {
  const name = ResponseCode[code];
  return code >= ResponseCode.ACCOUNT_LINK_CODE_DOES_NOT_EXIST && code <= ResponseCode.ACCOUNT_LINK_VERIFY_CODE_DOES_NOT_EXIST && name ? `RPC_ERROR_${name}` : "ACCOUNT_LINK_RPC_ERROR_GENERIC";
}

function setField(root: UiNode, text: string, placeholder: string, typed: string): void {
  setText(root.find(text), typed);
  setActive(root.find(placeholder), typed === "");
}

/** Shows the link's window: its code and the time it has left, what is typed in its field. */
export function applyAccountLinkBindings(view: UiTree, s: LinkState, now: number, loc: Pick<Loc, "t">): void {
  const root = view.root;
  for (const [w, path] of Object.entries(LINK_WINDOWS)) setActive(root.find(path), w === s.window);
  setActive(root.find(`${EW}/InputField`), false); // the field the prefab replaced by InputFieldV2
  const left = (expires: number | undefined) => (expires === undefined ? "" : formatTimeLeft(expires - now, loc));
  setText(root.find(LINK.generatedCode), s.code?.code ?? "");
  setText(root.find(LINK.generatedTimer), left(s.code?.expires));
  setText(root.find(LINK.verifyTimer), left(s.code?.expires));
  setText(root.find(LINK.verifyCodeLabel), s.verification?.code ?? "");
  setText(root.find(LINK.verifyCodeTimer), left(s.verification?.expires));
  setField(root, LINK.inputText, LINK.inputPlaceholder, s.typedCode);
  setField(root, LINK.verifyText, LINK.verifyPlaceholder, s.typedVerify);
}

/** what the link popup shows (tests, the end-to-end hooks) */
export function linkTexts(view: UiTree): { window: LinkWindow; code: string; codeTimer: string; verification: string; verificationTimer: string } {
  const root = view.root;
  const window = (Object.entries(LINK_WINDOWS).find(([, p]) => root.find(p).active)?.[0] ?? "main") as LinkWindow;
  return {
    window,
    code: textOf(root.find(LINK.generatedCode)),
    codeTimer: textOf(root.find(window === "verifyInput" ? LINK.verifyTimer : LINK.generatedTimer)),
    verification: textOf(root.find(LINK.verifyCodeLabel)),
    verificationTimer: textOf(root.find(LINK.verifyCodeTimer)),
  };
}
