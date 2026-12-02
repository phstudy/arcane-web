// What the club's requests show, bound onto ui_view_clubitemdonateview: one row per open request, an item request
// (who asks, the item, how many were given of how many, the time left, the player's own count of the item, DONATE —
// or the time until donations come back when none are left — or FIND without the item; nothing to do on the player's
// own request) or a support request (who asks, for what, the time left, FULFILL — or its cooldown — on another's
// request); the filter toggles (all, items, support), the empty label of the filter, FULFILL ALL. Paths start below
// the prefab's root and were read from the v29 prefab (the opt-in real render applies them).
import type { Loc } from "../content/loc";
import { formatTimeLeft } from "../ui/time-format";
import { abbreviated, fraction } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, showTexture } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { donateState, supportMessageKey, type ClubRequest, type RequestFilter } from "./clubs-data";

export const REQUESTS_VIEW = "ui_view_clubitemdonateview";

const O = "Overlay Canvas";
const FS = `${O}/Filter/Sort`;
export const REQUESTS = {
  list: `${O}/Scroll View Canvas/Scroll View`,
  viewport: `${O}/Scroll View Canvas/Scroll View/Viewport`,
  content: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  itemsEmpty: `${O}/No Requests Label`,
  allEmpty: `${O}/No Item Donations Label`,
  supportEmpty: `${O}/No Support Label`,
  all: `${FS}/Toggle All`,
  items: `${FS}/Toggle Items`,
  support: `${FS}/Toggle Support`,
  fulfillAll: `${O}/Fulfill All Support Button`,
} as const;
const IR = "Item Request";
const DB = `${IR}/Donate button container`;
const SR = "Support Request";
/** below each request row */
export const REQ = {
  item: IR,
  progressFill: `${IR}/Progress BG (1)/Progress Fill (1)`,
  progress: `${IR}/Progress BG (1)/Items Number`,
  avatar: `${IR}/Player name layout group/PlayerAvatar/Avatar`,
  frame: `${IR}/Player name layout group/PlayerAvatar/Frame`,
  name: `${IR}/Player name layout group/Player name`,
  expiry: `${IR}/Timer label`,
  ownedIcon: `${DB}/Icon`,
  ownedParticles: `${DB}/Icon/Particles`,
  owned: `${DB}/Label`,
  ownedTitle: `${DB}/You own`,
  find: `${DB}/FindButton`,
  donate: `${DB}/Donate button`,
  donateText: `${DB}/Donate button/Text`,
  donateTimer: `${DB}/Donate button/Timer`,
  itemIcon: `${IR}/Box transform/Icon`,
  support: SR,
  supportExpiry: `${SR}/Timer label (1)`,
  fulfill: `${SR}/Fulfill Button`,
  fulfillText: `${SR}/Fulfill Button/Text`,
  fulfillCooldown: `${SR}/Fulfill Button/Cooldown Timer`,
  supportAvatar: `${SR}/PlayerAvatar/Avatar`,
  supportFrame: `${SR}/PlayerAvatar/Frame`,
  supportName: `${SR}/Player Name Label`,
  supportText: `${SR}/Support Request Description`,
} as const;

export interface RequestsModel {
  rows: ClubRequest[];
  filter: RequestFilter;
  /** the player's count of an item */
  owned: (itemId: bigint) => bigint;
  donationsLeft: bigint;
  /** when the daily donations come back (epoch seconds) */
  donationsReset: number;
  /** when the player may fulfil support again (epoch seconds) */
  fulfillCooldown: number;
  itemIcons: ReadonlyMap<bigint, ImageRef>;
  avatars: ReadonlyMap<bigint, ImageRef>;
}

const EMPTY: Record<RequestFilter, keyof typeof REQUESTS> = { all: "allEmpty", items: "itemsEmpty", support: "supportEmpty" };
const TOGGLES: Record<RequestFilter, keyof typeof REQUESTS> = { all: "all", items: "items", support: "support" };

