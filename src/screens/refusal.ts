// An action the game refuses (not enough of something, a squad that breaks a rule, a locked battle): the alert text
// view says why over the screen with its negative sound, as the original's refusals do. One alert layer per screen,
// made on the first refusal.
import type { Assets } from "../content/assets";
import { AlertTextLayer, type AlertAudio } from "./alert-text";
import { exposeForTests, type Scene, type ViewCanvas } from "./view-canvas";

declare global {
  interface Window {
    /** the last refusal said, on pages opened with ?e2e (read by the end-to-end tests) */
    __arcaneRefusal?: string;
  }
}

type Host = Pick<ViewCanvas<Scene>, "scene" | "invalidate">;

const layers = new WeakMap<Host, AlertTextLayer>();

/** The alert layer refusals over `view` show on (a screen that shows other alerts uses the same one). */
export function alertLayer(assets: Assets, view: Host): AlertTextLayer {
  let layer = layers.get(view);
  if (!layer) layers.set(view, (layer = new AlertTextLayer(assets, view)));
  return layer;
}

/**
 * Says why an action is refused: `text` in the alert over `view`, with the alert's negative sound (`audio` "default"
 * for a refusal the original says with the alert's plain look and sound).
 */
export function refuse(assets: Assets, view: Host, text: string, audio: AlertAudio = "negative"): void {
  if (exposeForTests()) window.__arcaneRefusal = text;
  alertLayer(assets, view)
    .show(text, audio)
    .catch((e: unknown) => console.warn("refusal alert:", e));
}
