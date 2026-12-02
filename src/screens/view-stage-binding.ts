// A view's nodes tied to its 3D stage (three/view-stage.ts) for its sequences (view-sequencer.ts): a node of the view
// that is a plain Transform (not a RectTransform: an object of the view's world space, its hands, a card) is the
// stage's object of the same path, in the tree mapped to the view or to the prefab copy holding the node; the effect
// objects a sequence makes are spawned on the stage. 2D nodes stay the view's own.
import type { EffectObject, SequenceNode } from "../battle/sequence";
import type { StageTree, ViewStage } from "../three/view-stage";
import type { UiNode } from "../ui/tree";
import type { ViewStageBinding } from "./view-sequencer";

interface Mapped {
  root: UiNode;
  tree: StageTree;
  /** each node's path below the root ("" the root itself), made when first asked */
  paths: Map<UiNode, string> | null;
}

export class StageBinding implements ViewStageBinding {
  private readonly mapped: Mapped[] = [];

  constructor(
    readonly stage: ViewStage,
    private readonly effects: { spawn(key: string): EffectObject | null } | null = null,
  ) {}

  /** the nodes below `root` (a view's root, or a prefab copy's) are the objects of `tree` */
  map(root: UiNode, tree: StageTree): void {
    this.unmap(tree);
    this.mapped.push({ root, tree, paths: null });
  }

  unmap(tree: StageTree): void {
    const i = this.mapped.findIndex((m) => m.tree === tree);
    if (i >= 0) this.mapped.splice(i, 1);
  }

  node(n: UiNode): SequenceNode | null {
    if (n.rect) return null;
    // copies are mapped after the view: the latest mapping holding the node wins
    for (let i = this.mapped.length - 1; i >= 0; i--) {
      const m = this.mapped[i]!;
      const path = (m.paths ??= pathsBelow(m.root)).get(n);
      if (path === undefined) continue;
      const at = m.tree.find(path);
      return at >= 0 ? m.tree.node(at) : null;
    }
    return null;
  }

  read(): void {
    this.stage.readHanded();
  }

  write(): void {
    this.stage.writeHanded();
  }

  spawn(key: string): EffectObject | null {
    return this.effects?.spawn(key) ?? null;
  }
}

function pathsBelow(root: UiNode): Map<UiNode, string> {
  const out = new Map<UiNode, string>();
  const walk = (n: UiNode, path: string) => {
    out.set(n, path);
    for (const c of n.children) walk(c, path ? `${path}/${c.name}` : c.name);
  };
  walk(root, "");
  return out;
}
