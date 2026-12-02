// What a campaign map draws in 3D over its backdrop and under its 2D tiles, on the backdrop's canvas:
// - the paths between the map's markers: line renderers through the markers' screen points, `width` world units wide
//   (the map's canvas is filmed by an orthographic camera: `pxPerWorld`), one quad per segment with u running 0..1
//   along it, drawn with the line's material (the flowing lightning);
// - each battle tile's platform: the tile's 3D node model filmed by the tile's own camera into the tile's platform
//   image (a render texture in the original: here the camera draws straight into the image's rect on screen). A
//   selected tile shows its selected mesh instead of its normal one and sways about its up axis.
// Nothing is allocated per frame: the strips' buffers are sized once (`MAX_SEGMENTS`) and filled in place.
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import { buildArena, type Arena } from "./arena";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const MAX_SEGMENTS = 64;

/** A tile's node model: its prefab built as it stands, and its selected mesh built apart (inactive in the prefab). */
export interface NodeModelData {
  base: ArenaData;
  selected: ArenaData | null;
  /** the normal mesh's name: hidden while the tile is selected */
  normalMesh: string;
  /** the sway while selected: angle = maxSway · sin(t · speed), degrees about the model's up axis */
  sway: { speed: number; maxDegrees: number };
  /** the camera that films it */
  camera: NodeCamera;
}

/** The camera that films a tile's node: its distance in front of the model, vertical field of view and clip planes. */
export interface NodeCamera {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  fov: number;
  near: number;
  far: number;
}

export interface MapFrame {
  /** the canvas's size in pixels */
  width: number;
  height: number;
  /** screen pixels per world unit of the map's canvas */
  pxPerWorld: number;
  /** each drawn path: which line renderer (index into the line part's lines) and its points (screen pixels) */
  paths: { line: number; points: readonly (readonly [number, number])[] }[];
  /** each tile's platform: the model, the rect on screen (pixels, y down), whether it is selected and on the hard path */
  tiles: { model: number; rect: { x: number; y: number; w: number; h: number }; selected: boolean; hard: boolean }[];
}

interface NodeModel {
  base: Arena;
  selected: Arena | null;
  normal: THREE.Object3D[];
  pivot: THREE.Group;
  sway: NodeModelData["sway"];
  camera: THREE.PerspectiveCamera;
}

