// A club expedition floor's board in 3D behind the board view: the board scene, a tile per room on its cell (the open
// and completed rooms' model, the locked rooms' faded model), filmed by the board camera from its fixed offset above
// the point it looks at; dragging pans that point over the board, kept within the rooms' bounds. Rooms are found under
// a tap by their projected cells (`roomAt`). A leader's marked targets carry the tile's marked effect (`setMarked`).
// A tile's model with an Animator is an animated unit once loaded (`setUnits`): an open room's at its idle, a completed
// room's at its broken end. A room that opened (or was completed) since the board last showed it keeps its faded model
// until it is revealed (`reveal`: its model opening, with the tile's opening effect, and completing too when it was
// completed); `complete` completes the model of a room completed on the board. The effects play once on the scene's
// clock and then go; the models' animators step on that clock too. Around the open and completed rooms, each cell that
// is not such a room shows an ornamental empty-room tile; the layout's decorations (`setProps`) stand on their cells.
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import type { ExpeditionBoardData, RoomTileModels, TileAnimation } from "../content/expedition-board";
import type { UnitData } from "../content/unit";
import { ModelAnimator } from "./model-animator";
import { buildUnit, unitNodeByKey, type Unit } from "./unit";
import type { ParticleEmitter } from "./particles";
import type { Vec3 } from "../unity/skeleton";
import { buildArena, type Arena } from "./arena";
import { projectPoint } from "./tower-world";
import type { PostShaders } from "../content/post-shaders";
import { SCENE_CANVAS, UnityPost } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";
import { perlinNoise, roundHalfEven } from "../motion/perlin";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** a room on the board: its cell, its kind of tile, whether it shows its model (open, completed) or its faded model */
export interface BoardRoom {
  x: number;
  y: number;
  kind: keyof ExpeditionBoardData["tiles"];
  open: boolean;
  /** completed: its model shows broken */
  completed?: boolean;
  /** opened or completed since the board last showed it: the faded model until `reveal` */
  pending?: boolean;
}

/** a room's tile in the scene: its model (with its animator, an animated unit) or faded model */
interface Tile {
  object3d: THREE.Object3D;
  anim: ModelAnimator | null;
  /** the animated model (none: a still part) */
  unit: Unit | null;
  /** the particle systems it shows, on the scene's clock (null: none) */
  particles: TileParticles | null;
  /** its stencil quad shows */
  stencil?: boolean;
  /** a locked room's faded model shown with its animated model (its particles step with the tile's) */
  faded?: Tile | null;
  dispose(): void;
}

/**
 * A tile's particle systems on the scene's clock: a still part's run from the tile's showing; an animated model's each
 * ride on their node (moving with it, shown while it and its parents are on) and start over each time it comes on.
 */
export class TileParticles {
  private readonly started: { emitter: ParticleEmitter; object: THREE.Object3D; start: number | null }[] = [];

  constructor(
    private readonly arena: Arena,
    private readonly within: THREE.Object3D,
    now: number,
    systems: THREE.Object3D[] = emittersOf(arena.object3d),
  ) {
    for (const o of systems) this.started.push({ emitter: o.userData.emitter as ParticleEmitter, object: o, start: now });
  }

  /** An animated model's systems on their nodes (by the systems' node keys); a system without its node is left out. */
  static onNodes(arena: Arena, data: ArenaData, unit: Unit, now: number): TileParticles {
    unit.object3d.updateMatrixWorld(true);
    const root = unit.object3d.matrixWorld.clone().invert();
    const moves: [THREE.Object3D, THREE.Object3D, THREE.Matrix4][] = [];
    arena.object3d.traverse((o) => {
      const system = o.userData.particles as number | undefined;
      const key = system === undefined ? undefined : data.particles[system]?.node;
      const node = key === undefined ? undefined : unitNodeByKey(unit, key);
      // the system's placement is the built model's: on its node it is the node's move from where it rests
      if (node) moves.push([o, node, root.clone().multiply(node.matrixWorld).invert()]);
      else if (o.userData.emitter || o.userData.particles !== undefined) o.visible = false;
    });
    const systems = emittersOf(arena.object3d);
    for (const [o, node, restInverse] of moves) {
      node.add(o);
      o.matrixAutoUpdate = false;
      o.matrix.copy(restInverse);
    }
    const t = new TileParticles(arena, unit.object3d, now, systems.filter((o) => o.visible));
    // a system shows from the moment its node is on
    for (const s of t.started) s.start = null;
    return t;
  }

