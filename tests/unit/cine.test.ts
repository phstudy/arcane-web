import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { applyCameraRotation, cameraRotationToTarget, damp, euler, eulerAngles, lookRotation, slerpWithReferenceUp } from "../../src/cine/math";
import { CameraState, lerpState } from "../../src/cine/state";
import { Pose, VirtualCamera } from "../../src/cine/camera";
import { Composer, DEFAULT_COMPOSER_SETTINGS, GroupComposer, MultiChannelPerlin } from "../../src/cine/components";
import { Brain } from "../../src/cine/brain";
import { BlendListCamera } from "../../src/cine/blend-list";
import { blendCurve, BlendStyle } from "../../src/cine/blend";
import { evalKeys } from "../../src/cine/curve";
import { TargetGroup } from "../../src/cine/target-group";
import { DollyCart, DollyPath, PositionUnits } from "../../src/cine/path";
import { BattleShake, shakePath, ShakeExtension } from "../../src/cine/shake";
import { Motion } from "../../src/motion/tween";
import { perlin } from "../../src/cine/noise";

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const fwdOf = (q: THREE.Quaternion) => v(0, 0, 1).applyQuaternion(q);

/** where a world point lands on a camera's screen (0..1, y down), engine space, vertical fov in degrees */
function screenOf(state: CameraState, p: THREE.Vector3): [number, number] {
  const local = p.clone().sub(state.correctedPosition(new THREE.Vector3())).applyQuaternion(state.rawOrientation.clone().invert());
  const tanV = Math.tan((state.lens.fov * Math.PI) / 360);
  const x = local.x / local.z / (tanV * state.lens.aspect);
  const y = local.y / local.z / tanV;
  return [0.5 + x / 2, 0.5 - y / 2];
}

describe("camera math", () => {
  it("looks along a direction with up kept", () => {
    const q = lookRotation(v(1, 0, 0), v(0, 1, 0), new THREE.Quaternion());
    expect(fwdOf(q).x).toBeCloseTo(1);
    expect(v(0, 1, 0).applyQuaternion(q).y).toBeCloseTo(1);
  });
  it("finds the turn to a target and applies it", () => {
    const q = new THREE.Quaternion();
    const dir = v(1, 1, 1);
    const rot = cameraRotationToTarget(q, dir, v(0, 1, 0), new THREE.Vector2());
    const out = applyCameraRotation(q, rot, v(0, 1, 0), new THREE.Quaternion());
    expect(fwdOf(out).angleTo(dir)).toBeLessThan(1e-4);
    // up and to the right: pitch up is negative about right, yaw right positive about up
    expect(rot.x).toBeLessThan(0);
    expect(rot.y).toBeGreaterThan(0);
  });
  it("reads Euler angles back in 0..360", () => {
    const e = eulerAngles(euler(-20, 30, 0, new THREE.Quaternion()), new THREE.Vector3());
    expect(e.x).toBeCloseTo(340);
    expect(e.y).toBeCloseTo(30);
  });
  it("damps 99% of a change over its time", () => {
    let x = 0;
    for (let i = 0; i < 100; i++) x += damp(1 - x, 1, 0.01);
    expect(x).toBeCloseTo(0.99, 3);
    expect(damp(5, 0, 0.1)).toBe(5);
  });
  it("slerps yaw about up", () => {
    const a = euler(0, 0, 0, new THREE.Quaternion());
    const b = euler(0, 90, 0, new THREE.Quaternion());
    const m = slerpWithReferenceUp(a, b, 0.5, v(0, 1, 0), new THREE.Quaternion());
    expect(eulerAngles(m, new THREE.Vector3()).y).toBeCloseTo(45);
  });
});

describe("blend curves", () => {
  it("has the styles' curves", () => {
    expect(blendCurve({ style: BlendStyle.Cut, time: 1 })).toBeNull();
    const ease = blendCurve({ style: BlendStyle.EaseInOut, time: 1 })!;
    expect(evalKeys(ease, 0.5)).toBeCloseTo(0.5);
    expect(evalKeys(ease, 0.25)).toBeCloseTo(0.15625);
    const easeIn = blendCurve({ style: BlendStyle.EaseIn, time: 1 })!;
    expect(evalKeys(easeIn, 0.5)).toBeGreaterThan(0.5);
  });
});

