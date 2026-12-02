// The talisman details popup (ui_view_pinpageitemdetailsview), opened by a tap on a talisman of the collection's
// TALISMANS tab: the talisman's name and description, its icon (white when owned, in the view's mystery colour when
// not; "(???)" in place of the icon when the page hides it), and USE AS PROFILE ICON while the player owns it and does
// not already show it. That button goes out once (update_player_profile with the talisman as the new avatar, the name
// and VIP background as they are), then hides, says SUCCESS! and changes the player's profile through the session.
// The achievement link stays hidden: no talisman page of this content version names an achievement. The close button
// or a tap outside the window closes it. Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { UpdatePlayerProfileRequestSchema, UpdatePlayerProfileResponseSchema } from "../gen/serverproto_pb";
import { LIGHT_SCRIM_AT_ONCE, sendOnce } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons, setTexture } from "./bind";
import { ownedBy, type Owned } from "./unit-upgrades";
import { sceneImages, type Scene } from "./view-canvas";

export const PIN_DETAILS_VIEW = "ui_view_pinpageitemdetailsview";
const W = "Overlay Canvas/Window";
export const PIN_DETAILS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  name: `${W}/Pin Name`,
  description: `${W}/Pin Description`,
  image: `${W}/Image BG/Pin Image`,
  obscured: `${W}/Image BG/Obscured Icon (Label)`,
  achievement: `${W}/Button Container/Achievement Link Button`,
  avatar: `${W}/Button Container/Avatar Button`,
} as const;

/** a talisman as its page lists it */
export interface PinRef {
  id: number;
  obscured: boolean;
}

/** what the popup shows */
export interface PinDetails {
  id: number;
  name: string;
  description: string;
  icon: string;
  owned: boolean;
  obscured: boolean;
  /** USE AS PROFILE ICON: owned and not the avatar the player shows */
  canUseAsAvatar: boolean;
}

/** The popup's data for a talisman (no v29 page marks one a mystery or names its achievement). */
export function pinDetails(gd: Gamedata, loc: Loc, owned: Owned, pin: PinRef, avatarId: bigint): PinDetails {
  const item = gd.byId("inventoryItem").get(pin.id);
  const has = owned(pin.id) > 0;
  return {
    id: pin.id,
    name: loc.t(String(item?.nameKey ?? "")),
    description: loc.t(String(item?.descriptionKey ?? "")),
    icon: String(item?.icon ?? ""),
    owned: has,
    obscured: pin.obscured,
    canUseAsAvatar: has && BigInt(pin.id) !== avatarId,
  };
}

function mysteryColor(tree: UiTree): Rgba | undefined {
  for (const c of tree.root.components) {
    const color = c.colorRefs?.["_serializedFields.MysteryColor"];
    if (color) return color;
  }
  return undefined;
}

export function bindPinDetails(tree: UiTree, d: PinDetails, icon: ImageRef | undefined): void {
  const root = tree.root;
  const image = root.find(PIN_DETAILS.image);
  setActive(image, !d.obscured && setTexture(image, icon));
  const raw = image.component("RawImage");
  const color = d.owned ? ([1, 1, 1, 1] as Rgba) : mysteryColor(tree);
  if (raw && color) raw.color = color;
  setActive(root.find(PIN_DETAILS.obscured), d.obscured);
  setText(root.find(PIN_DETAILS.name), d.name);
  setText(root.find(PIN_DETAILS.description), d.description);
  setActive(root.find(PIN_DETAILS.achievement), false);
  setActive(root.find(PIN_DETAILS.avatar), d.canUseAsAvatar);
}

/** What the popup shows (tests, the end-to-end hook). */
export function pinDetailsTexts(tree: UiTree): { name: string; description: string; image: boolean; obscured: boolean; avatarButton: boolean; achievement: boolean } {
  const root = tree.root;
  return {
    name: textOf(root.find(PIN_DETAILS.name)),
    description: textOf(root.find(PIN_DETAILS.description)),
    image: root.find(PIN_DETAILS.image).active,
    obscured: root.find(PIN_DETAILS.obscured).active,
    avatarButton: root.find(PIN_DETAILS.avatar).active,
    achievement: root.find(PIN_DETAILS.achievement).active,
  };
}

/** What a tap on the popup does: its hits (outermost last) → the avatar button, closing, or nothing. */
export function pinDetailsTap(tree: UiTree, on: readonly UiNode[]): "avatar" | "close" | null {
  const root = tree.root;
  const avatar = root.find(PIN_DETAILS.avatar);
  if (avatar.active && on.includes(avatar)) return "avatar";
  if (on.includes(root.find(PIN_DETAILS.close)) || tappedOutside(on, root.find(PIN_DETAILS.scrim), root.find(PIN_DETAILS.window))) return "close";
  return null;
}

/** what the popup needs of the screen it opens over */
export interface PinDetailsHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  /** the hits of the popup's tree (its index in the scene) */
  hitsIn(index: number, x: number, y: number): UiNode[];
  /** a short line over the screen (the alert text) */
  alert(text: string): void;
  /** a failure (logged; a lost connection shows its dialog) */
  log(e: unknown): void;
}

export class PinDetailsPopup {
  private tree: UiTree | null = null;
  private shown: PinDetails | null = null;

  constructor(
    private readonly session: Session,
    private readonly host: PinDetailsHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  /** what the open popup shows (null: closed) */
  texts(): ReturnType<typeof pinDetailsTexts> | null {
    return this.tree ? pinDetailsTexts(this.tree) : null;
  }

  async show(pin: PinRef): Promise<void> {
    const s = this.session;
    const [gd, player, tree] = await Promise.all([s.gamedata("inventoryItem"), s.player(), s.assets.prefab(PIN_DETAILS_VIEW)]);
    const d = pinDetails(gd, s.loc, ownedBy(player), pin, player.avatarId);
    const [icons, images] = await Promise.all([locateIcons(s.assets, d.icon ? [d.icon] : []), sceneImages(s.assets, [tree])]);
    bindPinDetails(tree, d, icons.get(d.icon));
    const scene = this.host.scene;
    if (!scene) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.tree = tree;
    this.shown = d;
    this.host.invalidate();
  }

  close(): void {
    const scene = this.host.scene;
    if (!this.tree || !scene) return;
    const i = scene.trees.lastIndexOf(this.tree);
    if (i >= 0) scene.trees.splice(i, 1);
    this.tree = null;
    this.shown = null;
    this.host.invalidate();
  }

  /** a tap while open (true: the popup took it) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const what = pinDetailsTap(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y));
    if (what === "close") this.close();
    else if (what === "avatar" && this.shown) void this.useAsAvatar(tree, this.shown);
    return true;
  }

  private async useAsAvatar(tree: UiTree, d: PinDetails): Promise<void> {
    const s = this.session;
    try {
      await sendOnce(s, `pin avatar ${d.id}`, LIGHT_SCRIM_AT_ONCE, async (send) => {
        const player = await s.player();
        await send.call(
          "update_player_profile",
          create(UpdatePlayerProfileRequestSchema, { newUsername: player.username, newAvatarId: BigInt(d.id), showVipBg: player.showVipProfileBg }),
          UpdatePlayerProfileResponseSchema,
        );
        await s.applyPlayer({ profile: { avatarId: BigInt(d.id) } });
      });
    } catch (e) {
      this.host.log(e);
      return;
    }
    setActive(tree.root.find(PIN_DETAILS.avatar), false);
    this.host.invalidate();
    this.host.alert(s.loc.t("PIN_ITEM_DETAILS_AVATAR_SET"));
  }
}
