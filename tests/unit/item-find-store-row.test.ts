import { create } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BuyStoreItemResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, type Sender } from "../../src/server-requests";
import type { FindRow } from "../../src/screens/item-find";
import { RowBuyer, type StoreRowHost } from "../../src/screens/item-find-flow";
import { build, other } from "../support/ui-tree";
import type { ItemView } from "../../src/screens/store-data";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** a store pack row: priced in gems unless said otherwise */
const row = (v: Partial<ItemView>, soldOut = false): FindRow =>
  ({ title: "", battle: null, go: { kind: "store", item: 7n }, soldOut, store: { id: 7n, cooldown: null, suppressConfirm: false, button: { kind: "cost", itemId: 2n }, ...v } as ItemView }) as FindRow;

function setup(opts: { short?: boolean; refuse?: boolean } = {}) {
  const sent: string[] = [];
  const session = {
    requests: new RequestsInFlight(),
    conn: {},
    player: async () => create(PlayerSchema, { level: 3n }),
    applyPlayer: async () => {},
  };
  bindConnection(session, {
    call: async (rpc: string) => {
      sent.push(rpc);
      if (opts.refuse) throw new Error("not enough of item 2");
      return create(BuyStoreItemResponseSchema, {});
    },
  } as unknown as Sender);
  const said: string[] = [];
  const host: StoreRowHost = {
    refuse: (k) => said.push(`refuse ${k}`),
    openStore: (i) => said.push(`store ${i}`),
    opened: (_got, i) => said.push(`opened ${i}`),
    // the cost check: short shows the shortfall instead of the request; a refusal is checked again
    costs: {
      check: async (item) => (opts.short ? (said.push(`short ${item}`), false) : true),
      refused: async (item) => (said.push(`refused ${item}`), true),
    },
  };
  let bought = 0;
  // the rows' price buttons: their confirmation waits 5 s
  const buttons = build("Content", { "Row/CostButton": [other("ButtonConfirmation", { numberRefs: { _confirmTimeoutSeconds: 5 } })] });
  const buyer = new RowBuyer(session as never, () => {}, () => bought++, () => buttons);
  return { sent, said, host, buyer, bought: () => bought };
}

describe("a store pack's row in item find", () => {
  test("a priced pack asks for the confirming tap, then buys once and opens", async () => {
    const t = setup();
    await t.buyer.pressStore(row({}), t.host);
    expect([t.sent, t.buyer.confirming]).toEqual([[], "store 7"]);
    await t.buyer.pressStore(row({}), t.host);
    expect(t.sent).toEqual(["buy_store_item"]);
    expect(t.said).toEqual(["opened 7"]);
    expect([t.bought(), t.buyer.confirming]).toEqual([1, null]);
  });

  test("the confirming tap waits only so long; a cooldown says the store's refusal; a sold out pack does nothing", async () => {
    const t = setup();
    await t.buyer.pressStore(row({}), t.host);
    vi.advanceTimersByTime(5000);
    expect(t.buyer.confirming).toBeNull();
    await t.buyer.pressStore(row({ cooldown: 100 } as Partial<ItemView>), t.host);
    await t.buyer.pressStore(row({}, true), t.host);
    expect(t.said).toEqual(["refuse STORE_ALERT_PURCHASE_LIMITED_ON_COOLDOWN"]);
    expect(t.sent).toEqual([]);
  });

  test("a free pack buys at once; a pack that shows its details first opens the store on it", async () => {
    const t = setup();
    await t.buyer.pressStore(row({ button: { kind: "free" } } as Partial<ItemView>), t.host);
    await t.buyer.pressStore(row({ suppressConfirm: true }), t.host);
    expect(t.sent).toEqual(["buy_store_item"]);
    expect(t.said).toEqual(["opened 7", "store 7"]);
  });

  test("a price the player cannot pay shows its shortfall and sends nothing; a refusal for want of it shows the shortfall too", async () => {
    const short = setup({ short: true });
    await short.buyer.pressStore(row({ suppressConfirm: false }), short.host);
    await short.buyer.pressStore(row({}), short.host);
    expect(short.sent).toEqual([]);
    expect(short.said).toEqual(["short 2"]);
    const refused = setup({ refuse: true });
    await refused.buyer.pressStore(row({}), refused.host);
    await refused.buyer.pressStore(row({}), refused.host);
    expect(refused.sent).toEqual(["buy_store_item"]);
    expect(refused.said).toEqual(["refused 2"]);
  });
});

describe("an exchange row's price button in item find", () => {
  const exchange = (): FindRow => ({ title: "", battle: null, go: null, shipment: { active: true, id: "s1", icon: "x", count: "5", price: { item: 3n, cost: 300n, icon: "y", count: "300" }, buyable: true, sale: false } });

  test("the confirming tap first, then the cost check: a shortfall shows instead of the request", async () => {
    const short = setup({ short: true });
    await short.buyer.press(exchange(), short.host.costs);
    expect([short.said, short.buyer.confirming]).toEqual([[], "s1"]);
    await short.buyer.press(exchange(), short.host.costs);
    expect(short.sent).toEqual([]);
    expect(short.said).toEqual(["short 3"]);
  });

  test("paid: buys once; refused for want of the price: the shortfall shows, not the server's words", async () => {
    const t = setup();
    await t.buyer.press(exchange(), t.host.costs);
    await t.buyer.press(exchange(), t.host.costs);
    expect([t.sent, t.bought()]).toEqual([["buy_shipment_item"], 1]);
    const refused = setup({ refuse: true });
    await refused.buyer.press(exchange(), refused.host.costs);
    await refused.buyer.press(exchange(), refused.host.costs);
    expect([refused.sent, refused.said, refused.bought()]).toEqual([["buy_shipment_item"], ["refused 3"], 0]);
  });
});
