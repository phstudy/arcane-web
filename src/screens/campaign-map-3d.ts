// The 3D parts of a campaign map's world view (three/campaign-map-overlay.ts draws them):
// - the paths: the world's four line renderers (normal / hard, unlocked / locked). Each map's path starts at its
//   start marker and follows each marker's next node (normal or hard) to the map's reward marker. Walking it, a marker
//   adds its point to the unlocked line while it is unlocked, else to the locked line; where the next marker's state
//   differs, or the next is the reward marker, that next point closes the current line (the unlocked line reaches the
//   first locked marker); the walk stops at the reward marker.
// - each battle tile's platform: the tile's node model (the boss tile's own, the Elite path's elite node) filmed by
//   the tile's camera; the selected tile (the one whose details are open) shows its selected mesh.
// - each reward tile's chest: the tile's 3D reward (a rock and the default chest, closed until it is claimed) filmed by
//   its reward camera into the state's chest image.
import type { Assets } from "../content/assets";
import type { ArenaData } from "../content/arena";
import type { LaidOut } from "../ui/layout";
import { refNode, type UiNode, type UiTree } from "../ui/tree";
import type { MapFrame, NodeCamera, NodeModelData } from "../three/campaign-map-overlay";
import { CHEST, CHEST_FIELD, chestMarker, type Chest } from "./campaign-chests";
import { markerName, tileOf, TILE_FIELDS, TILE_PLATFORM, WORLD } from "./campaign-bindings";
import type { CampaignMap, Ident } from "./campaign-data";

const LINES = { normalUnlocked: "Normal Unlocked Path Line", normalLocked: "Normal Locked Path Line", hardUnlocked: "Hard Unlocked Path Line", hardLocked: "Hard Locked Path Line" } as const;

export interface MapModels {
  /** the line renderers' part (their materials and widths) */
  lines: ArenaData | null;
  /** index into `lines.lines` by line name */
  lineIndex: Map<string, number>;
  models: NodeModelData[];
  /** which model each tile kind draws (-1: none) */
  modelOf: { battle: number; elite: number; boss: number; chest: number };
  /** the selected tile's effect on the normal and the hard path (the tile's own, switched on while selected) */
  vfx: { normal: ArenaData | null; hard: ArenaData | null };
  /** world units the map's canvas camera shows across the screen's height */
  worldHeight: number;
}

/** "bundle:pathId" of a prefab reference: its bundle */
const bundleOf = (key: string) => key.slice(0, key.lastIndexOf(":"));

/** The prefab a component of `node` references by `field`: its bundle and node, or null. */
function referenced(view: UiTree, node: UiNode, field: string): { bundle: string; node: UiNode } | null {
  const key = node.components.find((c) => c.prefabRefs?.[field])?.prefabRefs?.[field];
  const target = key ? view.prefabs[key] : undefined;
  return key && target ? { bundle: bundleOf(key), node: target } : null;
}

