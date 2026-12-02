// FIND's requests and its buttons' places: item_find (with the events the event screens serve now, which name the
// event rows) and the screen each row's GO / BATTLE opens. The screens load on demand (they import the unit screens
// themselves).
import type { CostCheck } from "./cost-check";
import { featureId } from "../content/lockable-features";
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  GetDailyEventsRequestSchema,
  GetDailyEventsResponseSchema,
  BuyShipmentItemRequestSchema,
  BuyShipmentItemResponseSchema,
  ItemFindRequestSchema,
  ItemFindResponseSchema,
  type Event,
} from "../gen/serverproto_pb";
import { findRows, storeRowKey, type FindRow, type FindTarget } from "./item-find";
import { COOLDOWN_ALERT, pressOf, type ItemView } from "./store-data";
import { confirmWaitMs } from "./store-bindings";
import type { UiNode } from "../ui/tree";
import { buyItem, type Purchase } from "./store-purchase";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { LIGHT_SCRIM, read } from "../server-requests";
import { claimOnce } from "./reward-claims";
import { fetchScheduledEvents } from "./scheduled-events";
import { serverNow } from "../net/server-clock";

/** the feature FIND waits for: while it is locked the locked text shows instead of the list */
export const ITEM_FIND_FEATURE = featureId("ITEM_FIND");

/** Asks where an item is found and makes the rows (events the event screens do not serve now are left out). */
export async function findItem(session: Pick<Session, "conn" | "loc" | "player" | "applyPlayer">, gd: Gamedata, itemId: number): Promise<FindRow[]> {
  const [res, daily, scheduled, player] = await Promise.all([
    read(session, "item_find", create(ItemFindRequestSchema, { itemId: BigInt(itemId) }), ItemFindResponseSchema, LIGHT_SCRIM),
    read(session, "get_daily_events", create(GetDailyEventsRequestSchema, {}), GetDailyEventsResponseSchema, LIGHT_SCRIM).catch(() => undefined),
    fetchScheduledEvents(session, LIGHT_SCRIM).then((r) => r.res).catch(() => undefined),
    session.player(),
  ]);
  const byId = (events: readonly Event[] | undefined) => new Map((events ?? []).map((e) => [Number(e.contentId), e]));
  return findRows(res, gd, session.loc, { daily: byId(daily?.dailyEvents), scheduled: byId(scheduled?.scheduledEvents) }, player, serverNow());
}

/** what a store pack's row needs of its screen */
export interface StoreRowHost {
  /** the store's refusal (its negative alert) with this text key */
  refuse(key: string): void;
  /** the pack asks for its details first: the store on it, whose details popup buys it */
  openStore(item: bigint): void;
  /** the pack bought: its pack opening */
  opened(got: Purchase, item: bigint): void;
  /** the screen's cost check (cost-check.ts): a price the player cannot pay shows its shortfall, not the request */
  costs: Pick<CostCheck, "check" | "refused">;
}

/**
 * The rows' price buttons. An exchange row's: the first tap asks (CONFIRM until the wait runs out), the second runs the
 * cost check and buys the exchange item once (buy_shipment_item). A store pack's, as the store's: on cooldown the
 * store's refusal; a priced pack asks for the confirming tap, then runs the cost check and buys (buy_store_item, once) and its pack opening shows. After a purchase
 * `bought` (the list is asked for again); `changed`: a button's look changed.
 */
