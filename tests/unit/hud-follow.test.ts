import { readdirSync, readFileSync } from "node:fs";
import { motion } from "../../src/motion/clock";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyHudBindings, followHud, GEMS, GOLD, HUD_GRID, HUD_VIEW } from "../../src/screens/home-bindings";
import type { UiTree } from "../../src/ui/tree";
import { build, label, view } from "../support/ui-tree";

// The currency header follows the player and its items go where the header sends them: one shared binding
// (followHeader, over followHud), used by every screen that shows it.

/** screens that keep the header with a listener of their own that rebinds it with the rest of the screen */
const OWN_LISTENER: Record<string, string> = {
  "events.ts": "its player listener rebinds the event screen, header included",
  "expeditions.ts": "its own header (the tower header) is refreshed by its listener",
  "friends.ts": "its own header (friend coins) is refreshed by its listener",
  "home.ts": "its listener rebinds the home quests and the header",
  "passport.ts": "its listener redraws the season, header included",
  "quests.ts": "its listener rebinds the quests, header included",
  "store.ts": "its listener rebinds the store, header included",
  "towers.ts": "its own header (the tower header) is redrawn by its listeners",
};

test("every screen that loads the currency header follows the player's counts and opens its energies with followHeader", () => {
  const dir = join(__dirname, "../../src/screens");
  const missing = readdirSync(dir)
    .filter((f) => f.endsWith(".ts") && !(f in OWN_LISTENER))
    .filter((f) => {
      // the header loaded itself, or with the social section's frame (social.ts only defines that loader)
      const src = readFileSync(join(dir, f), "utf8");
      return /prefab\(HUD_VIEW\)/.test(src) ? !/export async function loadSocialFrame/.test(src) : /loadSocialFrame\(/.test(src);
    })
    .filter((f) => !/followHeader\(/.test(readFileSync(join(dir, f), "utf8")));
  // a screen listed here shows gold / gems that stay stale after a purchase, a conversion or a push: call
  // followHeader(nav, view) once its ViewCanvas exists and call what it returns on dispose
  expect(missing).toEqual([]);
});

test("every screen that keeps its header itself still follows the header's taps (headerEnergyTaps)", () => {
  const dir = join(__dirname, "../../src/screens");
  const missing = Object.keys(OWN_LISTENER).filter((f) => !/headerEnergyTaps\(/.test(readFileSync(join(dir, f), "utf8")));
  // a screen listed here shows header items that do nothing when tapped: call headerEnergyTaps(nav, view) once its
  // ViewCanvas exists and call what it returns on dispose
  expect(missing).toEqual([]);
});

function hud(): UiTree {
  const item = "Overlay Canvas/Grid Container/HudItemComponentV2";
  const v = view(HUD_VIEW, build("HudView", { [`${item}/Label`]: [label("0")], [`${item}/Icon`]: [], [`${item}/PlusButton`]: [], [`${item}/Bonus Indicator`]: [], "Overlay Canvas/Back Button": [], "Overlay Canvas/Home Button": [], "Overlay Canvas/Settings Button": [], "Flyup Particle Canvas": [] }));
  applyHudBindings(v, create(PlayerSchema, {}), { shown: { back: true, right: "home", items: [{ itemId: GOLD }, { itemId: GEMS }] }, icons: new Map() });
  return v;
}

test("after a change the header's counts are the player's and the screen draws; stopped, nothing more", async () => {
  const listeners = new Set<() => void>();
  const player = create(PlayerSchema, { itemInventory: [{ id: BigInt(GOLD), count: 5000n }] });
  const session = { onPlayerChange: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)), player: async () => player };
  const header = hud();
  const other = view("ui_view_other", build("Other", {}));
  let draws = 0;
  let after = 0;
  const stop = followHud(session, { scene: { trees: [other, header] }, draw: () => draws++ }, () => after++);
  const tell = async () => {
    for (const fn of [...listeners]) fn();
    await new Promise((r) => setTimeout(r, 0));
  };
  player.itemInventory.push(create(PlayerSchema, { itemInventory: [{ id: BigInt(GEMS), count: 15n }] }).itemInventory[0]!);
  await tell();
  motion.update(5); // a changed count counts to its new value
  const counts = header.root.find(HUD_GRID).children.map((c) => c.find("Label").component("Text")!.text);
  expect(counts).toEqual(["5,000", "15"]);
  expect([draws, after]).toEqual([1, 1]);
  stop();
  await tell();
  expect([draws, after, listeners.size]).toEqual([1, 1, 0]);
});
