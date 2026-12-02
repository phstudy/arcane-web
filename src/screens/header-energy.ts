// The currency header's items, on every screen that shows the header: an item tapped in the header (the tap's topmost
// control is the header's) goes where the game's header sends it (`headerItemAction`): an energy opens its refresh
// popup over the screen, gems the store's gem tab, gold the store's gold offer, an item with a deep link (and a battle
// ticket, a milestone point or a raid ticket) its details popup, the showdown stamina the showdown's exchange, the grand
// campaign coin the store at the first item costing it. Once the store has shown (in this session) an item the header
// otherwise leaves alone opens its details too. One energy popup and one details popup per screen (`headerEnergy`),
// their dialogs on the screen's ConfirmDialog when the screen shares one (else on their own); they take the taps before
// the screen while they or their dialog are open. Every screen that shows the header binds it with `followHeader`
// (tests/unit/hud-follow.test.ts checks it), which also keeps the header's counts on the player (followHud). A cost
// button paying in an energy the player is short of opens the same energy popup (`energyShort`), as the game's cost
// check does before the button's action.
import type { Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import { ConfirmDialog } from "./confirm-dialog";
import { ENERGY_REFRESH_TABLES, isEnergyItem, screenEnergyRefresh, type EnergyRefreshPopup } from "./energy-refresh";
import { followHud, hudItemAt, isHudTree } from "./home-bindings";
import { deepLinkOf } from "./item-details";
import { ItemDetailsPopup } from "./item-details-popup";
import type { Nav } from "./nav";
import { ownedBy } from "./unit-upgrades";
import { exposeForTests, type Scene, type ViewCanvas } from "./view-canvas";

declare global {
  interface Window {
    /** the header item tapped last and where it went, on pages opened with ?e2e */
    __arcaneHeaderTap?: { item: number; kind: HeaderItemAction["kind"] };
    /** the header's item details popup of the screen shown (null: closed), on pages opened with ?e2e */
    __arcaneHeaderDetails?: ReturnType<ItemDetailsPopup["texts"]>;
  }
}

export interface HeaderEnergy {
  popup: EnergyRefreshPopup;
  /** a header item's details */
  details: ItemDetailsPopup;
  dialog: ConfirmDialog;
}

/** the game data a header item's tap reads */
export const HEADER_TAP_TABLES = ["inventoryItem", "constants"];

/** Where a header item's tap goes (null: nowhere). */
export type HeaderItemAction =
  | { kind: "energy" }
  | { kind: "details" }
  | { kind: "storeTab"; tab: bigint }
  | { kind: "storeItem"; item: bigint }
  | { kind: "shipment"; shipment: bigint }
  | { kind: "storeCost"; costItem: bigint };

/** the item types whose header item opens its details (battle tickets, milestone points, raid tickets) */
const DETAILS_TYPES = new Set(["BATTLE_TICKET", "MILESTONE_POINT", "RAID_TICKET"]);

/**
 * Where a tap on header item `itemId` goes, in the game's order: an energy its refresh popup; the premium currency the
 * store's premium currency tab; the grind currency the store's grind currency offer; an item with a deep link its
 * details; the showdown stamina the showdown's exchange; a battle ticket, milestone point or raid ticket (or, once the
 * store has shown, any item) its details; the grand campaign currency the store at the first item costing it.
 */
export function headerItemAction(gd: Gamedata, itemId: number, storeShown: boolean): HeaderItemAction | null {
  const row = gd.byId("inventoryItem").get(itemId);
  if (row?.type === "ENERGY") return { kind: "energy" };
  const c = gd.single("constants");
  const currency = (c.currencyIds ?? {}) as Row;
  const tabs = (c.storeTabs ?? {}) as Row;
  const id = (v: unknown) => BigInt(Number(v ?? 0));
  if (itemId === Number(currency.premium ?? -1)) return { kind: "storeTab", tab: id(tabs.premiumCurrencyTab) };
  if (itemId === Number(currency.grind ?? -1)) return { kind: "storeItem", item: id(tabs.grindCurrencyDeepLinkStoreItem) };
  if (row && deepLinkOf(row) !== 0) return { kind: "details" };
  if (itemId === Number(currency.ltaStamina ?? -1)) return { kind: "shipment", shipment: id(((c.shipmentIds ?? {}) as Row).koth) };
  if ((row && DETAILS_TYPES.has(String(row.type))) || storeShown) return { kind: "details" };
  if (itemId === Number(currency.grandCampaign ?? -1)) return { kind: "storeCost", costItem: BigInt(itemId) };
  return null;
}

/** the sessions whose store has shown: from then on the header shows an item's details where it would do nothing */
const storeShownIn = new WeakSet<object>();

/** The store showed in this session (its header's taps keep showing details from then on, as the game's header does). */
export function storeShown(session: Session): void {
  storeShownIn.add(session);
}

const byView = new WeakMap<object, HeaderEnergy>();

/**
 * The screen's energy refresh popup (made on first ask): `dialog` the screen's ConfirmDialog its dialogs go on (a
 * screen that has one passes it before the first tap), else a dialog of its own.
 */
export function headerEnergy<S extends Scene>(nav: Nav, view: ViewCanvas<S>, dialog?: ConfirmDialog): HeaderEnergy {
  let he = byView.get(view);
  if (!he) {
    const d =
      dialog ??
      new ConfirmDialog(nav.session.assets, nav.session.loc, {
        get scene() {
          return view.scene;
        },
        invalidate: () => view.invalidate(),
        hitsIn: (i, x, y) => view.hitsIn(i, x, y),
      });
    const host = {
      get scene() {
        return view.scene;
      },
      invalidate: () => {
        view.invalidate();
        if (exposeForTests()) window.__arcaneHeaderDetails = made.details.texts();
      },
      hitsIn: (i: number, x: number, y: number) => view.hitsIn(i, x, y),
    };
    const details = new ItemDetailsPopup(nav, host);
    // the video reward popup's items open their details over it
    const showDetails = (r: { itemId: bigint; vip: boolean }) => void details.show(r.itemId, { vip: r.vip }).catch((e: unknown) => nav.log(e));
    const made: HeaderEnergy = { popup: screenEnergyRefresh(nav, view, d, showDetails), details, dialog: d };
    he = made;
    byView.set(view, made);
    // they take the taps before the screen while they or their dialog are open, and go with the view
    // the details popup goes over the refresh popup (opened from its video reward): it takes the taps first
    view.interceptTaps((x, y) => made.dialog.tap(x, y) || made.details.tap(x, y) || made.popup.tap(x, y));
    view.onDispose(() => {
      made.popup.close();
      made.details.close();
    });
  }
  return he;
}

/**
 * Keeps the screen's header on the player's counts (followHud, `after` as there) and opens an energy's refresh popup
 * when the header shows it and it is tapped (headerEnergyTaps). Returns the function that stops both.
 */
export function followHeader<S extends Scene>(nav: Nav, view: ViewCanvas<S>, after?: () => void): () => void {
  const stopCounts = followHud(nav.session, view, after);
  const stopTaps = headerEnergyTaps(nav, view);
  return () => {
    stopCounts();
    stopTaps();
  };
}

/**
 * An item the screen's header shows, tapped (the topmost control under the tap is the header's): it goes where
 * headerItemAction says (an energy's refresh popup or an item's details over the screen, the store, the exchange); while
 * a popup or its dialog is open it takes the taps before the screen. For a screen that keeps its header's counts itself;
 * others get it with followHeader. Returns the function that stops it (the popups closed).
 */
export function headerEnergyTaps<S extends Scene>(nav: Nav, view: ViewCanvas<S>, options: { inStore?: boolean } = {}): () => void {
  /** the game data the taps read (asked for at once; a tap before it arrives is followed once it has) */
  let gd: Gamedata | null = null;
  const reading = nav.session.gamedata(...new Set([...ENERGY_REFRESH_TABLES, ...HEADER_TAP_TABLES])).then((g) => (gd = g));
  reading.catch((e: unknown) => nav.log(e));
  const stopTaps = view.interceptTaps((x, y) => {
    const scene = view.scene;
    if (!scene) return false;
    // an item of a header that takes the press (the topmost graphic under the tap is the header's)
    const at = view.raycastAt(x, y);
    const tree = at && scene.trees[at.tree];
    if (!at || !tree || !isHudTree(tree)) return false;
    const item = hudItemAt(tree, at.path);
    if (item === null) return false;
    if (!gd) {
      // the header's item, tapped before the game data arrived: where it goes is known once it has
      void reading
        .then((g) => {
          const action = headerItemAction(g, item, storeShownIn.has(nav.session));
          if (action && view.scene) followHeaderItem(nav, view, item, action, options.inStore === true);
        })
        .catch((e: unknown) => nav.log(e));
      return true;
    }
    const action = headerItemAction(gd, item, storeShownIn.has(nav.session));
    if (!action) return false;
    followHeaderItem(nav, view, item, action, options.inStore === true);
    return true;
  });
  return () => {
    stopTaps();
    const he = byView.get(view);
    he?.popup.close();
    he?.details.close();
  };
}

/** goes where a header item's tap goes */
function followHeaderItem<S extends Scene>(nav: Nav, view: ViewCanvas<S>, item: number, action: HeaderItemAction, inStore: boolean): void {
  const log = (e: unknown) => nav.log(e);
  if (exposeForTests()) window.__arcaneHeaderTap = { item, kind: action.kind };
  if (action.kind === "energy") return void headerEnergy(nav, view).popup.show(item).catch(log);
  if (action.kind === "details") return void headerEnergy(nav, view).details.show(BigInt(item)).catch(log);
  const options =
    action.kind === "storeTab" ? { tab: action.tab } : action.kind === "storeItem" ? { item: action.item } : action.kind === "shipment" ? { shipment: action.shipment } : { costItem: action.costItem };
  // the store is loaded when asked for (it binds the header too); from the store itself the store is entered again in
  // its place (the game enters its store state again: back goes where the first store's back went)
  void import("./store").then(({ storeScreen }) => (inStore ? nav.replace : nav.push).call(nav, (n) => storeScreen(n, options))).catch(log);
}

/**
 * A cost in an energy the player is short of (the game checks a cost button's cost before its own action): the
 * energy's refresh popup opens over the screen and true comes back; enough, or not an energy: false (the button acts).
 * `refreshed`: what a bought refill does for the opener.
 */
export async function energyShort<S extends Scene>(nav: Nav, view: ViewCanvas<S>, cost: { itemId: number; count: number } | null | undefined, refreshed?: () => void): Promise<boolean> {
  if (!cost || cost.count <= 0) return false;
  const [gd, player] = await Promise.all([nav.session.gamedata(...ENERGY_REFRESH_TABLES), nav.session.player()]);
  if (!isEnergyItem(gd, cost.itemId) || ownedBy(player)(cost.itemId) >= cost.count) return false;
  await headerEnergy(nav, view).popup.show(cost.itemId, refreshed);
  return true;
}
