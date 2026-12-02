// What a locked campaign asks for (the entry requirements popup a locked card opens), one line per requirement in the
// original's order, each drawn satisfied (green) or not (red): the player level, every campaign to complete (all of
// its stars won), every star count of a star type, and the campaign's lockable feature (its locked text while it is
// locked; nothing once it is open, the feature naming no short text). Timed and "coming soon" lines belong to
// campaigns shown before they start; no v29 campaign is.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { featureDisabled, featureUnlocked, gamedataFeatureId, lockedMessageKey } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";
import { campaignRow, starTotals } from "./campaign-data";

export interface RequirementLine {
  text: string;
  satisfied: boolean;
}

const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);

/** every battle's stars won (3 each) */
function finished(gd: Gamedata, player: Player, campaignId: number): boolean {
  const c = campaignRow(gd, campaignId);
  let battles = 0;
  for (const m of rows(c.maps)) for (const n of rows(m.nodes)) battles += rows(n.battles).length;
  let stars = 0;
  for (const p of player.campaignProgress) if (Number(p.campaignIdentifier?.campaignId) === campaignId) stars += Number(p.starLevel);
  return battles > 0 && stars >= 3 * battles;
}

export function entryRequirements(gd: Gamedata, loc: Pick<Loc, "t">, player: Player, campaignId: number): RequirementLine[] {
  const c = campaignRow(gd, campaignId);
  const lock = (c.lockingInfo as Row | undefined) ?? {};
  const out: RequirementLine[] = [];
  const level = Number(lock.requiredLevel ?? 0);
  if (level > 0) out.push({ text: loc.t("CAMPAIGN_REQUIRES_LEVEL", level), satisfied: player.level >= BigInt(level) });
  for (const id of rows(lock.completedCampaigns).map(Number)) {
    const name = loc.t(String(campaignRow(gd, id).nameKey ?? ""));
    out.push({ text: loc.t("CAMPAIGN_REQUIRES_CAMPAIGN", name), satisfied: finished(gd, player, id) });
  }
  const totals = starTotals(gd, player);
  const items = gd.byId("inventoryItem");
  for (const r of rows(lock.requiredStars)) {
    const type = Number(r.starType);
    const count = Number(r.count ?? 0);
    const have = totals.find((t) => t.starType === type)?.count ?? 0;
    out.push({ text: loc.t("CAMPAIGN_REQUIRES_STARS", loc.t(String(items.get(type)?.nameKey ?? "")), count), satisfied: have >= count });
  }
  const feature = String(c.lockableFeature ?? "");
  const id = gamedataFeatureId(feature);
  // a disabled campaign says so; a locked one says what unlocks its feature
  if (featureDisabled(player, id)) out.push({ text: loc.t("CAMPAIGN_DISABLED"), satisfied: false });
  else if (id && !featureUnlocked(player, id)) out.push({ text: loc.t(lockedMessageKey(gd, player, feature)), satisfied: false });
  return out;
}

/** The popup's text: one line per requirement in its satisfied / unsatisfied colour. */
export function requirementsText(lines: readonly RequirementLine[], loc: Pick<Loc, "t">): string {
  return lines.map((l) => loc.t(l.satisfied ? "CAMPAIGN_SATISFIED" : "CAMPAIGN_UNSATISFIED", l.text)).join("\n");
}
