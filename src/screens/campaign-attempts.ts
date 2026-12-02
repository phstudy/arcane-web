// Daily attempts of attempt-limited campaign battles (the Elite campaigns): how many a battle allows (the campaign's
// limit, or the battle's own override), the VIP's bonus attempts on top, how many are left today (all of them once
// the day's reset time passed or before the first attempt), and the price of the next refresh (the gamedata price
// list, the last price past its end). The node details show the hearts left, the VIP bonus heart and the reset timer;
// with none left REFRESH ATTEMPTS takes BATTLE's place and opens the refresh popup (the hearts, the timer, REFRESH
// with its price: buy_pve_refresh). The map's tiles show the count left. Paths start below each view's root and were
// read from the v29 prefabs.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { battleRow, type Ident } from "./campaign-data";
import { abbreviated } from "../ui/number-format";

export const REFRESH_VIEW = "ui_view_campaignlimitedattemptrefreshpopupview";
export const VIP_FEATURE = "VIP";

export interface AttemptInfo {
  /** epoch seconds the day's attempts come back (0: no attempt yet) */
  resetTime: number;
  remaining: number;
  normalMax: number;
  /** the VIP's bonus attempts (0 without VIP) */
  vipMax: number;
  refreshCost: number;
  refreshItem: number;
}

export const totalAttempts = (a: AttemptInfo): number => a.normalMax + a.vipMax;
/** the attempts left of the normal ones (the VIP's are spent last) */
export const normalLeft = (a: AttemptInfo): number => Math.max(a.remaining, a.vipMax) - a.vipMax;
export const vipLeft = (a: AttemptInfo): number => Math.min(a.remaining, a.vipMax);

/** The battle's attempt state now; null for a battle without an attempt limit. */
export function attemptInfo(gd: Gamedata, player: Pick<Player, "campaignProgress">, ident: Ident, vip: boolean, now: number): AttemptInfo | null {
  const node = battleRow(gd, ident);
  const campaign = gd.byId("campaign").get(ident.campaignId);
  const normalMax = node.shouldOverrideAttempts ? Number(node.overrideAttempts ?? 0) : Number(campaign?.attemptLimitNum ?? 0);
  const vipMax = vip && normalMax ? Number(gd.table("vipPerks")[0]?.eliteBonusAttempts ?? 0) : 0;
  const total = normalMax + vipMax;
  if (total === 0) return null;
  const c = gd.single("constants");
  const prices = ((c.hardRefreshCosts as unknown[] | undefined) ?? []).map(Number);
  const prog = player.campaignProgress.find((p) => {
    const i = p.campaignIdentifier;
    return Number(i?.campaignId) === ident.campaignId && Number(i?.mapIndex) === ident.mapIndex && Number(i?.nodeIndex) === ident.nodeIndex && Number(i?.battleIndex) === ident.battleIndex;
  });
  const resetTime = Number(prog?.limitedAttemptResetTime ?? 0n);
  const refreshCost = prog && prices.length ? prices[Math.min(Math.max(0, Number(prog.limitedAttemptRefreshCount)), prices.length - 1)]! : 0;
  const remaining = !prog || now > resetTime ? total : Math.min(Math.max(total - Number(prog.limitedAttemptCount), 0), total);
  return { resetTime, remaining, normalMax, vipMax, refreshCost, refreshItem: Number(c.hardRefreshCostItem ?? 0) };
}

/** all used for today and the reset not yet come: REFRESH ATTEMPTS replaces BATTLE */
export const outOfAttempts = (a: AttemptInfo, now: number): boolean => a.remaining === 0 && a.resetTime > now;

const C = "Overlay Canvas/Details Root/Container";
const LA = `${C}/Content Layout/Limited Attempts`;
export const ATTEMPTS = {
  root: LA,
  label: `${LA}/Label`,
  timer: `${LA}/Container/Reset Timer`,
  heart: `${LA}/Container/Hearts/Heart 1`,
  count: `${LA}/Container/Hearts/Heart 1/CountLabel`,
  vip: `${LA}/Container/Hearts/VIP Button`,
  vipLock: `${LA}/Container/Hearts/VIP Button/LockImage`,
  vipCount: `${LA}/Container/Hearts/VIP Button/CountLabel`,
  main: `${C}/Button Container`,
  refreshRoot: `${C}/Refresh Attempts Button Container`,
  refresh: `${C}/Refresh Attempts Button Container/ActionButton`,
  refreshText: `${C}/Refresh Attempts Button Container/ActionButton/Text`,
  clubSupport: `${C}/Refresh Attempts Button Container/ClubSupportRequestButton`,
} as const;

/** whose VIP marks show: the VIP feature open, the player a VIP */
export interface VipState {
  unlocked: boolean;
  vip: boolean;
}

