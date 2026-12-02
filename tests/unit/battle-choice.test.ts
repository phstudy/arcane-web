import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { createBattleState, reduce, takeEvents } from "../../src/battle/state";
import { BattleLib_PlayerMessageSchema, BattleLib_UpdateResultSchema } from "../../src/gen/serverproto_pb";
import { CHOICE, ChoicePopup, choiceDecided } from "../../src/screens/battle-choice";
import { textOf } from "../../src/ui/tree";
import { build, image, label, raw, view } from "../support/ui-tree";

// Battle choices: the offer from the stream, the popup's texts, the answer.

function choiceView() {
  return view(
    "ui_view_battlechoiceview",
    build("BattleChoiceView", {
      [CHOICE.description]: [label()],
      [CHOICE.accept]: [label()],
      [CHOICE.decline]: [label()],
      [CHOICE.image]: [raw()],
      [CHOICE.acceptButton]: [image()],
      [CHOICE.declineButton]: [image()],
    }),
  );
}

describe("battle choices", () => {
  test("an offer in the stream is an event with its keys and image", () => {
    const s = reduce(createBattleState({ playerId: 1 }), create(BattleLib_UpdateResultSchema, { battleChoiceTriggered: { id: 9n, offerDescription: "D", offerImage: "icons/x", offerDescriptionAccept: "A", offerDescriptionDecline: "N" } }));
    const [events] = takeEvents(s);
    expect(events).toEqual([{ kind: "choice", clock: 0, id: 9n, description: "D", image: "icons/x", accept: "A", decline: "N" }]);
  });

  test("the popup shows the offer's texts and image; a button answers with the offer's id and closes it", () => {
    const v = choiceView();
    const p = new ChoicePopup(v, { t: (k: string) => k.toLowerCase() });
    p.show({ id: 9n, description: "D", image: "icons/x", accept: "A", decline: "N" }, { bundle: "icons", pathId: 4n });
    const r = v.root;
    expect([textOf(r.find(CHOICE.description)), textOf(r.find(CHOICE.accept)), textOf(r.find(CHOICE.decline))]).toEqual(["d", "a", "n"]);
    expect(r.find(CHOICE.image).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 4n });
    expect(p.tap([r.find(CHOICE.description)])).toBeNull();
    expect(p.tap([r.find(CHOICE.declineButton)])).toEqual({ id: 9n, accepted: false });
    expect(p.offer).toBeNull();
    p.show({ id: 10n, description: "D", image: "", accept: "A", decline: "N" }, undefined);
    expect(r.find(CHOICE.image).active).toBe(false);
    expect(p.tap([r.find(CHOICE.acceptButton)])).toEqual({ id: 10n, accepted: true });
    // the answer as a player message
    expect(create(BattleLib_PlayerMessageSchema, choiceDecided(10n, true)).battleChoiceDecided).toMatchObject({ id: 10n, accepted: true });
  });
});
