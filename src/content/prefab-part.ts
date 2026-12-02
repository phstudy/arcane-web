// A 3D part of a prefab as scene data (worker side): the meshes of one object of a prefab and everything under it, in
// the space of the object's parent (its own placement kept), drawn like a scene (three/arena.ts). The views' stages are
// such parts: what stands under a unit screen's model marker (the pedestal, the big card behind the unit) and the tier
// effect prefab instantiated there (its light shafts).
import { extractObjectArena, type ArenaData } from "./arena";
import type { TierTween } from "../three/tier-colours";

/**
 * A prefab part; a tier effect prefab also brings the colour tween it gives the stage (three/tier-colours.ts): the card
 * behind the unit (its glow), the platform, and the view's 2D background (its arcane circle and background image).
 */
export type PrefabPart = ArenaData & {
  tierTween: TierTween | null;
  /**
   * the spell effect the part carries for a spell's stage (its tier effect handler's spell effects): the meshes and
   * particle systems (indices) under it; a unit's stage switches it off and shows the unit's tier effect instead
   */
  spellVfx: { meshes: number[]; particles: number[] };
};

type Rgba = [number, number, number, number];

/** a packed colour (r in the low byte) as 0..1 */
const color32 = (v: unknown): Rgba | null => {
  const n = (v as { rgba?: number } | undefined)?.rgba;
  return typeof n === "number" ? [(n & 255) / 255, ((n >>> 8) & 255) / 255, ((n >>> 16) & 255) / 255, ((n >>> 24) & 255) / 255] : null;
};
import { readPostVolume } from "./post-volume";
import type { PPtr, Resolved, World } from "./world";
import { findPrefab } from "./prefab-id";

const MONO_BEHAVIOUR = 114;

/**
 * The part at `path` ("A/B/C": child names from the prefab's root object, "" for the root itself) of prefab `prefab` of
 * a loaded bundle. Throws when the prefab or a step of the path is missing.
 */
export function extractPrefabPart(world: World, bundle: string, prefab: string, path: string): PrefabPart {
  const go = findPrefab(world, bundle, prefab);
  if (!go) throw new Error(`${bundle}: no prefab "${prefab}"`);
  let tr = world.resolve(go.sf, (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[])[0]!.component);
  const rootTr = tr;
  for (const step of path ? path.split("/") : []) {
    const t = tr;
    if (!t) break;
    const children = world.read(t.sf, t.pathId).m_Children as PPtr[];
    tr = null;
    for (const c of children) {
      const ct = world.resolve(t.sf, c);
      const cgo = ct && world.resolve(ct.sf, world.read(ct.sf, ct.pathId).m_GameObject as PPtr);
      if (cgo && world.read(cgo.sf, cgo.pathId).m_Name === step) {
        tr = ct;
        break;
      }
    }
  }
  if (!tr) throw new Error(`${bundle}/${prefab}: no "${path}"`);
  const data = extractObjectArena(world, tr.sf, tr.pathId, `${prefab}/${path}`, { particles: true, nodes: true });
  // the tier effect's colour tween
  let tierTween: TierTween | null = null;
  const t = tr;
  const owner = world.resolve(t.sf, world.read(t.sf, t.pathId).m_GameObject as PPtr);
  for (const { component } of owner ? (world.read(owner.sf, owner.pathId).m_Component as { component: PPtr }[]) : []) {
    const c = world.resolve(owner!.sf, component);
    if (!c || c.sf.objects.get(c.pathId)?.classId !== MONO_BEHAVIOUR) continue;
    const mb = world.read(c.sf, c.pathId);
    if (world.scriptName(c.sf, mb) !== "VFXTweener") continue;
    const [card, arcane, platform, background] = [color32(mb.CardColor), color32(mb.ArcaneColor), color32(mb.PlatformTint), color32(mb.BGColor)];
    if (!card || !arcane || !platform || !background) continue;
    // the colours its colour data gives the effect's own meshes (by their objects)
    const colours = mb._vfxColorData_01 ? world.resolve(c.sf, mb._vfxColorData_01 as PPtr) : null;
    const entries = colours ? ((world.read(colours.sf, colours.pathId).childMaterialColors as { meshRenderer?: PPtr; materialColor?: unknown }[] | undefined) ?? []) : [];
    const materials = entries.flatMap((e) => {
      const go = e.meshRenderer && colours ? world.resolve(colours.sf, e.meshRenderer) : null;
      const color = color32(e.materialColor);
      const tr = go && world.resolve(go.sf, (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[])[0]!.component);
      const mesh = tr ? data.meshes.findIndex((m) => m.node === `${tr.sf.name}:${tr.pathId}`) : -1;
      return mesh >= 0 && color ? [{ mesh, color }] : [];
    });
    tierTween = { level: Number(mb.Duration ?? 0), fadeSpeed: Number(mb.speed ?? 1), card, arcane, platform, background, materials };
  }
  // the prefab's own global volume (a view's post-processing) applies to its stage, wherever it sits in the prefab
  const post = data.post ?? (rootTr ? readPostVolume(world, volumesUnder(world, rootTr)) : null);
  const spell = spellVfxNodes(world, t);
  const spellVfx = {
    meshes: data.meshes.flatMap((m, i) => (m.node !== undefined && spell.has(m.node) ? [i] : [])),
    particles: data.particles.flatMap((p, i) => (p.node !== undefined && spell.has(p.node) ? [i] : [])),
  };
  return { ...data, post, tierTween, spellVfx };
}

