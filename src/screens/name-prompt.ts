// The name prompt (ui_view_agegatenameview): once the server marks the player as having to see it (its age gate status
// push after an early tutorial step), the next change of screen opens it instead of the screen asked for, as the game's
// state machine does. The field starts with the player's current name; while the name is not 4 to 14 characters the
// warning shows and OK is greyed. A tap on the field opens a text box (14 characters at most; spaces, control
// characters and < > \ are dropped as they are typed). OK sends age_gate (the game sends age 100), then
// update_player_profile with the new name (the avatar and the VIP background as they are), and goes home. A name the
// server refuses says PROFANITY_FILTER_NAME_REJECTION; any other failure leaves the prompt as it is.
import { create } from "@bufbuild/protobuf";
import { AgeGateRequestSchema, AgeGateResponseSchema, AgeGateStatus, ResponseCode, UpdatePlayerProfileRequestSchema, UpdatePlayerProfileResponseSchema } from "../gen/serverproto_pb";
import { RpcFailed } from "../net/connection";
import { LIGHT_SCRIM_AT_ONCE, sendOnce } from "../server-requests";
import { setActive, setText, type UiTree } from "../ui/tree";
import { setInteractable } from "./button-state";
import { ConfirmDialog } from "./confirm-dialog";
import type { Nav, ScreenFactory } from "./nav";
import { editText } from "./text-input";
import { filterUsername, USERNAME_MAX, validUsername } from "./username";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

export const NAME_PROMPT_VIEW = "ui_view_agegatenameview";
const W = "Overlay Canvas/Window";
export const NAME_PROMPT = {
  input: `${W}/Username input`,
  text: `${W}/Username input/Text Area/Text`,
  placeholder: `${W}/Username input/Text Area/Placeholder`,
  warning: `${W}/Invalid username label`,
  accept: `${W}/Accept button`,
} as const;

/** the age the prompt's age gate request carries */
export const PROMPT_AGE = 100n;

declare global {
  interface Window {
    __arcaneNamePrompt?: { name: string; valid: boolean; sending: boolean };
  }
}

/** Binds the prompt to `name`: the field's text, the warning, OK greyed while the name is not valid. */
export function applyNamePrompt(tree: UiTree, name: string): void {
  const r = tree.root;
  setText(r.find(NAME_PROMPT.text), name);
  setActive(r.find(NAME_PROMPT.placeholder), name === "");
  const valid = validUsername(name);
  setActive(r.find(NAME_PROMPT.warning), !valid);
  setInteractable(r.find(NAME_PROMPT.accept), valid);
}

export const namePromptScreen: ScreenFactory = (nav: Nav) => {
  const session = nav.session;
  const view = new ViewCanvas<Scene>("name-prompt", "name prompt");
  let name = "";
  let sending = false;
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const publish = () => {
    if (exposeForTests()) window.__arcaneNamePrompt = { name, valid: validUsername(name), sending };
  };
  const rebind = () => {
    const tree = view.scene?.trees[0];
    if (!tree) return;
    applyNamePrompt(tree, name);
    view.invalidate();
    publish();
  };
  const submit = async () => {
    if (sending || !validUsername(name)) return;
    sending = true;
    publish();
    const chosen = name;
    try {
      await sendOnce(session, "name prompt", LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call("age_gate", create(AgeGateRequestSchema, { age: PROMPT_AGE }), AgeGateResponseSchema);
        const p = await session.player();
        await send.call("update_player_profile", create(UpdatePlayerProfileRequestSchema, { newUsername: chosen, newAvatarId: p.avatarId, showVipBg: p.showVipProfileBg }), UpdatePlayerProfileResponseSchema);
        await session.applyPlayer({ profile: { username: chosen }, ageGate: AgeGateStatus.PASSED_AGE_GATE });
        nav.home();
      });
    } catch (e) {
      if (e instanceof RpcFailed && e.code === ResponseCode.USERNAME_IS_RESTRICTED) void dialog.alert(session.loc.t("PROFANITY_FILTER_NAME_REJECTION")).catch((x: unknown) => nav.log(x));
      else nav.log(e);
    } finally {
      sending = false;
      publish();
    }
  };
  view.run(
    async () => {
      const [tree, player] = await Promise.all([session.assets.prefab(NAME_PROMPT_VIEW), session.player()]);
      name = filterUsername(player.username);
      applyNamePrompt(tree, name);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]) };
    },
    "the name prompt",
    (e) => nav.log(e),
    () => publish(),
  );
  view.onPointer({
    tap(x, y) {
      const tree = view.scene?.trees[0];
      if (!tree || dialog.tap(x, y) || sending) return;
      const on = view.hitsIn(0, x, y);
      const r = tree.root;
      if (on.includes(r.find(NAME_PROMPT.accept))) return void submit();
      if (on.includes(r.find(NAME_PROMPT.input))) {
        void editText(view.el, view.canvas, view.laid[0] ?? [], r.find(NAME_PROMPT.input), { value: name, maxLength: USERNAME_MAX }).then((text) => {
          if (text === null) return;
          name = filterUsername(text);
          rebind();
        });
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneNamePrompt;
    },
  };
};
