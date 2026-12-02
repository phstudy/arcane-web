// A screen's view with a 3D stage under it (three/view-stage.ts): a canvas behind the view's 2D layer, the view's
// object tree with its world space drawn and filmed by the view's camera, every Animator on a plain transform of the
// view played as an animated model, the scene the view loads under it lighting the stage, the effect prefabs its
// sequences name ready to spawn, and the view's sequences bound to the stage (view-stage-binding.ts). Prefab copies the
// view's code puts under its objects (a pack's cards) are added with `addCopy`. Everything loads through Assets.
import * as THREE from "three";
import type { Assets } from "../content/assets";
import type { StageBackdrop } from "../three/stage-backdrop";
import type { CinematicData } from "../content/cinematic";
import { BattleEffects } from "../three/battle-effects";
import { buildUnit } from "../three/unit";
import { postPrograms } from "../three/unity-post";
import { ViewStage, type StageTree, type ViewStageOptions as StageOptions } from "../three/view-stage";
import { pathBelow, refNode, type UiNode, type UiTree } from "../ui/tree";
import type { UiClip } from "../content/ui-animation";
import { StageBinding } from "./view-stage-binding";

/** a model's root under its parent object: engine space, Euler angles in degrees (Unity's order: z, x, then y) */
export interface ModelPlace {
  position: readonly [number, number, number];
  euler: readonly [number, number, number];
  scale: readonly [number, number, number];
}

type StageAssets = Pick<Assets, "cinematic" | "prefabPart" | "unit" | "arena" | "effectObject" | "postShaders">;

export interface ViewStageOptions {
  /** the view's bundle and its prefab ("@<path id>" for one the bundle does not name) */
  bundle: string;
  prefab: string;
  /** the view's tree as the screen draws it (its nodes are tied to the stage's objects) */
  tree: UiTree;
  /** the scene bundle the view loads under it (its RenderSettings light the stage), if any */
  scene?: string;
  /** the view's camera object below its root */
  camera?: string;
  /** nothing else shows behind the view while it stands: its camera's solid colour fills the screen (ViewStageOptions) */
  clearsScreen?: boolean;
  /** what the view's camera films behind its scene (ViewStageOptions.backdrop) */
  backdrop?: StageBackdrop;
}

/** a screen space camera canvas of a view tree: its path, its camera's, its plane distance and its scaler */
export type CameraCanvasOf = NonNullable<StageOptions["cameraCanvases"]>[number];

/**
 * Every screen space camera canvas of `tree` whose camera is a node of the tree, by path below the root. The engine
 * stands such a canvas on its camera's view plane every frame (the prefab keeps no placement: a zero scale), so a
 * stage pins each one its camera films (ViewStageOptions.cameraCanvases): none can be left out by a screen.
 */
export function cameraCanvasesOf(tree: UiTree): CameraCanvasOf[] {
  const out: CameraCanvasOf[] = [];
  const walk = (n: UiNode, path: string) => {
    const planeDistance = n.component("Canvas")?.planeDistance;
    const cam = planeDistance !== undefined ? refNode(tree.root, n, "m_Camera") : undefined;
    const camera = cam ? pathBelow(tree.root, cam) : null;
    if (planeDistance !== undefined && camera) {
      const scaler = n.component("Scaler");
      out.push({ path, camera, planeDistance, ...(scaler ? { scaler } : {}) });
    }
    for (const c of n.children) walk(c, path ? `${path}/${c.name}` : c.name);
  };
  walk(tree.root, "");
  return out;
}

/**
 * The world a result-like view films under its overlay: its shown screen space camera canvas (it and every node above
 * it active) and that canvas's camera, by path below the root (null: the view has none).
 */
export function filmedWorld(tree: UiTree): { camera: string; canvas: string } | null {
  const shown = (path: string) => {
    let n = tree.root;
    if (!n.active) return false;
    for (const name of path.split("/")) {
      const next = n.children.find((c) => c.name === name);
      if (!next?.active) return false;
      n = next;
    }
    return true;
  };
  const c = cameraCanvasesOf(tree).find((x) => shown(x.path) && shown(x.camera));
  return c ? { camera: c.camera, canvas: c.path } : null;
}

/** the animated models of a tree: its plain-transform nodes with an Animator, by path below `root` */
export function animatedPaths(root: UiNode): string[] {
  const out: string[] = [];
  const walk = (n: UiNode, path: string) => {
    if (!n.rect && path && n.components.some((c) => c.kind === "Animation" && c.animation.kind === "animator" && c.animation.controller)) out.push(path);
    for (const c of n.children) walk(c, path ? `${path}/${c.name}` : c.name);
  };
  walk(root, "");
  return out;
}

/** the legacy Animations of a tree's plain-transform nodes that play by themselves: path below `root`, the clip, looping */
export function legacyAnimations(root: UiNode): { path: string; clip: UiClip; loop: boolean }[] {
  const out: { path: string; clip: UiClip; loop: boolean }[] = [];
  const walk = (n: UiNode, path: string) => {
    for (const c of n.components) {
      if (n.rect || c.kind !== "Animation" || c.animation.kind !== "animation" || !c.animation.auto) continue;
      const a = c.animation;
      const clip = a.clips.find((x) => x.name === a.main);
      // looping when its wrap mode says so (as the views' own animations play)
      if (clip) out.push({ path, clip, loop: a.wrap === 2 });
    }
    for (const c of n.children) walk(c, path ? `${path}/${c.name}` : c.name);
  };
  walk(root, "");
  return out;
}

