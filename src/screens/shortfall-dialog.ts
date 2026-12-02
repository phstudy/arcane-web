// A cost the player cannot pay in an item gems do not buy: the item's own "not enough" text in a dialog, as the game's
// cost check shows it. An item with a "get more" link offers GO TO STORE, which follows that link (CANCEL and the
// scrim close the dialog); without one it is an OK alert.
import type { Loc } from "../content/loc";
import type { ConfirmDialog } from "./confirm-dialog";
import { followDeepLink } from "./deep-link";
import type { Nav } from "./nav";

/** Shows the shortfall's dialog: `text` (localised), GO TO STORE following `getMore` (null: OK only); `leaving` runs before the link is followed. */
export function askShortfall(dialog: Pick<ConfirmDialog, "ask" | "alert">, nav: Nav, loc: Pick<Loc, "t">, text: string, getMore: { location: number; param: string } | null, leaving?: () => void): Promise<void> {
  if (!getMore) return dialog.alert(text);
  return dialog.ask({ text, button: loc.t("INSUFFICIENT_CURRENCY_GO_TO_STORE") }, () => {
    leaving?.();
    followDeepLink(nav, getMore.location, getMore.param);
  });
}
