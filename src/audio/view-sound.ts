// Sounds a screen's code plays (not a control's click or a view's own events): a clip group a view names in its
// serialized fields, e.g. the alert's default and negative sounds, the battle hand's victory and defeat stings, the
// unit details' unlock / promote / train sounds per side. Looked up once per view and field.
import type { Assets } from "../content/assets";
import type { AudioKey } from "../content/audio";
import { sound } from "./sound";

const found = new WeakMap<Assets, Map<string, Promise<AudioKey | null>>>();

/** The clip group view `bundle` names in its serialized field `field` (null: none, or the view has no such field). */
export function viewSound(assets: Assets, bundle: string, field: string): Promise<AudioKey | null> {
  let byField = found.get(assets);
  if (!byField) found.set(assets, (byField = new Map()));
  const id = `${bundle}\0${field}`;
  let p = byField.get(id);
  if (!p) {
    p = assets.viewAudio(bundle, field).catch(() => null);
    byField.set(id, p);
  }
  return p;
}

/** Plays the clip group view `bundle` names in `field`, when it names one. */
export function playViewSound(assets: Assets, bundle: string, field: string): void {
  void viewSound(assets, bundle, field).then((key) => key && sound.play(key));
}
