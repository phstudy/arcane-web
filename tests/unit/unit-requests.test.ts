import { create, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ConvertGemsToCurrencyResponseSchema, EquipUnitSkinResponseSchema, PlayerSchema, TrainUnitResponseSchema, UnitSchema, type Player } from "../../src/gen/serverproto_pb";
import { RpcFailed } from "../../src/net/connection";
import type { PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import type { Caller } from "../../src/server-requests";
import { UnitRequests, type UnitRequestsHooks } from "../../src/screens/unit-requests";
import { fakeSession } from "../support/fake-session";

// Upgrades go out once however often a button is tapped; the response's changes reach the player before the screen
// redraws; a refused request changes nothing and can be tried again. The request out is the session's (one per unit):
// a screen opened again while it is out waits for it too, and redraws from the changed player when it ends.

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function fakeConnection() {
  const calls: { rpc: string; req: Message }[] = [];
  const pending: ReturnType<typeof deferred<unknown>>[] = [];
  const conn: Caller = {
    call<S extends DescMessage>(rpc: string, req: Message, _schema: S): Promise<MessageShape<S>> {
      calls.push({ rpc, req });
      const d = deferred<unknown>();
      pending.push(d);
      return d.promise as Promise<MessageShape<S>>;
    },
  };
  return { conn, calls, pending };
}

/** UnitRequests for unit `unitId` over a session-like owner (the connection, the player, the requests out) */
function requestsOver(conn: Caller, unitId: bigint, hooks: Partial<UnitRequestsHooks> = {}, apply: (c: PlayerChange) => Promise<void> = async () => {}, inFlight = new RequestsInFlight(), player: Player = create(PlayerSchema)) {
  return new UnitRequests(fakeSession({ conn, applyPlayer: apply, requests: inFlight, player: async () => player }), unitId, hooks);
}

const unit = create(UnitSchema, { definitionId: 42n, level: 5n });
const response = create(TrainUnitResponseSchema, { inventoryDelta: { items: [{ id: 26n, count: -70n }, { id: 13n, count: -700n }], units: [unit] } });

describe("UnitRequests", () => {
  test("one request for any number of taps; the change is applied before the result comes back", async () => {
    const { conn, calls, pending } = fakeConnection();
    const applied: PlayerChange[] = [];
    const states: boolean[] = [];
    const requests: UnitRequests = requestsOver(conn, 42n, { changed: () => states.push(requests.busy) }, async (c) => void applied.push(c));
    const first = requests.train(5);
    expect(requests.busy).toBe(true);
    expect(await requests.train(5)).toBe("busy");
    expect(await requests.promote()).toBe("busy");
    expect(calls.map((c) => c.rpc)).toEqual(["train_unit"]);
    expect(calls[0]!.req).toMatchObject({ unitId: 42n, level: 5n });
    pending[0]!.resolve(response);
    expect(await first).toEqual({ unit });
    expect(applied).toEqual([{ delta: response.inventoryDelta }]);
    expect(requests.busy).toBe(false);
    expect(states).toEqual([true, false]);
  });

  test("the request counts as out until the screen has redrawn what it changed", async () => {
    const { conn, calls, pending } = fakeConnection();
    const drawn = deferred<void>();
    const requests = requestsOver(conn, 42n, { redraw: () => drawn.promise });
    const first = requests.tierUp();
    pending[0]!.resolve(response);
    await Promise.resolve();
    await Promise.resolve();
    expect(requests.busy).toBe(true);
    expect(await requests.tierUp()).toBe("busy");
    drawn.resolve();
    await first;
    expect(requests.busy).toBe(false);
    expect(calls).toHaveLength(1);
  });

  test("a refused request applies nothing, rejects with the server's reason, and the next tap sends again", async () => {
    const { conn, calls, pending } = fakeConnection();
    const applied: PlayerChange[] = [];
    const requests = requestsOver(conn, 42n, {}, async (c) => void applied.push(c));
    const first = requests.equip(3);
    pending[0]!.reject(new RpcFailed(3, "gear item 5 not owned"));
    await expect(first).rejects.toThrow("gear item 5 not owned");
    expect(applied).toEqual([]);
    expect(requests.busy).toBe(false);
    const again = requests.equip(3);
    expect(calls).toHaveLength(2);
    pending[1]!.resolve({});
    expect(await again).toEqual({ unit: undefined });
  });

  test("each upgrade names its request and fields", async () => {
    const { conn, calls, pending } = fakeConnection();
    const requests = requestsOver(conn, 7n);
    for (const send of [() => requests.promote(), () => requests.equipAll(), () => requests.tierUp(), () => requests.upgradeAbility(2), () => requests.equip(4)]) {
      const p = send();
      pending[pending.length - 1]!.resolve({});
      await p;
    }
    expect(calls.map((c) => [c.rpc, { ...c.req, $typeName: undefined }])).toEqual([
      ["promote_unit", { unitId: 7n, $typeName: undefined }],
      ["equip_all_gear", { unitId: 7n, $typeName: undefined }],
      ["gear_tier_up", { unitId: 7n, $typeName: undefined }],
      ["ability_upgrade", { unitId: 7n, ability: 2n, $typeName: undefined }],
      ["equip_gear", { unitId: 7n, slot: 4n, $typeName: undefined }],
    ]);
  });

  test("a screen opened again while its unit's request is out waits for it, then redraws from the changed player", async () => {
    const { conn, calls, pending } = fakeConnection();
    const inFlight = new RequestsInFlight();
    const applied: PlayerChange[] = [];
    const apply = async (c: PlayerChange) => void applied.push(c);
    // PROMOTE on the details, then back: the screen is gone, its request still out
    const left = requestsOver(conn, 42n, {}, apply, inFlight);
    const first = left.promote();
    left.dispose();
    // the details opened again
    const log: string[] = [];
    const again: UnitRequests = requestsOver(conn, 42n, { changed: () => log.push(`busy ${again.busy}`), redraw: async () => void log.push(`redraw after ${applied.length} change(s)`) }, apply, inFlight);
    expect(again.busy).toBe(true);
    expect(await again.promote()).toBe("busy");
    expect(calls.map((c) => c.rpc)).toEqual(["promote_unit"]);
    pending[0]!.resolve(response);
    await first;
    await Promise.resolve();
    expect(again.busy).toBe(false);
    expect(log).toEqual(["redraw after 1 change(s)", "busy false"]);
    // and its own request goes out now
    const second = again.promote();
    expect(calls.map((c) => c.rpc)).toEqual(["promote_unit", "promote_unit"]);
    pending[1]!.resolve({});
    await second;
  });

  test("another unit's request does not hold this unit's buttons; a screen that left hears nothing more", async () => {
    const { conn, pending } = fakeConnection();
    const inFlight = new RequestsInFlight();
    const heard: string[] = [];
    const a = requestsOver(conn, 1n, { changed: () => heard.push("a") }, undefined, inFlight);
    const b = requestsOver(conn, 2n, { changed: () => heard.push("b") }, undefined, inFlight);
    const p = a.tierUp();
    expect(b.busy).toBe(false);
    const gone = requestsOver(conn, 1n, { changed: () => heard.push("gone"), redraw: async () => void heard.push("gone redraw") }, undefined, inFlight);
    gone.dispose();
    pending[0]!.resolve({});
    await p;
    expect(heard).toEqual(["a", "a"]);
  });

  test("a failed redraw of another screen goes to its failure hook", async () => {
    const { conn, pending } = fakeConnection();
    const inFlight = new RequestsInFlight();
    const failures: unknown[] = [];
    const sender = requestsOver(conn, 1n, {}, undefined, inFlight);
    requestsOver(conn, 1n, { redraw: async () => Promise.reject(new Error("no image")), failed: (e) => failures.push(e) }, undefined, inFlight);
    const p = sender.equipAll();
    pending[0]!.resolve({});
    await p;
    await new Promise((r) => setImmediate(r));
    expect(failures.map(String)).toEqual(["Error: no image"]);
  });

  test("gems converted, an item crafted, gear bought and equipped: each goes out once and its delta reaches the player", async () => {
    const { conn, calls, pending } = fakeConnection();
    const applied: PlayerChange[] = [];
    const requests = requestsOver(conn, 42n, {}, async (c) => void applied.push(c));
    const converted = requests.convertGems(13, 5000);
    expect(await requests.craft(9)).toBe("busy");
    const delta = { items: [{ id: 31n, count: -5n }, { id: 13n, count: 5000n }] };
    pending[0]!.resolve(create(ConvertGemsToCurrencyResponseSchema, { delta }));
    await converted;
    expect(calls[0]).toMatchObject({ rpc: "convert_gems_to_currency", req: { currencyItemId: 13n, currencyCost: 5000 } });
    expect(applied[0]!.delta).toMatchObject(delta);
    const crafted = requests.craft(9);
    pending[1]!.resolve({});
    await crafted;
    const bought = requests.buyAndEquip(2);
    pending[2]!.resolve({});
    await bought;
    const all = requests.buyAndEquipAll();
    pending[3]!.resolve({});
    await all;
    expect(calls.slice(1).map((c) => [c.rpc, c.req])).toMatchObject([
      ["craft_item", { itemId: 9n }],
      ["buy_and_equip_gear", { unitId: 42n, slot: 2n }],
      ["buy_and_equip_all_gear", { unitId: 42n }],
    ]);
  });

  test("a skin worn: the empty response stands for the unit wearing it, applied as the unit's change", async () => {
    const { conn, calls, pending } = fakeConnection();
    const applied: PlayerChange[] = [];
    const player = create(PlayerSchema, { unitInventory: [create(UnitSchema, { definitionId: 42n, level: 7n, skinItemId: 0n })] });
    const requests = requestsOver(conn, 42n, {}, async (c) => void applied.push(c), new RequestsInFlight(), player);
    const worn = requests.equipSkin(8001);
    pending[0]!.resolve(create(EquipUnitSkinResponseSchema));
    expect(await worn).toMatchObject({ unit: { definitionId: 42n, level: 7n, skinItemId: 8001n } });
    expect(calls[0]).toMatchObject({ rpc: "equip_unit_skin", req: { unitId: 42n, unitSkinItemId: 8001n } });
    expect(applied[0]!.delta?.units[0]).toMatchObject({ skinItemId: 8001n });
    expect(player.unitInventory[0]!.skinItemId).toBe(0n); // the session's copy changes only through applyPlayer
  });
});
