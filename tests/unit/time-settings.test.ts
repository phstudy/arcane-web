import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerSchema } from "../../src/gen/serverproto_pb";
import { changesLeft, hourText, nextHour, payoutHour, prevHour } from "../../src/screens/time-settings";

const loc = new Loc(new Map([["TIME_SETTINGS_MORNING_TIME_LABEL", "{0} AM"], ["TIME_SETTINGS_EVENING_TIME_LABEL", "{0} PM"]]));
const gd = () => Gamedata.load({ tables: async () => ({ constants: [{ kothLocalDayEndTimeSeconds: 75600, timeSettingsChangesAllowed: 2 }] }) }, loc, ["constants"]);

describe("time settings", () => {
  test("an hour on a 12-hour clock: morning up to 11 and at 24, evening from 12", () => {
    expect([1, 11, 12, 13, 23, 24].map((h) => hourText(h, loc))).toEqual(["1 AM", "11 AM", "12 PM", "1 PM", "11 PM", "12 AM"]);
  });

  test("the arrows go round: 24 before 1, 1 after 24", () => {
    expect([prevHour(1), prevHour(5), nextHour(24), nextHour(5)]).toEqual([24, 4, 1, 6]);
  });

  test("the player's hour, else the tournament's day end; the changes left this period", async () => {
    const g = await gd();
    expect(payoutHour(create(PlayerSchema, {}), g)).toBe(21);
    expect(payoutHour(create(PlayerSchema, { kothPayoutCustomTimeOffset: 7n }), g)).toBe(7);
    expect([changesLeft(0n, g), changesLeft(1n, g), changesLeft(3n, g)]).toEqual([2, 1, 0]);
  });
});
