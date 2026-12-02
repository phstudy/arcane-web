// The order transparent objects draw in, as the render pipeline sorts them: by render queue first (three.js's
// renderOrder carries it), then back to front by the distance from the camera to each renderer's bounds centre (a
// perspective camera; an orthographic one sorts by depth along its view), a particle system's distance biased by its
// renderer's sorting fudge (lower: drawn later, over the others). three.js's own order (the depth of each object's
// origin, no bias) drew a scene's big fog plane over the star and cloud systems its author biased to draw over it.
import * as THREE from "three";

/** userData key: a particle system's sorting fudge (added to its distance) */
export const SORT_FUDGE = "sortFudge";
/** userData key: the centre of what an object draws in its own space, when its geometry's bounds do not say (particles) */
export const SORT_CENTRE = "sortCentre";

interface Item {
  id: number;
  object: THREE.Object3D;
  groupOrder: number;
  renderOrder: number;
}

const v = new THREE.Vector3();
const forward = new THREE.Vector3();
const at = new THREE.Vector3();

/** the point an object's distance is measured to (world space) */
function centreOf(o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3 {
  const own = o.userData[SORT_CENTRE] as THREE.Vector3 | undefined;
  if (own) return out.copy(own).applyMatrix4(o.matrixWorld);
  const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
  if (g?.getAttribute("position") || g?.getAttribute("in_POSITION0")) {
    if (!g.boundingSphere) computeSphere(g);
    if (g.boundingSphere && g.boundingSphere.radius >= 0) return out.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
  }
  return out.setFromMatrixPosition(o.matrixWorld);
}

/** a geometry's bounding sphere, whichever name its position attribute has (the original's programs read in_POSITION0) */
function computeSphere(g: THREE.BufferGeometry): void {
  const p = (g.getAttribute("position") ?? g.getAttribute("in_POSITION0")) as THREE.BufferAttribute | undefined;
  if (!p || p.itemSize < 3 || p.count === 0) {
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), -1);
    return;
  }
  const box = new THREE.Box3().setFromBufferAttribute(p);
  g.boundingSphere = new THREE.Sphere(box.getCenter(new THREE.Vector3()), box.getSize(new THREE.Vector3()).length() / 2);
}

/**
 * The pipeline's transparent order for one renderer: `from(camera)` before each draw names the camera, `compare` is
 * what the renderer sorts its transparent list with (WebGLRenderer.setTransparentSort).
 */
export class TransparentSort {
  private camera: THREE.Camera | null = null;
  private readonly keys = new Map<THREE.Object3D, number>();

  /** the camera the next draw is from (its matrices up to date) */
  from(camera: THREE.Camera): void {
    this.camera = camera;
    this.keys.clear();
  }

  /** an object's sort distance from the camera, its fudge added */
  key(o: THREE.Object3D): number {
    let k = this.keys.get(o);
    if (k !== undefined) return k;
    const cam = this.camera;
    centreOf(o, v);
    if (!cam) k = 0;
    else {
      v.sub(at.setFromMatrixPosition(cam.matrixWorld));
      k = (cam as THREE.OrthographicCamera).isOrthographicCamera ? v.dot(cam.getWorldDirection(forward)) : v.length();
    }
    k += (o.userData[SORT_FUDGE] as number | undefined) ?? 0;
    this.keys.set(o, k);
    return k;
  }

  readonly compare = (a: Item, b: Item): number => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    const d = this.key(b.object) - this.key(a.object);
    return d !== 0 ? d : a.id - b.id;
  };
}
