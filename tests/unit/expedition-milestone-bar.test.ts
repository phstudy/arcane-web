import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { ExpeditionStatusSchema } from "../../src/gen/serverproto_pb";
import { milestoneBar } from "../../src/screens/expeditions-bindings";

const reward = (required: bigint, item: bigint) => ({ requiredValue: required, items: [{ itemId: item, min: 1n, max: 1n }] });
const status = (personal: bigint[], club: bigint[]) =>
  create(ExpeditionStatusSchema, {
    milestoneRewardTable: { milestonePointItemId: 77n, personalRewards: personal.map((r, i) => reward(r, BigInt(100 + i))), clubRewards: club.map((r, i) => reward(r, BigInt(200 + i))) },
    milestoneRewardStatus: { clubPoints: 999_999n },
  });
const holding = (n: bigint) => (item: bigint) => (item === 77n ? n : 0n);

describe("expedition milestone bar", () => {
  it("counts the player's point item, not the club's points, against the personal milestones", () => {
    expect(milestoneBar(status([1000n, 3000n], [50_000n]), holding(500n))).toEqual({ fill: 0.5, next: { score: 500n, required: 1000n }, pointItem: 77n, nextItem: 100n });
  });
  it("fills the segment between the last milestone passed and the next", () => {
    expect(milestoneBar(status([1000n, 3000n], []), holding(2000n))).toMatchObject({ fill: 0.5, next: { score: 2000n, required: 3000n }, nextItem: 101n });
  });
  it("passes a milestone only once the score is above it", () => {
    expect(milestoneBar(status([1000n, 3000n], []), holding(1000n))).toMatchObject({ fill: 1, next: { score: 1000n, required: 1000n } });
  });
  it("uses the club milestones when the table has no personal ones", () => {
    expect(milestoneBar(status([], [5000n]), holding(0n))).toMatchObject({ fill: 0, next: { score: 0n, required: 5000n }, nextItem: 200n });
  });
  it("says maxed at the last milestone", () => {
    expect(milestoneBar(status([1000n, 3000n], []), holding(3000n))).toMatchObject({ fill: 1, next: null });
    expect(milestoneBar(status([1000n, 3000n], []), holding(9000n))).toMatchObject({ fill: 1, next: null });
  });
  it("has no bar without a table", () => {
    expect(milestoneBar(create(ExpeditionStatusSchema, {}), holding(0n))).toBeNull();
  });
});