/** Binds the node details' attempts (the details of a battle without a limit hide them). */
export function applyAttemptBindings(view: UiTree, a: AttemptInfo | null, v: VipState, loc: Pick<Loc, "t">, now: number): void {
  const root = view.root;
  setActive(root.find(ATTEMPTS.root), !!a);
  setActive(root.find(ATTEMPTS.refreshRoot), false);
  if (!a) return;
  const out = outOfAttempts(a, now);
  setText(root.find(ATTEMPTS.label), loc.t(out ? "NODE_DETAILS_ATTEMPTS_RESET_IN" : "NODE_DETAILS_ATTEMPTS_REMAINING"));
  setActive(root.find(ATTEMPTS.timer), out);
  if (out) setText(root.find(ATTEMPTS.timer), formatTimeLeft(a.resetTime - now, loc));
  setActive(root.find(ATTEMPTS.refreshRoot), out);
  setText(root.find(ATTEMPTS.refreshText), loc.t("NODE_DETAILS_REFRESH_ATTEMPTS"));
  setActive(root.find(ATTEMPTS.clubSupport), out); // the club's free refresh beside REFRESH ATTEMPTS (club-support.ts binds it)
  setActive(root.find(ATTEMPTS.main), !out);
  const normal = normalLeft(a);
  setActive(root.find(ATTEMPTS.heart), normal !== 0);
  setText(root.find(ATTEMPTS.count), loc.t("HARD_ATTEMPT_COUNT", normal));
  const upsell = v.unlocked && !v.vip;
  const vipShown = vipLeft(a) !== 0 || upsell;
  setActive(root.find(ATTEMPTS.vip), vipShown);
  setActive(root.find(ATTEMPTS.vipLock), upsell);
  const vipCount = !upsell && vipShown;
  setActive(root.find(ATTEMPTS.vipCount), vipCount);
  if (vipCount) setText(root.find(ATTEMPTS.vipCount), loc.t("HARD_ATTEMPT_COUNT", vipLeft(a)));
}

const W = "Overlay Canvas/Window Root and BG";
export const REFRESH = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  count: `${W}/Hearts/Heart 1/CountLabel`,
  vipHeart: `${W}/Hearts/VIP Heart`,
  vipCount: `${W}/Hearts/VIP Heart/VipCountLabel`,
  timer: `${W}/Timer Label`,
  button: `${W}/Button Container/CostButton`,
  cost: `${W}/Button Container/CostButton/Cost Text`,
  costIcon: `${W}/Button Container/CostButton/Cost Text/Cost Image`,
} as const;

/** Binds the refresh popup: the day's hearts, the time to the reset, REFRESH with the next refresh's price. */
export function applyRefreshBindings(view: UiTree, a: AttemptInfo, gd: Gamedata, v: VipState, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>, now: number): void {
  const root = view.root;
  setText(root.find(REFRESH.count), loc.t("HARD_ATTEMPT_COUNT", a.normalMax));
  const bonus = Number(gd.table("vipPerks")[0]?.eliteBonusAttempts ?? 0);
  setText(root.find(REFRESH.vipCount), loc.t("HARD_ATTEMPT_COUNT", bonus));
  setActive(root.find(REFRESH.vipCount), v.unlocked && v.vip);
  setText(root.find(REFRESH.timer), formatTimeLeft(Math.max(0, a.resetTime - now), loc));
  setText(root.find(REFRESH.cost), abbreviated(BigInt(a.refreshCost)));
  const icon = root.find(REFRESH.costIcon);
  setActive(icon, setTexture(icon, icons.get(refreshIcon(gd, a))));
}

/** the gamedata icon of the refresh's cost item */
export const refreshIcon = (gd: Gamedata, a: AttemptInfo): string => String(gd.byId("inventoryItem").get(a.refreshItem)?.icon ?? "");

/** What a REFRESH tap does: buy the refresh, or say the cost item's shortage. */
export function refreshTap(gd: Gamedata, loc: Pick<Loc, "t">, a: AttemptInfo, owned: bigint): { kind: "buy" } | { kind: "short"; text: string } {
  if (owned >= BigInt(a.refreshCost)) return { kind: "buy" };
  const key = String(gd.byId("inventoryItem").get(a.refreshItem)?.insufficientCountKey ?? "");
  return { kind: "short", text: loc.t(key || "INSUFFICIENT_CURRENCY") };
}

/** what the details' attempts show, for tests */
export function attemptTexts(view: UiTree): { shown: boolean; label: string; hearts: string | null; vip: string | null; vipLock: boolean; timer: string | null; refresh: boolean; battle: boolean } {
  const root = view.root;
  const on = (p: string) => root.find(p).active;
  const txt = (n: UiNode) => (n.active ? textOf(n) : null);
  return {
    shown: on(ATTEMPTS.root),
    label: textOf(root.find(ATTEMPTS.label)),
    hearts: on(ATTEMPTS.heart) ? textOf(root.find(ATTEMPTS.count)) : null,
    vip: on(ATTEMPTS.vip) ? txt(root.find(ATTEMPTS.vipCount)) : null,
    vipLock: on(ATTEMPTS.vip) && on(ATTEMPTS.vipLock),
    timer: txt(root.find(ATTEMPTS.timer)),
    refresh: on(ATTEMPTS.refreshRoot),
    battle: on(ATTEMPTS.main),
  };
}
