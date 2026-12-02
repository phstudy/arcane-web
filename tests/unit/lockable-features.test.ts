import { describe, expect, it } from "vitest";
import { bindLockableFeatures, lockableFeatures, showUnlockedPart } from "../../src/screens/lockable-features";
import { UiNode, type UiComponent, type UiTree } from "../../src/ui/tree";

const image = (): UiComponent => ({ type: "Image", enabled: true, kind: "Image", sprite: null, color: [1, 1, 1, 1], imageType: 0, fillMethod: 4, fillAmount: 1, fillOrigin: 0, fillClockwise: true, preserveAspect: false, fillCenter: true, ppuMul: 1, slicedFill: false }) as UiComponent;
const node = (name: string, components: UiComponent[] = [], children: UiNode[] = [], refIds: string[] = []) => new UiNode({ name, active: true, rect: null, components, children, refIds });
const feature = (id: number, refs: Record<string, string>): UiComponent => ({ type: "LockableFeature", enabled: true, kind: "Other", numberRefs: { _lockableFeature: id }, nodeRefs: refs }) as UiComponent;

/** a view listing two lockable features: an exchange lock icon (feature 16) and a mode with locked / unlocked parts (2) */
function view(): UiTree {
  const lock = node("Shipment Lock", [image(), feature(16, { _lockIcon: "lock" })], [], ["lock", "f0"]);
  const mode = node("Pvp", [feature(2, { _lockedContainer: "locked", _unlockedContainer: "open" })], [node("Locked", [], [], ["locked"]), node("Unlocked", [], [], ["open"])], ["f1"]);
  const root = node("View", [{ type: "ViewMonoBehaviour", enabled: true, kind: "Other", nodeRefs: { "_serializedFields.UiLockableFeatures.1": "f1", "_serializedFields.UiLockableFeatures.0": "f0" } } as UiComponent], [lock, mode]);
  return { root, prefabs: {} } as unknown as UiTree;
}

describe("lockable features", () => {
  it("lists the view's lockable features in the list's order", () => {
    expect(lockableFeatures(view()).map((n) => n.name)).toEqual(["Shipment Lock", "Pvp"]);
  });
  it("draws the lock and the locked part while the feature is locked", () => {
    const v = view();
    bindLockableFeatures(v, { unlockedFeatures: [], disabledFeatures: [] });
    expect(v.root.find("Shipment Lock").components.find((c) => c.kind === "Image")?.enabled).toBe(true);
    expect([v.root.find("Pvp/Locked").active, v.root.find("Pvp/Unlocked").active]).toEqual([true, false]);
  });
  it("hides the lock and shows the unlocked part once unlocked", () => {
    const v = view();
    bindLockableFeatures(v, { unlockedFeatures: [16n, 2n], disabledFeatures: [] });
    expect(v.root.find("Shipment Lock").components.find((c) => c.kind === "Image")?.enabled).toBe(false);
    expect([v.root.find("Pvp/Locked").active, v.root.find("Pvp/Unlocked").active]).toEqual([false, true]);
  });
});

describe("lockable features, bound again", () => {
  it("turns the lock back on when the feature is locked again", () => {
    const v = view();
    bindLockableFeatures(v, { unlockedFeatures: [16n], disabledFeatures: [] });
    bindLockableFeatures(v, { unlockedFeatures: [], disabledFeatures: [16n] });
    expect(v.root.find("Shipment Lock").components.find((c) => c.kind === "Image")?.enabled).toBe(true);
  });
});

describe("data bound into a feature's unlocked part", () => {
  it("shows it only while the feature is unlocked (a locked tile's timer stays hidden)", () => {
    const v = view();
    bindLockableFeatures(v, { unlockedFeatures: [], disabledFeatures: [] });
    showUnlockedPart(v.root.find("Pvp/Unlocked"), true);
    expect([v.root.find("Pvp/Locked").active, v.root.find("Pvp/Unlocked").active]).toEqual([true, false]);
    bindLockableFeatures(v, { unlockedFeatures: [2n], disabledFeatures: [] });
    showUnlockedPart(v.root.find("Pvp/Unlocked"), false);
    expect(v.root.find("Pvp/Unlocked").active).toBe(false);
    showUnlockedPart(v.root.find("Pvp/Unlocked"), true);
    expect(v.root.find("Pvp/Unlocked").active).toBe(true);
  });
});
