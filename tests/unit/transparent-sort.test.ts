import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { SORT_CENTRE, SORT_FUDGE, TransparentSort } from "../../src/three/transparent-sort";

const mesh = (name: string, at: [number, number, number], size = 1) => {
  const g = new THREE.BufferGeometry();
  // the original's programs read in_POSITION0: the bounds come from it
  g.setAttribute("in_POSITION0", new THREE.BufferAttribute(new Float32Array([-size, 0, -size, size, 0, size]), 3));
  const m = new THREE.Mesh(g);
  m.name = name;
  m.position.set(...at);
  m.updateMatrixWorld();
  return m;
};

const order = (sort: TransparentSort, objects: THREE.Object3D[], renderOrder = (_o: THREE.Object3D) => 3000) =>
  objects
    .map((object, id) => ({ id, object, groupOrder: 0, renderOrder: renderOrder(object) }))
    .sort(sort.compare)
    .map((i) => i.object.name);

describe("transparent order", () => {
  const camera = new THREE.PerspectiveCamera(34, 2, 0.1, 100);
  camera.position.set(0, 10, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  test("back to front by the distance to each object's bounds centre", () => {
    const sort = new TransparentSort();
    sort.from(camera);
    // the far object's origin is nearer than the near one's, its bounds centre is not
    const far = mesh("far", [0, 0, 0]);
    far.geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(new Float32Array([-1, -6, -1, 1, -4, 1]), 3));
    const near = mesh("near", [0, 2, 0]);
    expect(order(sort, [near, far])).toEqual(["far", "near"]);
  });

  test("a particle system's sorting fudge draws it over a nearer plane; the queue still comes first", () => {
    const sort = new TransparentSort();
    sort.from(camera);
    const plane = mesh("fog", [0, 1, 0], 10);
    const stars = new THREE.Mesh(new THREE.BufferGeometry());
    stars.name = "stars";
    stars.userData[SORT_FUDGE] = -800;
    stars.userData[SORT_CENTRE] = new THREE.Vector3(0, -1, 0);
    stars.updateMatrixWorld();
    expect(order(sort, [stars, plane])).toEqual(["fog", "stars"]);
    stars.userData[SORT_FUDGE] = 0;
    sort.from(camera);
    expect(order(sort, [stars, plane])).toEqual(["stars", "fog"]);
    expect(order(sort, [stars, plane], (o) => (o === plane ? 3100 : 3000))).toEqual(["stars", "fog"]);
  });

  test("an orthographic camera sorts by depth along its view", () => {
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    ortho.position.set(0, 10, 0);
    ortho.lookAt(0, 0, 0);
    ortho.updateMatrixWorld();
    const sort = new TransparentSort();
    sort.from(ortho);
    // far off to the side but less deep: drawn after (by its distance it would be drawn first)
    const side = mesh("side", [20, 3, 0]);
    const under = mesh("under", [0, 2, 0]);
    expect(order(sort, [under, side])).toEqual(["under", "side"]);
    const persp = new TransparentSort();
    persp.from(camera);
    expect(order(persp, [under, side])).toEqual(["side", "under"]);
  });
});
