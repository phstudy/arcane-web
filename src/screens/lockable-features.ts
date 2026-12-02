// A view's lockable features: the LockableFeature components its own list (UiLockableFeatures) names. Each names a
// lockable feature; while the player has not unlocked it, its lock icon draws and its locked part shows; once unlocked,
// the icon is off and its unlocked part shows. (The feature's red badge stays with the badge model; the faded icon
// material of a locked feature is not drawn.)
import { featureUnlocked } from "../content/lockable-features";
import type { Player } from "../gen/serverproto_pb";
import { refNode, setActive, type UiNode, type UiTree } from "../ui/tree";

const LIST = "_serializedFields.UiLockableFeatures.";

/** The view's listed lockable features (their nodes), in the list's order. */
export function lockableFeatures(view: UiTree): UiNode[] {
  const root = view.root;
  return root.components
    .flatMap((c) => Object.keys(c.nodeRefs ?? {}))
    .filter((k) => k.startsWith(LIST))
    .sort((a, b) => Number(a.slice(LIST.length)) - Number(b.slice(LIST.length)))
    .map((k) => refNode(root, root, k))
    .filter((n): n is UiNode => !!n);
}

/** the unlocked parts of features the player has locked: data bound later must not show them */
const lockedAway = new WeakSet<UiNode>();

/**
 * Shows (or hides) a lockable feature's unlocked part as the data bound into it says, unless its feature is locked:
 * a locked feature's unlocked part stays hidden (bindLockableFeatures decides it).
 */
export function showUnlockedPart(node: UiNode, on: boolean): void {
  setActive(node, on && !lockedAway.has(node));
}

/** Shows each listed lockable feature of the view locked or unlocked as the player has it. */
export function bindLockableFeatures(view: UiTree, player: Pick<Player, "unlockedFeatures" | "disabledFeatures">): void {
  const root = view.root;
  for (const node of lockableFeatures(view)) {
    const c = node.components.find((x) => x.type === "LockableFeature");
    if (!c) continue;
    const unlocked = featureUnlocked(player, c.numberRefs?._lockableFeature ?? 0);
    const icon = refNode(root, node, "_lockIcon");
    // the icon's graphic itself (enabled or not: a later bind may turn it back on)
    const graphic = icon?.components.find((g) => g.kind === "Image" || g.kind === "RawImage");
    if (graphic) graphic.enabled = !unlocked;
    const locked = refNode(root, node, "_lockedContainer");
    if (locked) setActive(locked, !unlocked);
    const open = refNode(root, node, "_unlockedContainer");
    if (open) {
      setActive(open, unlocked);
      if (unlocked) lockedAway.delete(open);
      else lockedAway.add(open);
    }
  }
}
