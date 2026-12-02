// Test page for the unit screens over the real content set (ARCANE_CONTENT_DIR, served by the dev server's test route):
// a real App, Nav and asset worker, a scripted connection that answers the player and the upgrade requests the way the
// server does (the response's inventory delta: costs as negative counts, the changed unit whole). The spec can hold
// the level-up response and the unit's icon lookups (to act while they are out), make the localization fail, and count the
// model conversions asked of the asset worker.
import { create, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import { App, Session } from "../../src/app";
import { Assets } from "../../src/content/assets";
import { Loc, parseLoc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerResponseSchema, PlayerSchema, TrainUnitResponseSchema, UnitSchema, type Player } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { Nav } from "../../src/screens/nav";
import "../../src/style.css";

/** two units of the content set: one owned, one not */
const OWNED = 1736798772274835n;
const LOCKED = 5595621495782876n;
const GOLD = 13n;
const POTIONS = 26n;

const calls: { rpc: string; req: Record<string, unknown> }[] = [];
let unitConversions = 0;
let locFails = false;
/** what is held: released together by `release()` */
const held: { train: boolean; icons: boolean; waiting: (() => void)[] } = { train: false, icons: false, waiting: [] };
const waitIfHeld = (what: "train" | "icons") => (held[what] ? new Promise<void>((r) => held.waiting.push(r)) : Promise.resolve());

/** the localization, failing on demand (a screen's bind fails) */
class FailingLoc extends Loc {
  override t(key: string, ...args: (string | number | bigint)[]): string {
    if (locFails) throw new Error(`no text for ${key}`);
    return super.t(key, ...args);
  }
}

function player(): Player {
  return create(PlayerSchema, {
    level: 20n,
    itemInventory: [create(InventoryItemSchema, { id: GOLD, count: 2_500_000n }), create(InventoryItemSchema, { id: POTIONS, count: 5_000n })],
    unitInventory: [
      create(UnitSchema, {
        definitionId: OWNED,
        rarity: 2n,
        level: 5n,
        gearTier: 1n,
        gearSlotEquipped: [true, false, false, false, false, false],
        abilityLevel: [1n, 1n, 1n, 0n, 0n],
        powerRating: 1234n,
        offense: 120n,
        defense: 80n,
        health: 900n,
        recovery: 30n,
        critChance: 0.05,
        critPower: 1.5,
        speed: 100n,
        potency: 0.1,
        tenacity: 0.2,
        evasion: 0.025,
      }),
    ],
  });
}

function connection(): Connection {
  const p = player();
  return {
    onPush: () => () => {},
    close: () => {},
    async call<S extends DescMessage>(rpc: string, req: Message, _schema: S): Promise<MessageShape<S>> {
      calls.push({ rpc, req: { ...(req as Record<string, unknown>) } });
      if (rpc === "player") return create(PlayerResponseSchema, { player: p }) as unknown as MessageShape<S>;
      const r = req as unknown as { unitId: bigint; level?: bigint };
      const unit = create(UnitSchema, p.unitInventory.find((u) => u.definitionId === r.unitId));
      if (rpc === "train_unit") {
        await waitIfHeld("train");
        unit.level = r.level!;
        unit.powerRating += 100n;
        unit.offense += 10n;
        return create(TrainUnitResponseSchema, { inventoryDelta: { items: [{ id: POTIONS, count: -100n }, { id: GOLD, count: -1000n }], units: [unit] } }) as unknown as MessageShape<S>;
      }
      throw new Error(`${rpc}: not scripted`);
    },
  } as unknown as Connection;
}

let nav: Nav | null = null;

async function openDetails(cycle: bigint[], index: number): Promise<void> {
  const loc = new FailingLoc(parseLoc(await (await fetch("/__test_content/localization/Loc_English.txt")).text()));
  const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc });
  const unit = assets.unit.bind(assets);
  assets.unit = (id) => (unitConversions++, unit(id));
  const named = assets.named.bind(assets);
  // the unit's icons (the details' bind), not the header's items (the screen's load: gold, gems, the elixir)
  const currencies = new Set<string>(["icons_inventory_currency/grind", "icons_inventory_currency/premium", "icons_inventory_misc/training_mat"]);
  assets.named = async (bundle, name) => (currencies.has(`${bundle}/${name}`) || (await waitIfHeld("icons")), named(bundle, name));
  const app = new App(document.getElementById("app")!);
  app.begin(new Session(connection(), assets, loc));
  nav = new Nav(app);
  // the collection the details were opened from (a stand-in)
  nav.start(() => {
    const el = document.createElement("div");
    el.className = "screen collection";
    return { el, dispose() {} };
  });
  nav.push(nav.unit(cycle, index));
}

const unitDetails = {
  OWNED: String(OWNED),
  LOCKED: String(LOCKED),
  /** opens the details of the owned unit, with the locked one next in the cycle list */
  open: () => openDetails([OWNED, LOCKED], 0),
  /** back to the collection */
  leave: () => nav!.back(),
  /** the collection's card again */
  reopen: () => nav!.push(nav!.unit([OWNED, LOCKED], 0)),
  hold: (what: "train" | "icons") => void (held[what] = true),
  release: () => {
    held.train = held.icons = false;
    for (const r of held.waiting.splice(0)) r();
  },
  failLoc: (on: boolean) => void (locFails = on),
  unitConversions: () => unitConversions,
  calls: () => calls.map((c) => ({ rpc: c.rpc, unitId: String(c.req.unitId ?? ""), level: String(c.req.level ?? "") })),
};

declare global {
  interface Window {
    unitDetails: typeof unitDetails;
  }
}
window.unitDetails = unitDetails;
document.title = "ready";
