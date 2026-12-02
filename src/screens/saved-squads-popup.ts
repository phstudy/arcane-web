// The saved teams popup over the squad select (saved-squads.ts holds its rules and bindings): opened from SAVED
// TEAMS once the feature is open, scrolled by drag or wheel, closed by its close button or a tap outside its window.
// SAVE goes out once (set_squad_selection under the saved game mode and the row's slot) and changes the player
// through the session; over a held slot a dialog asks first. SELECT hands the loaded squad to the squad select.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import type { Gamedata } from "../content/gamedata";
import { SetPlayerSquadSelectionRequestSchema, SetPlayerSquadSelectionResponseSchema } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import type { LaidOut } from "../ui/layout";
import { VerticalScroll } from "../ui/scroll";
import { tappedOutside } from "../ui/hit";
import type { UiNode, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { dialogTree, questionTap } from "./confirm-dialog";
import { applyDialogBindings } from "./guide-dialog";
import { motionNow } from "../motion/clock";
import { rosterCards, type RosterLook } from "./roster-bindings";
import { applySavedSquadsBindings, loadedSquad, SAVED, SAVED_FEATURE, SAVED_GAME_MODE, SAVED_SQUADS_VIEW, savedButtonAt, savedRows, savedTap, savedTexts, type SavedRow } from "./saved-squads";
import type { Squad } from "./squad-target";
import { plainText } from "./squad-bindings";
import { isVip } from "./unit-upgrades";
import { sceneImages, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

/** what the popup needs of the squad select */
export interface SavedHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  notice(text: string): void;
  /** the squad select's squad now */
  squad(): Squad;
  /** what the battle lets in: the units and spells SELECT may put in, and the slots */
  allowed(): { units: ReadonlySet<bigint>; spells: ReadonlySet<bigint>; maxUnits: number; maxSpells: number; excludedSpells?: ReadonlySet<bigint>; health?: ReadonlyMap<bigint, number> };
  look(): RosterLook;
  /** SELECT: the squad select takes this squad */
  select(squad: Squad): void;
  /** a VIP slot without VIP: the store on this item */
  store(item: bigint): void;
  log(e: unknown): void;
}

const TABLES = ["constants", "vipPerks", "unit", "spell", "inventoryItem", "lockableFeatures"] as const;

export class SavedSquadsPopup {
  private tree: UiTree | null = null;
  private dialog: { tree: UiTree; slot: number; at: number } | null = null;
  private rows: SavedRow[] = [];
  private scroll: VerticalScroll | null = null;
  private opening = false;

  constructor(
    private readonly session: Session,
    private readonly host: SavedHost,
    private readonly now: () => number = serverNow,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  /** SAVED TEAMS: the popup, or the feature's locked message */
  async show(): Promise<void> {
    if (this.tree || this.opening) return;
    this.opening = true;
    try {
      const [gd, player] = await Promise.all([this.session.gamedata(...TABLES), this.session.player()]);
      if (!featureUnlocked(player, featureId(SAVED_FEATURE))) {
        this.host.notice(plainText(this.session.loc.t(lockedMessageKey(gd, player, SAVED_FEATURE))));
        return;
      }
      const tree = await this.session.assets.prefab(SAVED_SQUADS_VIEW);
      await this.bind(tree, gd);
      const scene = this.host.scene;
      if (!scene) return;
      scene.trees.push(tree);
      this.tree = tree;
      const root = tree.root;
      this.scroll = new VerticalScroll(root.find(SAVED.viewport), root.find(SAVED.content));
      this.host.invalidate();
    } finally {
      this.opening = false;
    }
  }

  /** binds the rows from the player now (and adds the images they show to the scene) */
  private async bind(tree: UiTree, gd: Gamedata): Promise<void> {
    const player = await this.session.player();
    const allowed = this.host.allowed();
    this.rows = savedRows(gd, player);
    const cards = new Map(rosterCards(player.unitInventory, gd).map((c) => [c.definitionId, allowed.health?.has(c.definitionId) ? { ...c, health: allowed.health.get(c.definitionId)! } : c]));
    const spellRows = gd.byId("spell");
    const spells = new Map(player.spellInventory.map((s) => [s.definitionId, { icon: String(spellRows.get(Number(s.definitionId))?.icon ?? ""), level: Number(s.level) }]));
    const shown = this.rows.flatMap((r) => [...(r.squad?.unitIds.map((id) => cards.get(id)?.portrait ?? "") ?? []), ...(r.squad?.spellIds.map((id) => spells.get(id)?.icon ?? "") ?? [])]).filter(Boolean);
    const icons = await locateIcons(this.session.assets, shown);
    applySavedSquadsBindings(tree, { rows: this.rows, cards, spells, ...(allowed.excludedSpells ? { excludedSpells: allowed.excludedSpells } : {}) }, this.session.loc, this.host.look(), icons);
    // the rows just bound are what the next tap hits (drawn now if asked), also while their pictures still load
    if (this.tree === tree) this.host.invalidate();
    const scene = this.host.scene;
    if (scene) for (const [k, v] of await sceneImages(this.session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
  }

  close(): void {
    const scene = this.host.scene;
    for (const t of [this.dialog?.tree, this.tree]) {
      const i = t && scene ? scene.trees.lastIndexOf(t) : -1;
      if (i >= 0) scene!.trees.splice(i, 1);
    }
    this.tree = null;
    this.dialog = null;
    this.scroll = null;
    this.host.invalidate();
  }

  /** measures the list after a draw (the popup's tree is the last but a dialog) */
  measure(laid: readonly LaidOut[][]): void {
    const scene = this.host.scene;
    if (!this.tree || !this.scroll || !scene) return;
    const i = scene.trees.indexOf(this.tree);
    if (i >= 0 && laid[i]) this.scroll.measure(laid[i]);
  }

  scrollBy(pixels: number): boolean {
    return !this.dialog && !!this.scroll?.byPixels(pixels);
  }

  /** a tap while open: `hitsIn(tree index)` gives the hits of a tree; true when the popup took it */
  tap(hitsIn: (tree: number) => UiNode[]): boolean {
    const scene = this.host.scene;
    if (!this.tree || !scene) return false;
    if (this.dialog) {
      const d = this.dialog;
      const what = questionTap(d.tree, hitsIn(scene.trees.indexOf(d.tree)), motionNow() - d.at);
      if (what === "confirm") {
        this.closeDialog();
        void this.save(d.slot);
      } else if (what === "cancel") this.closeDialog();
      return true;
    }
    const on = hitsIn(scene.trees.indexOf(this.tree));
    const root = this.tree.root;
    const hit = savedButtonAt(this.tree, on);
    if (hit) {
      void this.press(hit.index, hit.button).catch((e: unknown) => this.host.log(e));
      return true;
    }
    if (on.includes(root.find(SAVED.close)) || tappedOutside(on, root.find(SAVED.scrim), root.find(SAVED.window))) this.close();
    return true;
  }

  private async press(index: number, button: "load" | "save" | "vip"): Promise<void> {
    const row = this.rows[index];
    if (!row) return;
    const [gd, player] = await Promise.all([this.session.gamedata(...TABLES), this.session.player()]);
    const did = savedTap(gd, button, row, isVip(player, this.now()));
    if (did.kind === "store") {
      this.close();
      return this.host.store(did.item);
    }
    if (did.kind === "load") {
      const a = this.host.allowed();
      this.host.select(loadedSquad(row.squad, a.units, a.spells, a.maxUnits, a.maxSpells));
      return this.close();
    }
    if (did.kind === "save") return this.save(did.slot);
    const tree = await dialogTree(this.session.assets);
    const t = (k: string) => this.session.loc.t(k);
    applyDialogBindings(tree, { title: "", text: t("SAVED_SQUADS_POPUP_CONFIRM_TEXT"), confirm: t("DIALOG_OK"), cancel: t("DIALOG_CANCEL") });
    const scene = this.host.scene;
    if (!scene || !this.tree) return;
    for (const [k, v] of await sceneImages(this.session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.dialog = { tree, slot: did.slot, at: motionNow() };
    this.host.invalidate();
  }

  private closeDialog(): void {
    const scene = this.host.scene;
    const i = this.dialog && scene ? scene.trees.lastIndexOf(this.dialog.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    this.dialog = null;
    this.host.invalidate();
  }

  /** SAVE: the squad select's squad into the slot, once */
  private async save(slot: number): Promise<void> {
    const squad = this.host.squad();
    try {
      await sendOnce(this.session, "saved squad", LIGHT_SCRIM, async (send) => {
        const save = { gameMode: SAVED_GAME_MODE, slot: BigInt(slot) };
        await send.call(
          "set_squad_selection",
          create(SetPlayerSquadSelectionRequestSchema, { squadSelection: { ...save, unitIds: squad.units, spellIds: squad.spells, leaderUnitId: squad.leader } }),
          SetPlayerSquadSelectionResponseSchema,
        );
        await this.session.applyPlayer({ squadSave: { ...save, units: [...squad.units], spells: [...squad.spells], leader: squad.leader } });
      });
    } catch (e) {
      this.host.log(e);
      return;
    }
    if (this.tree) {
      await this.bind(this.tree, await this.session.gamedata(...TABLES));
      this.host.invalidate();
    }
  }

  /** what the popup shows, for tests */
  texts(): (ReturnType<typeof savedTexts> & { dialog: boolean }) | null {
    return this.tree ? { ...savedTexts(this.tree), dialog: !!this.dialog } : null;
  }
}
