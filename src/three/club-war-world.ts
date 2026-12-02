// A club war map in 3D behind the club war view: the map scene filmed by its camera, panned over the bases (within
// their box widened by the scene's extent adjustment) by drags, with a line per connection between bases (the
// connection's colour: both ends held by one team, else neutral). The view's base overlays stand on the bases'
// projected positions (`project`).
import * as THREE from "three";
import type { ClubWarSceneData } from "../content/club-war-scene";
import type { Vec3 } from "../unity/skeleton";
import { buildArena, type Arena } from "./arena";
import { projectPoint } from "./tower-world";
import { SCENE_CANVAS } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/**
 * The box the camera's ground point pans within: the bases' box (x, z) widened by the extent adjustment (x mirrored),
 * shrunk to its middle half (the view's scroll moves the camera half an extent each way from the box's centre).
 */
export function panRange(data: Pick<ClubWarSceneData, "nodes" | "extent" | "camera">): { min: [number, number]; max: [number, number] } {
  const { min, max } = panBounds(data);
  const q = [(max[0] - min[0]) / 4, (max[1] - min[1]) / 4];
  return { min: [min[0] + q[0]!, min[1] + q[1]!], max: [max[0] - q[0]!, max[1] - q[1]!] };
}

/** The bases' box (x, z) widened by the extent adjustment (x mirrored). */
export function panBounds(data: Pick<ClubWarSceneData, "nodes" | "extent" | "camera">): { min: [number, number]; max: [number, number] } {
  const ps = Object.values(data.nodes);
  if (!ps.length) return { min: [0, 0], max: [0, 0] };
  const xs = ps.map((p) => p[0]);
  const zs = ps.map((p) => p[2]);
  // Unity's min/max x turn into three.js max/min x
  return {
    min: [Math.min(...xs) - data.extent.max[0], Math.min(...zs) + data.extent.min[2]],
    max: [Math.max(...xs) - data.extent.min[0], Math.max(...zs) + data.extent.max[2]],
  };
}

/** a connection between two bases and the team holding both ends (0: none) */
export interface WarEdge {
  a: string;
  b: string;
  team: number;
}

const TEAM_COLOURS: Record<number, number> = { 0: 0x8c86b0, 1: 0xff5a7a, 2: 0x5aa8ff, 3: 0x7ae070 };

export class ClubWarWorld {
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.3, 1000);
  private renderer: THREE.WebGLRenderer | null = null;
  /** draws the scene as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: ClubWarSceneData | null = null;
  private lines: THREE.LineSegments | null = null;
  /** the ground point (x, z) the camera looks at; the camera keeps the scene's height, rotation and offset to it */
  private at: [number, number] = [0, 0];
  private offset: [number, number] = [0, 0];
  private size = { w: 1, h: 1 };

  constructor(private readonly canvas: HTMLCanvasElement) {}

  show(data: ClubWarSceneData): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1);
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      this.scene.background = new THREE.Color(0x120a24);
      this.camera.fov = data.camera.fov;
      this.camera.near = data.camera.near;
      this.camera.far = data.camera.far;
      this.camera.quaternion.fromArray(data.camera.quaternion).multiply(LOOK);
      // the ground point under the scene camera's view, and the camera's offset from it; the view starts on the bases' centre
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const t = fwd.y < -1e-3 ? -data.camera.position[1] / fwd.y : 0;
      this.offset = [-fwd.x * t, -fwd.z * t];
      const { min, max } = panBounds(data);
      this.at = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
      this.setTeams({});
      this.camera.updateProjectionMatrix();
      this.place();
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /** Draws the connections between bases (again). */
  setEdges(edges: readonly WarEdge[]): void {
    const d = this.data;
    if (!d) return;
    if (this.lines) {
      this.lines.geometry.dispose();
      (this.lines.material as THREE.Material).dispose();
      this.lines.removeFromParent();
    }
    const pos: number[] = [];
    const col: number[] = [];
    for (const e of edges) {
      const a = d.nodes[e.a];
      const b = d.nodes[e.b];
      if (!a || !b) continue;
      const c = new THREE.Color(TEAM_COLOURS[e.team] ?? TEAM_COLOURS[0]!);
      pos.push(a[0], a[1] + 0.2, a[2], b[0], b[1] + 0.2, b[2]);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
    this.scene.add(this.lines);
  }

  /** Pans the camera by a drag of (dx, dy) canvas pixels: the map follows the pointer. */
  pan(dx: number, dy: number): void {
    const d = this.data;
    if (!d) return;
    // world units per pixel at the map's distance
    const dist = Math.max(1, d.camera.position[1]);
    const k = (2 * dist * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.size.h);
    this.at = [this.at[0] - dx * k, this.at[1] - dy * k];
    this.place();
  }

  /** Centres the view on a base (as far as the pan range lets it): the club's target, else its home base, as the war opens. */
  focus(node: string): void {
    const p = this.data?.nodes[node];
    if (!p) return;
    this.at = [p[0], p[2]];
    this.place();
  }

  /** Tints each base's renderers with the colour of the team holding it (by node id; none or 0: white). */
  setTeams(owners: Readonly<Record<string, number>>): void {
    const d = this.data;
    const root = this.arena?.object3d;
    if (!d || !root) return;
    const at = new THREE.Vector3();
    for (const tint of d.tints) {
      const team = owners[tint.node] ?? 0;
      const c = tint.colors[team - 1] ?? [1, 1, 1, 1];
      for (const r of tint.renderers) {
        for (const part of root.children) {
          if (part.name !== r.name || !(part instanceof THREE.Mesh)) continue;
          at.setFromMatrixPosition(part.matrix);
          if (Math.abs(at.x - r.position[0]) + Math.abs(at.y - r.position[1]) + Math.abs(at.z - r.position[2]) > 1e-3) continue;
          const u = (part.material as THREE.ShaderMaterial).uniforms?.[tint.property];
          if (u?.value instanceof THREE.Vector4) u.value.set(c[0], c[1], c[2], c[3]);
          else if (u) u.value = new THREE.Vector4(c[0], c[1], c[2], c[3]);
        }
      }
    }
  }

  private place(): void {
    const d = this.data;
    if (!d) return;
    const { min, max } = panRange(d);
    this.at = [Math.min(max[0], Math.max(min[0], this.at[0])), Math.min(max[1], Math.max(min[1], this.at[1]))];
    this.camera.position.set(this.at[0] + this.offset[0], d.camera.position[1], this.at[1] + this.offset[1]);
    this.camera.updateMatrixWorld(true);
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** where a base shows on the canvas (pixels), or null behind the camera / unknown */
  project(nodeId: string): { x: number; y: number } | null {
    const p: Vec3 | undefined = this.data?.nodes[nodeId];
    return p ? projectPoint(this.camera, p, this.size.w, this.size.h) : null;
  }

  render(): void {
    if (this.renderer && this.data) this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null);
  }

  dispose(): void {
    if (this.lines) {
      this.lines.geometry.dispose();
      (this.lines.material as THREE.Material).dispose();
    }
    this.arena?.dispose();
    this.arena = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