export class RowBuyer {
  /** the button asking to confirm: an exchange item's id, or a store pack's storeRowKey */
  confirming: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly session: Pick<Session, "conn" | "requests" | "applyPlayer" | "player" | "assets">,
    private readonly changed: () => void,
    private readonly bought: () => void,
    /** the part of the screen holding the rows' price buttons (their confirmation's timeout is read there) */
    private readonly buttons: () => UiNode | undefined,
  ) {}

  /** asks for the confirming tap of `key`: true when it was asking already (the tap buys) */
  private confirmed(key: string): boolean {
    clearTimeout(this.timer);
    if (this.confirming === key) {
      this.confirming = null;
      this.changed();
      return true;
    }
    this.confirming = key;
    this.timer = setTimeout(() => {
      this.confirming = null;
      this.changed();
    }, confirmWaitMs(this.buttons()));
    this.changed();
    return false;
  }

  /** a tap on an exchange row's price button: the confirming tap, then the cost check, then the purchase */
  async press(row: FindRow, costs: Pick<CostCheck, "check" | "refused">): Promise<void> {
    const id = row.shipment?.id;
    const price = row.shipment?.price;
    if (!id || !price || !this.confirmed(id)) return;
    if (!(await costs.check(price.item, price.cost))) return;
    let got;
    try {
      got = await claimOnce(this.session, `shipment ${id}`, LIGHT_SCRIM, (send) => send.call("buy_shipment_item", create(BuyShipmentItemRequestSchema, { shipmentItemId: id }), BuyShipmentItemResponseSchema));
    } catch (e) {
      if (await costs.refused(price.item, price.cost)) return;
      throw e;
    }
    if (got !== "busy") this.bought();
  }

  /** a tap on a store pack row's buy button */
  async pressStore(row: FindRow, host: StoreRowHost): Promise<void> {
    if (row.store) await this.pressItem(row.store, row.soldOut ?? false, host);
  }
  /** a tap on a store pack's buy button (a find row's, the home carousel's card's) */
  async pressItem(v: ItemView, soldOutNow: boolean, host: StoreRowHost): Promise<void> {
    const key = storeRowKey(v.id);
    const press = pressOf(v, soldOutNow, this.confirming === key);
    if (press === "ignore") return;
    if (press === "cooldown") return host.refuse(COOLDOWN_ALERT);
    if (v.suppressConfirm) return host.openStore(v.id);
    if (press === "confirm") return void this.confirmed(key);
    if (this.confirming === key) this.confirmed(key);
    const cost = v.button.kind === "cost" ? v.button : null;
    if (cost && !(await host.costs.check(cost.itemId, cost.count))) return;
    let got: Purchase | "busy";
    try {
      got = await buyItem(this.session, v.id, cost?.itemId ?? 0n);
    } catch (e) {
      if (cost && (await host.costs.refused(cost.itemId, cost.count))) return;
      throw e;
    }
    if (got === "busy") return;
    this.bought();
    host.opened(got, v.id);
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}

/** The screen a row's button opens. */
export async function findTargetScreen(target: FindTarget): Promise<ScreenFactory> {
  switch (target.kind) {
    case "battle": {
      const { nodeDetailsScreen } = await import("./node-details");
      return (n: Nav) => nodeDetailsScreen(n, target.ident);
    }
    case "campaigns": {
      const { campaignSelectorScreen } = await import("./campaign");
      return (n: Nav) => campaignSelectorScreen(n);
    }
    case "arena": {
      const { arenaScreen } = await import("./pvp");
      return keepingContent((n: Nav) => arenaScreen(n));
    }
    case "koth": {
      const { kothScreen } = await import("./koth");
      return (n: Nav) => kothScreen(n);
    }
    case "expeditions": {
      // the expedition itself (its floors), as the original enters the expedition's state
      const { expeditionFloorScreen } = await import("./expeditions");
      return (n: Nav) => expeditionFloorScreen(n);
    }
    case "raids": {
      const { raidSelectScreen } = await import("./raids");
      return (n: Nav) => raidSelectScreen(n);
    }
    case "events": {
      const { eventScreen } = await import("./events");
      return (n: Nav) => eventScreen(n, target.scheduled ? "scheduled" : "daily");
    }
    case "towers": {
      const { towerSelectScreen } = await import("./towers");
      return (n: Nav) => towerSelectScreen(n);
    }
    case "quests": {
      const { questsScreen } = await import("./quests");
      return (n: Nav) => questsScreen(n);
    }
    case "passport": {
      const { passportScreen } = await import("./passport");
      return (n: Nav) => passportScreen(n);
    }
    case "clubWar": {
      const { clubWarScreen } = await import("./club-war");
      return (n: Nav) => clubWarScreen(n);
    }
    case "store": {
      // the store on the pack (its tab, scrolled to it), where its button buys it
      const { storeScreen } = await import("./store");
      return (n: Nav) => storeScreen(n, { item: target.item });
    }
  }
}
