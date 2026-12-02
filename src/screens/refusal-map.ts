// The buttons the content lets take taps while they are drawn greyed out (a component flag, UiComponent.tapsWhenOff):
// the game runs their click, its sound included, and the screen's handler then says why it refuses (the alert text
// view with its text key) or does the action when its check passes. Every such button of every view is listed here
// with what the web does for it; tests/unit/refusal-map.test.ts fails for an entry that is not well formed.
//
// To add the refusal for a button:
//   1. in its screen's tap handler, where the button is hit while `isInteractable(button)` is false (or the check the
//      original makes fails), call `refuse(assets, view, text)` from ./refusal with the original's text key
//      (`refuse(..., "default")` for a refusal the original says with the default look and sound);
//   2. change the button's entry below to `wired(<screen file>, <text of the key or the check's name in that file>)`.
import type { UiNode, UiTree } from "../ui/tree";

/** What the web does for a button that takes taps while off. */
export type RefusalEntry =
  /** the screen's handler refuses (or acts) as the original does; `marker` is a text that must appear in `file` (the text key) */
  | { kind: "wired"; file: string; marker: string }
  /** the original's handler says nothing for this button (its check just returns, or the click only dispatches and refuses nowhere); `why` says what it does */
  | { kind: "silent"; why: string }
  /** the screen exists, but the web does not offer this button yet (the feature behind it is not built); `why` names the feature */
  | { kind: "notBuilt"; why: string }
  /** the web has no screen for the view yet (the entry must go when a screen binds the view) */
  | { kind: "noScreen"; why: string }
  /** the web has the screen and the original refuses, but the web's handler does not yet: the refusal is still to wire */
  | { kind: "todo"; why: string };

export const wired = (file: string, marker: string): RefusalEntry => ({ kind: "wired", file, marker });
export const silent = (why: string): RefusalEntry => ({ kind: "silent", why });
export const notBuilt = (why: string): RefusalEntry => ({ kind: "notBuilt", why });
export const noScreen = (why: string): RefusalEntry => ({ kind: "noScreen", why });
export const todo = (why: string): RefusalEntry => ({ kind: "todo", why });

/** the view bundle → its buttons' names → what the web does for each */
export type RefusalMap = Readonly<Record<string, Readonly<Record<string, RefusalEntry>>>>;

/** The names of the buttons of a view (and of the prefabs it references) that take taps while off. */
export function tapsWhenOffButtons(tree: UiTree): string[] {
  const names = new Set<string>();
  const walk = (n: UiNode) => {
    if (n.components.some((c) => c.tapsWhenOff)) names.add(n.name);
    for (const c of n.children) walk(c);
  };
  walk(tree.root);
  for (const p of Object.values(tree.prefabs)) walk(p);
  return [...names].sort();
}

/**
 * The problems of a view's buttons against the map: a button with no entry (a refusal nobody decided on) and an
 * entry for a button the view does not have. Each message says what to do.
 */
export function refusalProblems(bundle: string, buttons: readonly string[], map: RefusalMap): string[] {
  const entries = map[bundle] ?? {};
  const out: string[] = [];
  for (const b of buttons) {
    if (!entries[b]) {
      out.push(
        `${bundle}: the button "${b}" takes taps while greyed out but has no entry in src/screens/refusal-map.ts. ` +
          `Read what the original's click handler checks, then add the entry: wired(<screen file>, <text key>) after adding refuse(assets, view, text) to the screen's tap handler ` +
          `(see the header of that file), silent(why) when the original says nothing, or noScreen(why) when the web has no screen for this view.`,
      );
    }
  }
  for (const name of Object.keys(entries)) {
    if (!buttons.includes(name)) out.push(`${bundle}: the map lists "${name}" but the view has no such button that takes taps while off: remove the entry.`);
  }
  return out;
}