  /** steps the systems to `time` (seconds on the scene's clock) */
  update(time: number): void {
    this.within.updateMatrixWorld(true);
    for (const s of this.started) {
      if (!shownWithin(s.object, this.within)) {
        s.start = null;
        continue;
      }
      s.start ??= time;
      s.emitter.update(time - s.start);
    }
  }

  /** how many of its systems show now */
  shown(): number {
    return this.started.filter((s) => shownWithin(s.object, this.within)).length;
  }

  dispose(): void {
    this.arena.dispose();
  }
}

/** an open room's tile switches on the nodes its model shows open (e.g. a beacon chamber's glowing orb) */
function showOpenNodes(tile: Tile, a: TileAnimation): void {
  if (!tile.unit) return;
  for (const key of a.openNodes) {
    const node = unitNodeByKey(tile.unit, key);
    if (node) node.visible = true;
  }
}

/** the particle systems' emitter objects below an object */
function emittersOf(root: THREE.Object3D): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (o.userData.emitter) out.push(o);
  });
  return out;
}

/** an object and its parents up to `root` are all on */
function shownWithin(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p && p !== root.parent; p = p.parent) if (!p.visible) return false;
  return true;
}

/** how long an effect plays: its longest system's delay, duration and longest particle life (seconds) */
export function effectSeconds(a: Pick<ArenaData, "particles">): number {
  return a.particles.reduce((m, p) => Math.max(m, p.delay + p.duration + p.lifetime[1]), 0);
}

/**
 * How far a battle room's tile is turned about its up axis (Unity degrees): the engine's Perlin noise at 0.3 × its
 * cell, scaled to 0..600 and snapped to a quarter turn. Other tiles are not turned.
 */
export function battleTileTurn(x: number, y: number): number {
  const f = Math.fround;
  return roundHalfEven(f(f(perlinNoise(f(x * f(0.3)), f(y * f(0.3))) * 600) / 90)) * 90;
}

/** a room's tile turn about the up axis in three.js space (radians; mirrored on x, so turned the other way) */
function tileTurn(r: Pick<BoardRoom, "x" | "y" | "kind">): number {
  return r.kind === "battle" ? -THREE.MathUtils.degToRad(battleTileTurn(r.x, r.y)) : 0;
}

/** A room cell's centre (three.js space: Unity x mirrored). */
export function cellCentre(data: Pick<ExpeditionBoardData, "tileSize" | "offset">, x: number, y: number): Vec3 {
  return [-(data.tileSize * x + data.offset[0]), data.offset[1], data.tileSize * y + data.offset[2]];
}

/** the four cells next to a cell, in the order the board looks at them */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/**
 * The cells that get an ornamental tile: each cell next to an open or completed room that is not itself an open or
 * completed room (a locked room's cell too), each once, in the order the rooms list them.
 */
export function ornamentCells(rooms: readonly Pick<BoardRoom, "x" | "y" | "open">[]): { x: number; y: number }[] {
  const shown = new Set(rooms.filter((r) => r.open).map((r) => `${r.x},${r.y}`));
  const placed = new Set<string>();
  const out: { x: number; y: number }[] = [];
  for (const r of rooms) {
    if (!r.open) continue;
    for (const [dx, dy] of NEIGHBOURS) {
      const x = r.x + dx;
      const y = r.y + dy;
      const key = `${x},${y}`;
      if (shown.has(key) || placed.has(key)) continue;
      placed.add(key);
      out.push({ x, y });
    }
  }
  return out;
}

/** the empty-room tile an empty room or an ornamental tile on a cell shows (the original picks one at random) */
export const emptyTileOf = (count: number, x: number, y: number): number => Math.abs(x * 7 + y * 13) % Math.max(1, count);

/** a decoration the floor's layout places (its prefab loaded as scene data) */
export interface BoardProp {
  x: number;
  y: number;
  sizeX: number;
  sizeY: number;
  data: ArenaData;
}

/**
 * Where a layout decoration stands (three.js space): its cell, moved by half of what its size exceeds a room's on each
 * axis, on the tiles' plane.
 */
