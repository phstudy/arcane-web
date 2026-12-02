// The player level-up popup (ui_view_playerlevelupview), shown when a purchase's delta levelled the player up: the
// level's rewards (the level-up delta's items, the XP item left out), and the unlocked features list: the higher PvE
// energy cap, the higher grand campaign energy cap (once that mode is unlocked), then every lockable feature the new
// level unlocks that has a name. CONTINUE closes it. The original's 3D level placard (the level number on a card) is
// not drawn.
import type { Screen, Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { PlayerLevelUp } from "../gen/serverproto_pb";
import { plainRichText } from "../ui/draw";
import { setActive, setText, type ImageRef, type UiTree } from "../ui/tree";
import { listItemIn, locateIcons } from "./bind";
import type { Nav, ScreenFactory } from "./nav";
import { bindRewardList, rewardIcons, rewardsOf, type Reward } from "./reward-items";
import { within } from "../ui/hit";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** what the level-up popup shows, on pages opened with ?e2e */
    __arcaneLevelUp?: { level: number; rewards: number; lines: string[] };
  }
}

export const LEVEL_UP_VIEW = "ui_view_playerlevelupview";
export const LEVEL_UP_TABLES = ["inventoryItem", "constants", "energyConstants", "lockableFeatures"];

export const LEVEL_UP = {
  continue: "Overlay Canvas/Continue Animation Container/Continue Button",
  rewardsCanvas: "Overlay Canvas/Rewards Scroll View Canvas",
  rewards: "Overlay Canvas/Rewards Scroll View Canvas/Scroll View",
  featuresCanvas: "Overlay Canvas/Unlocked Features Scroll View Canvas",
  features: "Overlay Canvas/Unlocked Features Scroll View Canvas/Scroll View",
  featuresContent: "Overlay Canvas/Unlocked Features Scroll View Canvas/Scroll View/Viewport/Content",
} as const;
/** the 3D level-up effect and its camera image (an empty camera image draws white) */
const LEVEL_UP_OFF = ["vfx_PlayerLevelUp", "Overlay Canvas_levelUpVfx"];

/** the icon a feature line shows */
export type LineKind = "grandEnergy" | "pveEnergy" | "unlock";
export interface FeatureLine {
  kind: LineKind;
  text: string;
}

const LEVEL_RULE = /^PlayerLevelGreaterThanOrEqualTo(\d+)$/;

/** The energy cap of an energy kind at a level (the level table's entry for that level, the last one past its end). */
function capAt(gd: Gamedata, energy: "pve" | "grandCampaign", index: number): number {
  const ids = gd.single("constants").energyIds as Record<string, { energyConstants?: number }> | undefined;
  const id = Number(ids?.[energy]?.energyConstants ?? 0);
  const table = gd.byId("energyConstants").get(id)?.levelConstants as { generatedCap?: number }[] | undefined;
  if (!table?.length) return 0;
  return Number(table[Math.min(index, table.length - 1)]?.generatedCap ?? 0);
}

function features(gd: Gamedata): Row[] {
  const lists = gd.table("lockableFeatures");
  return lists.flatMap((l) => (l.lockableFeaturesList as Row[] | undefined) ?? []);
}

/** Whether a lockable feature is open at `level` (only level rules count; other rules are not open here). */
function openAt(gd: Gamedata, feature: string, level: number): boolean {
  const f = features(gd).find((x) => x.feature === feature);
  const m = f && LEVEL_RULE.exec(String(f.unlockRequirement ?? ""));
  return !!m && level >= Number(m[1]);
}

/**
 * The unlocked features list for a level up from `from` to `level`: the energy caps that grew (the text names the
 * new cap), then the named features whose level rule falls in (from, level].
 */
