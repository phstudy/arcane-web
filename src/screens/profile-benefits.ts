// The profile's active benefit badges: VIP while the shown player's VIP time runs, the passholder pass of the season
// running now (platinum when held, else gold) with its item's icon. The player's own profile shows them with their
// time left, side by side from the first badge place (VIP first), and the toggle that lets other players see them
// (shown while either badge is); another player's profile shows them only while that player lets them be seen. The
// gold pass's badge takes no tap. Paths start below the profile view's root and were read from the v29 prefab.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { hasGold, hasPlatinum, type Season } from "./passport-data";

const AB = "Overlay Canvas/Main Container/Viewport/Content/Player Info/Active Benefits";
/** below each side's root (LocalPlayer / RemotePlayer) */
export const BENEFITS = {
  local: `${AB}/LocalPlayer`,
  remote: `${AB}/RemotePlayer`,
  vip: "Vip Badge",
  passport: "Passport Badge",
  places: ["Vip Badge Pos", "Passport Badge Pos"],
  toggle: "BenefitsVisibleToggle",
  /** below each badge of the own side */
  expiresIn: "ExpiresInLabel",
  expiry: { vip: "Expirylabel", passport: "ExpiryLabel" },
  expired: "ExpiredLabel",
} as const;

export interface Benefits {
  /** the VIP time's end (epoch seconds), while it runs */
  vipEnds: number | null;
  /** the pass held for the season running now: its item, the item's icon, the season's end, whether it is the gold one */
  pass: { item: number; icon: string; ends: number; gold: boolean } | null;
}

/** The benefits a player holds at `now` (`season`: the passholder season running, if any). */
export function benefitsOf(p: Player, season: Season | null, gd: Gamedata, now: number): Benefits {
  const vipEnds = Number(p.vipExpireTimestamp) > now ? Number(p.vipExpireTimestamp) : null;
  let pass: Benefits["pass"] = null;
  if (season) {
    const item = hasPlatinum(p, season) ? season.platinumItem : hasGold(p, season) ? season.passportItem : 0;
    if (item) pass = { item, icon: String(gd.byId("inventoryItem").get(item)?.icon ?? ""), ends: season.end, gold: hasGold(p, season) };
  }
  return { vipEnds, pass };
}

/** The icons the badges draw, to locate before binding. */
export const benefitIcons = (b: Benefits): string[] => (b.pass?.icon.includes("/") ? [b.pass.icon] : []);

/** a badge to its place: the place's anchored position */
function place(side: UiNode, badge: UiNode, at: number): void {
  const p = side.find(BENEFITS.places[at]!).rect;
  if (badge.rect && p) badge.rect = { ...badge.rect, anchoredPosition: { ...p.anchoredPosition } };
}

/**
 * Binds the badges: `own` (the player's own profile: its times and the toggle, `visible` the toggle's state) or
 * another player's (shown only while `visible`, that player's choice). `texture` sets the pass's icon on its image.
 */
export function applyBenefits(view: UiTree, b: Benefits, own: boolean, visible: boolean, now: number, loc: Pick<Loc, "t">, texture: (image: UiNode, icon: string) => void): void {
  const local = view.root.find(BENEFITS.local);
  const remote = view.root.find(BENEFITS.remote);
  setActive(local, own);
  const side = own ? local : remote;
  const shown = own || visible;
  const vip = side.find(BENEFITS.vip);
  const pass = side.find(BENEFITS.passport);
  setActive(vip, shown && b.vipEnds !== null);
  setActive(pass, shown && b.pass !== null);
  if (b.vipEnds !== null) place(side, vip, 0);
  if (b.pass) {
    place(side, pass, b.vipEnds !== null ? 1 : 0);
    texture(pass, b.pass.icon);
  }
  if (!own) return;
  setActive(local.find(BENEFITS.toggle), b.vipEnds !== null || b.pass !== null);
  setToggle(local.find(BENEFITS.toggle), visible, loc);
  // (a benefit's own labels, no red badge)
  const times = (benefit: UiNode, expiry: string, ends: number | null) => {
    setActive(benefit.find(BENEFITS.expiresIn), ends !== null);
    setActive(benefit.find(expiry), ends !== null);
    setActive(benefit.find(BENEFITS.expired), ends === null);
    if (ends !== null) setText(benefit.find(expiry), formatTimeLeft(ends - now, loc));
  };
  times(vip, BENEFITS.expiry.vip, b.vipEnds);
  times(pass, BENEFITS.expiry.passport, b.pass?.ends ?? null);
}

/** the toggle on or off: its on and off graphics; both its words stay, ON and OFF (the settings' words) */
function setToggle(toggle: UiNode, on: boolean, loc: Pick<Loc, "t">): void {
  setActive(toggle.find("BG/On Icon"), on);
  setActive(toggle.find("BG/Off Icon"), !on);
  setText(toggle.find("ON Text"), loc.t("SETTINGS_TOGGLE_ON"));
  setText(toggle.find("OFF Text"), loc.t("SETTINGS_TOGGLE_OFF"));
}

/** whether a tap on the passholder badge is taken (the gold pass's badge takes none) */
export const passTappable = (b: Benefits): boolean => !!b.pass && !b.pass.gold;

/** What the badges show (tests and the end-to-end hook). */
export function benefitTexts(view: UiTree): { side: "local" | "remote"; vip: string | null; pass: string | null; toggle: boolean | null } {
  const local = view.root.find(BENEFITS.local);
  const side = local.active ? local : view.root.find(BENEFITS.remote);
  const label = (badge: UiNode, expiry: string) => (!badge.active ? null : local.active ? textOf(badge.find(expiry)) : "");
  const toggle = local.active && local.find(BENEFITS.toggle).active ? local.find(`${BENEFITS.toggle}/BG/On Icon`).active : null;
  return { side: local.active ? "local" : "remote", vip: label(side.find(BENEFITS.vip), BENEFITS.expiry.vip), pass: label(side.find(BENEFITS.passport), BENEFITS.expiry.passport), toggle };
}

/** what a tap on a shown badge does */
export type BadgeTap = { kind: "vipStore" } | { kind: "upgrade"; platinum: boolean } | null;

/**
 * A tap on a benefit badge (on either player's profile): VIP opens the store at the VIP offer; the pass opens the
 * pass's upgrade preview over the profile (Gold's for a player holding Platinum, else Platinum's), and does nothing
 * while the player (the one tapping) holds Gold for the season running.
 */
export function badgeTap(badge: "vip" | "passport", me: Player, season: Season | null): BadgeTap {
  if (badge === "vip") return { kind: "vipStore" };
  if (!season || hasGold(me, season)) return null;
  return { kind: "upgrade", platinum: !hasPlatinum(me, season) };
}
