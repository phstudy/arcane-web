import { describe, expect, test } from "vitest";
import { HudOpening } from "../../src/screens/battle-hud-opening";
import { Motion } from "../../src/motion/tween";
import { UiNode, type UiTree } from "../../src/ui/tree";

const rect = (x: number, y: number) => ({ anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, pivot: { x: 0, y: 0 }, sizeDelta: { x: 10, y: 10 }, anchoredPosition: { x, y } });
const field = (name: string, field: string, x: number, y: number) => new UiNode({ name, active: true, rect: rect(x, y) as never, components: [], children: [], fieldIds: [field] });
const tree = (...children: UiNode[]): UiTree => ({ root: new UiNode({ name: "root", active: true, rect: null, components: [], children }) }) as unknown as UiTree;

function hud() {
  const buttons = field("Button Container", "ButtonContainer", 100, 50);
  const units = field("Units Root", "NextUnitsRoot", 200, 0);
  const highlight = field("Current Unit Highlight", "CurrentUnitHighlight", 0, 0);
  const tray = field("Card Tray", "CardTray", 0, 40);
  const spells = field("Spell Tray", "SpellTrayRoot", 0, 20);
  const motion = new Motion();
  const opening = new HudOpening(motion, { auto: tree(buttons), turn: tree(units, highlight), hand: tree(tray, spells) });
  const run = (s: number) => {
    for (let i = 0; i < Math.round(s / 0.01); i++) motion.update(0, 0.01);
  };
  return { buttons, units, highlight, tray, spells, opening, run };
}

describe("the battle HUD's openings and cinematics", () => {
  test("the views slide in as they show: the buttons and the turn order from the left, the hand from below after 0.25 s", () => {
    const h = hud();
    h.opening.open();
    h.run(0.01);
    expect(h.buttons.rect!.anchoredPosition.x).toBeLessThan(-150);
    expect(h.units.rect!.anchoredPosition.x).toBeLessThan(-350);
    h.run(0.2);
    expect(h.tray.rect!.anchoredPosition.y).toBe(-560);
    h.run(0.2);
    // on real time: the game's time stood still (the updates' scaled step was 0)
    expect(h.buttons.rect!.anchoredPosition.x).toBe(100);
    expect(h.units.rect!.anchoredPosition.x).toBe(200);
    h.run(0.7);
    expect(h.tray.rect!.anchoredPosition.y).toBe(40);
  });

  test("a cinematic slides the buttons and turn order out, takes the hand and the highlight away; its end brings them back", () => {
    const h = hud();
    h.opening.open();
    h.run(1.1);
    h.opening.show(false);
    expect(h.opening.shown).toBe(false);
    expect(h.highlight.active).toBe(false);
    h.run(0.15);
    expect(h.buttons.rect!.anchoredPosition.x).toBeGreaterThan(-200);
    expect(h.buttons.rect!.anchoredPosition.x).toBeLessThan(100);
    h.run(0.3);
    expect(h.buttons.rect!.anchoredPosition.x).toBe(-200);
    expect(h.units.rect!.anchoredPosition.x).toBe(-400);
    h.opening.show(true);
    expect(h.highlight.active).toBe(true);
    h.run(0.01);
    // the hand's opening from its start: below the screen
    expect(h.tray.rect!.anchoredPosition.y).toBe(-560);
    h.run(1.1);
    expect([h.buttons.rect!.anchoredPosition.x, h.units.rect!.anchoredPosition.x, h.tray.rect!.anchoredPosition.y]).toEqual([100, 200, 40]);
  });

  test("the spell tray waits 300 below until shown, comes up over 0.12 s and goes back down when hidden", () => {
    const h = hud();
    expect(h.spells.rect!.anchoredPosition.y).toBe(-280);
    h.opening.hideSpellTray(); // not up: nothing
    h.run(0.2);
    expect(h.spells.rect!.anchoredPosition.y).toBe(-280);
    h.opening.showSpellTray();
    h.run(0.06);
    expect(h.spells.rect!.anchoredPosition.y).toBeGreaterThan(-280);
    expect(h.spells.rect!.anchoredPosition.y).toBeLessThan(20);
    h.run(0.1);
    expect(h.spells.rect!.anchoredPosition.y).toBe(20);
    h.opening.hideSpellTray();
    h.run(0.2);
    expect(h.spells.rect!.anchoredPosition.y).toBe(-280);
    expect(h.opening.trayShown).toBe(false);
  });
});
