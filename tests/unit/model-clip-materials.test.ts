// A model's clip-driven material values (three/model-clip-materials.ts): after the mixer posed the model, each value
// its clips drive goes onto its renderer's material stack (a float, or a colour's channel); a value no clip set yet,
// or a renderer the model does not have, changes nothing.
import * as THREE from "three";
import { expect, test } from "vitest";
import { materialPropertyHash } from "../../src/content/plain";
import { ModelClipMaterials } from "../../src/three/model-clip-materials";
import { unitRenderer, type UnitFloat } from "../../src/three/unit";

test("the clip's float and colour channel go onto the renderer's materials", () => {
  const material = new THREE.ShaderMaterial({ uniforms: { _Glow: { value: 0 }, _TintColor: { value: new THREE.Vector4(1, 1, 1, 1) } } });
  const holder = new THREE.Group();
  holder.name = "r3"; // a renderer's holder, as a built unit names it
  holder.add(new THREE.Mesh(new THREE.BufferGeometry(), material));
  const root = new THREE.Group();
  root.add(holder);
  const driven = new THREE.Object3D();
  const floats: UnitFloat[] = [
    { object: driven, key: "glow", node: 3, drive: { kind: "material", hash: materialPropertyHash("_Glow"), channel: -1 } },
    { object: driven, key: "tintA", node: 3, drive: { kind: "material", hash: materialPropertyHash("_TintColor"), channel: 3 } },
    { object: driven, key: "other", node: 9, drive: { kind: "material", hash: materialPropertyHash("_Glow"), channel: -1 } },
  ];
  expect(unitRenderer({ object3d: root }, 3)).toBe(holder);
  const m = new ModelClipMaterials({ object3d: root, floats });
  m.apply(); // nothing posed yet
  expect(material.uniforms._Glow!.value).toBe(0);
  driven.userData.glow = 0.75;
  driven.userData.tintA = 0.25;
  driven.userData.other = 5;
  m.apply();
  expect(material.uniforms._Glow!.value).toBe(0.75);
  expect((material.uniforms._TintColor!.value as THREE.Vector4).toArray()).toEqual([1, 1, 1, 0.25]);
});
