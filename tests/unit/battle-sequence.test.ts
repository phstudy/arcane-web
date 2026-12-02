import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ease, lookRotation, SequencePlayer, sequenceLength, type Actor } from "../../src/battle/sequence";
import { Ease, evaluate } from "../../src/motion/ease";
import { gameTime } from "../../src/motion/time-scale";
import type { VisualAction, VisualSequence } from "../../src/content/visuals";

class FakeAnimator {
  triggers: string[] = [];
  floats = new Map<string, number>();
  setTrigger(n: string) {
    this.triggers.push(n);
  }
  setFloat(n: string, v: number) {
    this.floats.set(n, v);
  }
}

function actor(x: number, z: number, opts: { dead?: boolean } = {}): Actor & { anim: FakeAnimator; dissolve: number } {
  const o = new THREE.Object3D();
  o.position.set(x, 0, z);
  const anim = new FakeAnimator();
  // a material whose program reads the dissolve amount
  const material = new THREE.ShaderMaterial({ uniforms: { _DissolveAmount: { value: 0 } } });
  o.add(new THREE.Mesh(new THREE.BufferGeometry(), material));
  return {
    object3d: o,
    anim,
    animator: anim,
    get dissolve() {
      return material.uniforms._DissolveAmount!.value as number;
    },
    alive: () => !opts.dead,
    dead: () => !!opts.dead,
    simPosition: () => new THREE.Vector3(x, 0, z),
  };
}

const act = (kind: string, fields: VisualAction["fields"], mode = 0, time = 0): VisualAction => ({ kind, mode, time, fields });
const seq = (...actions: VisualAction[]): VisualSequence => ({ name: "test_seq", exitDuration: 0, actions });

