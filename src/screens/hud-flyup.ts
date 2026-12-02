// The header's reward fly-ups (its particle fly-up canvas): a claimed item flies from where it was shown to its
// counter in the header (the counter's icon flying), or to the generic inventory spot when the header shows no counter
// for it (the fly-up's own texture); at most
// MAX_FLYUPS fly at once (one more finds none free and does not fly).
import type { LaidOut } from "../ui/layout";
import { setActive, type UiTree } from "../ui/tree";
import { hudItemOf } from "./home-bindings";
import { FlyupPool, layoutMaps, MAX_FLYUPS } from "./particle-flyup";

const CANVAS = "Flyup Particle Canvas";
const HOLDER = `${CANVAS}/HudFlyupParticle`;
const SYSTEM = "UiParticleFlyup";
const GENERIC = `${CANVAS}/Inventory Flyup Container/Inventory Flyup Destination`;

const pools = new WeakMap<UiTree, FlyupPool>();

/** what the fly-up needs of the screen: a draw now, and the layouts it made */
export interface FlyupCanvas {
  draw(): void;
  readonly laid: readonly (readonly LaidOut[])[];
}

/** a node's centre as last drawn (screen pixels) */
export function centreOf(l: LaidOut): { x: number; y: number } {
  const [a, b, c, d, e, f] = l.matrix;
  const x = l.size.w / 2;
  const y = l.size.h / 2;
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

/**
 * Flies `count` of item `itemId` from `source` (screen pixels) to its counter in header `hud` (tree `index` of the
 * screen). Returns whether one flew.
 */
export function hudFlyTo(screen: FlyupCanvas, hud: UiTree, index: number, itemId: number, count: number, source: { x: number; y: number }): boolean {
  const root = hud.root;
  let pool = pools.get(hud);
  if (!pool) {
    const holder = root.find(HOLDER);
    pool = new FlyupPool(holder, root.find(CANVAS), SYSTEM, MAX_FLYUPS);
    pools.set(hud, pool);
  }
  // the fly-up canvas shows (the header hides it until something flies); laid out now with the copies
  setActive(root.find(CANVAS), true);
  screen.draw();
  const flyup = pool.free();
  const laid = screen.laid[index];
  if (!flyup || !laid) return false;
  const maps = layoutMaps(root, laid);
  const icon = hudItemOf(hud, itemId)?.find("Icon");
  const target = icon ?? root.find(GENERIC);
  const at = maps.laid.get(target);
  if (!at) return false;
  const texture = icon?.components.find((c) => c.kind === "RawImage")?.texture ?? undefined;
  flyup.flyTo(centreOf(at), source, Math.min(count, 0x7fffffff), maps.laid, maps.parents, texture);
  screen.draw();
  return true;
}