/** Fills the requests view for the filter (the rows are already filtered). */
export function applyRequestsBindings(view: UiTree, m: RequestsModel, now: number, loc: Loc): void {
  const root = view.root;
  for (const f of ["all", "items", "support"] as const) {
    setActive(root.find(`${REQUESTS[TOGGLES[f]]}/Toggled On`), f === m.filter);
    setActive(root.find(REQUESTS[EMPTY[f]]), f === m.filter && m.rows.length === 0);
  }
  const anySupport = m.rows.some((r) => r.kind === "support" && !r.own);
  setInteractable(root.find(REQUESTS.fulfillAll), anySupport && m.fulfillCooldown <= now);
  const proto = listItemIn(view, REQUESTS.list);
  root.find(REQUESTS.content).children = m.rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    bindRow(row, r, m, now, loc);
    return row;
  });
}

function bindRow(row: UiNode, r: ClubRequest, m: RequestsModel, now: number, loc: Loc): void {
  setActive(row.find(REQ.item), r.kind === "item");
  setActive(row.find(REQ.support), r.kind === "support");
  const left = (t: number) => formatTimeLeft(Math.max(0, t - now), loc);
  if (r.kind === "item") {
    const q = r.data;
    setText(row.find(REQ.name), q.owner?.username ?? "");
    showTexture(row.find(REQ.avatar), q.owner ? m.avatars.get(q.owner.avatarId) : undefined);
    setActive(row.find(REQ.frame), false);
    setText(row.find(REQ.progress), fraction(q.donationCount, q.donationCapacity));
    const fill = row.find(REQ.progressFill).component("Image");
    if (fill) fill.fillAmount = q.donationCapacity ? Number(q.donationCount) / Number(q.donationCapacity) : 0;
    setText(row.find(REQ.expiry), left(r.expiry));
    const icon = m.itemIcons.get(q.itemId);
    showTexture(row.find(REQ.itemIcon), icon);
    showTexture(row.find(REQ.ownedIcon), icon);
    setActive(row.find(REQ.ownedParticles), false);
    const owned = m.owned(q.itemId);
    setText(row.find(REQ.owned), abbreviated(owned, "millions"));
    const state = donateState(q, owned, m.donationsLeft);
    setActive(row.find(REQ.donate), !r.own && owned > 0n);
    setActive(row.find(REQ.find), !r.own && owned <= 0n);
    setInteractable(row.find(REQ.donate), state === "donate");
    const waiting = state === "none-left";
    setActive(row.find(REQ.donateTimer), waiting);
    setActive(row.find(REQ.donateText), !waiting);
    if (waiting) setText(row.find(REQ.donateTimer), left(m.donationsReset));
  } else {
    const s = r.data;
    setText(row.find(REQ.supportName), s.owner?.username ?? "");
    showTexture(row.find(REQ.supportAvatar), s.owner ? m.avatars.get(s.owner.avatarId) : undefined);
    setActive(row.find(REQ.supportFrame), false);
    setText(row.find(REQ.supportText), loc.t(supportMessageKey(s.requestType)));
    setText(row.find(REQ.supportExpiry), left(r.expiry));
    const fulfil = row.find(REQ.fulfill);
    setActive(fulfil, !r.own);
    const ready = m.fulfillCooldown <= now;
    setInteractable(fulfil, ready);
    setActive(row.find(REQ.fulfillText), ready);
    setActive(row.find(REQ.fulfillCooldown), !ready);
    if (!ready) setText(row.find(REQ.fulfillCooldown), left(m.fulfillCooldown));
  }
}

export function requestsTexts(view: UiTree): { rows: { kind: string; name: string; text: string; buttons: string[] }[]; empty: boolean; filter: string; fulfillAll: boolean } {
  const root = view.root;
  return {
    rows: root.find(REQUESTS.content).children.map((r) => {
      const item = r.find(REQ.item).active;
      return {
        kind: item ? "item" : "support",
        name: textOf(r.find(item ? REQ.name : REQ.supportName)),
        text: item ? textOf(r.find(REQ.progress)) : textOf(r.find(REQ.supportText)),
        buttons: item
          ? (["donate", "find"] as const).filter((b) => r.find(REQ[b]).active && isInteractable(r.find(REQ[b])))
          : r.find(REQ.fulfill).active && isInteractable(r.find(REQ.fulfill))
            ? ["fulfill"]
            : [],
      };
    }),
    empty: (["allEmpty", "itemsEmpty", "supportEmpty"] as const).some((k) => root.find(REQUESTS[k]).active),
    filter: (["all", "items", "support"] as const).find((f) => root.find(`${REQUESTS[f]}/Toggled On`).active) ?? "",
    fulfillAll: isInteractable(root.find(REQUESTS.fulfillAll)),
  };
}
