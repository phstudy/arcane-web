import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SequencePlayer, STANDARD_SOURCE_HEIGHT, type Actor, type EffectHost, type EffectObject } from "../../src/battle/sequence";
import type { VisualAction, VisualSequence } from "../../src/content/visuals";

function unit(x: number, z: number, hit?: THREE.Vector3): Actor {
  const o = new THREE.Object3D();
  o.position.set(x, 0, z);
  const geo = new THREE.Object3D();
  geo.position.set(0, 1, 0);
  o.add(geo);
  o.updateMatrixWorld(true);
  return {
    object3d: o,
    animator: null,
    alive: () => true,
    dead: () => false,
    simPosition: () => o.position.clone(),
    subObject: (id) => (id === "geo" ? geo : o),
    ...(hit ? { hitPosition: (_from: THREE.Vector3, out: THREE.Vector3) => (out.copy(hit), true) } : {}),
  };
}

class FakeObject implements EffectObject {
  object3d = new THREE.Object3D();
  log: string[] = [];
  play() {
    this.log.push("play");
  }
  stop() {
    this.log.push("stop");
  }
  tick() {}
  lines: (number[] | null)[] = [];
  setLine(from: THREE.Vector3 | null, to?: THREE.Vector3) {
    this.lines.push(from && to ? [...from.toArray(), ...to.toArray()] : null);
  }
  dispose() {
    this.log.push("dispose");
  }
}

function host() {
  const made: FakeObject[] = [];
  const calls: unknown[][] = [];
  const h: EffectHost = {
    spawn: () => {
      const o = new FakeObject();
      made.push(o);
      return o;
    },
    cameraShake: (i) => void calls.push(["shake", i]),
    abilityCamera: () => (calls.push(["camera"]), { exit: () => void calls.push(["camera exit"]) }),
    flyingText: (t, at, key, type) => void calls.push(["text", !!t, at?.toArray() ?? null, key, type]),
  };
  return { h, made, calls };
}

const act = (kind: string, fields: VisualAction["fields"], mode = 0, time = 0): VisualAction => ({ kind, mode, time, fields });
const seq = (objects: string[], ...actions: VisualAction[]): VisualSequence => ({ name: "s", exitDuration: 0, objects, actions });