export function propPosition(data: Pick<ExpeditionBoardData, "tileSize" | "offset">, p: Pick<BoardProp, "x" | "y" | "sizeX" | "sizeY">): Vec3 {
  const s = data.tileSize;
  const over = (n: number) => (n > s ? (n - s) * 0.5 : 0);
  return [-(s * p.x + data.offset[0] + over(p.sizeX)), data.offset[1], s * p.y + data.offset[2] + over(p.sizeY)];
}

/** Where the camera stands looking at `focus` (three.js space). */
export function cameraPosition(data: Pick<ExpeditionBoardData, "camera">, focus: Vec3): Vec3 {
  const o = data.camera.offset;
  return [focus[0] - o[0], focus[1] + o[1], focus[2] + o[2]];
}

/**
 * The layout's box (three.js space): a unit box at the origin grown over every room's cell centre, as the board builds
 * it. The camera first looks at its centre and pans within it.
 */
export function boardBounds(data: Pick<ExpeditionBoardData, "tileSize" | "offset">, rooms: readonly Pick<BoardRoom, "x" | "y">[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [-0.5, -0.5, -0.5];
  const max: Vec3 = [0.5, 0.5, 0.5];
  for (const r of rooms) {
    const c = cellCentre(data, r.x, r.y);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i]!, c[i]!);
      max[i] = Math.max(max[i]!, c[i]!);
    }
  }
  return { min, max };
}

/** Where the camera looks on coming back to a room (three.js space): the room's cell without the tiles' offset, on the ground. */
export function roomFocus(data: Pick<ExpeditionBoardData, "tileSize">, x: number, y: number): Vec3 {
  return [-(data.tileSize * x), 0, data.tileSize * y];
}