export class CampaignMapOverlay {
  private readonly lineScene = new THREE.Scene();
  private readonly lineCamera = new THREE.OrthographicCamera(0, 1, 0, -1, -10, 10);
  /** segments filled per line this frame (kept: no allocation per frame) */
  private readonly used = new Map<number, number>();
  private readonly strips: { mesh: THREE.Mesh; positions: Float32Array; uvs: Float32Array; drawn: boolean }[] = [];
  private lines: Arena | null = null;
  /** each line renderer's width, world units */
  private lineWidths: number[] = [];
  private readonly nodeScene = new THREE.Scene();
  private models: NodeModel[] = [];
  /** the selected tile's effect (its glow and sparkles), on the normal and the hard path */
  private vfx: { normal: Arena | null; hard: Arena | null } = { normal: null, hard: null };

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** The line renderers' part (their materials) and the tiles' node models. */
  show(lines: ArenaData | null, models: readonly NodeModelData[], vfx: { normal: ArenaData | null; hard: ArenaData | null } = { normal: null, hard: null }): void {
    this.clear();
    this.vfx = { normal: vfx.normal ? buildArena(vfx.normal) : null, hard: vfx.hard ? buildArena(vfx.hard) : null };
    if (lines) {
      this.lines = buildArena(lines);
      this.lineWidths = lines.lines.map((l) => l.width);
      this.lines.lineDraws.forEach((draw, li) => {
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(MAX_SEGMENTS * 4 * 3);
        const uvs = new Float32Array(MAX_SEGMENTS * 4 * 2);
        const index = new Uint16Array(MAX_SEGMENTS * 6);
        for (let i = 0; i < MAX_SEGMENTS; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
        const color = lines.lines[li]?.color ?? [1, 1, 1, 1];
        const colors = new Float32Array(MAX_SEGMENTS * 4 * 4);
        for (let i = 0; i < colors.length; i++) colors[i] = color[i % 4]!;
        geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
        geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(uvs, 2).setUsage(THREE.DynamicDrawUsage));
        geometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(colors, 4));
        geometry.setIndex(new THREE.BufferAttribute(index, 1));
        geometry.setDrawRange(0, 0);
        const mesh = new THREE.Mesh(geometry, draw?.material);
        mesh.frustumCulled = false;
        mesh.visible = false;
        if (draw) mesh.onBeforeRender = (r, _s, camera, g) => draw.bind(r, mesh, camera, g);
        this.lineScene.add(mesh);
        this.strips.push({ mesh, positions, uvs, drawn: !!draw });
      });
    }
    for (const m of models) {
      const base = buildArena(m.base);
      const selected = m.selected ? buildArena(m.selected) : null;
      const pivot = new THREE.Group();
      pivot.add(base.object3d);
      if (selected) pivot.add(selected.object3d);
      const normal = base.object3d.children.filter((c) => c.name === m.normalMesh);
      // a square render texture, stretched over its image
      const camera = new THREE.PerspectiveCamera(m.camera.fov, 1, m.camera.near, m.camera.far);
      camera.position.fromArray(m.camera.position);
      camera.quaternion.fromArray(m.camera.quaternion).multiply(LOOK);
      camera.updateMatrixWorld(true);
      this.models.push({ base, selected, normal, pivot, sway: m.sway, camera });
    }
  }

  /** Draws the paths and the tiles over what the canvas holds (the backdrop), at scene time `t` seconds. */
  render(frame: MapFrame, t: number): void {
    const r = this.renderer;
    const autoClear = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(null);
    if (this.lines) {
      this.lines.setTime(t);
      this.lineCamera.right = frame.width;
      this.lineCamera.bottom = -frame.height;
      this.lineCamera.updateProjectionMatrix();
      for (const s of this.strips) s.mesh.visible = false;
      const used = this.used;
      used.clear();
      for (const p of frame.paths) {
        const s = this.strips[p.line];
        if (!s?.drawn) continue;
        const half = (frame.pxPerWorld * (this.lineWidths[p.line] ?? 1)) / 2;
        let n = used.get(p.line) ?? 0;
        for (let i = 0; i + 1 < p.points.length && n < MAX_SEGMENTS; i++, n++) {
          const [ax, ay] = p.points[i]!;
          const [bx, by] = p.points[i + 1]!;
          const len = Math.hypot(bx - ax, by - ay) || 1;
          const nx = (-(by - ay) / len) * half;
          const ny = ((bx - ax) / len) * half;
          // y down on screen, y up in the camera: negate
          const o = n * 12;
          const q = s.positions;
          q[o] = ax + nx;
          q[o + 1] = -(ay + ny);
          q[o + 3] = ax - nx;
          q[o + 4] = -(ay - ny);
          q[o + 6] = bx + nx;
          q[o + 7] = -(by + ny);
          q[o + 9] = bx - nx;
          q[o + 10] = -(by - ny);
          // the engine's texture coordinates: u along the segment, v across
          const u = n * 8;
          s.uvs[u] = 0;
          s.uvs[u + 1] = 0;
          s.uvs[u + 2] = 0;
          s.uvs[u + 3] = 1;
          s.uvs[u + 4] = 1;
          s.uvs[u + 5] = 0;
          s.uvs[u + 6] = 1;
          s.uvs[u + 7] = 1;
        }
        used.set(p.line, n);
      }
      for (const [line, n] of used) {
        const s = this.strips[line]!;
        s.mesh.geometry.setDrawRange(0, n * 6);
        s.mesh.geometry.attributes.in_POSITION0!.needsUpdate = true;
        s.mesh.geometry.attributes.in_TEXCOORD0!.needsUpdate = true;
        s.mesh.visible = n > 0;
      }
      r.setViewport(0, 0, frame.width, frame.height);
      r.render(this.lineScene, this.lineCamera);
    }
    r.setScissorTest(true);
    for (const tile of frame.tiles) {
      const m = this.models[tile.model];
      if (!m) continue;
      const { x, y, w, h } = tile.rect;
      const gy = frame.height - y - h;
      r.setViewport(x, gy, w, h);
      r.setScissor(x, gy, w, h);
      r.clearDepth();
      for (const o of m.normal) o.visible = !tile.selected || !m.selected;
      if (m.selected) m.selected.object3d.visible = tile.selected;
      // a selected node sways about its up axis (mirrored space: the turn's sign flips)
      m.pivot.rotation.set(0, tile.selected ? -THREE.MathUtils.degToRad(m.sway.maxDegrees * Math.sin(t * m.sway.speed)) : 0, 0);
      m.pivot.updateMatrixWorld(true);
      m.base.setTime(t);
      m.selected?.setTime(t);
      this.nodeScene.add(m.pivot);
      const fx = tile.selected ? (tile.hard ? this.vfx.hard : this.vfx.normal) : null;
      if (fx) {
        fx.setTime(t);
        this.nodeScene.add(fx.object3d);
      }
      r.render(this.nodeScene, m.camera);
      this.nodeScene.remove(m.pivot);
      if (fx) this.nodeScene.remove(fx.object3d);
    }
    r.setScissorTest(false);
    r.setViewport(0, 0, frame.width, frame.height);
    r.autoClear = autoClear;
  }

  private clear(): void {
    for (const s of this.strips) {
      s.mesh.geometry.dispose();
      s.mesh.removeFromParent();
    }
    this.strips.length = 0;
    this.lines?.dispose();
    this.lines = null;
    for (const m of this.models) {
      m.base.dispose();
      m.selected?.dispose();
      m.pivot.removeFromParent();
    }
    this.models = [];
    this.vfx.normal?.dispose();
    this.vfx.hard?.dispose();
    this.vfx = { normal: null, hard: null };
  }

  dispose(): void {
    this.clear();
  }
}
