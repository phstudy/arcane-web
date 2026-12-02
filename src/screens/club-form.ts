// The club form, as a popup over a club screen: CREATE CLUB (name, description, invite policy, required level, avatar,
// the create cost) or the club's settings (the same without the name). A tap on a field opens a text box, a policy
// button selects it, + / − step the required level between the lowest a club may ask and the highest player level,
// the avatar opens the pins the player owns (a pin tapped becomes the avatar). CREATE checks the name (four characters
// or more) and the description (not empty) and shows what is missing; OK is offered once something changed.
import { clone, create } from "@bufbuild/protobuf";
import { ClubInvitePolicy, ClubSettingsSchema, type ClubSettings } from "../gen/serverproto_pb";
import type { LaidOut } from "../ui/layout";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { isInteractable } from "./button-state";
import { applyAvatarListBindings, applyFormBindings, AVATARS, FORM, POLICY_BUTTONS } from "./clubs-bindings";
import { createProblems, DESCRIPTION_MAX, NAME_MAX, settingsChanged, type ClubConstants } from "./clubs-data";
import { editText } from "./text-input";

export interface FormHost {
  el: HTMLElement;
  canvas: HTMLCanvasElement;
  /** the form tree's last layout */
  laid(): readonly LaidOut[];
  redraw(): void;
}

export type FormTap = "submit" | "cancel" | null;

export class ClubForm {
  readonly settings: ClubSettings;
  name: string;
  private showErrors = false;
  private choosing = false;

  constructor(
    readonly tree: UiTree,
    readonly avatars: UiTree,
    readonly kind: "create" | "settings",
    private readonly initial: ClubSettings,
    private readonly k: Pick<ClubConstants, "minLevel" | "maxLevel">,
    private readonly look: { avatarIcons: Map<bigint, ImageRef>; owned: readonly bigint[]; cost: { count: bigint; icon: ImageRef | undefined } | null },
  ) {
    this.settings = clone(ClubSettingsSchema, initial);
    if (this.settings.levelRequirement < BigInt(k.minLevel)) this.settings.levelRequirement = BigInt(k.minLevel);
    this.name = "";
    setActive(tree.root, false);
    setActive(avatars.root, false);
  }

  get open(): boolean {
    return this.tree.root.active;
  }

  get avatarsOpen(): boolean {
    return this.choosing;
  }

  show(): void {
    setActive(this.tree.root, true);
    this.bind();
  }

  hide(): void {
    this.choosing = false;
    setActive(this.tree.root, false);
    setActive(this.avatars.root, false);
  }

  /** whether the form may be sent: CREATE once filled in (it then says what is missing), OK once changed */
  get problems(): { name: boolean; description: boolean } {
    return this.kind === "create" ? createProblems(this.name, this.settings) : { name: false, description: this.settings.description === "" };
  }

  bind(): void {
    const p = this.problems;
    applyFormBindings(this.tree, {
      name: this.kind === "create" ? this.name : null,
      settings: this.settings,
      minLevel: this.k.minLevel,
      maxLevel: this.k.maxLevel,
      errors: this.showErrors ? p : { name: false, description: false },
      submit: this.kind === "create" ? true : !p.description && settingsChanged(this.initial, this.settings),
      cost: this.look.cost,
      avatar: this.look.avatarIcons.get(this.settings.avatarId),
    });
    applyAvatarListBindings(this.avatars, this.look.owned, this.look.avatarIcons);
  }

  /** CREATE tapped: true when the form can go out, else its problems show */
  checkSubmit(): boolean {
    const p = this.problems;
    if (!p.name && !p.description) return true;
    this.showErrors = true;
    this.bind();
    return false;
  }

  /** A tap on the form (the nodes under it) or, while it is open, on the avatar list. */
  tap(host: FormHost, onForm: readonly UiNode[], onAvatars: readonly UiNode[]): FormTap {
    const root = this.tree.root;
    if (this.choosing) {
      const items = this.avatars.root.find(AVATARS.content).children;
      const i = items.findIndex((it) => onAvatars.includes(it));
      if (i >= 0 && this.look.owned[i] !== undefined) this.settings.avatarId = this.look.owned[i]!;
      this.choosing = false;
      setActive(this.avatars.root, false);
      this.bind();
      host.redraw();
      return null;
    }
    const at = (p: string) => onForm.includes(root.find(p));
    if (this.kind === "create" ? at(FORM.create) : at(FORM.ok)) {
      return isInteractable(root.find(this.kind === "create" ? FORM.create : FORM.ok)) ? "submit" : null;
    }
    if (at(FORM.cancel)) return "cancel";
    for (const [policy, path] of POLICY_BUTTONS) {
      if (!at(path)) continue;
      this.settings.invitePolicy = policy;
      this.bind();
      host.redraw();
      return null;
    }
    const step = at(FORM.plus) ? 1n : at(FORM.minus) ? -1n : 0n;
    if (step) {
      const next = this.settings.levelRequirement + step;
      if (next >= BigInt(this.k.minLevel) && next <= BigInt(this.k.maxLevel)) this.settings.levelRequirement = next;
      this.bind();
      host.redraw();
      return null;
    }
    if (at(FORM.avatarButton)) {
      if (!this.look.owned.length) return null;
      this.choosing = true;
      setActive(this.avatars.root, true);
      this.bind();
      host.redraw();
      return null;
    }
    if (this.kind === "create" && at(FORM.name)) {
      this.edit(host, FORM.name, this.name, NAME_MAX, (v) => (this.name = v.trim()));
      return null;
    }
    if (at(FORM.description)) {
      this.edit(host, FORM.description, this.settings.description, DESCRIPTION_MAX, (v) => (this.settings.description = v.trim()));
      return null;
    }
    return null;
  }

  private edit(host: FormHost, path: string, value: string, maxLength: number, keep: (v: string) => void): void {
    void editText(host.el, host.canvas, host.laid(), this.tree.root.find(path), { value, maxLength }).then((text) => {
      if (text === null || !this.open) return;
      keep(text);
      this.bind();
      host.redraw();
    });
  }
}

/** A new club's settings: open to all, the given avatar, the lowest level. */
export const newClubSettings = (avatarId: bigint, minLevel: number): ClubSettings => create(ClubSettingsSchema, { avatarId, invitePolicy: ClubInvitePolicy.OPEN_INVITE_POLICY, levelRequirement: BigInt(minLevel) });