const STORE_BUY_BUTTONS = ["CostButton", "Get button", "Ad Button", "Real Currency Purchase Button"] as const;
/** the store item's buy buttons of a view: all four share one cooldown refusal */
const storeBuy = (e: RefusalEntry): Record<string, RefusalEntry> => Object.fromEntries(STORE_BUY_BUTTONS.map((b) => [b, e]));

const NONE = "the click handler and its controller show no alert for this button";
/** a club support button (club-support.ts): asked and not answered, or claimed, the tap says so; without a club it offers to join one */
const SUPPORT_WIRED = { "Request Button": wired("club-support.ts", "CLUB_SUPPORT_BUTTON_ALERT_UNFULFILLED"), "Claim Button": wired("club-support.ts", "CLUB_SUPPORT_BUTTON_ALERT_CLAIMED") };

const LTA_FOOTER: Record<string, RefusalEntry> = {
  ...storeBuy(silent("the footer's own buy buttons are an unused part of its prefab: inactive there and bound by no code, so the game never shows them; the footer's STORE opens the store on the arena's tabs, whose buy buttons refuse on cooldown as the store's (store.ts)")),
  "Battle Button": wired("lta.ts", "ctx.refuse"),
  "Saved Squads Button": silent("opens the saved squads; no check in its click handler"),
};
/** the item find list item's buttons (the original's prefab inside item find and the views that embed it) */
const ITEM_FIND: Record<string, RefusalEntry> = {
  ...storeBuy(wired("item-find-flow.ts", "COOLDOWN_ALERT")),
  "Battle Button": wired("item-find-battles.ts", "NODE_DETAILS_FAILS_RESTRICTIONS"),
  "Instant Battle Button": wired("item-find-battles.ts", "autoWinTap"),
  ...SUPPORT_WIRED,
};

