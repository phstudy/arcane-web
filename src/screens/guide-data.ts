// The guide steps (gamedata contextualMessageGroup): groups of messages the server hands the player
// (Player.unlocked_contextual_message_group_ids, edited by its CONTEXTUAL_MESSAGE_UNLOCK pushes) and the client shows
// one at a time when their views are on screen: a pointer at a button, a message bubble, a dialog. The tutorial after
// the first battle, the "you have unlocked …" messages and the tips of a view are all such groups.
import type { Gamedata, Row } from "../content/gamedata";
import { seekerPlace, type SeekerPlace } from "../battle/battle-messages";

export const GUIDE_TABLES = ["contextualMessageGroup"];

export type GuideMessageType = "POINT_AT" | "SIMPLE_MESSAGE" | "DIALOG_ONE_BUTTON" | "DIALOG_TWO_BUTTON";

export interface GuideMessage {
  type: GuideMessageType;
  /** the views (by the original's view names, i.e. their prefabs' root names) the message shows over */
  viewTriggers: string[];
  /** views whose leaving the message waits for before it shows (none: shows at once) */
  viewHiddenTriggers: string[];
  /** POINT_AT: the view's field (or a "*…" id the view resolves itself) the pointer points at */
  pointAtId: string;
  /** POINT_AT: a tap anywhere goes on (else only the pointed-at node takes a tap) */
  tapAnywhere: boolean;
  /** Loc keys ("": none) */
  body: string;
  title: string;
  /** where OK leads first ("NONE" / "INVALID": nowhere) */
  deepLink: string;
  deepLinkSub: string;
  /** where the seeker (the guide's flame) stands while the message shows (absent: no seeker) */
  seeker?: SeekerPlace;
}

export interface GuideGroup {
  id: bigint;
  /** a lower number wins when several groups could start on the same view */
  priority: number;
  /** ContextualMessageDisplayConditionType's name, e.g. "NONE", "UNIT_CAN_BE_TRAINED" */
  condition: string;
  /** the condition's unit / activity / … (0: any) */
  conditionContent: bigint;
  /** the group starts over at its end instead of being dismissed (the server's auto-complete ends it) */
  resets: boolean;
  messages: GuideMessage[];
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const big = (v: unknown): bigint => (typeof v === "number" || typeof v === "bigint" || typeof v === "string" ? BigInt(v) : 0n);

const seekerOf = (v: unknown): { seeker?: SeekerPlace } => {
  const seeker = seekerPlace(v);
  return seeker ? { seeker } : {};
};

function message(row: Row): GuideMessage {
  return {
    type: (str(row.type) || "SIMPLE_MESSAGE") as GuideMessageType,
    viewTriggers: strs(row.viewTriggers),
    viewHiddenTriggers: strs(row.viewHiddenTriggers),
    pointAtId: str(row.pointAtId),
    tapAnywhere: row.pointAtTapAnywhere === true,
    body: str(row.bodyText),
    title: str(row.titleText),
    deepLink: str(row.deepLinkLocation) || "NONE",
    deepLinkSub: str(row.deepLinkSublocation),
    ...seekerOf(row.seekerData),
  };
}

/** The guide groups by id. */
export function guideGroups(gd: Gamedata): Map<bigint, GuideGroup> {
  const out = new Map<bigint, GuideGroup>();
  for (const row of gd.table("contextualMessageGroup")) {
    const id = big(row.id);
    out.set(id, {
      id,
      priority: Number(row.priority ?? 0),
      condition: str(row.displayConditionType) || "NONE",
      conditionContent: big(row.displayConditionContentId),
      resets: row.resetsUntilAutoCompleted === true,
      messages: (Array.isArray(row.messages) ? (row.messages as Row[]) : []).map(message),
    });
  }
  return out;
}

/** A deep link that leads somewhere (gamedata names "no link" both NONE and INVALID). */
export const leadsSomewhere = (m: Pick<GuideMessage, "deepLink">): boolean => m.deepLink !== "NONE" && m.deepLink !== "INVALID";

/** the deep link locations by their gamedata names, in wire order (index = the value a GO button's link carries) */
const DEEP_LINKS = [
  "INVALID", "UNIT_INVENTORY", "UNIT_DETAILS", "CAMPAIGN", "DAILY_ACTIVITIES", "FRIENDS", "ACHIEVEMENTS", "DAILY_EVENTS",
  "SCHEDULED_EVENTS", "SHIPMENTS", "STORE", "PVP", "TOWER", "HOME", "DAILY_LOGIN", "CLUB_LIST", "CLUB_HUB",
  "CLUB_DONATIONS", "SPELL_INVENTORY", "UNIT_ABILITY_UPGRADE", "SPELL_UPGRADE", "CLUB_DUNGEON", "INBOX",
  "PASSPORT_SEASON", "KOTH_LOBBY", "SORCERER_STONE", "CLUB_WAR", "STORE_TAB", "EMAIL_CONNECT", "RAIDS",
  "SORCERER_TOME", "EXPEDITIONS", "SOCIAL_PVP",
];

/** a deep link location's wire value by its gamedata name (undefined: unknown) */
export function deepLinkValue(name: string): number | undefined {
  const i = DEEP_LINKS.indexOf(name);
  return i > 0 ? i : undefined;
}