export class ExpeditionBoardWorld {
  readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 5000);
  private renderer: THREE.WebGLRenderer | null = null;
  /** draws the scene as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;
  /** the board scene's post-processing (its global volume) */
  private post: UnityPost | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  /** the marked targets' effects by cell ("x,y") */
  private readonly marks = new Map<string, Arena>();
  /** the tiles by cell ("x,y") */
  private readonly tileAt = new Map<string, Tile>();
  /** the ornamental tiles around the open rooms, by cell ("x,y") */
  private readonly ornaments = new Map<string, Arena>();
  /** the layout's decorations */
  private props: Arena[] = [];
  /** the animated tile models by unit asset id, once loaded */
  private units = new Map<string, UnitData>();
  /** the boss rooms' orbs by cell ("x,y"): how many, since when (the scene's clock), each copy's particles */
  private readonly orbs = new Map<string, { count: number; start: number; arenas: Arena[] }>();
  /** the opening and completing effects playing: from their start on the scene's clock until their end */
  private effects: { arena: Arena; start: number; end: number }[] = [];
  /** the scene's clock as last drawn */
  private clock = 0;
  /** the scene has surfaces that move on its clock (a program reading the time: the fog of war; its particles): frames are needed */
  private timed = false;
  private data: ExpeditionBoardData | null = null;
  private rooms: BoardRoom[] = [];
  private bounds = { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };
  /** the point the camera looks at (three.js space) */
  private focus: Vec3 = [0, 0, 0];
  private size = { w: 1, h: 1 };

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** `post`: the pipeline's post-processing programs (the scene's camera runs its volume; null: none) */
  show(data: ExpeditionBoardData, post: PostShaders | null): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1);
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena = buildArena(data.arena);
      this.post?.dispose();
      this.post = data.arena.post && post ? new UnityPost(this.renderer, data.arena.post, post, pipelines.scene()) : null;
      this.post?.setSize(this.size.w, this.size.h);
      this.timed = data.arena.particles.length > 0 || data.arena.shaders.some((sh) => sh.codes.some((c) => c.includes("_Time")));
      this.scene.add(this.arena.object3d);
      this.scene.background = new THREE.Color(0x0b0914);
      this.camera.fov = data.camera.fov;
      this.camera.near = data.camera.near;
      this.camera.far = data.camera.far;
      this.camera.quaternion.fromArray(data.camera.quaternion).multiply(LOOK);
      this.camera.updateProjectionMatrix();
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera, this.post);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /**
   * Lays out the rooms (again); `focus`: where the camera looks: "layout", the layout's centre (a floor entered); a
   * room, that room (back from it); none, where it looked.
   */
  setRooms(rooms: readonly BoardRoom[], focus?: "layout" | { x: number; y: number }): void {
    const data = this.data;
    if (!data) return;
    const marked = [...this.marks.keys()];
    this.clearMarks();
    const before = new Map(this.rooms.map((r) => [`${r.x},${r.y}`, r]));
    this.rooms = rooms.map((r) => ({ ...r }));
    const now = new Set(this.rooms.map((r) => `${r.x},${r.y}`));
    for (const [key, t] of this.tileAt) {
      if (now.has(key)) continue;
      t.dispose();
      this.tileAt.delete(key);
    }
    // a tile whose room shows the same stays as it is (its animation runs on); the others are laid again. Empty rooms
    // pick their tile by their cell (the original picks one at random each time)
    for (const r of this.rooms) {
      const b = before.get(`${r.x},${r.y}`);
      if (b && this.tileAt.has(`${r.x},${r.y}`) && b.kind === r.kind && b.open === r.open && !!b.pending === !!r.pending && !!b.completed === !!r.completed) continue;
      this.placeTile(r);
    }
    this.placeOrbs();
    this.placeOrnaments();
    this.bounds = boardBounds(data, rooms);
    if (focus === "layout") this.focus = [0, 1, 2].map((i) => (this.bounds.min[i]! + this.bounds.max[i]!) / 2) as Vec3;
    else if (focus) this.focus = roomFocus(data, focus.x, focus.y);
    this.place();
    // the marks stay on their rooms
    for (const key of marked) {
      const [x, y] = key.split(",").map(Number);
      this.setMarked(x!, y!, true);
    }
  }

  /**
   * (re)places the tile of a cell as the board shows it: its faded model, or its model (as an animated unit once loaded:
   * an open room's at its idle, a completed room's snapped to its broken end)
   */
  private placeTile(r: BoardRoom): void {
    const data = this.data;
    const models = this.modelsAt(r.x, r.y);
    const key = `${r.x},${r.y}`;
    this.tileAt.get(key)?.dispose();
    this.tileAt.delete(key);
    if (!data || !models) return;
    const open = r.open && !r.pending;
    const tile = this.buildTile(models, open);
    if (!tile) return;
    // an open room's tile (not an ornamental one) has its stencil quad on: a soft disc over the fog around it
    if (open && r.kind !== "empty" && models.stencil) this.addStencil(tile, models.stencil);
    tile.object3d.position.fromArray(cellCentre(data, r.x, r.y));
    tile.object3d.rotation.y = tileTurn(r);
    this.scene.add(tile.object3d);
    this.tileAt.set(key, tile);
    if (open && tile.anim && models.animated) {
      if (r.completed) this.snapCompleted(tile.anim, models.animated);
      else {
        tile.anim.play(models.animated.idleState);
        showOpenNodes(tile, models.animated);
      }
    }
  }

  /**
   * The boss rooms' orbs: one copy of the tile's orb per beacon chamber not completed on the floor (whatever the boss
   * room shows), the copies turned evenly about the tile's up axis; kept as they are while their number stays.
   */
  private placeOrbs(): void {
    const data = this.data;
    if (!data) return;
    const count = this.rooms.filter((r) => r.kind === "deploy" && !r.completed).length;
    const bosses = new Set(this.rooms.filter((r) => r.kind === "boss").map((r) => `${r.x},${r.y}`));
    for (const [key, o] of this.orbs) {
      if (bosses.has(key) && o.count === count) continue;
      for (const a of o.arenas) a.dispose();
      this.orbs.delete(key);
    }
    for (const key of bosses) {
      const orb = data.tiles.boss.orb;
      if (this.orbs.has(key) || !orb || !count) continue;
      const [x, y] = key.split(",").map(Number) as [number, number];
      const arenas = Array.from({ length: count }, (_, i) => {
        const a = buildArena(orb, this.arena?.env);
        a.object3d.position.fromArray(cellCentre(data, x, y));
        // Unity's turn about y, mirrored on x
        a.object3d.rotation.y = -THREE.MathUtils.degToRad((360 / count) * i);
        this.scene.add(a.object3d);
        return a;
      });
      this.orbs.set(key, { count, start: this.clock, arenas });
    }
  }

  /**
   * The ornamental tiles: an empty-room tile's model (no stencil) on each cell next to an open or completed room that is
   * not such a room itself (over a locked room's tile too); kept as they are while their cells stay.
   */
  private placeOrnaments(): void {
    const data = this.data;
    if (!data) return;
    const cells = ornamentCells(this.rooms);
    const now = new Set(cells.map((c) => `${c.x},${c.y}`));
    for (const [key, a] of this.ornaments) {
      if (now.has(key)) continue;
      a.dispose();
      this.ornaments.delete(key);
    }
    for (const c of cells) {
      const key = `${c.x},${c.y}`;
      const model = data.tiles.empty[emptyTileOf(data.tiles.empty.length, c.x, c.y)]?.model;
      if (this.ornaments.has(key) || !model) continue;
      const a = buildArena(model, this.arena?.env);
      a.object3d.position.fromArray(cellCentre(data, c.x, c.y));
      this.scene.add(a.object3d);
      this.ornaments.set(key, a);
    }
  }

  /** The layout's decorations, each at its cell (laid again: the ones shown before go). */
  setProps(props: readonly BoardProp[]): void {
    for (const p of this.props) p.dispose();
    this.props = [];
    const data = this.data;
    if (!data) return;
    for (const p of props) {
      const a = buildArena(p.data, this.arena?.env);
      a.object3d.position.fromArray(propPosition(data, p));
      this.scene.add(a.object3d);
      this.props.push(a);
    }
  }

  /** what the board shows besides the rooms' tiles (for the end-to-end test): the ornamental tiles' cells, the decorations */
  decorShown(): { ornaments: string[]; props: number } {
    return { ornaments: [...this.ornaments.keys()], props: this.props.length };
  }

  /** the stencil quad under a tile, turned and placed with it, gone with it */
  private addStencil(tile: Tile, data: ArenaData): void {
    const quad = buildArena(data, this.arena?.env);
    tile.object3d.add(quad.object3d);
    tile.stencil = true;
    const dispose = tile.dispose;
    tile.dispose = () => {
      quad.dispose();
      dispose();
    };
  }

  /**
   * a tile's model (an animated unit when loaded) or faded model, lit as the scene is (its environment). A locked
   * room's tile whose model is below its Animator's object shows the animated model in its first state as well (the
   * Animator keeps running there: the beacon chamber's start pose, with its fade material) over the faded model.
   */
  private buildTile(models: RoomTileModels, open: boolean): Tile | null {
    const animated = models.animated && (open || models.animated.modelBelow) ? models.animated : null;
    const unitData = animated ? this.units.get(animated.unit) : undefined;
    const faded = open ? null : this.buildPart(models.faded);
    if (unitData && animated) {
      const unit = buildUnit(unitData, this.arena?.env);
      const anim = new ModelAnimator(unit, undefined);
      // posed in its first state at once
      anim.update(0);
      const data = animated.particles;
      const particles = data ? TileParticles.onNodes(buildArena(data, this.arena?.env), data, unit, this.clock) : null;
      if (faded) unit.object3d.add(faded.object3d);
      return {
        object3d: unit.object3d,
        anim,
        unit,
        particles,
        faded,
        dispose: () => {
          particles?.dispose();
          faded?.dispose();
          unit.dispose();
        },
      };
    }
    return open ? this.buildPart(models.model) : faded;
  }

  /** a still part of a tile with its particle systems (null: it shows nothing) */
  private buildPart(part: ArenaData | null): Tile | null {
    if (!part || (!part.meshes.length && !part.particles.length)) return null;
    const arena = buildArena(part, this.arena?.env);
    const particles = part.particles.length ? new TileParticles(arena, arena.object3d, this.clock) : null;
    return { object3d: arena.object3d, anim: null, unit: null, particles, dispose: () => arena.dispose() };
  }

  /** a completed room's model: its completed state played to its end, the broken model below held at its end */
  private snapCompleted(anim: ModelAnimator, a: TileAnimation): void {
    anim.play(a.completedState, 1);
    if (a.destroyedState) anim.playSub(a.destroyedState, 1, 0);
  }

  /** The animated tile models by unit asset id (RoomTileModels.animated): tiles shown since are laid out again with them. */
  setUnits(units: ReadonlyMap<string, UnitData>): void {
    this.units = new Map(units);
    for (const r of this.rooms) this.placeTile(r);
  }

  /** what each room's tile shows (for the end-to-end test): its animated model's state, its still model, its faded model */
  tilesShown(): { x: number; y: number; shows: string; turn: number; particles: number; orbs: number; stencil: boolean }[] {
    return this.rooms.map((r) => {
      const key = `${r.x},${r.y}`;
      const t = this.tileAt.get(key);
      return {
        x: r.x,
        y: r.y,
        shows: !t ? "none" : t.anim ? `animated:${t.anim.state}` : r.open && !r.pending ? "model" : "faded",
        // its turn about the up axis (Unity degrees)
        turn: r.kind === "battle" ? battleTileTurn(r.x, r.y) : 0,
        // the particle systems it shows now, and a boss room's orbs
        particles: t?.particles?.shown() ?? 0,
        orbs: this.orbs.get(key)?.count ?? 0,
        // its stencil quad (an open room's, not an ornamental one's)
        stencil: t?.stencil === true,
      };
    });
  }

  /** plays an effect once on a cell, from the scene's clock now */
  private playEffect(x: number, y: number, effect: ArenaData | null): void {
    const data = this.data;
    if (!data || !effect) return;
    const arena = buildArena(effect, this.arena?.env);
    arena.object3d.position.fromArray(cellCentre(data, x, y));
    const r = this.rooms.find((q) => q.x === x && q.y === y);
    if (r) arena.object3d.rotation.y = tileTurn(r);
    arena.setTime(0);
    this.scene.add(arena.object3d);
    this.effects.push({ arena, start: this.clock, end: this.clock + Math.max(0.1, effectSeconds(effect)) });
  }

  /**
   * Shows a pending room after its wait: its model comes on from its first state with the tile's opening effect and
   * opens (its activate trigger); a room that was completed meanwhile also completes (its complete trigger, its
   * completing effect). Returns the tile's sound for it (spawned, or destroyed for a completed room; null: none).
   */
  reveal(x: number, y: number): string | null {
    const r = this.rooms.find((q) => q.x === x && q.y === y);
    const models = this.modelsAt(x, y);
    if (!r || !models) return null;
    r.pending = false;
    // the model is switched on again: its Animator starts over from its first state
    this.placeTile({ ...r, completed: false });
    const anim = this.tileAt.get(`${x},${y}`)?.anim;
    const a = models.animated;
    this.playEffect(x, y, models.unlock);
    if (anim && a) anim.setTrigger(a.activateTrigger);
    if (!r.completed) {
      const tile = this.tileAt.get(`${x},${y}`);
      if (tile && a) showOpenNodes(tile, a);
      return models.sounds.spawned;
    }
    if (anim && a) anim.setTrigger(a.completeTrigger);
    this.playEffect(x, y, models.completed);
    return models.sounds.destroyed;
  }

  /**
   * A room just completed (the battle that won it ends on the board): its model at its idle completes (its complete
   * trigger) with the completing effect; returns the tile's destroyed sound (null: none).
   */
  complete(x: number, y: number): string | null {
    const r = this.rooms.find((q) => q.x === x && q.y === y);
    const models = this.modelsAt(x, y);
    if (!r || !models) return null;
    r.pending = false;
    r.completed = true;
    this.placeTile({ ...r, completed: false });
    const anim = this.tileAt.get(`${x},${y}`)?.anim;
    if (anim && models.animated) anim.setTrigger(models.animated.completeTrigger);
    this.playEffect(x, y, models.completed);
    return models.sounds.destroyed;
  }

  /** the tile models of the room on a cell (an empty room's by its cell) */
  private modelsAt(x: number, y: number): RoomTileModels | undefined {
    const data = this.data;
    const r = this.rooms.find((q) => q.x === x && q.y === y);
    if (!data || !r) return undefined;
    return r.kind === "empty" ? data.tiles.empty[emptyTileOf(data.tiles.empty.length, r.x, r.y)] : data.tiles[r.kind];
  }

  /**
   * Shows or hides the marked target's effect on a room's tile (a tile without one shows nothing); returns the tile's
   * sound for the change (null: none), as the tile plays it.
   */
  setMarked(x: number, y: number, on: boolean): string | null {
    const data = this.data;
    const models = this.modelsAt(x, y);
    if (!data || !models?.marked) return null;
    const key = `${x},${y}`;
    const shown = this.marks.get(key);
    if (on && !shown) {
      const mark = buildArena(models.marked, this.arena?.env);
      mark.object3d.position.fromArray(cellCentre(data, x, y));
      const r = this.rooms.find((q) => q.x === x && q.y === y);
      if (r) mark.object3d.rotation.y = tileTurn(r);
      this.scene.add(mark.object3d);
      this.marks.set(key, mark);
    } else if (!on && shown) {
      shown.dispose();
      this.marks.delete(key);
    }
    return on ? models.sounds.markedOn : models.sounds.markedOff;
  }

  /** any marked target's effect shows, an opening / completing effect plays or a tile's model is animated: frames are needed */
  get animating(): boolean {
    return this.timed || this.marks.size > 0 || this.effects.length > 0 || this.orbs.size > 0 || [...this.tileAt.values()].some((t) => t.anim || t.particles);
  }

  private clearMarks(): void {
    for (const m of this.marks.values()) m.dispose();
    this.marks.clear();
  }

  /** Pans the camera by a drag of (dx, dy) screen pixels, within the rooms' bounds. */
  pan(dx: number, dy: number): void {
    const d = this.data;
    if (!d) return;
    const k = d.camera.sensitivity;
    // a drag to the right moves the board right: the camera left (three.js x is Unity's -x)
    this.focus = [this.focus[0] + dx * k, this.focus[1], this.focus[2] + dy * k];
    this.place();
  }

  private place(): void {
    const d = this.data;
    if (!d) return;
    const { min, max } = this.bounds;
    this.focus = [Math.min(max[0], Math.max(min[0], this.focus[0])), this.focus[1], Math.min(max[2], Math.max(min[2], this.focus[2]))];
    this.camera.position.fromArray(cameraPosition(d, this.focus));
    this.camera.updateMatrixWorld(true);
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** where a scene point shows on the canvas (pixels), or null behind the camera */
  project(p: Vec3): { x: number; y: number } | null {
    return projectPoint(this.camera, p, this.size.w, this.size.h);
  }

  /** The room whose cell is under canvas pixel (px, py): the nearest cell centre within half a cell's projected size. */
  roomAt(px: number, py: number): BoardRoom | null {
    const d = this.data;
    if (!d) return null;
    let best: BoardRoom | null = null;
    let bestDist = Infinity;
    for (const r of this.rooms) {
      const c = cellCentre(d, r.x, r.y);
      const p = this.project(c);
      const edge = this.project([c[0] + d.tileSize / 2, c[1], c[2]]);
      if (!p || !edge) continue;
      const reach = Math.max(8, Math.hypot(edge.x - p.x, edge.y - p.y));
      const dist = Math.hypot(px - p.x, py - p.y);
      if (dist <= reach && dist < bestDist) {
        best = r;
        bestDist = dist;
      }
    }
    return best;
  }

  /** draws the board; `time`: the scene's clock (seconds) the marks' particles run on */
  render(time?: number): void {
    if (time !== undefined) {
      const dt = Math.max(0, time - this.clock);
      this.clock = time;
      // the scene's surfaces that move on its clock (the fog of war's drift)
      this.arena?.setTime(time);
      for (const t of this.tileAt.values()) {
        t.anim?.update(dt);
        t.particles?.update(time);
        t.faded?.particles?.update(time);
      }
      for (const o of this.orbs.values()) o.arenas.forEach((a) => a.setTime(time - o.start));
      for (const m of this.marks.values()) m.setTime(time);
      // the effects that ended go
      for (const e of this.effects.filter((x) => time >= x.end)) {
        this.scene.remove(e.arena.object3d);
        e.arena.dispose();
      }
      this.effects = this.effects.filter((x) => time < x.end);
      for (const e of this.effects) e.arena.setTime(time - e.start);
    }
    if (this.renderer && this.data) this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null, this.post);
  }

  dispose(): void {
    for (const t of this.tileAt.values()) t.dispose();
    this.tileAt.clear();
    for (const e of this.effects) e.arena.dispose();
    this.effects = [];
    for (const o of this.orbs.values()) for (const a of o.arenas) a.dispose();
    this.orbs.clear();
    for (const a of this.ornaments.values()) a.dispose();
    this.ornaments.clear();
    for (const p of this.props) p.dispose();
    this.props = [];
    this.clearMarks();
    this.arena?.dispose();
    this.arena = null;
    this.post?.dispose();
    this.post = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
