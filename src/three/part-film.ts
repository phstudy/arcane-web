// A prefab part filmed by its own camera into a render texture (three/render-textures.ts): the part's meshes and
// particle systems (e.g. a trophy stand's camera and glow), a model put at the part's origin (the trophy), turned by
// the caller each step. Time starts when the film is made (its first step), so the part's particles begin then.
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import { buildArena, type Arena } from "./arena";
import type { FilmedView } from "./render-textures";

/** a camera of the engine looks along its +z, three's along its -z */
const HALF_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

export class PartFilm implements FilmedView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  /** what the film clears to: its camera's solid colour (alpha kept), else nothing (transparent) */
  readonly background: readonly [number, number, number, number];
  /** what holds the model: turned by `turn` */
  readonly pivot = new THREE.Group();
  private readonly part: Arena;
  private model: Arena | null = null;
  private start = Number.NaN;
  /** the film's time at its last step (seconds since it started) */
  private last = 0;
  /** the layers its camera films (meshes of other layers are not drawn) */
  private readonly cullingMask: number;

  constructor(
    part: ArenaData,
    /** the camera filming it: the part's camera of that name (else its first) */
    cameraName?: string,
    /** each step: the model's turn about its up axis (degrees) `seconds` after the film started */
    private readonly turn: (seconds: number) => number = () => 0,
  ) {
    this.part = buildArena(part);
    this.scene.add(this.part.object3d, this.pivot);
    const cam = part.cameras.find((c) => c.name === cameraName) ?? part.cameras[0];
    this.background = cam?.clearColor ?? [0, 0, 0, 0];
    this.cullingMask = cam?.cullingMask ?? 0xffffffff;
    this.cull(this.part.object3d);
    if (cam?.orthographicSize != null) {
      const s = cam.orthographicSize;
      this.camera = new THREE.OrthographicCamera(-s, s, s, -s, cam.near, cam.far);
    } else this.camera = new THREE.PerspectiveCamera(cam?.fov ?? 60, 1, cam?.near ?? 0.3, cam?.far ?? 1000);
    if (cam) {
      this.camera.position.set(...cam.position);
      this.camera.quaternion.set(...cam.quaternion).multiply(HALF_TURN);
    }
    this.camera.updateMatrixWorld();
  }

  get env() {
    return this.part.env;
  }

  /** The model at the part's origin (its own placement kept), lit as the part is. */
  setModel(data: ArenaData): void {
    this.model?.dispose();
    this.model = buildArena(data, this.part.env);
    this.cull(this.model.object3d);
    this.pivot.add(this.model.object3d);
  }

  /** the meshes of layers its camera does not film are not drawn */
  private cull(root: THREE.Object3D): void {
    root.traverse((o) => {
      const layer = o.userData.layer as number | undefined;
      if (layer !== undefined && ((this.cullingMask >>> layer) & 1) === 0) o.visible = false;
    });
  }

  /** seconds since the film started, as of its last step */
  get elapsed(): number {
    return this.last;
  }

  /** the materials drawing the model's meshes named `name` (a screen sets a run-time texture on them) */
  modelMaterials(name: string): THREE.ShaderMaterial[] {
    return this.model?.materialsOf(name) ?? [];
  }

  step(now: number): void {
    if (Number.isNaN(this.start)) this.start = now;
    const t = now - this.start;
    this.last = t;
    this.part.setTime(t);
    this.model?.setTime(t);
    // the client mirrors the engine's x: a turn about the up axis goes the other way
    this.pivot.rotation.y = (-this.turn(t) * Math.PI) / 180;
  }

  dispose(): void {
    this.model?.dispose();
    this.part.dispose();
  }
}
