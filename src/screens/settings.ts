// The settings popup (the header's settings button on the home screen) and the popups it opens, drawn on one canvas
// (bound by settings-bindings.ts). GRAPHICS picks the graphics level (graphics-quality.ts: the screen resolution and
// the 3D pipeline assets; kept in this browser; the popup is drawn again at the new resolution; a level above the
// server's allowed one is refused with an alert); LANGUAGE opens the language list: a language chosen loads its texts,
// the game's content update runs (src/content-update.ts) and the game goes back to the home screen, every view made again
// in it (its labels in the language's font; the language already shown only closes the list); the friendly brawl
// toggles go to the server (once each); music, sound,
// chat previews and vibration are kept in this browser. ABOUT shows the credits; LINK ACCOUNTS (while its feature is unlocked) links two browsers to
// one account through the server: GENERATE CODE (the account to share) shows the server's link code and the time it has
// left; ENTER CODE (the other browser) takes that code and shows a verification code; the first browser, told the code
// was entered, takes the verification code; the other browser is told the account's id, keeps it and starts over as
// that account. A code that runs out starts the link over (an alert says which); CANCEL asks first. TIME SETTINGS (while
// its feature is unlocked) opens the tournament payout hour (time-settings.ts). INTRO CINEMATIC (with the app package)
// plays the intro again on its own (title.ts), then the game goes back home. REDEEM CODE (redeem-code.ts) sends the code
// typed to the server; what it grants opens as a pack in place of the settings. EMAIL (while its feature is unlocked)
// says EMAIL or UPDATE EMAIL once the server's email verification service answered the account's state, and opens the
// email sign up (email-connect.ts) with the state read again. The close button or a tap outside goes back.
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import { RELEASE_NAME } from "../content/release";
import { playIntro } from "./title";
import {
  AccountLinkCodeVerifiedDynamicMessageSchema,
  DynamicMessageType,
  type EmailConnectState,
  EnterAccountLinkCodeRequestSchema,
  EnterAccountLinkCodeResponseSchema,
  GenerateAccountLinkCodeRequestSchema,
  GenerateAccountLinkCodeResponseSchema,
  PlayerAvailabilityStatus,
  ReceivePlayerOnlinePopupsStatus,
  RedeemRedemptionCodeRequestSchema,
  RedeemRedemptionCodeResponseSchema,
  UpdatePlayerAvailabilityRequestSchema,
  UpdatePlayerAvailabilityResponseSchema,
  UpdateReceivePlayerOnlinePopupsStatusRequestSchema,
  UpdateReceivePlayerOnlinePopupsStatusResponseSchema,
  VerifyAccountLinkCodeRequestSchema,
  VerifyAccountLinkCodeResponseSchema,
} from "../gen/serverproto_pb";
import { RpcFailed } from "../net/connection";
import { readPrefs, writePrefs, type Prefs } from "../prefs";
import { VerticalScroll } from "../ui/scroll";
import { setActive, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { ConfirmDialog } from "./confirm-dialog";
import { chooseGraphics } from "../graphics-quality";
import { refuse } from "./refusal";
import { currentServer, restoreAccount } from "./connect";
import type { Nav } from "./nav";
import {
  ABOUT,
  ABOUT_VIEW,
  ACCOUNT_LINK_VIEW,
  applyAccountLinkBindings,
  applyLanguageBindings,
  applySettingsBindings,
  bindEmailButton,
  bindFeatureButtons,
  emailButtonTexts,
  GRAPHICS,
  LANGUAGE,
  LANGUAGE_VIEW,
  languageOf,
  LINK,
  linkErrorKey,
  linkExpired,
  linkTexts,
  newLink,
  resetLink,
  SETTINGS,
  SETTINGS_VIEW,
  settingsTexts,
  toggleStates,
  TOGGLES,
  type LinkState,
  type ToggleName,
} from "./settings-bindings";
import { privacyLinksPopup, privacySettingsPopup } from "./privacy-popups";
import { timeSettingsScreen } from "./time-settings";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { closeTextEntry, editText } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, sendOnce, type Sender } from "../server-requests";
import { applyRedeemBindings, REDEEM, redeemErrorKey, redeemSubmittable, redeemTexts, redeemTyped } from "./redeem-code";
import { claimOnce } from "./reward-claims";
import { packOpeningScreen } from "./pack-opening";
import { EmailVerification } from "../net/email-verification";
import { emailConnectPopup } from "./email-connect";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the settings show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneSettings?: ReturnType<typeof settingsTexts> & {
      open: Popup;
      languages: string[];
      link: ReturnType<typeof linkTexts>;
      dialog: string | null;
      redeem: ReturnType<typeof redeemTexts>;
      email: ReturnType<typeof emailButtonTexts>;
    };
  }
}