describe("state blend", () => {
  it("lerps position, lens and yaw without look-at", () => {
    const a = new CameraState();
    const b = new CameraState();
    b.rawPosition.set(2, 0, 0);
    b.lens.fov = 40;
    euler(0, 90, 0, b.rawOrientation);
    const out = lerpState(a, b, 0.5, new CameraState());
    expect(out.rawPosition.x).toBeCloseTo(1);
    expect(out.lens.fov).toBeCloseTo(50);
    expect(eulerAngles(out.rawOrientation, new THREE.Vector3()).y).toBeCloseTo(45);
  });
});

describe("composer", () => {
  it("snaps the target to its screen position on the first frame and holds it", () => {
    const target = new Pose("t");
    target.position.set(1, 0.5, 10);
    const vc = new VirtualCamera("c", 10, new Pose(), { fov: 40, aspect: 2 }, target);
    vc.add(new Composer({ ...DEFAULT_COMPOSER_SETTINGS, screenX: 0.4, screenY: 0.42 }));
    vc.update(0, 0);
    const [x, y] = screenOf(vc.state, target.position);
    expect(x).toBeCloseTo(0.4, 2);
    expect(y).toBeCloseTo(0.42, 2);
  });
  it("eases toward a moved target by its damping", () => {
    const target = new Pose("t");
    target.position.set(0, 0, 10);
    const vc = new VirtualCamera("c", 10, new Pose(), { fov: 40, aspect: 2 }, target);
    vc.add(new Composer({ ...DEFAULT_COMPOSER_SETTINGS }));
    vc.update(-1, 0);
    target.position.set(1, 0, 10);
    vc.update(0.1, 0.1);
    const [x] = screenOf(vc.state, target.position);
    expect(x).toBeGreaterThan(0.5);
    for (let i = 0; i < 100; i++) vc.update(0.05, 0.15 + i * 0.05);
    expect(screenOf(vc.state, target.position)[0]).toBeCloseTo(0.5, 2);
  });
});

describe("group composer", () => {
  it("zooms so the group fills the framing size, within its field of view limits", () => {
    const g = new TargetGroup("g");
    const a = new Pose("a");
    const b = new Pose("b");
    a.position.set(-2, 0, 10);
    b.position.set(2, 0, 10);
    g.members = [
      { target: a, weight: 1, radius: 0.5 },
      { target: b, weight: 1, radius: 0.5 },
    ];
    g.refresh();
    const vc = new VirtualCamera("c", 10, new Pose(), { fov: 60, aspect: 2 }, g);
    vc.add(
      new GroupComposer({
        ...DEFAULT_COMPOSER_SETTINGS,
        groupFramingSize: 1,
        framingMode: 2,
        frameDamping: 2,
        adjustmentMode: 0,
        maxDollyIn: 5000,
        maxDollyOut: 5000,
        minimumDistance: 6,
        maximumDistance: 5000,
        minimumFov: 3,
        maximumFov: 80,
      }),
    );
    vc.update(-1, 0);
    // 5 wide (with radii) on a 2:1 screen: 2.5 high at ~10 away
    expect(vc.state.lens.fov).toBeGreaterThan(13);
    expect(vc.state.lens.fov).toBeLessThan(16);
    expect(screenOf(vc.state, g.position)[0]).toBeCloseTo(0.5, 2);
  });
});

describe("brain", () => {
  it("blends to a higher priority camera over its default blend", () => {
    const brain = new Brain({ style: BlendStyle.Linear, time: 2 });
    const a = new VirtualCamera("a", 10, new Pose());
    const bPose = new Pose();
    bPose.position.set(4, 0, 0);
    const b = new VirtualCamera("b", 20, bPose);
    brain.enable(a);
    brain.update(-1, 0);
    expect(brain.state.rawPosition.x).toBe(0);
    brain.enable(b);
    brain.update(1, 1);
    expect(brain.isBlending).toBe(true);
    expect(brain.state.rawPosition.x).toBeCloseTo(2);
    brain.update(1, 2);
    expect(brain.state.rawPosition.x).toBeCloseTo(4);
    expect(brain.activeCamera).toBe(b);
  });
  it("lets an override frame win, blending from what is under it", () => {
    const brain = new Brain({ style: BlendStyle.Cut, time: 0 });
    const a = new VirtualCamera("a", 10, new Pose());
    const pose = new Pose();
    pose.position.set(10, 0, 0);
    const shot = new VirtualCamera("shot", 0, pose);
    brain.enable(a);
    brain.update(-1, 0);
    const id = brain.setOverride(-1, null, shot, 0.25, 0.1);
    brain.update(0.1, 0.1);
    expect(brain.state.rawPosition.x).toBeCloseTo(2.5);
    brain.setOverride(id, null, shot, 1, 0.1);
    brain.update(0.1, 0.2);
    expect(brain.state.rawPosition.x).toBeCloseTo(10);
    brain.releaseOverride(id);
    brain.update(0.1, 0.3);
    expect(brain.state.rawPosition.x).toBeCloseTo(0);
  });
});

