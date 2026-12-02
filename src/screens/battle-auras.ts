// The auras' looks in battle: the gamedata aura each names (its icon, name and description), its icon located and
// loaded the first time it shows (the battle announces auras as it goes), and the tooltip a press on one shows: the
// aura's icon on a spell card face, its name, and its description — or, for a unit ability's aura, that ability's
// description with its balance values. A running battle choice's icon shows its own tooltip the same way, with its
// progress and time left.
import type { Assets } from "../content/assets";
import type { Loc } from "../content/loc";
import type { BattleLib_Bootstrap_Ability } from "../gen/serverproto_pb";
import { imageKey, type ImageRef } from "../ui/tree";
import { formatText } from "./ability-upgrade-bindings";
import type { AuraRow } from "./battle-mutators";
import type { TooltipData } from "./battle-tooltip";
import type { AcceptedChoice } from "../battle/state";
import { locateIcons } from "./bind";

/** The aura rows by id, from the gamedata's aura table. */
export function auraRows(table: readonly Record<string, unknown>[]): Map<number, AuraRow> {
  return new Map(table.map((r) => [Number(r.id), r as AuraRow]));
}

/** What an aura's tooltip shows: a unit ability's aura describes that ability, any other its own description. */
export function auraTooltip(row: AuraRow | undefined, ability: Pick<BattleLib_Bootstrap_Ability, "descKey" | "balanceVars"> | undefined, loc: Pick<Loc, "t">): TooltipData {
  return {
    name: row?.auraNameLocKey ? loc.t(row.auraNameLocKey) : "",
    description: ability ? formatText(loc.t(ability.descKey), ability.balanceVars) : row?.auraDescriptionLocKey ? loc.t(row.auraDescriptionLocKey) : "",
    icon: row?.assetId ?? "",
    pips: null,
  };
}

/**
 * What a running battle choice's tooltip shows: its icon on a spell card face, its name, and its description with its
 * status lines: its progress (current, at most the goal, of the goal) when it has a progress line and a goal, its time
 * left when it has a time line and time left; both, one or none (then the description alone).
 */
export function choiceTooltip(c: Pick<AcceptedChoice, "icon" | "name" | "description" | "progressDescription" | "expireDescription" | "progressCurrent" | "progressGoal" | "expireRemaining">, loc: Pick<Loc, "t">): TooltipData {
  const description = loc.t(c.description);
  const progress = c.progressDescription && c.progressGoal !== 0 ? loc.t(c.progressDescription, Math.min(c.progressCurrent, c.progressGoal), c.progressGoal) : null;
  const expiry = c.expireDescription && c.expireRemaining !== 0 ? loc.t(c.expireDescription, c.expireRemaining) : null;
  const text =
    progress !== null && expiry !== null
      ? loc.t("BATTLE_CHOICE_TWO_STATUS", description, progress, expiry)
      : progress !== null || expiry !== null
        ? loc.t("BATTLE_CHOICE_ONE_STATUS", description, (progress ?? expiry)!)
        : description;
  return { name: loc.t(c.name), description: text, icon: c.icon, pips: null };
}

/** Icons located and loaded on first use into the battle's icon and image maps (a failed one is not asked again). */
export class LateIcons {
  private readonly asked = new Set<string>();

  constructor(
    private readonly assets: Pick<Assets, "named" | "image">,
    private readonly icons: Map<string, ImageRef>,
    private readonly images: Map<string, unknown>,
  ) {}

  /** `name`, asked for when it is not located yet; drawn once its image is in */
  want(name: string): string {
    if (!name || this.icons.has(name) || this.asked.has(name)) return name;
    this.asked.add(name);
    void (async () => {
      const ref = (await locateIcons(this.assets, [name])).get(name);
      if (!ref) return;
      if (!this.images.has(imageKey(ref))) this.images.set(imageKey(ref), await this.assets.image(ref.bundle, ref.pathId));
      this.icons.set(name, ref);
    })().catch((e: unknown) => console.warn(`icon ${name}:`, e));
    return name;
  }
}
