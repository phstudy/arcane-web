// Where a deep link's event or event group opens on the events screen.
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { EventGroupSchema, EventSchema } from "../../src/gen/serverproto_pb";
import { linkedPlace } from "../../src/screens/events";

const groups = [
  { group: create(EventGroupSchema, { contentId: 7n, hasPlayerActivated: true }), events: [create(EventSchema, { contentId: 70n })] },
  { group: create(EventGroupSchema, { contentId: 8n, hasPlayerActivated: true }), events: [create(EventSchema, { contentId: 80n }), create(EventSchema, { contentId: 81n })] },
  // not activated yet: its first event began at 1000
  { group: create(EventGroupSchema, { contentId: 9n }), events: [create(EventSchema, { contentId: 90n, beginTimestamp: 1500n }), create(EventSchema, { contentId: 91n, beginTimestamp: 1000n })] },
];
const NOW = 2000;

describe("linkedPlace", () => {
  test("an event: its group's tiers of that event, on the info panel", () => {
    expect(linkedPlace(groups, { eventId: 81n }, NOW)).toEqual({ level: "tiers", group: 1, eventId: 81n, panel: "Info" });
  });
  test("a group: its events", () => {
    expect(linkedPlace(groups, { groupId: 7n }, NOW)).toEqual({ level: "events", group: 0, eventId: 0n, panel: "Info" });
  });
  test("one not listed now: the list as usual", () => {
    expect(linkedPlace(groups, { eventId: 99n }, NOW)).toBeNull();
    expect(linkedPlace(groups, { groupId: 99n }, NOW)).toBeNull();
  });
  test("an event of a group that needs activating (not activated, its earliest event begun): the list, scrolled to the group", () => {
    expect(linkedPlace(groups, { eventId: 90n }, NOW)).toEqual({ level: "groups", group: 2, eventId: 0n, panel: "Info", scrollToGroup: true });
    // before its earliest event begins it needs no activation yet: opened as any other
    expect(linkedPlace(groups, { eventId: 90n }, 999)).toEqual({ level: "tiers", group: 2, eventId: 90n, panel: "Info" });
  });
});
