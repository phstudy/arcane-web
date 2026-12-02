// The battle menu (ui_view_battlemenuview), opened by the menu button: the music, sound, ability camera and damage
// number toggles (kept in the browser's settings; the damage numbers one hides the flying numbers), FORFEIT and RESUME.
// FORFEIT shows only where the mode allows forfeiting and the player has the mode's retreat feature; once the battle
// stream (or the mode, from the start) says it is not possible, it cannot be pressed and the reason shows in its place
// (the text key given, else the text shown before: the prefab's generic one). A
// toggle shows both its ON and OFF words with the knob on its side. Paths start below the view's root and were read
// from the v29 prefab.
import type { Loc } from "../content/loc";
import type { Prefs } from "../prefs";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { within, tappedOutside } from "../ui/hit";
import { setInteractable } from "./button-state";

export const MENU_VIEW = "ui_view_battlemenuview";

const O = "Overlay Canvas";
export const MENU = {
  scrim: `${O}/Scrim`,
  frame: `${O}/Frame`,
  title: `${O}/Frame/Title`,
  quitDisabled: `${O}/Frame/Quit Disabled Text`,
  statusEffects: `${O}/Frame/Status Effects Button`,
  forfeit: `${O}/Frame/Bottom Button Container/Quit Button`,
  forfeitText: `${O}/Frame/Bottom Button Container/Quit Button/Text`,
  resume: `${O}/Frame/Bottom Button Container/Resume Button`,
  resumeText: `${O}/Frame/Bottom Button Container/Resume Button/Text`,
} as const;

/** the toggles and the setting each one keeps */
export const MENU_TOGGLES = {
  music: `${O}/Frame/Music Toggle`,
  sfx: `${O}/Frame/SFX Toggle`,
  abilityCameras: `${O}/Frame/Ability Cameras Toggle`,
  damageNumbers: `${O}/Frame/Damage Numbers Toggle`,
} as const;
export type MenuToggle = keyof typeof MENU_TOGGLES;
export type MenuSettings = Pick<Prefs, MenuToggle>;

/** below each toggle */
const TOGGLE = { on: "BG/On Icon", off: "BG/Off Icon", onText: "ON Text", offText: "OFF Text" } as const;

export interface MenuData {
  /** FORFEIT is offered: the mode allows it and the player has its retreat feature (quitAllowed) */
  allowQuit: boolean;
  /** the mode's own text key for FORFEIT from the start ("": none) */
  quitReason: string;
  settings: MenuSettings;
  /** what the battle last said about forfeiting (BattleState.forfeit; null: nothing yet) */
  forfeit: { enabled: boolean; reasonKey: string } | null;
}

/** FORFEIT can be pressed (the last apply) */
const pressable = new WeakMap<UiTree, boolean>();

export function applyMenu(view: UiTree, m: MenuData, loc: Pick<Loc, "t">): void {
  const root = view.root;
  for (const [name, path] of Object.entries(MENU_TOGGLES) as [MenuToggle, string][]) {
    const t = root.find(path);
    const on = m.settings[name];
    setActive(t.find(TOGGLE.on), on);
    setActive(t.find(TOGGLE.off), !on);
    setActive(t.find(TOGGLE.onText), true);
    setActive(t.find(TOGGLE.offText), true);
  }
  const quit = root.find(MENU.forfeit);
  setActive(quit, m.allowQuit);
  // the battle's word, else the mode's own reason (said at the start), else nothing said yet
  const said = m.forfeit ?? (m.quitReason ? { enabled: m.allowQuit, reasonKey: m.quitReason } : null);
  const can = m.allowQuit && (said?.enabled ?? true);
  setInteractable(quit, can);
  pressable.set(view, can);
  const reason = root.find(MENU.quitDisabled);
  // shown once something was said and FORFEIT cannot be pressed; a reason given replaces the text shown before
  setActive(reason, !!said && !can);
  if (said && !can && said.reasonKey) setText(reason, loc.t(said.reasonKey));
}

/** What a tap on the open menu does (hits: the nodes under the tap, topmost first). */
export function menuTap(view: UiTree, hits: readonly UiNode[]): "resume" | "forfeit" | MenuToggle | null {
  const root = view.root;
  for (const [name, path] of Object.entries(MENU_TOGGLES) as [MenuToggle, string][]) if (within(root.find(path), hits)) return name;
  const quit = root.find(MENU.forfeit);
  if (within(quit, hits)) return quit.active && pressable.get(view) ? "forfeit" : null;
  if (within(root.find(MENU.resume), hits) || tappedOutside(hits, root.find(MENU.scrim), root.find(MENU.frame))) return "resume";
  return null;
}

/** the settings change a toggle tap makes */
export function toggleChange(name: MenuToggle, settings: MenuSettings): Partial<MenuSettings> {
  return { [name]: !settings[name] };
}

/** What the menu shows (tests and the end-to-end hook). */
export function menuTexts(view: UiTree): { toggles: MenuSettings; forfeit: boolean; forfeitPressable: boolean; quitDisabled: string | null } {
  const root = view.root;
  const reason = root.find(MENU.quitDisabled);
  return {
    toggles: Object.fromEntries((Object.entries(MENU_TOGGLES) as [MenuToggle, string][]).map(([k, p]) => [k, root.find(p).find(TOGGLE.on).active])) as MenuSettings,
    forfeit: root.find(MENU.forfeit).active,
    forfeitPressable: !!pressable.get(view),
    quitDisabled: reason.active ? textOf(reason) : null,
  };
}
