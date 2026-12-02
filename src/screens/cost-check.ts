// The cost check of a button that spends an item, as the game runs it before the button's own action: a player who
// holds less than the cost sees the item's shortfall instead of the request going out. A currency gems buy opens the
// gem conversion popup (its BUY converts, then the player taps again); any other item says its own "not enough" text in
// a dialog, with GO TO STORE following its "get more" link (an OK alert without one). One per screen (its view): the
// popup and the dialog take the screen's taps while open.
//
// A request the server refuses anyway (the counts moved meanwhile) is checked again against the player as the server
// answered: a shortfall shows the same popup or dialog, never the server's own words.
import { create } from "@bufbuild/protobuf";
import { ConvertGemsToCurrencyRequestSchema, ConvertGemsToCurrencyResponseSchema } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import type { UiTree } from "../ui/tree";
import { headerEnergy } from "./header-energy";
import { askShortfall } from "./shortfall-dialog";
import { conversionTap, conversionTexts, loadConversion, shortOf, type ConversionModel, type ShortOf } from "./gem-conversion";
import { ownedBy } from "./unit-upgrades";
import type { Nav } from "./nav";
import { exposeForTests, type Scene, type ViewCanvas } from "./view-canvas";
import { fetchMissingImages } from "./view-parts";

/** the game data the check reads (the items' texts and links, the conversion rates) */
export const COST_CHECK_TABLES = ["inventoryItem", "constants"];

export interface CostCheck {
  /** true: the player holds `cost` of `item` (the action goes ahead); false: the shortfall shows instead */
  check(item: bigint | number, cost: bigint | number): Promise<boolean>;
  /** after a refused request: true when the refusal was a shortfall of `item` (shown as check shows it) */
  refused(item: bigint | number, cost: bigint | number): Promise<boolean>;
  /** what the conversion popup shows (null: closed), for the end-to-end hooks */
  conversion(): ReturnType<typeof conversionTexts> | null;
}

declare global {
  interface Window {
    /** the screen's cost check as shown (its shortfall dialog's text, the conversion popup), on pages opened with ?e2e */
    __arcaneCostCheck?: () => { dialog: string | null; conversion: ReturnType<typeof conversionTexts> | null };
  }
}

const byView = new WeakMap<object, CostCheck>();

/** The screen's cost check (one per view). */
export function costCheck<S extends Scene>(nav: Nav, view: ViewCanvas<S>): CostCheck {
  let made = byView.get(view);
  if (made) return made;
  const session = nav.session;
  const dialog = headerEnergy(nav, view).dialog;
  let popup: { tree: UiTree; model: ConversionModel; short: Extract<ShortOf, { kind: "convert" }> } | null = null;
  const close = () => {
    const scene = view.scene;
    const i = popup && scene ? scene.trees.lastIndexOf(popup.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    popup = null;
    view.invalidate();
  };
  const show = async (short: ShortOf): Promise<void> => {
    if (short.kind === "alert") return askShortfall(dialog, nav, session.loc, session.loc.t(short.key), short.getMore);
    // no rate prices the amount: the game logs it and shows nothing
    if (short.kind === "unpriced") return nav.log(new Error(`no gem price for item ${short.item}`));
    const [gd, player] = await Promise.all([session.gamedata(...COST_CHECK_TABLES), session.player()]);
    const opened = await loadConversion(session.assets, gd, session.loc, ownedBy(player), short);
    const scene = view.scene;
    if (!scene) return;
    await fetchMissingImages(session.assets, scene, [opened.tree]);
    close();
    popup = opened;
    scene.trees.push(opened.tree);
    view.invalidate();
  };
  const shortfall = async (item: bigint | number, cost: bigint | number): Promise<ShortOf | null> => {
    const [gd, player] = await Promise.all([session.gamedata(...COST_CHECK_TABLES), session.player()]);
    return shortOf(gd, ownedBy(player), Number(item), Number(cost));
  };
  const convert = async (s: Extract<ShortOf, { kind: "convert" }>) => {
    const got = await sendOnce(session, `convert gems ${s.item}`, LIGHT_SCRIM, async (send) => {
      const res = await send.call("convert_gems_to_currency", create(ConvertGemsToCurrencyRequestSchema, { currencyItemId: BigInt(s.item), currencyCost: s.cost }), ConvertGemsToCurrencyResponseSchema);
      if (res.delta) await session.applyPlayer({ delta: res.delta });
      return res;
    });
    if (got !== "busy") close();
  };
  made = {
    async check(item, cost) {
      const short = await shortfall(item, cost);
      if (!short) return true;
      await show(short);
      return false;
    },
    async refused(item, cost) {
      const short = await shortfall(item, cost);
      if (!short) return false;
      await show(short);
      return true;
    },
    conversion: () => (popup ? conversionTexts(popup.tree) : null),
  };
  view.interceptTaps((x, y) => {
    const p = popup;
    const scene = view.scene;
    if (!p || !scene) return false;
    const tap = conversionTap(p.tree, p.model, view.hitsIn(scene.trees.lastIndexOf(p.tree), x, y));
    if (tap === "close") close();
    else if (tap === "convert") void convert(p.short).catch((e: unknown) => nav.log(e));
    return true;
  });
  view.onDispose(() => close());
  if (exposeForTests()) window.__arcaneCostCheck = () => ({ dialog: dialog.texts()?.text ?? null, conversion: made!.conversion() });
  byView.set(view, made);
  return made;
}