describe("SequencePlayer", () => {
  it("plays actions at the start, at a time, a time before the end and at the end, by the visual's duration", () => {
    const caster = actor(0, 0);
    const trig = (name: string, mode: number, time = 0) => act("TriggerAnimationAction", { _gameObject: { role: "caster" }, _triggerName: { value: name } }, mode, time);
    const p = new SequencePlayer(seq(trig("end", 2), trig("before", 3, 0.2), trig("at", 1, 0.3), trig("start", 0)), { caster, target: null, targetPos: null, originPos: null, duration: 1 });
    expect(caster.anim.triggers).toEqual(["start"]);
    p.tick(0.31);
    expect(caster.anim.triggers).toEqual(["start", "at"]);
    p.tick(0.4);
    expect(caster.anim.triggers).toEqual(["start", "at"]);
    p.tick(0.1); // 0.81 > 1 - 0.2
    expect(caster.anim.triggers).toEqual(["start", "at", "before"]);
    expect(p.done).toBe(false);
    p.tick(0.2);
    expect(caster.anim.triggers).toEqual(["start", "at", "before", "end"]);
    p.tick(0.01);
    expect(p.done).toBe(true);
  });

  it("a dead unit takes only the die trigger", () => {
    const dead = actor(0, 0, { dead: true });
    const trig = (name: string) => act("TriggerAnimationAction", { _gameObject: { role: "caster" }, _triggerName: { value: name } });
    new SequencePlayer(seq(trig("hit_react"), trig("die")), { caster: dead, target: null, targetPos: null, originPos: null, duration: 0.5 });
    expect(dead.anim.triggers).toEqual(["die"]);
  });

  it("a run up goes in a straight line to the target, stops short by its offset, sets Speed while running and lasts as long as the run", () => {
    const caster = actor(-4, 0);
    const target = actor(4, 0);
    const p = new SequencePlayer(
      seq(act("RunUpAction", { _unitGo: { role: "caster" }, _targetGo: { role: "target" }, _targetVec3: { value: null }, _offsetFromTarget: { value: 2 }, _speed: { value: 10 }, _lockYPos: { value: 1 } })),
      { caster, target, targetPos: null, originPos: null, duration: 5 },
    );
    expect(p.duration).toBeCloseTo(0.6); // 6 m at 10 m/s replaces the visual's 5 s
    p.tick(0.3);
    expect(caster.object3d.position.x).toBeCloseTo(-1);
    expect(caster.anim.floats.get("Speed")).toBe(10);
    p.tick(0.3);
    expect(caster.object3d.position.x).toBeCloseTo(2);
    p.tick(0.01);
    expect(p.done).toBe(true);
    expect(caster.anim.floats.get("Speed")).toBe(0);
  });

  it("a jump back arcs to the target position over the visual's duration", () => {
    const caster = actor(2, 0);
    const p = new SequencePlayer(
      seq(act("ArcMoveToAction", { _gameObject: { role: "caster" }, _targetGameObject: { value: null }, _targetPos: { role: "targetPos" }, _duration: { role: "duration" }, _arcHeight: { value: 1 }, _easing: 0, _worldPosOffset: { value: [0, 0, 0] } })),
      { caster, target: null, targetPos: new THREE.Vector3(-4, 0, 0), originPos: null, duration: 0.6 },
    );
    p.tick(0.3);
    expect(caster.object3d.position.x).toBeCloseTo(-1);
    expect(caster.object3d.position.y).toBeCloseTo(1); // sin(π/2) × arc height
    p.tick(0.3);
    expect(caster.object3d.position.toArray().map((v) => +v.toFixed(5))).toEqual([-4, 0, 0]);
  });

  it("sequence easings are the sequencer's enum read as the tween engine's eases", () => {
    expect(ease(0.5, 0)).toBeCloseTo(0.5); // linear
    expect(ease(0.5, 5)).toBeCloseTo(0.5 ** 5); // in quint
    expect(ease(0.5, 4)).toBeCloseTo(0.765625); // out bounce
    expect(ease(0.5, 3)).toBeCloseTo(1 - 0.765625); // in bounce
    expect(ease(0.25, 2)).toBeCloseTo(evaluate(Ease.OutElastic, 0.25, 1)); // the engine's default amplitude and period
    expect(ease(0.25, 1)).toBeCloseTo(evaluate(Ease.InElastic, 0.25, 1));
    expect(ease(0.5, 99)).toBeCloseTo(0.5); // unknown: linear
  });

  it("an arc takes its duration adjustment, holds the eased step across within the ends and lifts by the height curve", () => {
    const caster = actor(0, 0);
    const p = new SequencePlayer(
      seq(
        act("ArcMoveToAction", {
          _gameObject: { role: "caster" },
          _targetPos: { value: [4, 0, 0] },
          _duration: { value: 0.5 },
          _durationAdjustS: 0.5,
          _arcHeight: { value: 2 },
          _easing: 0,
          _useCurve: 1,
          _heightCurve: { curve: [0, 0, 0, 0, 1, 1, 0, 0] },
        }),
      ),
      { caster, target: null, targetPos: null, originPos: null, duration: 2 },
    );
    p.tick(0.5);
    expect(caster.object3d.position.x).toBeCloseTo(2);
    expect(caster.object3d.position.y).toBeCloseTo(1); // curve(0.5) = 0.5, × 2
    p.tick(0.5);
    expect(caster.object3d.position.toArray().map((v) => +v.toFixed(5))).toEqual([4, 0, 0]);
  });

  it("look at turns toward the target at 5π per second, flattened; behaviour 1 snaps", () => {
    const caster = actor(0, 0);
    const target = actor(0, -5); // straight behind (+z is forward)
    const look = (behaviour: number) => act("LookAtAction", { _gameObject: { role: "caster" }, _target: { role: "target" }, _targetPos: { value: [0, 0, 0] }, _optionalRotateBehavior: { value: behaviour }, _optionalRotateSpeed: { value: 0 }, _2dRotate: 1, _rotateDuringExit: 0 });
    const p = new SequencePlayer(seq(look(0)), { caster, target, targetPos: null, originPos: null, duration: 1 });
    p.tick(0.01);
    const want = lookRotation(new THREE.Vector3(0, 0, -1));
    const expected = new THREE.Quaternion().slerp(want, 5 * Math.PI * 0.01);
    expect(caster.object3d.quaternion.angleTo(expected)).toBeLessThan(1e-4);
    const c2 = actor(0, 0);
    new SequencePlayer(seq(look(1)), { caster: c2, target, targetPos: null, originPos: null, duration: 1 }).tick(0.01);
    expect(c2.object3d.quaternion.angleTo(want)).toBeLessThan(1e-4);
  });

  it("a teleport puts the unit back on its battle position; a dissolve reaches the unit", () => {
    const caster = actor(3, 1);
    caster.object3d.position.set(9, 0, 9);
    const p = new SequencePlayer(
      seq(
        act("UnitTeleportToRealPosAction", { _unitGameObject: { role: "caster" } }),
        act("MaterialSetFloatAction", { _gameObject: { role: "caster" }, _name: { value: "_DissolveAmount" }, _value: { value: 1 }, _durationS: { value: 0.5 }, _easing: 0 }, 1, 0.1),
      ),
      { caster, target: null, targetPos: null, originPos: null, duration: 2 },
    );
    expect(caster.object3d.position.toArray()).toEqual([3, 0, 1]);
    p.tick(0.35); // it starts here
    expect(caster.dissolve).toBe(0);
    p.tick(0.25);
    expect(caster.dissolve).toBeCloseTo(0.5);
    p.tick(0.5);
    expect(caster.dissolve).toBe(1);
    p.stop(); // the sequence's exit gives the material its own value back
    expect(caster.dissolve).toBe(0);
  });

  it("lookRotation faces +z by default and turns about y like the engine's look rotation", () => {
    expect(lookRotation(new THREE.Vector3(0, 0, 1)).angleTo(new THREE.Quaternion())).toBeLessThan(1e-6);
    const q = lookRotation(new THREE.Vector3(-1, 0, 0));
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(q).x).toBeCloseTo(-1);
  });
});