describe("blend list", () => {
  it("holds the first camera, then blends to the next", () => {
    const brain = new Brain({ style: BlendStyle.Cut, time: 0 });
    const list = new BlendListCamera("list", 50);
    const pa = new Pose();
    const pb = new Pose();
    pb.position.set(0, 0, 6);
    const ca = new VirtualCamera("a", 0, pa);
    const cb = new VirtualCamera("b", 0, pb);
    ca.parent = list;
    cb.parent = list;
    list.instructions = [
      { camera: ca, hold: 0.2, blend: { style: BlendStyle.Cut, time: 0 } },
      { camera: cb, hold: 0, blend: { style: BlendStyle.Linear, time: 2 } },
    ];
    brain.enable(list);
    brain.update(-1, 0);
    expect(brain.state.rawPosition.z).toBe(0);
    brain.update(0.1, 0.1);
    expect(brain.state.rawPosition.z).toBe(0);
    brain.update(0.15, 0.25); // past the hold: b goes live, blending over 2 s
    expect(list.liveChild).toBe(cb);
    // the blend counts its first frame's time too
    brain.update(1, 1.25);
    expect(brain.state.rawPosition.z).toBeCloseTo((1.15 / 2) * 6);
    brain.update(1, 2.25);
    expect(brain.state.rawPosition.z).toBeCloseTo(6);
  });
});

describe("dolly path", () => {
  it("rides a straight path in distance units", () => {
    const p = new DollyPath(
      new Pose(),
      [
        { position: v(0, 0, 0), tangent: v(0, 0, 1), roll: 0 },
        { position: v(0, 0, 3), tangent: v(0, 0, 1), roll: 0 },
      ],
      false,
      20,
    );
    expect(p.pathLength).toBeCloseTo(3, 2);
    const cart = new DollyCart(new Pose(), p, 0, 1, PositionUnits.Distance);
    cart.update(1.5);
    expect(cart.transform.position.z).toBeCloseTo(1.5, 2);
    expect(fwdOf(cart.transform.rotation).z).toBeCloseTo(1);
  });
});

describe("noise and shake", () => {
  it("Perlin noise stays in 0..1 and is 0.5 at lattice points", () => {
    expect(perlin(3, 0)).toBeCloseTo(0.5);
    for (let x = 0; x < 10; x += 0.37) {
      const n = perlin(x, 0);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }
  });
  it("a perlin component with zero gain changes nothing", () => {
    const vc = new VirtualCamera("c", 1, new Pose());
    vc.add(new MultiChannelPerlin({ position: [[{ frequency: 1, amplitude: 1, constant: false }, { frequency: 1, amplitude: 1, constant: false }, { frequency: 1, amplitude: 1, constant: false }]], orientation: [] }, 0, 1, () => 0.3));
    vc.update(-1, 0);
    vc.update(0.1, 0.1);
    expect(vc.state.positionCorrection.length()).toBe(0);
  });
  it("a shake path ends at rest and fits its duration", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const p = shakePath(v(0.5, 0.5, 0.5), 0.8, 30, 90, rnd);
    expect(p.legs.length).toBe(24);
    expect(p.legs.reduce((a, b) => a + b, 0)).toBeCloseTo(0.8);
    expect([...p.to[p.to.length - 1]!]).toEqual([0, 0, 0]);
    expect(Math.hypot(...p.to[0]!)).toBeCloseTo(Math.hypot(0.5, 0.5, 0.5));
  });
  it("shakes the battle camera and settles; a weaker shake does not cut a stronger one", () => {
    const motion = new Motion();
    const shake = new BattleShake(motion, () => 0.5);
    const vc = new VirtualCamera("c", 1, new Pose());
    vc.extensions.push(new ShakeExtension(shake));
    shake.shake(2);
    motion.update(0.05);
    expect(shake.offset.length()).toBeGreaterThan(0);
    shake.damage(true);
    motion.update(0.05);
    expect(shake.offset.length()).toBeGreaterThan(0);
    motion.update(1);
    expect(shake.offset.length()).toBeCloseTo(0);
    shake.shake(2);
    motion.update(0.05);
    vc.update(-1, 0);
    expect(vc.state.rawPosition.length()).toBeCloseTo(shake.offset.length());
  });
});
