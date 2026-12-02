// The unit screens' celebration sounds: what the unit details view plays when an upgrade lands, by the upgrade and the
// unit's side (its hero or villain primary category, the gamedata constants name both): unlock (the unlock
// celebration's own sound), promote, train, and a gear tier up or EQUIP ALL (both the tier-up sound). A unit in
// neither category plays nothing.
import type { Assets } from "../content/assets";
import type { Gamedata, Row } from "../content/gamedata";
import { playViewSound } from "../audio/view-sound";

export const UNIT_DETAILS_VIEW = "ui_view_unitdetailsview";

export type UnitCelebration = "unlock" | "promote" | "train" | "gearTierUp" | "equipAll";

/** the view's fields: [hero's, villain's] */
const FIELDS: Record<UnitCelebration, readonly [string, string]> = {
  unlock: ["CelebrationSfxAudioHero", "CelebrationSfxAudioVillain"],
  promote: ["PromoteAudioHero", "PromoteAudioVillain"],
  train: ["TrainAudioHero", "TrainAudioVillain"],
  gearTierUp: ["GearTierUpAudioHero", "GearTierUpAudioVillain"],
  equipAll: ["GearTierUpAudioHero", "GearTierUpAudioVillain"],
};

/** the unit's side: hero first (as the game checks), null when it is in neither category */
export function unitSide(gd: Gamedata, def: Row): "hero" | "villain" | null {
  const c = gd.single("constants");
  const cats = ((def.categories as unknown[] | undefined) ?? []).map(Number);
  if (cats.includes(Number(c.heroUnitCategory))) return "hero";
  if (cats.includes(Number(c.villainUnitCategory))) return "villain";
  return null;
}

/** the view field whose clip group a celebration plays for this unit (null: none) */
export function celebrationField(gd: Gamedata, def: Row, kind: UnitCelebration): string | null {
  const side = unitSide(gd, def);
  return side ? FIELDS[kind][side === "hero" ? 0 : 1] : null;
}

/** Plays a celebration's sound for the unit. */
export function playCelebrationSound(assets: Assets, gd: Gamedata, def: Row, kind: UnitCelebration, view = UNIT_DETAILS_VIEW): void {
  const field = celebrationField(gd, def, kind);
  if (field) playViewSound(assets, view, field);
}