/** the effect prefabs every sequence below `root` makes ("<bundle>:<path id>") */
export function sequenceObjects(root: UiNode): string[] {
  const out = new Set<string>();
  const walk = (n: UiNode) => {
    for (const c of n.components) for (const k of c.sequence?.objects ?? []) out.add(k);
    for (const ch of n.children) walk(ch);
  };
  walk(root);
  return [...out];
}

/** a stage tree's objects play their legacy Animations (`root`: its nodes as the screen has them) */
function playLegacy(tree: StageTree, root: UiNode): void {
  for (const l of legacyAnimations(root)) {
    const node = tree.find(l.path);
    if (node >= 0) tree.addLegacy(node, l.clip, l.loop);
  }
}

export class MountedStage {
  readonly canvas = document.createElement("canvas");
  readonly stage: ViewStage;
  readonly effects: BattleEffects;
  readonly binding: StageBinding;
  /** the view's own tree once loaded */
  view: StageTree | null = null;
  /** settles when the view's tree, its models, lights and effects are on the stage */
  readonly ready: Promise<void>;
  private disposed = false;
  private readonly copies = new Map<string, Promise<CinematicData>>();

  constructor(
    private readonly assets: StageAssets,
    readonly options: ViewStageOptions,
  ) {
    this.canvas.className = "world";
    this.canvas.setAttribute("aria-label", "view stage");
    this.stage = new ViewStage(this.canvas, {
      ...(options.camera ? { camera: options.camera } : {}),
      clearsScreen: options.clearsScreen ?? false,
      ...(options.backdrop ? { backdrop: options.backdrop } : {}),
      cameraCanvases: cameraCanvasesOf(options.tree),
    });
    this.effects = new BattleEffects(this.stage.scene, this.stage.env);
    this.binding = new StageBinding(this.stage, this.effects);
    this.ready = this.load();
  }

  private async load(): Promise<void> {
    const { bundle, prefab, tree } = this.options;
    // the scene's RenderSettings (fog, ambient) come first: a material picks its program for the keywords they turn on
    // when it is made (a fogged backdrop drawn without its fog stands out bright)
    const scene = this.options.scene
      ? this.assets.arena(this.options.scene).catch((e: unknown) => {
          console.warn(`view scene ${this.options.scene}:`, e);
          return null;
        })
      : null;
    const [data, part, post, sceneData] = await Promise.all([this.assets.cinematic(bundle, prefab), this.assets.prefabPart(bundle, prefab, ""), postPrograms(this.assets), scene]);
    if (this.disposed) return;
    if (sceneData) this.stage.setScene(sceneData);
    const view = this.stage.setView(data);
    this.view = view;
    this.stage.setViewPart(part, post);
    this.binding.map(tree.root, view);
    playLegacy(view, tree.root);
    const jobs: Promise<unknown>[] = [
      this.addModels(view, bundle, prefab, tree.root),
      ...sequenceObjects(tree.root).map((k) => this.loadEffect(k)),
      ...Object.values(tree.prefabs).flatMap((p) => sequenceObjects(p).map((k) => this.loadEffect(k))),
    ];
    await Promise.all(jobs);
  }

  private loadEffect(key: string): Promise<void> {
    return this.assets.effectObject(key).then(
      (d) => {
        if (!this.disposed) this.effects.add(key, d);
      },
      (e: unknown) => console.warn(`view effect ${key}:`, e),
    );
  }

  /** the animated models below `root` (a node tree of prefab `prefab`), each built and put on `tree` */
  private async addModels(tree: StageTree, bundle: string, prefab: string, root: UiNode): Promise<void> {
    nameSubObjects(tree, root);
    await Promise.all(
      animatedPaths(root).map(async (path) => {
        try {
          const data = await this.assets.unit(`${bundle}/${prefab}#${path}`);
          if (!this.disposed) this.stage.addModel(tree, path, buildUnit(data, this.stage.env));
        } catch (e) {
          console.warn(`view model ${path}:`, e);
        }
      }),
    );
  }

  /**
   * A copy of prefab `prefab` of the view's bundle (e.g. a card widget, "@<path id>") under the view's object at
   * `parentPath`, its nodes being `root` (the screen's copy of the prefab's node tree); its animated models play.
   */
  async addCopy(prefab: string, root: UiNode, parentPath: string): Promise<StageTree | null> {
    await this.ready;
    const view = this.view;
    if (this.disposed || !view) return null;
    let data = this.copies.get(prefab);
    if (!data) this.copies.set(prefab, (data = this.assets.cinematic(this.options.bundle, prefab)));
    const d = await data;
    if (this.disposed) return null;
    const parent = view.find(parentPath);
    if (parent < 0) throw new Error(`no "${parentPath}" in the view`);
    const tree = this.stage.addTree(d, view, parent);
    this.binding.map(root, tree);
    playLegacy(tree, root);
    await this.addModels(tree, this.options.bundle, prefab, root);
    return tree;
  }

