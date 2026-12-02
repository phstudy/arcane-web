// A badge (the red count marker on a button): its image shown while its count is above zero, its sprite the one its
// list holds for the count (the last one stands for every larger count, e.g. "3+"). As the game's badge, only the
// image goes on and off: the node keeps the activity its view gave it (a badge the view hides stays hidden).
import type { UiNode, UiOf } from "../ui/tree";

/** the badge component's list of count sprites (one per count from 1) */
export const BADGE_SPRITES = "_badgeSprites";

/** the badge's image, on or off (component() finds enabled ones only) */
const imageOf = (badge: UiNode): UiOf<"Image"> | undefined => badge.components.find((c): c is UiOf<"Image"> => c.kind === "Image");

export function setBadge(badge: UiNode, count: number): void {
  const img = imageOf(badge);
  if (!img) return;
  img.enabled = count > 0;
  if (count <= 0) return;
  const refs = badge.components.find((c) => c.spriteRefs)?.spriteRefs ?? {};
  const sprites = Object.keys(refs)
    .filter((k) => k.startsWith(`${BADGE_SPRITES}.`))
    .sort((a, b) => Number(a.slice(BADGE_SPRITES.length + 1)) - Number(b.slice(BADGE_SPRITES.length + 1)))
    .map((k) => refs[k]!);
  const s = sprites[Math.min(count, sprites.length) - 1];
  if (s) img.sprite = s;
}

/** Whether a badge shows: its node is on and its image lit. */
export function badgeLit(badge: UiNode): boolean {
  return badge.active && !!imageOf(badge)?.enabled;
}