/** the Transform keys ("file:pathId") of the spell effects a tier effect handler under `tr` lists, and of everything under them */
function spellVfxNodes(world: World, tr: Resolved): Set<string> {
  const out = new Set<string>();
  const under = (t: Resolved) => {
    out.add(`${t.sf.name}:${t.pathId}`);
    for (const child of world.read(t.sf, t.pathId).m_Children as PPtr[]) {
      const ct = world.resolve(t.sf, child);
      if (ct) under(ct);
    }
  };
  const walk = (t: Resolved) => {
    const tobj = world.read(t.sf, t.pathId);
    const go = world.resolve(t.sf, tobj.m_GameObject as PPtr);
    for (const { component } of go ? (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[]) : []) {
      const c = world.resolve(go!.sf, component);
      if (!c || c.sf.objects.get(c.pathId)?.classId !== MONO_BEHAVIOUR) continue;
      const mb = world.read(c.sf, c.pathId);
      if (world.scriptName(c.sf, mb) !== "UnitVfxHandler") continue;
      for (const ref of (mb._spellVfx as PPtr[] | undefined) ?? []) {
        const vfx = world.resolve(c.sf, ref);
        const first = vfx && (world.read(vfx.sf, vfx.pathId).m_Component as { component: PPtr }[])[0]?.component;
        const vt = vfx && first ? world.resolve(vfx.sf, first) : null;
        if (vt) under(vt);
      }
    }
    for (const child of tobj.m_Children as PPtr[]) {
      const ct = world.resolve(t.sf, child);
      if (ct) walk(ct);
    }
  };
  walk(tr);
  return out;
}

/** The enabled Volume components of the active objects at and below the Transform `tr`. */
function volumesUnder(world: World, tr: Resolved): { sf: Resolved["sf"]; obj: Record<string, unknown> }[] {
  const out: { sf: Resolved["sf"]; obj: Record<string, unknown> }[] = [];
  const walk = (t: Resolved) => {
    const tobj = world.read(t.sf, t.pathId);
    const go = world.resolve(t.sf, tobj.m_GameObject as PPtr);
    if (!go) return;
    const g = world.read(go.sf, go.pathId);
    if (g.m_IsActive === false || g.m_IsActive === 0) return;
    for (const { component } of g.m_Component as { component: PPtr }[]) {
      const c = world.resolve(go.sf, component);
      if (!c || c.sf.objects.get(c.pathId)?.classId !== MONO_BEHAVIOUR) continue;
      const mb = world.read(c.sf, c.pathId);
      if (mb.m_Enabled && world.scriptName(c.sf, mb) === "Volume") out.push({ sf: c.sf, obj: mb });
    }
    for (const child of tobj.m_Children as PPtr[]) {
      const ct = world.resolve(t.sf, child);
      if (ct) walk(ct);
    }
  };
  walk(tr);
  return out;
}
