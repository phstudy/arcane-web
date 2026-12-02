// The campaign map's marks of where the player is: the battle the map opens at, each tile's platform glow in its
// kind's colour, and the stars a battle just earned appearing one by one.
// - Where the player is: the last battle the player started in this campaign (kept in the browser per account); the
//   battle after it instead when that one is open and has no star yet; with none kept, the campaign's first battle.
//   The world's player marker stays hidden: its object starts inactive in the prefab and nothing turns it on (the
//   world only moves it and fades its picture).
// - Glow: a boss battle's colour, else a normal battle's or an Elite battle's (the tile prefab's colours).
// - New stars: a battle whose stars grew since this session last showed the map hides them, then shows them one at a
//   time (at 0.5, 0.8 and 1.1 s), each with a scale punch.
import type { Rgba, UiNode } from "../ui/tree";
import { setActive } from "../ui/tree";
import type { CampaignMap, Ident, MapNode } from "./campaign-data";
import { currentMapIndex } from "./campaign-data";
import { starReveal } from "../motion/recipes";
import { motion as appMotion, tickMotion } from "../motion/clock";
import type { Motion, Sequence } from "../motion/tween";

/** below each battle tile */
export const TILE_GLOW = "Main Container/Platform glow";
const TILE_STARS = ["Main Container/Stars/One Star", "Main Container/Stars/Two Star", "Main Container/Stars/Three Star"];

// ---- where the player is --------------------------------------------------------------------------------------------

const KEY = "arcane.campaignLastBattle";
const key = (account: bigint | string, campaignId: number) => `${KEY}.${String(account)}.${campaignId}`;

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** The last battle the player started in a campaign (null: none kept). */
export function readLastBattle(account: bigint | string, campaignId: number, store: Storage | undefined = storage()): Ident | null {
  try {
    const kept = JSON.parse(store?.getItem(key(account, campaignId)) ?? "null") as unknown;
    if (!kept || typeof kept !== "object") return null;
    const { mapIndex, nodeIndex, battleIndex } = kept as Record<string, unknown>;
    if (typeof mapIndex !== "number" || typeof nodeIndex !== "number") return null;
    return { campaignId, mapIndex, nodeIndex, battleIndex: typeof battleIndex === "number" ? battleIndex : 0 };
  } catch {
    return null;
  }
}

/** Keeps the battle the player starts (a storage that throws keeps nothing). */
export function writeLastBattle(account: bigint | string, ident: Ident, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(key(account, ident.campaignId), JSON.stringify({ mapIndex: ident.mapIndex, nodeIndex: ident.nodeIndex, battleIndex: ident.battleIndex }));
  } catch {
    // not kept
  }
}

/** The battle the player is at (null: the campaign has no battle). */
/** The node at an address (a deep link's map and node), or null when the maps have none there. */
export function nodeAt(maps: readonly CampaignMap[], at: Pick<Ident, "mapIndex" | "nodeIndex">): MapNode | null {
  return maps.flatMap((m) => m.nodes).find((n) => n.ident.mapIndex === at.mapIndex && n.ident.nodeIndex === at.nodeIndex) ?? null;
}

export function markerNode(maps: readonly CampaignMap[], last: Ident | null): MapNode | null {
  const nodes = maps.flatMap((m) => m.nodes);
  if (!nodes.length) return null;
  const at = last ? nodes.findIndex((n) => n.ident.mapIndex === last.mapIndex && n.ident.nodeIndex === last.nodeIndex) : -1;
  if (at < 0) return nodes[0]!;
  const next = nodes[at + 1];
  return next && next.unlocked && next.stars === 0 ? next : nodes[at]!;
}

// ---- glow -------------------------------------------------------------------------------------------------------

/** The tile prefab's glow colours (from its own component's colour fields). */
export function glowColors(tile: UiNode): { normal: Rgba; boss: Rgba; elite: Rgba } | null {
  for (const c of tile.components) {
    const r = c.colorRefs;
    if (r?._normalColor && r._bossColor && r._eliteColor) return { normal: r._normalColor, boss: r._bossColor, elite: r._eliteColor };
  }
  return null;
}

/** Tints a tile's platform glow for its battle (the tile is not selected: the glow shows). */
export function applyGlow(tile: UiNode, colors: { normal: Rgba; boss: Rgba; elite: Rgba } | null, node: Pick<MapNode, "bossMarker" | "elite">): void {
  const glow = tile.find(TILE_GLOW);
  setActive(glow, true);
  const img = glow.component("Image");
  if (img && colors) img.color = [...(node.bossMarker ? colors.boss : node.elite ? colors.elite : colors.normal)];
}

// ---- new stars --------------------------------------------------------------------------------------------------

/** the stars each battle showed when this session last showed a campaign's map (by account and campaign) */
const shown = new Map<string, Map<string, number>>();
const nodeKey = (n: MapNode) => `${n.elite ? "H" : ""}${n.ident.mapIndex}-${n.ident.nodeIndex}`;

/**
 * The battles whose stars grew since this session last showed the map (none the first time), noting the counts shown
 * now. `memory` is per session (the default: this page's).
 */
export function newStars(account: bigint | string, campaignId: number, nodes: readonly MapNode[], memory: Map<string, Map<string, number>> = shown): MapNode[] {
  const k = `${String(account)}.${campaignId}`;
  const before = memory.get(k);
  const now = new Map(nodes.map((n) => [nodeKey(n), n.stars] as const));
  memory.set(k, now);
  if (!before) return [];
  return nodes.filter((n) => n.unlocked && n.stars > (before.get(nodeKey(n)) ?? 0));
}

/** The stars of the battles that earned new ones appearing one by one (the original's star sequence), on the motion
 *  clock. */
export class StarReveal {
  private readonly seqs: Sequence[];

  constructor(
    tiles: readonly { tile: UiNode; stars: number }[],
    private readonly motion: Motion = appMotion,
    private readonly tick: () => void = tickMotion,
  ) {
    this.seqs = tiles.map(({ tile, stars }) => {
      const nodes = TILE_STARS.slice(0, stars).map((p) => {
        const node = tile.find(p);
        node.scale = { x: 1, y: 1 };
        setActive(node, false);
        return node;
      });
      return this.motion.add(starReveal(nodes, (n) => setActive(n, true)), "unscaled");
    });
  }

  get done(): boolean {
    return this.seqs.every((s) => s.killed || s.isComplete);
  }

  /** lets the motion clock run to now */
  advance(): void {
    this.tick();
  }

  /** the sequences set the stars as they run */
  apply(): void {}
}
/**
 * The map the campaign opens on: a deep link's address's map whether it is unlocked or not (the game selects the
 * address's map as it is); else the marker's map while it is unlocked, else the current one.
 */
export function openedMap(maps: readonly CampaignMap[], marker: MapNode | null, at?: Ident): number {
  if (at && maps[at.mapIndex]) return at.mapIndex;
  return marker && maps[marker.ident.mapIndex]?.unlocked ? marker.ident.mapIndex : currentMapIndex(maps);
}