export function featureLines(gd: Gamedata, loc: Pick<Loc, "t">, from: number, level: number): FeatureLine[] {
  const out: FeatureLine[] = [];
  const pveOld = capAt(gd, "pve", level - 1);
  const pveNew = capAt(gd, "pve", level);
  if (pveNew !== pveOld) out.push({ kind: "pveEnergy", text: loc.t("PLAYER_LEVEL_UP_PVE_ENERGY_INCREASE", pveNew) });
  if (openAt(gd, "GRAND_CAMPAIGN", level)) {
    const gOld = capAt(gd, "grandCampaign", level - 1);
    const gNew = capAt(gd, "grandCampaign", level);
    if (gNew !== gOld) out.push({ kind: "grandEnergy", text: loc.t("PLAYER_LEVEL_UP_GRAND_CAMPAIGN_ENERGY_INCREASE", gNew) });
  }
  for (const f of features(gd)) {
    const m = LEVEL_RULE.exec(String(f.unlockRequirement ?? ""));
    const name = String(f.nameKey ?? "");
    if (!m || !name) continue;
    const at = Number(m[1]);
    if (at > from && at <= level) out.push({ kind: "unlock", text: loc.t(name) });
  }
  return out;
}

/** The level's rewards: the level-up delta's items the game data knows, the XP item left out. */
export function levelRewards(gd: Gamedata, up: PlayerLevelUp): Reward[] {
  const xp = BigInt(Number((gd.single("constants").playerLevelTable as { xpInventoryItem?: number } | undefined)?.xpInventoryItem ?? 0));
  return rewardsOf((up.inventoryDelta?.items ?? []).filter((i) => i.id !== xp && i.count > 0n), gd);
}

const ICON_OF: Record<LineKind, string> = { pveEnergy: "PveEnergy", grandEnergy: "GrandEnergy", unlock: "Unlock" };

/** Fills the popup: rewards (their list hidden when none), feature lines (hidden when none). */
export function bindLevelUp(view: UiTree, rewards: readonly Reward[], lines: readonly FeatureLine[], icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  for (const p of LEVEL_UP_OFF) setActive(root.find(p), false);
  bindRewardList(view, LEVEL_UP.rewards, rewards, icons);
  setActive(root.find(LEVEL_UP.rewardsCanvas), rewards.length > 0);
  const proto = listItemIn(view, LEVEL_UP.features);
  root.find(LEVEL_UP.featuresContent).children = lines.map((l) => {
    const item = proto.clone();
    setActive(item, true);
    const label = item.find("Feature Name");
    setText(label, l.text); // a line's colour tag is drawn (rich text)
    for (const kind of Object.keys(ICON_OF) as LineKind[]) setActive(item.find(ICON_OF[kind]), kind === l.kind);
    return item;
  });
  setActive(root.find(LEVEL_UP.featuresCanvas), lines.length > 0);
}

interface LevelUpScene extends Scene {
  trees: [UiTree];
}

/** The level-up popup for `up` (the player was at level `from` before it); CONTINUE goes back. */
/** `then`: the screen CONTINUE leads to in this one's place (e.g. a passholder tier the same purchase paid); none: back */
export function levelUpScreen(nav: Nav, up: PlayerLevelUp, from: number, load?: (session: Session) => Promise<LevelUpScene>, then?: ScreenFactory): Screen {
  const session = nav.session;
  const view = new ViewCanvas<LevelUpScene>("level-up", "level up");
  const loadForSession = async (s: Session): Promise<LevelUpScene> => {
    const [gd, tree] = await Promise.all([s.gamedata(...LEVEL_UP_TABLES), s.assets.prefab(LEVEL_UP_VIEW)]);
    const rewards = levelRewards(gd, up);
    const lines = featureLines(gd, s.loc, from, Number(up.playerLevel));
    bindLevelUp(tree, rewards, lines, await locateIcons(s.assets, rewardIcons(rewards)));
    if (exposeForTests()) window.__arcaneLevelUp = { level: Number(up.playerLevel), rewards: rewards.length, lines: lines.map((l) => plainRichText(l.text)) };
    return { trees: [tree], images: await sceneImages(s.assets, [tree]) };
  };
  view.run(() => (load ?? loadForSession)(session), "the level up", (e) => nav.log(e), () => view.draw());
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const button = scene.trees[0].root.find(LEVEL_UP.continue);
      if (within(button, view.hits(x, y))) return then ? nav.replace(then) : nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneLevelUp;
    },
  };
}

