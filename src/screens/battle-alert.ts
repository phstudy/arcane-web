// The flying alert (ui_view_battleflyingalerttextview): why a card was not cast, shown where the player tapped. A card
// the client refuses first (not enough spell charge, an ability still charging, a silenced caster, the battle busy, no
// target) and a cast the battle server refused (its failure code's text from gamedata battleAbilityCodes) both show it.
// Its motion is the original's (src/motion/recipes.ts flyingAlert); a new alert restarts it. Paths start below the
// view's root and were read from the v29 prefab.
import type { Card } from "../battle/state";
import type { CardTap } from "../battle/input";
import type { Loc } from "../content/loc";
import type { Row } from "../content/gamedata";
import { flyingAlert } from "../motion/recipes";
import type { Motion, Sequence } from "../motion/tween";
import { setActive, setText, type UiTree } from "../ui/tree";
import type { At, Place } from "./battle-hud";

export const ALERT_VIEW = "ui_view_battleflyingalerttextview";

const O = "Overlay Canvas";
export const ALERT = {
  root: `${O}/Alert Root`,
  group: `${O}/Alert Root/Tween Root`,
  bg: `${O}/Alert Root/Tween Root/BG`,
  label: `${O}/Alert Root/Tween Root/Alert Label`,
} as const;

/** what made the alert: a card tap the client refused, or a cast the battle server refused (its failure code) */
export type AlertCause = { tap: CardTap; card: Card } | { refused: number };

/** failure code → text key, from gamedata battleAbilityCodes (the row constants.abilityCodesRef names) */
export function failureKeys(rows: readonly Row[], ref: unknown): Map<number, string> {
  const out = new Map<number, string>();
  const row = rows.find((r) => Number(r.id) === Number(ref));
  for (const c of (row?.failureCodes as Row[] | undefined) ?? []) if (typeof c.locKey === "string") out.set(Number(c.code), c.locKey);
  return out;
}

const GENERIC = "BATTLE_CAST_FAIL_GENERIC";

/** The alert's text, or null when the cause shows none. */
export function alertText(cause: AlertCause, loc: Pick<Loc, "t">, failures: ReadonlyMap<number, string>): string | null {
  if ("refused" in cause) return loc.t(failures.get(cause.refused) || GENERIC);
  switch (cause.tap) {
    case "notEnoughMana":
      return loc.t("BATTLE_CAST_FAIL_NOT_ENOUGH_MANA");
    case "silenced":
      return loc.t("BATTLE_CAST_FAIL_CASTER_SILENCED");
    case "busy":
    case "noTarget":
      return loc.t(GENERIC);
    case "onCooldown": {
      const missing = cause.card.cost - cause.card.charge;
      return missing > 1 ? loc.t("BATTLE_CAST_FAIL_ABILITY_ON_COOLDOWN", missing) : loc.t("BATTLE_CAST_FAIL_ABILITY_ON_COOLDOWN_NEXT_TURN");
    }
    default:
      return null;
  }
}

/** The alert view: `show` starts an alert at a canvas pixel (its sequence on the screen's motion clock), `apply`
 *  binds the frame. */
export class BattleAlert {
  private readonly seq: Sequence;
  private at: At = { x: 0, y: 0 };
  private text = "";

  constructor(
    readonly tree: UiTree,
    motion: Motion,
  ) {
    setActive(tree.root.find(ALERT.bg), false);
    this.seq = motion.add(flyingAlert(tree.root.find(ALERT.group)), "unscaled");
  }

  /** an alert is on screen */
  get shown(): boolean {
    return this.seq.isPlaying;
  }

  show(text: string, at: At): void {
    this.text = text;
    this.at = at;
    const group = this.tree.root.find(ALERT.group);
    if (group.rect) group.rect.anchoredPosition.y = 0;
    this.seq.restart();
  }

  apply(place: Place): void {
    const root = this.tree.root.find(ALERT.root);
    setActive(root, this.shown);
    if (!this.shown) return;
    const pos = place(this.tree.root.find(O), this.at);
    if (pos && root.rect) root.rect.anchoredPosition = pos;
    setText(this.tree.root.find(ALERT.label), this.text);
  }
}
