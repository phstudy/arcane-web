// Reads a battle recording written by tools/record-battle.mjs (the format is described there).

import { fromBinary } from "@bufbuild/protobuf";
import {
  BattleLib_BootstrapSchema,
  BattleLib_UpdateResultListSchema,
  type BattleLib_Bootstrap,
  type BattleLib_UpdateResult,
} from "../../src/gen/serverproto_pb";

export interface Recording {
  playerId: number;
  bootstrap: BattleLib_Bootstrap;
  /** the server's update frames in order; `catchUp` marks the first frame after "rc:3" on a reconnected socket
   *  (frames before that rc:3 are left out, as BattleSocket drops them) */
  frames: { results: BattleLib_UpdateResult[]; catchUp: boolean }[];
  /** the server's control messages in order */
  controls: string[];
}

export function parseRecording(bytes: Uint8Array): Recording {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  const rec: Recording = { playerId: 0, bootstrap: fromBinary(BattleLib_BootstrapSchema, new Uint8Array()), frames: [], controls: [] };
  let reconnect: "none" | "awaitingReady" | "next" = "none";
  for (let o = 0; o < bytes.length; ) {
    const kind = bytes[o]!;
    const n = dv.getUint32(o + 1, true);
    const body = bytes.subarray(o + 5, o + 5 + n);
    if (body.length !== n) throw new Error(`recording truncated at byte ${o}`);
    o += 5 + n;
    if (kind === 0) rec.bootstrap = fromBinary(BattleLib_BootstrapSchema, body);
    else if (kind === 1) {
      if (reconnect === "awaitingReady") continue;
      rec.frames.push({ results: fromBinary(BattleLib_UpdateResultListSchema, body).results, catchUp: reconnect === "next" });
      reconnect = "none";
    } else if (kind === 2) {
      const t = text.decode(body);
      rec.controls.push(t);
      if (t === "rc:3" && reconnect === "awaitingReady") reconnect = "next";
    } else if (kind === 5) reconnect = "awaitingReady";
    else if (kind === 6) rec.playerId = (JSON.parse(text.decode(body)) as { player_id: number }).player_id;
  }
  return rec;
}