describe("sequenceLength", () => {
  it("a sequence that is not timed by the server lasts until its last action ends", () => {
    const death = seq(
      act("TriggerAnimationAction", { _gameObject: { role: "caster" }, _triggerName: { value: "die" } }),
      act("MaterialSetFloatAction", { _gameObject: { role: "caster" }, _name: { value: "_DissolveAmount" }, _value: { value: 1 }, _durationS: { value: 0.7 } }, 1, 1.2),
      act("VfxAction", {}, 1, 1.5),
    );
    expect(sequenceLength(death)).toBeCloseTo(1.9);
    expect(sequenceLength(seq())).toBe(0);
    // the longest action (its time counted) plus the longest tail: at the end, or before it by less than it lasts
    const mixed = seq(
      act("ScaleToAction", { _duration: { value: 0.5 } }, 1, 1),
      act("MaterialSetColorAction", { _durationS: { value: 0.4 } }, 2),
      act("JumpAction", { _duration: { value: 0.9 } }, 3, 0.3),
      act("TallyLabelAction", { _duration: { value: 5 } }),
    );
    expect(sequenceLength(mixed)).toBeCloseTo(1.5 + 0.6);
  });
});

describe("the time scale action", () => {
  const ctx = { caster: null, target: null, targetPos: null, originPos: null, duration: 2 };
  it("sets the game's time while it lasts, at the sequencer's priority", () => {
    const p = new SequencePlayer(seq(act("TimeScaleAction", { _timeScale: { value: 0.25 }, _duration: { value: 0.5 } })), ctx);
    expect(gameTime.value).toBe(0.25);
    p.tick(0.3);
    expect(gameTime.value).toBe(0.25);
    p.tick(0.3);
    expect(gameTime.value).toBe(1);
  });

  it("ends only once its time has run past its duration, not when it reaches it", () => {
    const p = new SequencePlayer(seq(act("TimeScaleAction", { _timeScale: { value: 0.5 }, _duration: { value: 0.5 } })), ctx);
    p.tick(0.5);
    expect(gameTime.value).toBe(0.5);
    p.tick(0.001);
    expect(gameTime.value).toBe(1);
  });

  it("ends with the sequence; a scale or a duration not above 0 asks for nothing", () => {
    const p = new SequencePlayer(seq(act("TimeScaleAction", { _timeScale: { value: 2 }, _duration: { value: 9 } })), ctx);
    expect(gameTime.value).toBe(2);
    p.stop();
    expect(gameTime.value).toBe(1);
    new SequencePlayer(seq(act("TimeScaleAction", { _timeScale: { value: 0 }, _duration: { value: 1 } })), ctx);
    new SequencePlayer(seq(act("TimeScaleAction", { _timeScale: { value: 3 }, _duration: { value: 0 } })), ctx);
    expect(gameTime.value).toBe(1);
  });
});
