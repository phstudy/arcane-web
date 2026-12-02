// The card unlock tracker's rules: after each change that brings items, the units whose shards just came and that the
// player can now unlock (not owned, shards and gold on hand), and every spell not owned whose first level's recipe is
// now on hand, each one once per account ever (its id kept in the browser as shown). Home shows the tracker popup for
// those still not owned, on entry, after the passholder level up and before the daily login.
import type { Gamedata } from "../content/gamedata";
import type { InventoryItem, Player } from "../gen/serverproto_pb";
import { canUpgradeSpell } from "./spell-collection";
import { canPromote, ownedBy, promotionTable, UPGRADE_TABLES } from "./unit-upgrades";

export const CARD_UNLOCK_TABLES = [...UPGRADE_TABLES, "spell"];

/** the units and spells waiting for the tracker (definition ids, in the order found) */
export interface CardUnlocks {
  units: number[];
  spells: number[];
}

const KEY = "arcane.cardUnlockShown";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** the ids (units and spells share them, as the game keeps them) the tracker has already taken for the account */
export function readShownCards(account: string, store: Storage | undefined = storage()): Set<string> {
  try {
    const v = JSON.parse(store?.getItem(`${KEY}.${account}`) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function writeShownCards(account: string, shown: ReadonlySet<string>, store: Storage | undefined): void {
  try {
    store?.setItem(`${KEY}.${account}`, JSON.stringify([...shown]));
  } catch {
    // nothing kept
  }
}

/**
 * Adds to `pending` what a change that brought `items` (already applied to `player`) makes newly unlockable, marking
 * each as shown for the account (`gd` with CARD_UNLOCK_TABLES).
 */
export function noteCardUnlocks(pending: CardUnlocks, player: Player, items: readonly InventoryItem[], gd: Gamedata, store: Storage | undefined = storage()): void {
  const account = String(player.id);
  const shown = readShownCards(account, store);
  const owned = ownedBy(player);
  const units = gd.byId("unit");
  const table = promotionTable(gd);
  const has = (id: number) => player.unitInventory.some((u) => Number(u.definitionId) === id);
  const byMaterial = new Map<number, number>();
  for (const [id, def] of units) {
    const m = Number(def.promotionMaterial ?? 0);
    if (m && !byMaterial.has(m)) byMaterial.set(m, id);
  }
  const take = (list: number[], id: number) => {
    if (list.includes(id) || shown.has(String(id))) return;
    shown.add(String(id));
    list.push(id);
  };
  for (const item of items) {
    const id = byMaterial.get(Number(item.id));
    const def = id !== undefined ? units.get(id) : undefined;
    if (id !== undefined && def && !has(id) && canPromote(def, undefined, owned, table)) take(pending.units, id);
  }
  const hasSpell = (id: number) => player.spellInventory.some((s) => Number(s.definitionId) === id);
  for (const [id, def] of gd.byId("spell")) if (!hasSpell(id) && canUpgradeSpell(def, 0, owned)) take(pending.spells, id);
  writeShownCards(account, shown, store);
}

/** What is still waiting: the pending ids the player does not own yet (the owned ones dropped). */
export function waitingCardUnlocks(pending: CardUnlocks, player: Pick<Player, "unitInventory" | "spellInventory">): CardUnlocks {
  pending.units = pending.units.filter((id) => !player.unitInventory.some((u) => Number(u.definitionId) === id));
  pending.spells = pending.spells.filter((id) => !player.spellInventory.some((s) => Number(s.definitionId) === id));
  return { units: [...pending.units], spells: [...pending.spells] };
}