/** Loads the map's 3D parts; `bundle` / `prefab` name the world view's own prefab. */
export async function loadMapModels(assets: Pick<Assets, "prefabPart">, world: UiTree, bundle: string, prefab: string): Promise<MapModels> {
  const w = world.root;
  const battle = referenced(world, w, TILE_FIELDS.battle);
  const boss = referenced(world, w, TILE_FIELDS.boss);
  if (!battle) throw new Error(`${world.bundle}: no battle tile`);
  const models: NodeModelData[] = [];
  const keys = new Map<string, number>();
  const model = async (tile: { bundle: string; node: UiNode }, field: "_regularNode" | "_eliteNode", camera: NodeCamera): Promise<number> => {
    const node = referenced(world, tile.node, field);
    if (!node) return -1;
    const key = `${node.bundle}/${node.node.name}`;
    const known = keys.get(key);
    if (known !== undefined) return known;
    const script = node.node.components.find((c) => c.type === "Campaign3DNode");
    const selectedNode = refNode(node.node, node.node, "_selectedMesh");
    const normalNode = refNode(node.node, node.node, "_normalMesh");
    const [base, selected] = await Promise.all([
      assets.prefabPart(node.bundle, node.node.name, ""),
      selectedNode ? assets.prefabPart(node.bundle, node.node.name, selectedNode.name) : Promise.resolve(null),
    ]);
    const index = models.length;
    models.push({ base, selected, normalMesh: normalNode?.name ?? "", sway: { speed: script?.numberRefs?._rotSpeed ?? 0, maxDegrees: script?.numberRefs?._maxSwayAngle ?? 0 }, camera });
    keys.set(key, index);
    return index;
  };
  const optional = (p: Promise<ArenaData>) => p.catch(() => null);
  const [lines, stage, canvasCamera, vfxNormal, vfxHard] = await Promise.all([
    assets.prefabPart(bundle, prefab, WORLD.content),
    assets.prefabPart(battle.bundle, battle.node.name, "3Dnode"),
    assets.prefabPart(bundle, prefab, "Main Camera"),
    optional(assets.prefabPart(battle.bundle, battle.node.name, "3Dnode/vfx/vfx_LevelNode_circle_normal")),
    optional(assets.prefabPart(battle.bundle, battle.node.name, "3Dnode/vfx/vfx_LevelNode_circle_hard")),
  ]);
  const cam = stage.cameras[0];
  if (!cam) throw new Error(`${battle.bundle}: the battle tile has no node camera`);
  const camera = { position: cam.position, quaternion: cam.quaternion, fov: cam.fov, near: cam.near, far: cam.far };
  const regular = await model(battle, "_regularNode", camera);
  const elite = await model(battle, "_eliteNode", camera);
  const bossModel = boss ? await model(boss, "_regularNode", camera) : regular;
  const chest = await chestModel(assets, world, models).catch((e: unknown) => {
    console.warn("campaign reward chest:", e);
    return -1;
  });
  const lineIndex = new Map(lines.lines.map((l, i) => [l.name, i] as const));
  return {
    lines,
    lineIndex,
    models,
    modelOf: { battle: regular, elite, boss: bossModel, chest },
    vfx: { normal: vfxNormal, hard: vfxHard },
    worldHeight: 2 * (canvasCamera.cameras[0]?.orthographicSize ?? 10),
  };
}

/**
 * The reward tile's 3D reward: built as it stands (the rock and the open chest) with its closed chest apart (shown, in
 * the open one's place, until the chest is claimed), filmed by its reward camera. Its index in `models`.
 */
async function chestModel(assets: Pick<Assets, "prefabPart">, world: UiTree, models: NodeModelData[]): Promise<number> {
  const tile = referenced(world, world.root, CHEST_FIELD);
  if (!tile) return -1;
  const script = tile.node.components.find((c) => c.type === "CampaignRewardTile");
  const reward = refNode(tile.node, tile.node, "_campaign3DReward");
  const open = refNode(tile.node, tile.node, "_defaultChestOpen");
  const closed = refNode(tile.node, tile.node, "_defaultChestClose");
  if (!script || !reward || !open) return -1;
  const path = pathTo(tile.node, reward);
  const closedPath = closed ? pathTo(tile.node, closed) : null;
  const [base, shut] = await Promise.all([assets.prefabPart(tile.bundle, tile.node.name, path), closedPath ? assets.prefabPart(tile.bundle, tile.node.name, closedPath) : Promise.resolve(null)]);
  const cam = base.cameras[0];
  if (!cam) return -1;
  models.push({ base, selected: shut, normalMesh: open.name, sway: { speed: 0, maxDegrees: 0 }, camera: { position: cam.position, quaternion: cam.quaternion, fov: cam.fov, near: cam.near, far: cam.far } });
  return models.length - 1;
}

/** "A/B/C": the names from below `root` down to `node` */
function pathTo(root: UiNode, node: UiNode): string {
  const walk = (n: UiNode, at: string[]): string[] | null => {
    if (n === node) return at;
    for (const c of n.children) {
      const found = walk(c, [...at, c.name]);
      if (found) return found;
    }
    return null;
  };
  return (walk(root, []) ?? []).join("/");
}

