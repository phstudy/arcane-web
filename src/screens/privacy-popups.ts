// The settings' privacy popups. PRIVACY SETTINGS (ui_view_privacysettingsview): three choices, each with its text,
// its current status (ON in green, OFF in red) and CHANGE, which turns it the other way; the choices are kept in this
// browser's settings (prefs.ts), as the game keeps them with its device services. PRIVACY / TERMS
// (ui_view_ccpaview): the privacy policy and the user agreement open their pages (the served gamedata constants'
// addresses) in a new tab; the identity PIN is the device services' and is not shown. The close button or the scrim
// closes either. Paths start below each view's root and were read from the v29 prefabs.
import type { Screen } from "../app";
import { readPrefs, writePrefs, type Prefs } from "../prefs";
import { tappedOutside, within } from "../ui/hit";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the privacy settings popup's statuses, on pages opened with ?e2e */
    __arcanePrivacy?: { thirdPartyAds: string; internalAds: string; usageSharing: string };
    /** the pages the privacy links popup opened, on pages opened with ?e2e */
    __arcanePrivacyLinks?: string[];
  }
}

export const PRIVACY_SETTINGS_VIEW = "ui_view_privacysettingsview";
export const CCPA_VIEW = "ui_view_ccpaview";

const PF = "Overlay Canvas/Frame";
const tab = (name: string) => ({ status: `${PF}/VerticalLayout/${name}/StatusText`, change: `${PF}/VerticalLayout/${name}/ChangeButton` });
export const PRIVACY = {
  scrim: "Overlay Canvas/Scrim",
  frame: PF,
  close: `${PF}/Close Button`,
  thirdPartyAds: tab("Third_Party_Targeted_Ad Tab"),
  internalAds: tab("In-game_Targeting Tab"),
  usageSharing: tab("Usage_Sharing Tab"),
} as const;

const CF = "Overlay Canvas/Frame";
export const CCPA = {
  scrim: "Overlay Canvas/Scrim",
  frame: CF,
  close: `${CF}/Close Button`,
  privacy: `${CF}/Contents/Privacy Button`,
  agreement: `${CF}/Contents/User Agreement Button`,
  pin: `${CF}/Contents/Generate PIN Button`,
  generatedPin: `${CF}/Contents/Generated Pin`,
} as const;

type Choice = "thirdPartyAds" | "internalAds" | "usageSharing";
const CHOICES: readonly Choice[] = ["thirdPartyAds", "internalAds", "usageSharing"];
/** the status colours: on, off */
const ON_COLOR = [0.8, 0.9215686, 0.4117647, 1] as const;
const OFF_COLOR = [0.9254902, 0.3764706, 0.4901961, 1] as const;

/** A choice's status line: "Current status: ON" in green, or OFF in red. */
export function bindPrivacyStatus(label: UiNode, on: boolean, t: (key: string) => string): void {
  setText(label, t(on ? "PRIVACY_SETTINGS_ON_STATUS" : "PRIVACY_SETTINGS_OFF_STATUS"));
  const text = label.component("Text");
  if (text) text.color = [...(on ? ON_COLOR : OFF_COLOR)];
}

export function applyPrivacyBindings(tree: UiTree, prefs: Pick<Prefs, Choice>, t: (key: string) => string): void {
  for (const c of CHOICES) bindPrivacyStatus(tree.root.find(PRIVACY[c].status), prefs[c], t);
}

export const privacySettingsPopup = () =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("privacy-settings", "privacy settings", true);
    const t = (k: string) => session.loc.t(k);
    const publish = (tree: UiTree) => {
      if (exposeForTests())
        window.__arcanePrivacy = {
          thirdPartyAds: textOf(tree.root.find(PRIVACY.thirdPartyAds.status)),
          internalAds: textOf(tree.root.find(PRIVACY.internalAds.status)),
          usageSharing: textOf(tree.root.find(PRIVACY.usageSharing.status)),
        };
    };
    view.run(
      async () => {
        const tree = await session.assets.prefab(PRIVACY_SETTINGS_VIEW);
        applyPrivacyBindings(tree, readPrefs(), t);
        publish(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the privacy settings",
      (e) => nav.log(e),
    );
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const tree = scene.trees[0];
        const on = view.hitsIn(0, x, y);
        const c = CHOICES.find((k) => within(tree.root.find(PRIVACY[k].change), on));
        if (c) {
          const prefs = writePrefs({ [c]: !readPrefs()[c] });
          applyPrivacyBindings(tree, prefs, t);
          publish(tree);
          return view.invalidate();
        }
        if (within(tree.root.find(PRIVACY.close), on) || tappedOutside(on, tree.root.find(PRIVACY.scrim), tree.root.find(PRIVACY.frame))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcanePrivacy;
      },
    };
  });

/** Opens a page in a new tab (the e2e hook lists it instead of leaving the test's page). */
function openPage(url: string): void {
  if (exposeForTests()) (window.__arcanePrivacyLinks ??= []).push(url);
  else window.open(url, "_blank", "noopener");
}

export const privacyLinksPopup = () =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("privacy-links", "privacy links", true);
    let urls = { privacy: "", agreement: "" };
    view.run(
      async () => {
        const [tree, gd] = await Promise.all([session.assets.prefab(CCPA_VIEW), session.gamedata("constants")]);
        const c = gd.single("constants");
        urls = { privacy: String(c.privacyPolicyUrl ?? ""), agreement: String(c.legalUserAgreementUrl ?? "") };
        setActive(tree.root.find(CCPA.pin), false);
        setActive(tree.root.find(CCPA.generatedPin), false);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the privacy links",
      (e) => nav.log(e),
    );
    view.onPointer({
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const tree = scene.trees[0];
        const on = view.hitsIn(0, x, y);
        if (within(tree.root.find(CCPA.privacy), on)) return void (urls.privacy && openPage(urls.privacy));
        if (within(tree.root.find(CCPA.agreement), on)) return void (urls.agreement && openPage(urls.agreement));
        if (within(tree.root.find(CCPA.close), on) || tappedOutside(on, tree.root.find(CCPA.scrim), tree.root.find(CCPA.frame))) nav.back();
      },
    });
    return { el: view.el, dispose: () => view.dispose() };
  });
