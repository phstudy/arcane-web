// A raid's showcase scene behind its summary: the phase groups' objects show only in their phase (none without a raid
// status), the camera films through its lens from where its objects' motions turn it, the parts under a motion move.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { extractArena } from "../../src/content/arena";
import type { RaidShowcaseData } from "../../src/content/raid-showcase";
import { World } from "../../src/content/world";
import { DEATH_DELAY_S, ENEMY, enemyAnimState, filmSlots, RaidShowcaseWorld, switchedShown } from "../../src/three/raid-showcase-world";
import { unitBundle } from "../support/make-unit";

async function data(): Promise<RaidShowcaseData> {
  const bytes = unitBundle({ hierarchy: true });
  const world = new World(async (n) => (n === "unit_test" ? bytes : null));
  const arena = await world.withBundle("unit_test", () => extractArena(world, "unit_test"));
  return {
    arena,
    camera: { position: [0, 0, -10], quaternion: [0, 0, 0, 1], lens: { fov: 30, physical: null }, near: 0.3, far: 100, clearColor: [0, 0, 0, 0], motions: [0] },
    // the camera turns about the world's up through the origin at 90° a second
    motions: [{ kind: "spin", pivot: [0, 0, 0], speed: 90 }],
    // the model lies under the first switched object; the static quad turns with the camera
    parts: [
      { kind: "model", index: 0, motions: [], switched: [0] },
      { kind: "mesh", index: 0, motions: [0], switched: [] },
    ],
    switched: ["tier_01", "tier_02"],
    phases: [
      { phase: 0, objects: [0] },
      { phase: 1, objects: [1] },
    ],
    enemies: [],
  };
}

describe("the phase groups", () => {
  test("each group's objects show iff the raid is in its phase, in group order; without a status none shows", () => {
    const d = { switched: ["a", "b", "c"], phases: [{ phase: 0, objects: [0, 2] }, { phase: 1, objects: [1, 2] }] };
    expect(switchedShown(d, 0)).toEqual([true, false, false]); // c: the later group (phase 1) switched it off
    expect(switchedShown(d, 1)).toEqual([false, true, true]);
    expect(switchedShown(d, null)).toEqual([false, false, false]);
    // an object no group names shows
    expect(switchedShown({ switched: ["a"], phases: [] }, 0)).toEqual([true]);
  });
});

