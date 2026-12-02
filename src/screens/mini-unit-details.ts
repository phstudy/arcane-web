// The enemy's mini details (ui_view_miniunitdetailsview), held open by a long press on an enemy card of a battle's
// details (a campaign node's or a tower floor's): the enemy's card as the details show it, its role (icon and name;
// both clear when it has none), its name and its primary categories. It shows once the press has lasted as long as the
// card's press handler asks (its long-press time) and goes when the press ends; a press that showed it is no tap.
// Paths start below the view's root and were read from the v29 prefab.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { EnemyUnitPreview } from "../gen/serverproto_pb";
import { motion } from "../motion/clock";
import type { Sequence, Tween } from "../motion/tween";
import { within } from "../ui/hit";
import { refNode, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { bindCard, type RosterCard, type RosterLook } from "./roster-bindings";
import { categoriesOf, lookupSprite } from "./unit-details-bindings";
import { exposeForTests, type Scene } from "./view-canvas";
import { fetchMissingImages } from "./view-parts";

declare global {
  interface Window {
    /** the enemy's mini details while a long press holds them, on pages opened with ?e2e */
    __arcaneMiniUnit?: { name: string; role: string; categories: string } | null;
  }
}

export const MINI_UNIT_VIEW = "ui_view_miniunitdetailsview";
export const MINI_UNIT_TABLES = ["unit", "unitCategory"];
const F = "_serializedFields.";
const field = (tree: UiTree, name: string): UiNode => refNode(tree.root, tree.root, `${F}${name}`) ?? tree.root.find(`<no field ${name}>`);

/** the press handler's long-press time of a card (seconds), as its prefab sets it */
export function longPressSeconds(card: UiNode): number | null {
  const s = card.components.find((c) => c.numberRefs?._longPressDurationSec !== undefined)?.numberRefs?._longPressDurationSec;
  return s === undefined ? null : s;
}

/** An enemy as the mini details show it. */
export interface MiniUnit {
  card: RosterCard;
  name: string;
  role: { label: string; icon: string } | null;
  categories: string;
}

export function miniUnit(preview: EnemyUnitPreview, card: RosterCard, gd: Gamedata, loc: Pick<Loc, "t">): MiniUnit {
  const def = gd.byId("unit").get(Number(preview.contentId)) ?? {};
  const role = categoriesOf(gd, def, "ROLE")[0];
  return {
    card,
    name: loc.t(preview.nameKey),
    role: role ? { label: loc.t(String(role.nameKey ?? "")), icon: String(role.icon ?? "") } : null,
    categories: categoriesOf(gd, def, "PRIMARY")
      .map((c) => loc.t(String(c.nameKey ?? "")))
      .join(loc.t("LIST_SEPARATOR")),
  };
}

export function applyMiniUnitBindings(tree: UiTree, m: MiniUnit, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  bindCard(field(tree, "UnitListItem"), m.card, look, icons);
  const roleIcon = field(tree, "RoleIcon");
  const roleLabel = field(tree, "RoleLabel");
  // no role: the icon and its name stay, clear
  for (const n of [roleIcon, roleLabel]) {
    const g = n.components.find((c) => c.kind === "Image" || c.kind === "Text");
    if (g && "color" in g) g.color = [g.color[0], g.color[1], g.color[2], m.role ? 1 : 0];
  }
  if (m.role) {
    const img = roleIcon.component("Image");
    const sprite = lookupSprite(tree.root, `${F}UnitRoleSpriteLookup`, m.role.icon);
    if (img && sprite) img.sprite = sprite;
    setText(roleLabel, m.role.label);
  }
  setText(field(tree, "NameLabel"), m.name);
  setText(field(tree, "CategoriesLabel"), m.categories);
}

/** what the details screen gives the hold: its scene, its canvas, and the enemy cards on it with their enemies */
export interface EnemyHoldHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  draw(): void;
  play<T extends Tween>(t: T): T;
  hitsIn(tree: number, x: number, y: number): readonly UiNode[];
  /** the details' tree index, and its enemy cards (the boss card included) with what each shows */
  cards(): { tree: number; cards: { node: UiNode; preview: EnemyUnitPreview; card: RosterCard }[] } | null;
}

/** A long press on an enemy card holds its mini details open (the press handler's time first). */
export class EnemyHold {
  private timer: Sequence | null = null;
  private tree: UiTree | null = null;
  private shown = false;
  /** the press showed the details: its tap does nothing */
  private fired = false;
  private pressing = 0;

  constructor(
    private readonly session: Pick<Session, "assets" | "gamedata" | "loc">,
    private readonly host: EnemyHoldHost,
    private readonly look: () => RosterLook,
    private readonly icons: () => ReadonlyMap<string, ImageRef>,
  ) {}

  press(x: number, y: number): void {
    this.fired = false;
    const press = ++this.pressing;
    const at = this.host.cards();
    if (!at) return;
    const on = this.host.hitsIn(at.tree, x, y);
    const hit = at.cards.find((c) => c.node.active && within(c.node, on as UiNode[]));
    const seconds = hit ? longPressSeconds(hit.node) : null;
    if (!hit || seconds === null) return;
    this.timer?.kill();
    this.timer = this.host.play(motion.sequence("unscaled").appendInterval(seconds).onCompleted(() => void this.show(press, hit.preview, hit.card)));
  }

  private async show(press: number, preview: EnemyUnitPreview, card: RosterCard): Promise<void> {
    if (press !== this.pressing) return;
    this.fired = true;
    const [tree, gd] = await Promise.all([this.tree ?? this.session.assets.prefab(MINI_UNIT_VIEW), this.session.gamedata(...MINI_UNIT_TABLES)]);
    this.tree = tree;
    const scene = this.host.scene;
    if (press !== this.pressing || !scene) return;
    const m = miniUnit(preview, card, gd, this.session.loc);
    applyMiniUnitBindings(tree, m, this.look(), this.icons());
    await fetchMissingImages(this.session.assets, scene, [tree]);
    if (press !== this.pressing || this.shown) return;
    scene.trees.push(tree);
    this.shown = true;
    if (exposeForTests()) window.__arcaneMiniUnit = { name: textOf(field(tree, "NameLabel")), role: m.role ? textOf(field(tree, "RoleLabel")) : "", categories: textOf(field(tree, "CategoriesLabel")) };
    this.host.draw();
  }

  /** the press ended: the details go */
  release(): void {
    this.pressing++;
    this.timer?.kill();
    this.timer = null;
    const scene = this.host.scene;
    if (!this.shown || !scene || !this.tree) return;
    const i = scene.trees.lastIndexOf(this.tree);
    if (i >= 0) scene.trees.splice(i, 1);
    this.shown = false;
    if (exposeForTests()) window.__arcaneMiniUnit = null;
    this.host.invalidate();
  }

  /** the press that just ended showed the details (its tap does nothing) */
  get tookTap(): boolean {
    return this.fired;
  }

  dispose(): void {
    this.pressing++;
    this.timer?.kill();
    if (exposeForTests()) delete window.__arcaneMiniUnit;
  }
}