describe("sequence effects", () => {
  it("makes each effect object once per play, plays and stops it, lets it go when done", () => {
    const { h, made } = host();
    const p = new SequencePlayer(seq(["b:1"], act("VfxAction", { _vfxGameObject: { object: 0 }, _actionType: 0 }), act("VfxAction", { _vfxGameObject: { object: 0 }, _actionType: 0 }, 1, 0.5)), {
      host: h,
      caster: null,
      target: null,
      targetPos: null,
      originPos: null,
      duration: 1,
    });
    expect(made.length).toBe(1);
    p.tick(1.1);
    expect(made[0]!.log).toEqual(["play", "play", "stop", "stop", "dispose"]);
  });

  it("copies a sub-object's place onto an effect object, with the offset", () => {
    const { h, made } = host();
    const caster = unit(2, 3);
    new SequencePlayer(seq(["b:1"], act("CopyTransformAction", { _copyFrom: { sub: { role: "caster" }, id: "geo" }, _copyTo: { object: 0 }, _worldPosOffset: { value: [0, 0.5, 0] }, _position: 1, _rotation: 1, _scale: 0, _everyFrame: 0 })), {
      host: h,
      caster,
      target: null,
      targetPos: null,
      originPos: null,
      duration: 1,
    });
    expect(made[0]!.object3d.position.toArray()).toEqual([2, 1.5, 3]);
  });

  it("an impact sits on the target's hit point turned toward the source raised to the standard height", () => {
    const { h, made } = host();
    const caster = unit(0, 0);
    const target = unit(0, 4, new THREE.Vector3(0, 1, 3.5));
    new SequencePlayer(seq(["b:1"], act("ImpactAction", { _vfxGameObject: { object: 0 }, _targetGameObject: { role: "target" }, _sourceGameObject: { role: "caster" } })), {
      host: h,
      caster,
      target,
      targetPos: null,
      originPos: null,
      duration: 1,
    });
    const o = made[0]!.object3d;
    expect(o.position.toArray()).toEqual([0, 1, 3.5]);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
    const want = new THREE.Vector3(0, STANDARD_SOURCE_HEIGHT - 1, -3.5).normalize();
    expect(forward.distanceTo(want)).toBeLessThan(1e-5);
    expect(made[0]!.log).toEqual(["play"]);
  });

  it("a projectile arcs its object to the target's hit point", () => {
    const { h, made } = host();
    const target = unit(0, 4, new THREE.Vector3(0, 1, 3.5));
    const p = new SequencePlayer(seq(["b:1"], act("ProjectileAction", { _gameObject: { object: 0 }, _targetGameObject: { role: "target" }, _duration: { value: 0.5 }, _arcHeight: { value: 0 }, _easing: 0 })), {
      host: h,
      caster: null,
      target,
      targetPos: null,
      originPos: null,
      duration: 1,
    });
    p.tick(0.6);
    expect(made[0]!.object3d.position.toArray()).toEqual([0, 1, 3.5]);
  });

  it("camera shakes, ability cameras and flying texts go to the host", () => {
    const { h, calls } = host();
    const target = unit(1, 1);
    const p = new SequencePlayer(
      seq([], act("CameraShakeAction", { _intensity: { value: 2 } }), act("AbilityCameraAction", {}), act("FlyingTextAction", { _target: { role: "target" }, _targetPos: { value: null }, _locKey: { value: "KEY" }, _flyingTextType: { value: 4 } })),
      { host: h, caster: null, target, targetPos: null, originPos: null, duration: 0.1 },
    );
    p.tick(0.2);
    expect(calls).toEqual([["shake", 2], ["camera"], ["text", true, null, "KEY", 4], ["camera exit"]]);
  });

  it("switches, scales, turns, jumps and stretches objects as the original's actions do", () => {
    const { h, made } = host();
    const ctx = { host: h, caster: null, target: null, targetPos: null, originPos: null, duration: 2 };
    const p = new SequencePlayer(
      seq(
        ["b:1", "b:2", "b:3"],
        act("SetActiveAction", { _gameObject: { object: 0 }, _active: 0 }),
        act("ScaleToAction", { _gameObject: { object: 0 }, _targetScale: { value: [-3, 3, 3] }, _duration: { value: 1 }, _easing: 0 }),
        act("RotateAction", { _gameObject: { object: 1 }, _rotationSpeed: { value: [0, -90, 0] } }),
        act("JumpAction", { _gameObject: { object: 2 }, _duration: { value: 1 }, _height: { value: 2 }, _easing: 0 }),
      ),
      ctx,
    );
    expect(made[0]!.object3d.visible).toBe(false);
    p.tick(0.5);
    // a scale is not mirrored: (3, 3, 3) as stored, half way
    expect(made[0]!.object3d.scale.toArray()).toEqual([2, 2, 2]);
    // -90°/s about y for 0.5 s: forward turns to (-0.71, 0, 0.71) in the original, mirrored to +x in the scene
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(made[1]!.object3d.quaternion);
    expect(fwd.x).toBeCloseTo(Math.SQRT1_2);
    expect(made[2]!.object3d.position.y).toBeCloseTo(2); // sin(π/2) × 2
  });

  it("a stretch spans from one object to another, less the offset, as wide as the width", () => {
    const { h, made } = host();
    const caster = unit(0, 0);
    const target = unit(0, 4);
    new SequencePlayer(seq(["b:1"], act("StretchAction", { _gameObject: { object: 0 }, _from: { role: "caster" }, _to: { role: "target" }, _toPosOffset: { value: 1 }, _width: { value: 0.5 } })), {
      host: h,
      caster,
      target,
      targetPos: null,
      originPos: null,
      duration: 1,
    });
    const o = made[0]!.object3d;
    expect(o.scale.toArray()).toEqual([0.5, 1, 3]);
    expect(o.position.toArray()).toEqual([0, 0, 1.5]);
  });

  it("a line follows its ends and goes off at the exit; materials ease to a colour and come back; a bar hides", () => {
    const bars: boolean[] = [];
    const { h, made } = host();
    h.showHealthBar = (_t, v) => void bars.push(v);
    const caster = unit(0, 0);
    const target = unit(0, 4);
    const material = new THREE.ShaderMaterial({ uniforms: { _Tint: { value: new THREE.Vector4(0, 0, 0, 0) } } });
    caster.object3d.add(new THREE.Mesh(new THREE.BufferGeometry(), material));
    const p = new SequencePlayer(
      seq(
        ["b:1"],
        act("LinePositionAction", { _lineRendererGo: { object: 0 }, _source: { role: "caster" }, _target: { role: "target" }, _targetPosOffset: { value: [0, 1, 0] } }),
        act("MaterialSetColorAction", { _gameObject: { role: "caster" }, _name: { value: "_Tint" }, _value: { value: [1, 1, 1, 1] }, _durationS: { value: 1 }, _easing: 0 }),
        act("ShowHealthBarAction", { _target: { role: "target" }, _healthBarVisibility: { value: 1 } }),
      ),
      { host: h, caster, target, targetPos: null, originPos: null, duration: 1 },
    );
    p.tick(0.5);
    expect((material.uniforms._Tint!.value as THREE.Vector4).x).toBeCloseTo(0.5);
    expect(bars).toEqual([false]);
    p.stop();
    expect((material.uniforms._Tint!.value as THREE.Vector4).x).toBe(0);
    // on at the play, its ends every frame (the target plus the offset), off at the exit
    expect(made[0]!.lines).toEqual([[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 1, 4], null]);
  });
});
