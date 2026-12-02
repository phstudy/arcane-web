// Player avatars and profile frames: an avatar id is an inventory item (a talisman the player owns), drawn with the
// item's icon; a frame id is a profile frame item, drawn with its frame icon. Images are located in the asset worker by
// their gamedata name ("<bundle>/<asset>"); one that cannot be found is left out (the avatar shows its background).
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { ImageRef } from "../ui/tree";
import { locateIcons } from "./bind";

/** the item types a player can show as their avatar */
export const AVATAR_TYPES = ["LIMITED_PIN", "ACHIEVEMENT_PIN"] as const;
export const FRAME_TYPE = "PROFILE_FRAME";

/** The gamedata image name of an avatar item, if gamedata knows it. */
export function avatarIcon(gd: Gamedata, avatarId: bigint): string | undefined {
  const row = gd.byId("inventoryItem").get(Number(avatarId));
  const icon = row?.icon;
  return typeof icon === "string" && icon ? icon : undefined;
}

/** The gamedata image name of a profile frame item (its frame icon), if gamedata knows it. */
export function frameIcon(gd: Gamedata, frameId: bigint): string | undefined {
  const row = gd.byId("inventoryItem").get(Number(frameId)) as { subData?: { frameIcon?: unknown } } | undefined;
  const icon = row?.subData?.frameIcon;
  return typeof icon === "string" && icon ? icon : undefined;
}

/** Locates the images of avatar (or frame) ids: id → image. */
export async function locateAvatars(
  assets: Pick<Assets, "named">,
  gd: Gamedata,
  ids: Iterable<bigint>,
  iconOf: (gd: Gamedata, id: bigint) => string | undefined = avatarIcon,
): Promise<Map<bigint, ImageRef>> {
  const names = new Map<bigint, string>();
  for (const id of ids) {
    const icon = iconOf(gd, id);
    if (icon) names.set(id, icon);
  }
  const located = await locateIcons(assets, names.values());
  const out = new Map<bigint, ImageRef>();
  for (const [id, icon] of names) {
    const ref = located.get(icon);
    if (ref) out.set(id, ref);
  }
  return out;
}
