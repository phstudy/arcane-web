// The squad select's 3D stage under the squad view (three/squad-world.ts): the squad's units stand on the hall's slot
// markers as their detail models, and each unit slot of the view (its side info: stats, leader, health) stands where
// its marker shows on screen; the slot's stand-in card is kept for taps but not drawn. A squad raised to its best (the
// friendly brawl's UNLEASH) gets the view's bolster effects on each slot with a unit.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { detailPrefab, SQUAD_SCENE_BUNDLE, unitBundleOf } from "../content/plain";
import type { Matrix } from "../ui/layout";
import type { UiNode } from "../ui/tree";
import { buildUnit } from "../three/unit";
import { SquadWorld } from "../three/squad-world";
import { postPrograms } from "../three/unity-post";
import { SLOT } from "./squad-bindings";

/** a card drawn fully transparent (kept for taps) */
const INVISIBLE = { kind: "CanvasGroup", type: "CanvasGroup", enabled: true, alpha: 0, ignoreParentGroups: false } as const;

/** the slot's side info (stats button, leader mark, health bar) */
const SIDE = "Side Container";

/**
 * Puts each slot's pivot on its marker's screen point, and its side info at the marker's height (the side info keeps
 * its place across the slot, its own pivot level with the slot's: the game places it so, whatever height the prefab
 * gives it in the slot). `parent`: the last layout's matrix of the slots' container (its rect space, y down, to canvas
 * pixels). Returns whether any slot moved (the view needs another layout).
 */
export function placeSlots(slots: readonly UiNode[], parent: Matrix, project: (slot: number) => { x: number; y: number } | null): boolean {
  const [a, , , d, e, f] = parent;
  let moved = false;
  slots.forEach((node, i) => {
    const p = project(i);
    const r = node.rect;
    if (!p || !r) return;
    const side = node.children.find((c) => c.name === SIDE);
    const sr = side?.rect;
    if (side && sr && sr.anchorMin.y === sr.anchorMax.y) {
      // the side info's pivot at the slot's pivot height (its anchor's height on the slot's rect below it)
      const y = r.sizeDelta.y * (r.pivot.y - sr.anchorMin.y);
      if (Math.abs(sr.anchoredPosition.y - y) >= 0.01) {
        side.rect = { ...sr, anchoredPosition: { x: sr.anchoredPosition.x, y } };
        moved = true;
      }
    }
    const at = { x: (p.x - e) / a, y: -(p.y - f) / d };
    if (r.anchorMin.x === 0 && r.anchorMin.y === 1 && r.anchorMax.x === 0 && r.anchorMax.y === 1 && Math.abs(r.anchoredPosition.x - at.x) < 0.01 && Math.abs(r.anchoredPosition.y - at.y) < 0.01) return;
    node.rect = { ...r, anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, anchoredPosition: at };
    moved = true;
  });
  return moved;
}

/** The stage of one squad select: `canvas` under the view's. */
export class SquadStage {
  readonly world: SquadWorld;
  private shown: (bigint | null)[] = [];
  private disposed = false;
  private loading: Promise<void> | null = null;

  constructor(
    private readonly session: Session,
    canvas: HTMLCanvasElement,
  ) {
    this.world = new SquadWorld(canvas);
  }

  /** Loads the hall (once). */
  load(): Promise<void> {
    this.loading ??= Promise.all([this.session.assets.squadScene(SQUAD_SCENE_BUNDLE), postPrograms(this.session.assets)]).then(([d, post]) => {
      if (!this.disposed) this.world.show(d, post);
    });
    return this.loading;
  }

  get ready(): boolean {
    return this.world.shown;
  }

  /** Shows the squad's units (by slot; null: empty), loading the models that changed. */
  async setSquad(gd: Gamedata, units: readonly (bigint | null)[]): Promise<void> {
    await this.load();
    await Promise.all(
      units.map(async (id, slot) => {
        if (this.shown[slot] === id) return;
        this.shown[slot] = id;
        if (id === null) return this.world.setUnit(slot, null, null);
        const def = gd.byId("unit").get(Number(id));
        const prefab = detailPrefab((def ?? {}) as { prefab?: string });
        try {
          const [stage, data] = await Promise.all([this.session.assets.unitStage(unitBundleOf(prefab), prefab.slice(prefab.indexOf("/") + 1)), this.session.assets.unit(prefab)]);
          if (this.disposed || this.shown[slot] !== id) return;
          this.world.setUnit(slot, buildUnit(data, this.world.env), stage);
        } catch (e) {
          console.warn(`squad model ${prefab}:`, e);
        }
      }),
    );
  }

  /**
   * The view's bolster effects (`keys`: Assets.effectObject keys) on each slot of `slots`, each playing from now until
   * the stage goes.
   */
  async bolster(keys: readonly string[], slots: readonly number[]): Promise<void> {
    await this.load();
    const data = await Promise.all(keys.map((k) => this.session.assets.effectObject(k)));
    if (this.disposed) return;
    for (const slot of slots) for (const d of data) this.world.addSlotEffect(slot, d);
  }

  /** Hides the slots' stand-in cards (the models show instead); whether any was still shown. */
  static hideCards(slots: readonly UiNode[]): boolean {
    let hid = false;
    for (const s of slots) {
      const card = s.children.find((c) => c.name === SLOT.card);
      if (!card) continue;
      const group = card.component("CanvasGroup");
      if (!group) card.components.unshift({ ...INVISIBLE });
      else if (group.alpha !== 0) group.alpha = 0;
      else continue;
      hid = true;
    }
    return hid;
  }

  dispose(): void {
    this.disposed = true;
    this.world.dispose();
  }
}