describe("the showcase world", () => {
  test("shows the model of the raid's phase only", async () => {
    const w = new RaidShowcaseWorld(null);
    w.show(await data(), null);
    expect(w.modelShown("model")).toBe(false); // no status yet
    w.setPhase(0);
    expect(w.modelShown("model")).toBe(true);
    w.setPhase(1);
    expect(w.modelShown("model")).toBe(false);
    w.dispose();
  });

  test("the camera and the parts under a motion turn with it; the camera keeps its lens", async () => {
    const w = new RaidShowcaseWorld(null);
    w.resize(200, 100);
    w.show(await data(), null);
    w.render(0);
    expect(w.camera.position.toArray().map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([0, 0, -10]);
    expect(w.camera.fov).toBeCloseTo(30);
    w.render(1);
    // a Unity turn of +90° takes -z to -x; mirrored that is +x
    expect(w.camera.position.toArray().map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([10, 0, 0]);
    // it still looks at the pivot
    const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(w.camera.quaternion);
    expect(ahead.toArray().map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([-1, 0, 0]);
    w.dispose();
  });
});

describe("a scene filming only into render textures", () => {
  test("its render textures lie side by side at their own sizes, a new row past 4096 pixels", () => {
    const t = (name: string, width = 500, height = 650) => ({ name, width, height });
    expect(filmSlots([t("A"), t("B"), t("C", 400, 700)])).toEqual({
      slots: [
        { name: "A", x: 0, y: 0, w: 500, h: 650 },
        { name: "B", x: 500, y: 0, w: 500, h: 650 },
        { name: "C", x: 1000, y: 0, w: 400, h: 700 },
      ],
      width: 1400,
      height: 700,
    });
    const wide = filmSlots([t("A", 3000), t("B", 2000), t("C", 1000)]);
    expect(wide.slots.map((s) => [s.x, s.y])).toEqual([[0, 0], [0, 650], [2000, 650]]);
    expect([wide.width, wide.height]).toEqual([3000, 1300]);
  });

  test("without a screen camera the world keeps a slot per render texture; one with a camera keeps none", async () => {
    const d = await data();
    const targets = [{ name: "HydrosTexture", width: 500, height: 650, wrapU: "clamp" as const, wrapV: "clamp" as const }, { name: "PyrosTexture", width: 500, height: 650, wrapU: "clamp" as const, wrapV: "clamp" as const }];
    const filming = new RaidShowcaseWorld(null);
    filming.show({ ...d, camera: null, arena: { ...d.arena, renderTargets: targets } }, null);
    expect(filming.slots.map((s) => [s.name, s.x])).toEqual([["HydrosTexture", 0], ["PyrosTexture", 500]]);
    filming.dispose();
    const screen = new RaidShowcaseWorld(null);
    screen.show({ ...d, arena: { ...d.arena, renderTargets: targets } }, null);
    expect(screen.slots).toEqual([]);
    screen.dispose();
  });
});

describe("a non-sequential raid's enemies staged", () => {
  // the model stands under an enemy's selection effect; the scene has no phase groups
  const staged = async (): Promise<RaidShowcaseData> => ({
    ...(await data()),
    parts: [{ kind: "model", index: 0, motions: [], switched: [0] }],
    switched: ["select_vfx"],
    phases: [],
    enemies: [
      { definitionId: "7", model: 0, idle: -1, select: 0, death: -1, volume: "defeat" },
      { definitionId: "8", model: -1, idle: -1, select: -1, death: -1, volume: "defeat8" },
    ],
  });

  test("the animation state for each enemy state", () => {
    expect(enemyAnimState(ENEMY.alive | ENEMY.select)).toBe("lobby_select");
    expect(enemyAnimState(ENEMY.alive | ENEMY.select | ENEMY.idle)).toBe("lobby_select_idle");
    expect(enemyAnimState(ENEMY.alive | ENEMY.deselect)).toBe("lobby_deselect");
    expect(enemyAnimState(ENEMY.alive | ENEMY.deselect | ENEMY.idle)).toBe("lobby_idle");
    expect(enemyAnimState(ENEMY.dead)).toBe("lobby_defeated");
    expect(enemyAnimState(ENEMY.firstDeath)).toBe("lobby_death");
  });

  test("the selection effect shows while selected; a defeated one's volume is full at once", async () => {
    const w = new RaidShowcaseWorld(null);
    w.show(await staged(), null);
    w.setPhase(null);
    w.enemyState("7", ENEMY.alive | ENEMY.select);
    expect(w.modelShown("model")).toBe(true);
    w.enemyState("7", ENEMY.alive | ENEMY.deselect);
    expect(w.modelShown("model")).toBe(false);
    w.enemyState("8", ENEMY.dead);
    expect(w.defeatWeight("8")).toBe(1);
    w.dispose();
  });

  test("first defeats play one after another; each volume fades in after the death's delay", async () => {
    const w = new RaidShowcaseWorld(null);
    w.show(await staged(), null);
    w.render(10);
    w.enemyState("7", ENEMY.firstDeath, true);
    w.enemyState("8", ENEMY.firstDeath, true);
    w.render(10 + DEATH_DELAY_S * 0.5);
    expect(w.defeatWeight("7")).toBe(0);
    w.render(10 + DEATH_DELAY_S * 1.5); // 7 half in; 8's death began at 10 + delay
    expect(w.defeatWeight("7")).toBeCloseTo(0.5);
    expect(w.defeatWeight("8")).toBe(0);
    w.render(10 + DEATH_DELAY_S * 2.5);
    expect(w.defeatWeight("7")).toBe(1);
    expect(w.defeatWeight("8")).toBeCloseTo(0.5);
    w.dispose();
  });
});
