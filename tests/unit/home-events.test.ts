import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { EventGroupSchema, EventSchema } from "../../src/gen/serverproto_pb";
import { applyHomeDailyEvents, applyHomeScheduledEvents, HOME_EVENTS, homeEventTexts } from "../../src/screens/home-events";
import { build, image, label, view } from "../support/ui-tree";

// The home screen's event tiles: today's challenges used of all, the event group in the marquee with its timer.

const loc = new Loc(
  new Map([
    ["G_PORTAL", "Path of Peril"],
    ["G_DESC", "Earn tokens"],
    ["HOME_EVENT_PREFIX_ACTIVE", "ENDS:"],
    ["HOME_EVENT_PREFIX_INACTIVE", "BEGINS:"],
    ["TIME_SUFFIX_DAY", "d"],
    ["TIME_SUFFIX_HOUR", "h"],
  ]),
);

const home = () =>
  view(
    "ui_view_homeview",
    build("HomeView", {
      [`-${HOME_EVENTS.challengesUnlocked}`]: [],
      [HOME_EVENTS.challengesProgress]: [label("10 / 10")],
      [`-${HOME_EVENTS.title}`]: [label("EVENT TITLE")],
      [`-${HOME_EVENTS.description}`]: [label("EVENT DESC")],
      [HOME_EVENTS.eventsText]: [label("LIMITED TIME EVENTS")],
      [`-${HOME_EVENTS.unlocked}`]: [],
      [HOME_EVENTS.timer]: [label("11D 24H")],
      [HOME_EVENTS.timerPrefix]: [label("ENDS")],
      [HOME_EVENTS.badge]: [image()],
    }),
  );

test("the challenges tile counts today's challenges used; none today hides it", () => {
  const v = home();
  applyHomeDailyEvents(v, { availableBattles: 5, totalBattles: 6 });
  expect(homeEventTexts(v).challenges).toBe("1 / 6");
  applyHomeDailyEvents(v, { availableBattles: 0, totalBattles: 0 });
  expect(homeEventTexts(v).challenges).toBeNull();
});

test("the events tile shows the marquee group's title and its end; without a marquee group neither", () => {
  const v = home();
  const groups = [create(EventGroupSchema, { contentId: 1n, marqueeImage: "m", name: "G", description: "D", portalName: "G_PORTAL", portalDesc: "G_DESC" })];
  const events = [create(EventSchema, { contentId: 5n, eventGroupId: 1n, beginTimestamp: 1000n, endTimestamp: BigInt(1000 + 3 * 86400 + 7200) })];
  applyHomeScheduledEvents(v, { eventGroups: groups, scheduledEvents: events }, loc, 1000);
  expect(homeEventTexts(v)).toEqual({ challenges: null, title: "Path of Peril", timer: "ENDS: 3d 2h" });
  expect(v.root.find(HOME_EVENTS.eventsText).active).toBe(false);
  applyHomeScheduledEvents(v, { eventGroups: [], scheduledEvents: [] }, loc, 1000);
  expect(homeEventTexts(v)).toEqual({ challenges: null, title: null, timer: null });
});
