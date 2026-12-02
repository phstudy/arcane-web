// A claimed reward chest (a raid's, the club expedition's) opens as a pack: the pack opening (pack-opening.ts) deals
// the claim's items, and leaving it goes on to the next chest waiting, or back to where the chests were opened from
// once none is left. The chest's own screen is not shown again.
import type { Nav, ScreenFactory } from "./nav";

/**
 * After the claim of the chest on top of `nav`: `pack` (its pack opening) takes the chest's place; `next` (the next
 * chest waiting, null: none) is made only when the pack opening is left, so a chest's cinematic due (raid-cinematic-flow)
 * is decided once, when it shows.
 */
export function openClaimedChest(nav: Pick<Nav, "remember" | "push" | "replace">, pack: ScreenFactory, next: ScreenFactory | null): void {
  if (next) {
    nav.remember(next);
    nav.push(pack);
  } else nav.replace(pack);
}
