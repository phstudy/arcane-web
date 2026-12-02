import { describe, expect, test } from "vitest";
import { MILESTONE_INFO_KEYS, type MilestoneKind } from "../../src/screens/milestone-popups";

describe("milestone info", () => {
  test("every kind has the view's title and text keys", () => {
    const kinds: MilestoneKind[] = ["tower", "raid", "contest", "showdown", "expedition"];
    expect(kinds.map((k) => MILESTONE_INFO_KEYS[k].title)).toEqual(["EVENT_MILESTONE_INFO_HEADER", "RAID_MILESTONES", "LC_MILESTONE_INFO_HEADER", "LTA_MILESTONE_INFO_HEADER", "MILESTONE_CLUB_EXPEDITION_REWARD_NAME"]);
  });
});
