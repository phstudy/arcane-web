// The squad select's slots a guide step names, as the bound view shows them.
import { expect, test } from "vitest";
import { SLOT, SQUAD, squadTarget } from "../../src/screens/squad-bindings";
import { build, view } from "../support/ui-tree";

const U = SQUAD.units;
const S = SQUAD.spells;
/** three unit slots: 0 filled (no bar), 1 filled with its bar, 2 empty; two spell slots: 0 holds a spell, 1 empty */
const squad = () =>
  view(
    "squad",
    build("SquadSelectView", {
      [`${U}/A/${SLOT.card}`]: [],
      [`-${U}/A/${SLOT.health}`]: [],
      [`${U}/A/${SLOT.leader}`]: [],
      [`${U}/B/${SLOT.card}`]: [],
      [`${U}/B/${SLOT.health}`]: [],
      [`-${U}/B/${SLOT.leader}`]: [],
      [`${U}/C/Side Container`]: [],
      [`${S}/Spell Slot/SpellListItem`]: [],
      [`-${S}/Spell Slot 2/SpellListItem`]: [],
    }),
  );

test("the first empty unit slot, the first spell slot without a spell beside an enabled unit slot, the leader", () => {
  const v = squad();
  expect(squadTarget(v, { kind: "emptyUnitSlot" })?.name).toBe("C");
  expect(squadTarget(v, { kind: "emptySpellSlot" })?.name).toBe("Spell Slot 2");
  expect(squadTarget(v, { kind: "leaderUnit" })?.name).toBe("A");
});

test("the health bar of the last filled slot whose bar shows (towers); none without a bar", () => {
  const v = squad();
  expect(squadTarget(v, { kind: "healthBar" })).toBe(v.root.find(`${U}/B/${SLOT.health}`));
  v.root.find(`${U}/B/${SLOT.health}`).active = false;
  expect(squadTarget(v, { kind: "healthBar" })).toBeUndefined();
});
