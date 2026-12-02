import { create, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { EquipEmoteResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import type { PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import type { Caller } from "../../src/server-requests";
import { equipEmote } from "../../src/screens/emote-inventory";
import { fakeSession } from "../support/fake-session";

// Equipping an emote: the deck is built from the player as the request goes out, the saved deck is applied before the
// request counts as done, and a second equip made meanwhile is refused (busy), nothing sent.

function setup() {
  const sent: bigint[][] = [];
  const release: (() => void)[] = [];
  const applied: PlayerChange[] = [];
  const player = create(PlayerSchema, { emoteDeck: [1n, 2n, 0n, 0n, 0n] });
  const conn: Caller = {
    call<S extends DescMessage>(_rpc: string, req: Message): Promise<MessageShape<S>> {
      const deck = (req as unknown as { emoteDeck: bigint[] }).emoteDeck;
      sent.push(deck);
      return new Promise((resolve) => release.push(() => resolve(create(EquipEmoteResponseSchema, { emoteDeck: deck }) as unknown as MessageShape<S>)));
    },
  };
  const requests = new RequestsInFlight();
  const session = fakeSession({
    conn,
    requests,
    player: async () => player,
    applyPlayer: async (c: PlayerChange) => {
      applied.push(c);
      if (c.emoteDeck) player.emoteDeck = [...c.emoteDeck];
    },
  });
  return { session, sent, release, applied, requests };
}

describe("equipEmote", () => {
  test("the deck goes out with the emote in its slot; the saved deck is applied before the key is released", async () => {
    const { session, sent, release, applied, requests } = setup();
    const done = equipEmote(session, 2, 9);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toEqual([[1n, 2n, 9n, 0n, 0n]]);
    expect(requests.has("equip emote")).toBe(true);
    release[0]!();
    expect(await done).toBe("saved");
    expect(applied).toEqual([{ emoteDeck: [1n, 2n, 9n, 0n, 0n] }]);
    expect(requests.has("equip emote")).toBe(false);
  });

  test("a second equip while the first is out is refused with nothing sent; it builds on the saved deck once free", async () => {
    const { session, sent, release } = setup();
    const first = equipEmote(session, 2, 9);
    await Promise.resolve();
    await Promise.resolve();
    expect(await equipEmote(session, 3, 8)).toBe("busy");
    expect(sent).toHaveLength(1);
    release[0]!();
    await first;
    const second = equipEmote(session, 3, 8);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent[1]).toEqual([1n, 2n, 9n, 8n, 0n]);
    release[1]!();
    expect(await second).toBe("saved");
  });
});
