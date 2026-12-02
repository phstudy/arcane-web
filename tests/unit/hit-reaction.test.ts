import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { startsReaction } from "../../src/battle/hit-reaction";
import { MaterialPropertyStack } from "../../src/three/material-stack";
import { stackIncludes } from "../../src/three/unit";

describe("hit reaction", () => {
  it("starts on a hit of at least 1 when the unit is not reacting", () => {
    expect(startsReaction(1, 0)).toBe(true);
    expect(startsReaction(0, 0)).toBe(false);
    expect(startsReaction(5, 0.1)).toBe(false);
  });
});

describe("material property stack", () => {
  const model = () => {
    const root = new THREE.Group();
    const m = new THREE.ShaderMaterial({ uniforms: { _RimMin: { value: 0.4 }, _RimColor: { value: new THREE.Vector4(0, 0, 1, 1) } } });
    const other = new THREE.ShaderMaterial({ uniforms: { _Color: { value: 1 } } });
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), m), new THREE.Mesh(new THREE.BufferGeometry(), other));
    return { root, m };
  };

  it("shows the newest entry; an older entry set again stays hidden; ending entries uncovers the next, then the material's own", () => {
    const { root, m } = model();
    const s = new MaterialPropertyStack(root);
    const a = s.setFloat(0, "_RimMin", 0);
    const b = s.setFloat(0, "_RimMin", 1);
    expect(m.uniforms._RimMin!.value).toBe(1);
    s.setFloat(a, "_RimMin", 0.2);
    expect(m.uniforms._RimMin!.value).toBe(1);
    s.end(b, "_RimMin");
    expect(m.uniforms._RimMin!.value).toBe(0.2);
    expect(s.getFloat("_RimMin")).toBe(0.2);
    s.end(a, "_RimMin");
    expect(m.uniforms._RimMin!.value).toBe(0.4);
  });

  it("sets colours over the materials that read them and gives their own back", () => {
    const { root, m } = model();
    const s = new MaterialPropertyStack(root);
    const id = s.setColor(0, "_RimColor", 1, 1, 1, 1);
    expect((m.uniforms._RimColor!.value as THREE.Vector4).toArray()).toEqual([1, 1, 1, 1]);
    s.end(id, "_RimColor");
    expect((m.uniforms._RimColor!.value as THREE.Vector4).toArray()).toEqual([0, 0, 1, 1]);
    expect(s.getFloat("_Missing")).toBe(0);
  });
});

describe("a unit's material stack", () => {
  it("sets only the skinned meshes drawn with the unit shader and the preset renderers' meshes", () => {
    const root = new THREE.Group();
    const mat = (name: string) => Object.assign(new THREE.ShaderMaterial({ uniforms: { _RimMin: { value: 0.4 } } }), { name });
    const body = new THREE.SkinnedMesh(new THREE.BufferGeometry(), mat("Glunies/Unit/Forward"));
    const prop = new THREE.Mesh(new THREE.BufferGeometry(), mat("Glunies/Prop/Forward"));
    const preset = new THREE.Group();
    preset.name = "r7";
    const glow = new THREE.Mesh(new THREE.BufferGeometry(), mat("Glunies/VFX/Forward"));
    preset.add(glow);
    root.add(body, prop, preset);
    const s = new MaterialPropertyStack(root, stackIncludes(new Set(["r7"])));
    s.setFloat(0, "_RimMin", 1);
    expect([body, prop, glow].map((m) => (m.material as THREE.ShaderMaterial).uniforms._RimMin!.value)).toEqual([1, 0.4, 1]);
  });
});