/** what the alert says when the player picks a graphics level above the one the server allows for the device */
const GRAPHICS_REFUSED = "SETTINGS_GRAPHICS_OPTION_DISABLED";

/** the popup on top */
export type Popup = "settings" | "language" | "about" | "link";
const TREE = { settings: 0, language: 1, about: 2, link: 3 } as const satisfies Record<Popup, number>;

export interface SettingsScene extends Scene {
  trees: [settings: UiTree, language: UiTree, about: UiTree, link: UiTree];
}

export interface SettingsOptions {
  /** what happens once the language changed (default: back to the home screen, its views made again) */
  languageChanged?: () => void;
  /** starts over as the account a link gave this browser (default: the page loads again) */
  restart?: () => void;
  storage?: Storage;
  /** the time now, in seconds since the epoch (the link codes' timers) */
  now?: () => number;
  /** how often the link codes' timers count down, in ms */
  tickMs?: number;
}

export const VERSION = `${RELEASE_NAME} · arcane-web`;

const words = (session: Session) => ({ on: session.loc.t("SETTINGS_TOGGLE_ON"), off: session.loc.t("SETTINGS_TOGGLE_OFF") });

async function loadForSession(session: Session): Promise<SettingsScene> {
  const [player, settings, language, about, link, intro] = await Promise.all([
    session.player(),
    session.assets.prefab(SETTINGS_VIEW),
    session.assets.prefab(LANGUAGE_VIEW),
    session.assets.prefab(ABOUT_VIEW),
    session.assets.prefab(ACCOUNT_LINK_VIEW),
    session.assets.hasPlayerData(),
  ]);
  const prefs = readPrefs();
  applySettingsBindings(settings, prefs, toggleStates(player, prefs), VERSION, words(session));
  bindFeatureButtons(settings, (f) => featureUnlocked(player, featureId(f)));
  bindEmailButton(settings, featureUnlocked(player, featureId("EMAIL_CONNECT")), null, (k) => session.loc.t(k)); // until the service answers
  applyRedeemBindings(settings, "", true); // SUBMIT as the prefab has it until the field changes
  // the intro plays the app package's title view: without the app package there is none to play
  setActive(settings.root.find(SETTINGS.intro), intro);
  applyLanguageBindings(language, session.loc.language || prefs.language);
  for (const t of [language, about, link]) setActive(t.root, false);
  const trees: SettingsScene["trees"] = [settings, language, about, link];
  return { trees, images: await sceneImages(session.assets, trees) };
}