/** The map's 3D frame for the last layout of its world view (`laid`: tree 0's), `selected` the battle whose details are open. */
export function mapFrame(
  m: MapModels,
  world: UiTree,
  maps: readonly CampaignMap[],
  elite: readonly CampaignMap[],
  chests: readonly Chest[],
  laid: readonly LaidOut[],
  size: { width: number; height: number },
  selected: Ident | null,
): MapFrame {
  const at = new Map<UiNode, LaidOut>();
  for (const l of laid) at.set(l.node, l);
  const tiles: MapFrame["tiles"] = [];
  const unlocked = new Map<UiNode, boolean>();
  const content = world.root.find(WORLD.content);
  for (const map of [...maps, ...elite]) {
    for (const n of map.nodes) {
      const marker = content.find(markerName(n.ident, n.elite));
      unlocked.set(marker, n.unlocked);
      const platform = at.get(tileOf(world, n.ident, n.elite).find(TILE_PLATFORM));
      if (!platform || platform.rect.w <= 0 || platform.rect.h <= 0) continue;
      const model = n.finalBoss ? m.modelOf.boss : n.elite ? m.modelOf.elite : m.modelOf.battle;
      const same = !!selected && selected.mapIndex === n.ident.mapIndex && selected.nodeIndex === n.ident.nodeIndex && selected.campaignId === n.ident.campaignId;
      tiles.push({ model, rect: platform.rect, selected: same, hard: !!n.elite });
    }
  }
  // a chest stays closed until claimed: the model's "selected" state is its closed chest
  if (m.modelOf.chest >= 0)
    for (const c of chests) {
      const tile = content.find(chestMarker(c)).children[0];
      const root = c.state === "claimed" ? CHEST.claimed : c.state === "claimable" ? CHEST.claimable : CHEST.unclaimed;
      const image = tile && at.get(tile.find(`${root}/${CHEST.chest}`));
      if (image && image.rect.w > 0 && image.rect.h > 0) tiles.push({ model: m.modelOf.chest, rect: image.rect, selected: c.state !== "claimed", hard: false });
    }
  const paths: MapFrame["paths"] = [];
  const point = (n: UiNode): [number, number] | null => {
    const l = at.get(n);
    return l ? [l.rect.x + l.rect.w / 2, l.rect.y + l.rect.h / 2] : null;
  };
  const walk = (hard: boolean, maps: readonly CampaignMap[]) => {
    const kind = hard ? "HardPath" : "NormalPath";
    const next = hard ? "NextHardNode" : "NextNormalNode";
    const lineUnlocked = m.lineIndex.get(hard ? LINES.hardUnlocked : LINES.normalUnlocked);
    const lineLocked = m.lineIndex.get(hard ? LINES.hardLocked : LINES.normalLocked);
    for (const map of maps) {
      const start = refNode(world.root, world.root, `_mapFields.${map.index}.${kind}.StartsAt`);
      const end = refNode(world.root, world.root, `_mapFields.${map.index}.${kind}.RewardMarker`);
      if (!start || !map.unlocked || !at.has(start)) continue;
      // the reward marker counts as unlocked once every battle of its map is won
      if (end) unlocked.set(end, map.nodes.every((n) => n.stars > 0));
      const open: [number, number][] = [];
      const closed: [number, number][] = [];
      const isOpen = (n: UiNode) => unlocked.get(n) ?? false;
      let from: UiNode | undefined = start;
      for (let guard = 0; from && guard < 256; guard++) {
        const line = isOpen(from) ? open : closed;
        const p = point(from);
        if (p) line.push(p);
        const to: UiNode | undefined = refNode(world.root, from, next);
        if (!to) break;
        const endpoint = to === end;
        if (isOpen(to) !== isOpen(from) || endpoint) {
          const q = point(to);
          if (q) line.push(q);
        }
        if (endpoint) break;
        from = to;
      }
      if (lineUnlocked !== undefined && open.length > 1) paths.push({ line: lineUnlocked, points: open });
      if (lineLocked !== undefined && closed.length > 1) paths.push({ line: lineLocked, points: closed });
    }
  };
  walk(false, maps);
  if (elite.length) walk(true, elite);
  return { width: size.width, height: size.height, pxPerWorld: size.height / m.worldHeight, paths, tiles };
}