  /**
   * A model prefab of another bundle (`assetId` "<bundle>/<prefab>", e.g. a reward chest, a pack card's unit) put
   * under the object at `parentPath` of the view (or of tree `under`, a copy on the stage): drawn with its effects,
   * played by its Animator; the tree's root stands for it in the view's sequences (`tree.node(0)`). `place`: its root's
   * placement there (engine space: position, Euler degrees, scale), instead of the prefab's own.
   */
  async addModelCopy(assetId: string, parentPath: string, under?: StageTree, place?: ModelPlace): Promise<StageTree | null> {
    await this.ready;
    const view = this.view;
    if (this.disposed || !view) return null;
    const slash = assetId.indexOf("/");
    const [data, unit] = await Promise.all([this.assets.cinematic(assetId.slice(0, slash), assetId.slice(slash + 1)), this.assets.unit(assetId)]);
    if (this.disposed) return null;
    const host = under ?? view;
    const parent = host.find(parentPath);
    if (parent < 0) throw new Error(`no "${parentPath}" in the stage tree`);
    const tree = this.stage.addTree(data, host, parent);
    if (place) {
      tree.rootPosition.set(...place.position);
      tree.rootRotation.setFromEuler(new THREE.Euler(...place.euler.map((d) => (d * Math.PI) / 180) as [number, number, number], "YXZ"));
      tree.rootScale.set(...place.scale);
    }
    this.stage.addModel(tree, "", buildUnit(unit, this.stage.env));
    return tree;
  }

  /**
   * A prefab of another bundle (`assetId` "<bundle>/<prefab>", e.g. a trophy's model: its meshes and effects) under the
   * object at `parentPath` of the view, its root placed by `place` (engine space). `models`: the screen's copy of the
   * prefab's node tree when animated models stand below its root (each is built and played, as a view's own are).
   */
  async addPrefabCopy(assetId: string, parentPath: string, place: ModelPlace, models?: UiNode): Promise<StageTree | null> {
    await this.ready;
    const view = this.view;
    if (this.disposed || !view) return null;
    const slash = assetId.indexOf("/");
    const data = await this.assets.cinematic(assetId.slice(0, slash), assetId.slice(slash + 1));
    if (this.disposed) return null;
    const parent = view.find(parentPath);
    if (parent < 0) throw new Error(`no "${parentPath}" in the stage tree`);
    const tree = this.stage.addTree(data, view, parent);
    tree.rootPosition.set(...place.position);
    tree.rootRotation.setFromEuler(new THREE.Euler(...place.euler.map((d) => (d * Math.PI) / 180) as [number, number, number], "YXZ"));
    tree.rootScale.set(...place.scale);
    if (models) await this.addModels(tree, assetId.slice(0, slash), assetId.slice(slash + 1), models);
    return tree;
  }

  /**
   * A copy of the prefab `assetId` ("bundle/prefab") standing where the object at `parentPath` is: its root keeps its
   * own rotation and scale in the world and follows that object's position (tree.rootPosition: a point in the object's
   * space; the origin by default), as an object moved to an item's position each frame is. `models`: as addPrefabCopy.
   */
  async addPrefabAt(assetId: string, parentPath: string, models?: UiNode): Promise<StageTree | null> {
    await this.ready;
    const view = this.view;
    if (this.disposed || !view) return null;
    const slash = assetId.indexOf("/");
    const data = await this.assets.cinematic(assetId.slice(0, slash), assetId.slice(slash + 1));
    if (this.disposed) return null;
    const parent = view.find(parentPath);
    if (parent < 0) throw new Error(`no "${parentPath}" in the stage tree`);
    const tree = this.stage.addTree(data, view, parent);
    tree.followsPosition = true;
    tree.rootPosition.set(0, 0, 0);
    if (models) await this.addModels(tree, assetId.slice(0, slash), assetId.slice(slash + 1), models);
    return tree;
  }

  removeCopy(tree: StageTree): void {
    this.binding.unmap(tree);
    this.stage.removeTree(tree);
  }

  dispose(): void {
    this.disposed = true;
    this.effects.dispose();
    this.stage.dispose();
    this.canvas.remove();
  }
}

/** the parts each object of `root` names by id (its sub-object reference component), onto the tree's same objects */
export function nameSubObjects(tree: StageTree, root: UiNode): void {
  const walk = (n: UiNode, path: string) => {
    const refs = n.components.find((c) => c.subObjectIds);
    if (refs) {
      const at = tree.find(path);
      refs.subObjectIds!.forEach((id, i) => {
        const part = refNode(root, n, `_references.${i}.Object`);
        const partPath = part ? pathBelow(root, part) : null;
        const p = partPath === null ? -1 : tree.find(partPath);
        if (at >= 0 && p >= 0) tree.setSubObject(at, id, p);
      });
    }
    for (const c of n.children) walk(c, path ? `${path}/${c.name}` : c.name);
  };
  walk(root, "");
}