export function settingsScreen(nav: Nav, options: SettingsOptions = {}): Screen {
  const session = nav.session;
  const storage = options.storage ?? localStorage;
  const view = new ViewCanvas<SettingsScene>("settings", "settings", true); // a popup view: its scrim dims the screen under it
  let open: Popup = "settings";
  const now = options.now ?? serverNow;
  let link: LinkState = newLink();
  /** REDEEM CODE: the code typed, and whether SUBMIT can be pressed (as the prefab has it until the field changes) */
  let redeem = { code: "", submittable: true };
  /** the account's email state as the service answered it (null: not yet) */
  let email: EmailConnectState | null = null;
  const emailService = async () => new EmailVerification(session.conn.server, (await session.player()).id);
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => redraw(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  let aboutScroll: VerticalScroll | undefined;
  let disposed = false;

  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneSettings = {
      ...settingsTexts(scene.trees[0]),
      open,
      languages: scene.trees[1].root.find(LANGUAGE.grid).children.map((b) => b.name),
      link: linkTexts(scene.trees[3]),
      dialog: dialog.texts()?.text ?? null,
      redeem: redeemTexts(scene.trees[0]),
      email: emailButtonTexts(scene.trees[0]),
    };
  };
  const redraw = () => {
    view.draw();
    publish();
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const rebind = async (scene: SettingsScene) => {
    const prefs = readPrefs(storage);
    const player = await session.player();
    applySettingsBindings(scene.trees[0], prefs, toggleStates(player, prefs), VERSION, words(session));
    bindFeatureButtons(scene.trees[0], (f) => featureUnlocked(player, featureId(f)));
    applyRedeemBindings(scene.trees[0], redeem.code, redeem.submittable);
    bindEmailButton(scene.trees[0], featureUnlocked(player, featureId("EMAIL_CONNECT")), email, (k) => session.loc.t(k));
    if (!disposed) redraw();
  };
  /** the EMAIL button's state: asked for once the settings show */
  const readEmailState = async (scene: SettingsScene) => {
    email = await (await emailService()).state();
    if (!disposed) await rebind(scene);
  };
  /** EMAIL: the state read again (under the scrim), then the email sign up over the settings */
  const openEmail = async () => {
    const state = await sendOnce(session, "email connect", LIGHT_SCRIM, async () => (await emailService()).state());
    if (state === "busy" || disposed) return;
    nav.push(emailConnectPopup(state));
  };
  const show = async (scene: SettingsScene, popup: Popup) => {
    for (const p of ["language", "about", "link"] as const) setActive(scene.trees[TREE[p]].root, p === popup);
    open = popup;
    if (popup === "link") {
      link = newLink();
      bindLink(scene);
    }
    await fetchMissingImages(session.assets, scene, [scene.trees[TREE[popup]]]);
    if (!disposed) redraw();
  };
  const bindLink = (scene: SettingsScene) => applyAccountLinkBindings(scene.trees[3], link, now(), session.loc);
  const setLink = (scene: SettingsScene, next: LinkState) => {
    link = next;
    bindLink(scene);
    redraw();
    void fetchMissingImages(session.assets, scene, [scene.trees[3]]).then(() => !disposed && redraw()); // a window shown the first time
  };

  const setPref = (scene: SettingsScene, change: Partial<Prefs>) => {
    writePrefs(change, storage);
    void rebind(scene);
  };

  const toggle = async (scene: SettingsScene, name: ToggleName, on: boolean) => {
    if (name === "music" || name === "sfx" || name === "chatPreview" || name === "vibration") return setPref(scene, { [name]: on });
    const key = `setting ${name}`;
    try {
      await sendOnce(session, key, LIGHT_SCRIM, async (send) => {
        if (name === "socialPvp") {
          const status = on ? PlayerAvailabilityStatus.PLAYER_AVAILABLE : PlayerAvailabilityStatus.PLAYER_UNAVAILABLE;
          await send.call("update_player_availability", create(UpdatePlayerAvailabilityRequestSchema, { status }), UpdatePlayerAvailabilityResponseSchema);
          await session.applyPlayer({ profile: { availability: status } });
        } else {
          const status = on ? ReceivePlayerOnlinePopupsStatus.RECEIVE_ENABLED : ReceivePlayerOnlinePopupsStatus.RECEIVE_DISABLED;
          await send.call(
            "update_receive_player_online_popups_status",
            create(UpdateReceivePlayerOnlinePopupsStatusRequestSchema, { status }),
            UpdateReceivePlayerOnlinePopupsStatusResponseSchema,
          );
          await session.applyPlayer({ profile: { onlinePopups: status } });
        }
        await rebind(scene);
      });
    } catch (e) {
      failed(e);
    }
  };

  const chooseLanguage = async (language: string) => {
    try {
      await sendOnce(session, "language", NO_SCRIM, async () => {
        await session.loc.switchTo(language);
        writePrefs({ language }, storage);
        // the change of screen it makes runs the game's content update first, as a change of language forces it
        const updates = nav.contentUpdates;
        if (updates) {
          updates.forceNext();
          await updates.screenChanged({});
        }
        if (disposed) return;
        (options.languageChanged ?? (() => (nav.home(), nav.remake())))(); // home, its texts bound again in the new language
      });
    } catch (e) {
      failed(e);
    }
  };

  /** a link step on the server: a refusal shows the alert the original shows for it */
  const linkStep = async (key: string, refused: (e: unknown) => string, step: (send: Sender) => Promise<void>) => {
    try {
      await sendOnce(session, key, LIGHT_SCRIM, step);
    } catch (e) {
      nav.log(e);
      if (!disposed) void dialog.alert(session.loc.t(refused(e))).catch(failed);
    }
  };
  const refusal = (e: unknown) => linkErrorKey(e instanceof RpcFailed ? e.code : -1);

  /** GENERATE CODE (the account to share): the server's link code, shown with the time it has left */
  const generate = (scene: SettingsScene) =>
    linkStep("account link", () => "ACCOUNT_LINK_GENERATE_CODE_FAILED", async (send) => {
      const res = await send.call("generate_account_link_code", create(GenerateAccountLinkCodeRequestSchema, {}), GenerateAccountLinkCodeResponseSchema);
      if (disposed || open !== "link") return;
      setLink(scene, { ...link, window: "generated", code: { code: res.accountLinkCode, expires: Number(res.codeExpirationTimestamp) } });
    });

  /** ENTER (the other browser): the link code typed → the verification code to enter on the first browser */
  const enterCode = (scene: SettingsScene) =>
    linkStep("account link", refusal, async (send) => {
      const res = await send.call("enter_account_link_code", create(EnterAccountLinkCodeRequestSchema, { accountLinkCode: link.typedCode }), EnterAccountLinkCodeResponseSchema);
      if (disposed || open !== "link") return;
      setLink(scene, { ...link, window: "verifyCode", verification: { code: res.accountLinkVerifyCode, expires: Number(res.verifyCodeExpirationTimestamp) } });
    });

  /** ENTER (the account to share): the verification code typed → the other browser plays this account */
  const verify = (scene: SettingsScene) =>
    linkStep("account link", refusal, async (send) => {
      const req = create(VerifyAccountLinkCodeRequestSchema, { accountLinkCode: link.code?.code ?? "", accountLinkVerifyCode: link.typedVerify });
      await send.call("verify_account_link_code", req, VerifyAccountLinkCodeResponseSchema);
      if (disposed || open !== "link") return;
      setLink(scene, { ...link, window: "primaryDone" });
    });

  /** the server's pushes to a link in progress: the other browser entered the code / this browser now has the account */
  const stopPushes = session.conn.onPush((m) => {
    const scene = view.scene;
    if (!scene || open !== "link") return;
    if (m.type === DynamicMessageType.ACCOUNT_LINK_CODE_ENTERED_DYNAMIC_MESSAGE) setLink(scene, { ...link, window: "verifyInput" });
    else if (m.type === DynamicMessageType.ACCOUNT_LINK_CODE_VERIFIED_DYNAMIC_MESSAGE) {
      const id = fromBinary(AccountLinkCodeVerifiedDynamicMessageSchema, m.payload).newAnonId;
      const base = currentServer(storage);
      if (id && base) restoreAccount(storage, base, id); // this browser logs in to that account from now on
      setLink(scene, { ...link, window: "secondaryDone" });
    }
  });

  /** the codes' timers; a code that ran out starts the link over, with an alert */
  const timer = window.setInterval(() => {
    const scene = view.scene;
    if (!scene || disposed || open !== "link") return;
    const expired = linkExpired(link, now());
    if (expired) {
      setLink(scene, resetLink(link));
      void dialog.alert(session.loc.t(expired)).catch(failed);
    } else if (link.window !== "main") {
      bindLink(scene);
      redraw();
    }
  }, options.tickMs ?? 1000);

  const askCancel = (scene: SettingsScene) =>
    void dialog
      .ask({ text: session.loc.t("ACCOUNT_LINK_CANCEL_PROMPT"), button: session.loc.t("ACCOUNT_LINK_CANCEL_PROMPT_CONFIRM_BUTTON") }, () => setLink(scene, resetLink(link)))
      .catch(failed);

  const typeIn = (scene: SettingsScene, field: string, typed: "typedCode" | "typedVerify") => {
    const tree = scene.trees[3];
    void editText(view.el, view.canvas, view.laid[3] ?? [], tree.root.find(field), { value: link[typed] }).then((text) => {
      if (text === null || disposed) return;
      setLink(scene, { ...link, [typed]: text });
    });
  };

  /** REDEEM CODE's field: what is typed keeps its letters and digits; SUBMIT follows whether it holds a code */
  const typeRedeem = (scene: SettingsScene) => {
    const tree = scene.trees[0];
    void editText(view.el, view.canvas, view.laid[0] ?? [], tree.root.find(REDEEM.input), { value: redeem.code, filter: redeemTyped }).then((text) => {
      if (text === null || disposed) return;
      const code = redeemTyped(text);
      redeem = { code, submittable: redeemSubmittable(code) };
      applyRedeemBindings(tree, redeem.code, redeem.submittable);
      redraw();
    });
  };
  /** SUBMIT: the server redeems the code; what it grants opens as a pack in place of the settings; a refusal says the
   *  code is invalid or has expired */
  const submitRedeem = async () => {
    try {
      const got = await claimOnce(session, "redeem code", LIGHT_SCRIM, (send) =>
        send.call("redeem_redemption_code", create(RedeemRedemptionCodeRequestSchema, { code: redeem.code }), RedeemRedemptionCodeResponseSchema),
      );
      if (got === "busy" || disposed || !got.length) return;
      nav.replace((n) => packOpeningScreen(n, { granted: got, again: 0n }));
    } catch (e) {
      nav.log(e);
      if (!disposed) void dialog.alert(session.loc.t(redeemErrorKey(e instanceof RpcFailed ? e.code : -1))).catch(failed);
    }
  };

  const tapLink = (scene: SettingsScene, at: (p: string) => boolean, outside: boolean) => {
    switch (link.window) {
      case "main":
        if (at(LINK.generate)) return void generate(scene);
        if (at(LINK.enter)) return setLink(scene, { ...link, window: "entering" });
        if (at(LINK.close) || outside) return void show(scene, "settings");
        return;
      case "generated":
        if (at(LINK.generatedCancel)) askCancel(scene);
        return;
      case "entering":
        if (at(LINK.enterCancel)) return setLink(scene, { ...link, window: "main" });
        if (at(LINK.enterGo)) return void enterCode(scene);
        if (at(LINK.input)) typeIn(scene, LINK.input, "typedCode");
        return;
      case "verifyCode":
        if (at(LINK.verifyCodeCancel)) askCancel(scene);
        return;
      case "verifyInput":
        if (at(LINK.verifyCancel)) return askCancel(scene);
        if (at(LINK.verifyGo)) return void verify(scene);
        if (at(LINK.verifyField)) typeIn(scene, LINK.verifyField, "typedVerify");
        return;
      case "primaryDone":
        if (at(LINK.primaryDoneButton)) void show(scene, "settings");
        return;
      case "secondaryDone":
        if (at(LINK.secondaryDoneButton)) (options.restart ?? (() => location.reload()))(); // starts over as the linked account
        return;
    }
  };

  view.afterDraw = (laid) => aboutScroll?.measure(laid[2]!);
  view.run(() => load(), "the settings", (e) => nav.log(e), (scene) => {
    const a = scene.trees[2].root;
    aboutScroll = new VerticalScroll(a.find(ABOUT.viewport), a.find(ABOUT.content));
    redraw();
    void readEmailState(scene).catch(failed);
  });
  function load() {
    return loadForSession(session);
  }
  const scrollBy = (pixels: number) => {
    if (open === "about" && aboutScroll?.byPixels(pixels)) {
      view.invalidate();
    }
  };

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return publish();
      const tree = scene.trees[TREE[open]];
      const on = view.hitsIn(TREE[open], x, y);
      const at = (p: string) => on.includes(tree.root.find(p));
      if (open === "language") {
        const b = on.find((n) => languageOf(tree, n));
        // the language shown: the list closes, nothing reloads
        if (b) return void (b.name === session.loc.language ? show(scene, "settings") : chooseLanguage(b.name));
        if (!at(LANGUAGE.frame)) void show(scene, "settings");
        return;
      }
      if (open === "about") {
        if (at(ABOUT.close) || !at(ABOUT.frame)) void show(scene, "settings");
        return;
      }
      if (open === "link") return tapLink(scene, at, tappedOutside(on, tree.root.find(LINK.scrim), tree.root.find(LINK.main)));
      // the settings popup itself
      if (at(SETTINGS.close) || !at(SETTINGS.frame)) return nav.back();
      const tabs = tree.root.find(SETTINGS.graphicsTabs);
      const g = GRAPHICS.find((x) => on.includes(tabs.find(x.tab)));
      if (g) {
        if (g.level === readPrefs(storage).graphics) return;
        // a level above the one the server allows for the device: refused, the tabs stay
        if (!chooseGraphics(g.level, storage)) return refuse(session.assets, view, session.loc.t(GRAPHICS_REFUSED), "default");
        return nav.remake(); // drawn again at the new resolution, with the screen under the settings
      }
      if (at(SETTINGS.language)) return void show(scene, "language");
      if (at(SETTINGS.credits)) return void show(scene, "about");
      // the intro again on its own: the title plays it and opens the case, then the game goes back home
      if (at(SETTINGS.intro)) return void playIntro(session).then(() => (nav.home(), nav.remake()));
      if (at(SETTINGS.accountLink)) return void show(scene, "link");
      if (at(SETTINGS.timeSettings)) return nav.push(timeSettingsScreen);
      if (at(SETTINGS.privacySettings)) return nav.push(privacySettingsPopup());
      if (at(SETTINGS.privacyPolicy)) return nav.push(privacyLinksPopup());
      if (at(SETTINGS.emailConnect)) return void (email !== null && openEmail().catch(failed));
      // SUBMIT lies over the field's end: it takes the tap there; greyed out, it does nothing
      if (at(REDEEM.button)) return void (redeem.submittable && submitRedeem());
      if (at(REDEEM.input)) return typeRedeem(scene);
      for (const [name, path] of Object.entries(TOGGLES) as [ToggleName, string][]) {
        if (at(path)) {
          const now = settingsTexts(tree).toggles[name];
          return void toggle(scene, name, !now);
        }
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopPushes();
      window.clearInterval(timer);
      dialog.close();
      closeTextEntry();
      view.dispose();
      delete window.__arcaneSettings;
    },
  };
}
