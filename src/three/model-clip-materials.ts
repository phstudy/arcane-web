// The material values a model's clips drive (a float or a colour channel of a material property, on a renderer the
// model draws itself), as the engine animates them: after the model's mixer has posed it, each value goes onto its
// renderer's material property stack (shared with what else sets that renderer's properties, e.g. a sequence's
// material actions), so the clip's value holds while the clip drives it.
import type * as THREE from "three";
import { ClipMaterialValues, materialStackOf } from "./material-stack";
import { unitRenderer, type Unit } from "./unit";

export class ModelClipMaterials {
  /** per renderer node: its clip values (null: the node draws nothing of the model) */
  private readonly renderers = new Map<number, ClipMaterialValues | null>();

  constructor(private readonly unit: Pick<Unit, "object3d" | "floats">) {}

  /** Sets the values the mixer last posed (call after the mixer's update). */
  apply(): void {
    for (const f of this.unit.floats ?? []) {
      if (f.drive.kind !== "material") continue;
      const value = f.object.userData[f.key] as unknown;
      if (typeof value !== "number") continue;
      this.of(f.node)?.set(f.drive.hash, f.drive.channel, value);
    }
  }

  private of(node: number): ClipMaterialValues | null {
    let r = this.renderers.get(node);
    if (r !== undefined) return r;
    const holder: THREE.Object3D | undefined = unitRenderer(this.unit, node);
    r = holder ? new ClipMaterialValues(materialStackOf(holder), () => [holder]) : null;
    this.renderers.set(node, r);
    return r;
  }
}