export const REFUSALS: RefusalMap = {
  ui_view_abilityupgradeview: { "Upgrade Button": wired("ability-upgrade.ts", "ABILITY_PREVENT_KEYS"), "Unlock Button": wired("ability-upgrade.ts", "ABILITY_PREVENT_KEYS") },
  ui_view_battledefeatview: { "Replay Button": wired("battle.ts", "SQUAD_SELECT_CAMAIGNS_BATTLE_RESTRICTION_FAIL") },
  ui_view_battlevictoryview: {
    "Replay Button": silent("hidden in the victory view (its prefab hides it); dispatches like the defeat view's"),
    "Next Battle Button": wired("battle.ts", "SQUAD_SELECT_CAMAIGNS_BATTLE_RESTRICTION_FAIL"),
  },
  ui_view_campaignnodedetailsview: { CostButton: wired("node-details.ts", "NODE_LOCKED"), StandardButton: wired("node-details.ts", "NODE_LOCKED"), ...SUPPORT_WIRED },
  ui_view_campaignview: SUPPORT_WIRED,
  ui_view_clubcreateview: { "Create Button": silent(NONE) },
  ui_view_clubitemdonateview: { "Donate button": wired("club-requests.ts", "CLUB_DONATE_ON_COOLDOWN_ALERT"), "Fulfill Button": wired("club-requests.ts", "CLUB_SUPPORT_FULFILL_ON_COOLDOWN") },
  ui_view_clublistview: { "Create Club button": wired("club-list.ts", "CLUB_CREATE_COOLDOWN_RESTRICTION_ERROR"), "Club AutoJoin button": silent("only shown / hidden by the list controller; no alert in its click handler") },
  ui_view_clubwarnodepopupview: {
    "Assign Button": silent(NONE),
    "Battle Button": wired("squad-select.ts", "RPC_ERROR_CLUB_WAR_DEFENSE_ALREADY_UNDER_ATTACK"),
    "Capture Button": silent(NONE),
    "Edit Button": silent(NONE),
    "New For Rebuild": silent(NONE),
    "Target Button": silent(NONE),
  },
  ui_view_clubwarsquadrosterpopupview: { "Assign Button": silent(NONE), "Battle Button": silent(NONE), "Edit Button": silent(NONE), "New For Rebuild": silent(NONE) },
  ui_view_dailyloginview: {
    "Claim Button": wired("daily-login.ts", "DAILY_LOGIN_FUTURE_DAY"),
    "Buy Expired Button": wired("daily-login.ts", "DAILY_LOGIN_EXPIRED_BUYBACK_INELIGIBLE"),
    "Claim Bonus Button": silent("its click dispatches the bonus claim for the selected day's state, and does nothing in other states; no alert"),
  },
  ui_view_dailyrewardgridview: { "Claim Button": wired("daily-login.ts", "DAILY_REWARD_ALREADY_CLAIMED_ALERT"), "Buy Button": silent(NONE) },
  ui_view_dailyrewardview: { "Claim Button": wired("daily-login.ts", "DAILY_REWARD_ALREADY_CLAIMED_ALERT") },
  ui_view_energyrefreshview: { "Bonus Button": wired("energy-refresh.ts", "ENERGY_AD_REWARD_MAXED"), "Bonus Generate Button": wired("energy-refresh.ts", "ENERGY_GENERATE_AD_REWARD_MAXED"), ...SUPPORT_WIRED },
  ui_view_eventview: {
    ...SUPPORT_WIRED,
    "Enter Button": silent(NONE),
    "Enter Battle Button": wired("events.ts", "refused(session.loc.t(s.blocked))"),
    "Instant Battle Button": wired("events-data.ts", "INSTANT_BATTLE_REQUIREMENTS_UNMET"),
    "Instant Win All": silent(NONE),
  },
  ui_view_expeditionbattleroomview: { BattleButton: silent(NONE) },
  ui_view_expeditionbossroomview: { BattleButton: silent(NONE) },
  ui_view_expeditionfloorselectview: { "Enter Floor": silent("no alert: greyed (the floor in view is not open), it scrolls the 3D floors back to an open floor (expeditions.ts scrollBackFloor)") },
  ui_view_expsquadselectview: { "Battle Button": wired("expeditions-data.ts", "EXP_BATTLE_BUSY_ALERT"), "Saved Squads Button": silent(NONE) },
  ui_view_friendsview: { "Challenge Friend Button": silent(NONE), CollectAll: wired("friends.ts", "GIFT_SOCIAL_NOT_AVAILABLE"), GiftSendAll: wired("friends.ts", "STORE_ALERT_PURCHASE_LIMITED_ON_COOLDOWN") },
  ui_view_homeview: storeBuy(wired("home-passport.ts", "buyer.pressItem")),
  ui_view_inboxmessagepopupview: { "Claim Button": wired("inbox.ts", "INBOX_MESSAGE_EXPIRED_ALERT"), "Go Button": wired("inbox.ts", "INBOX_MESSAGE_EXPIRED_ALERT"), "Delete Button": silent("deletes without a check; no alert in its click handler") },
  ui_view_instantbattleview: {
    BattleButton_SingleUse: silent(NONE),
    BattleButton_MaxUse: silent(NONE),
    BattleButton_MinUse: silent(NONE),
    BattleButton_IncreasedUse: silent(NONE),
  },
  ui_view_inventoryitemdetailsview: {
    "Find Button": silent("greyed while item find is locked, yet its tap opens item find: the original's handler checks nothing"),
    "Request Button": silent("greyed while the next club request is not due; its tap then opens the club's requests, no alert (club-item-request.ts)"),
    "Deep Link Button": silent("follows the item's deep link; no check in its click handler"),
    "Join Club Button": silent("opens the club list; no check in its click handler"),
  },
  ui_view_itemfindview: { ...ITEM_FIND },
  ui_view_kothlobbyview: { BattleButton: wired("koth.ts", "attackOf"), ...SUPPORT_WIRED },
  ui_view_ltacelebrateeventview: { ...LTA_FOOTER },
  ui_view_ltaconfirmbattlepopupview: { BuyStaminaButton: silent(NONE) },
  ui_view_ltafooterview: Object.fromEntries(Object.keys(LTA_FOOTER).map((b) => [b, noScreen("the footer view is only used inside the LTA screens' own prefabs")])),
  ui_view_ltajoinpopupview: { InfoButton: silent("opens the event info; no check") },
  ui_view_ltasquadselectview: { ...LTA_FOOTER, StaminaPurchaseButton: silent(NONE) },
  ui_view_ltaunitlistview: Object.fromEntries(Object.keys(LTA_FOOTER).map((b) => [b, silent("the arena's unit list carries an inactive copy of the footer that no field of the list names, so the game never shows it")])),
  // the units / rewards popup's footer is the arena's footer in a view of its own: its BATTLE taps the squad select's
  ui_view_ltaunitsrewardstabfooterview: LTA_FOOTER,
  ui_view_packopeningview: storeBuy(wired("pack-opening.ts", "COOLDOWN_ALERT")),
  ui_view_passportseasonactivitiesview: { "Claim Button": wired("passport.ts", "claimRefusal") },
  ui_view_passportseasonlevelupview: { "Upgrade Platinum Button": wired("passport-level-up.ts", "PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT") },
  ui_view_passportseasontabview: { "Upgrade To Platinum Button": wired("passport.ts", "PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT") },
  ui_view_passportseasonupsellview: { "Upgrade Platinum Button": wired("passport-upsell.ts", "PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT") },
  ui_view_raiddetailssummaryview: { "Battle Button": silent(NONE) },
  ui_view_raidtierselectview: { "Enter Battle Button": wired("raids.ts", "tierTap") },
  ui_view_savedsquadspopupview: { "Save Button": silent(NONE), "Load Button": silent(NONE) },
  ui_view_shipmentview: SUPPORT_WIRED,
  ui_view_socialpvplobbyview: { "Battle Button": silent("UNLEASH greys once it is confirmed, and the confirmation takes every click handler off the button: a tap then only plays its sound") },
  ui_view_sorcererstonecraftingview: { "Craft Button": wired("sorcerer-stone.ts", "SORCERER_STONE_CRAFTING_MISSING_INGREDIENTS") },
  ui_view_specialofferpopupview: {
    ...storeBuy(wired("special-offer-popup.ts", "COOLDOWN_ALERT")),
    DeepLinkToStoreButton: silent("the buy buttons show one of the price, FREE and video buttons; this one is never shown"),
  },
  ui_view_squadselectview: { "Battle Button": wired("squad-select.ts", "PROBLEM_KEYS"), "Saved Squads Button": silent("opens the saved squads; no check in its click handler") },
  ui_view_storeitemdetailsview: storeBuy(wired("store-details.ts", "COOLDOWN_ALERT")),
  ui_view_storeview: storeBuy(wired("store.ts", "COOLDOWN_ALERT")),
  ui_view_streakrewardview: { "Claim Button": silent(NONE) },
  ui_view_towerview: {
    "Refresh Button": wired("towers.ts", "TOWER_REFRESH_INACTIVE"),
    "TowerAutoWin Button": wired("towers.ts", "vipAutoWinTap"),
    TowerEventAutoCompleteButton: wired("towers.ts", "autoCompleteTap"),
  },
  ui_view_unitdetailsview: {
    "Train Button": wired("unit-details.ts", "TRAINING_REFUSED"),
    "Equip Button": wired("unit-details.ts", "UNIT_SKIN_EQUIP_ERROR_UNIT_UNOWNED"),
    "Promote Button": silent("the click dispatches the promote; a shortfall opens the insufficient-currency flow, no alert text"),
    FindButton: silent(NONE),
    "Find Button": silent(NONE),
  },
  ui_view_unitgearview: {
    "Buy And Equip Button": wired("unit-gear.ts", "UNIT_GEAR_FAILS_REQUIREMENTS"),
    "Equip Button": wired("unit-gear.ts", "equipRefusal"),
    "Craft Button": wired("unit-gear.ts", "UNIT_GEAR_CRAFT_MISSING_INGREDIENTS"),
    ...ITEM_FIND,
  },
  ui_view_unittrainingview: { "Train Button": silent(NONE) },
};

