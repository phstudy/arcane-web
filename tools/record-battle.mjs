#!/usr/bin/env node
// Records a real remote campaign battle to a local file, for the opt-in replay test (tests/unit/battle-state.test.ts
// with ARCANE_BATTLE_RECORDING) and for working on the battle screen without a server. Keep recordings outside the
// repo: they carry the content set's unit and ability ids.
//
//   node tools/record-battle.mjs <game server URL> <out file> [--manual] [--reconnect-at N] [--campaign ID] [--speed S]
//
// New anonymous account -> skip_tutorial -> POST /web/remote/pve_battle_start (the campaign's first node, the five
// strongest characters) -> the battle server's websocket with the ticket. Plays with auto battle, or with --manual
// casts the hand's last card (the strongest ability) on the first living enemy at each of the player's turns, and the
// basic attack when the server refuses it (still charging). --reconnect-at N
// drops the socket after the Nth server frame and connects again with the same ticket (the server answers with a
// catch-up frame). Every frame both ways is written as it happened.
//
// File format: a sequence of records [kind u8][length u32 LE][bytes]; kinds: 0 bootstrap (BattleLib_Bootstrap from
// pve_battle_start), 1 server binary (BattleLib_UpdateResultList), 2 server text (control), 3 client binary
// (BattleLib_PlayerMessage), 4 client text, 5 reconnect marker (empty; the frames after it come from a new socket),
// 6 start info (JSON: player_id, team_id).

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { fileDesc } from "@bufbuild/protobuf/codegenv2";
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

// The generated module is TypeScript with enums, which Node cannot strip: take its embedded descriptor instead.
const gen = readFileSync(new URL("../src/gen/serverproto_pb.ts", import.meta.url), "utf8");
const file = fileDesc(/fileDesc\("([^"]+)"/.exec(gen)[1]);
const CLIENT_VERSION = /CLIENT_VERSION = "([^"]+)"/.exec(readFileSync(new URL("../src/net/release.ts", import.meta.url), "utf8"))[1];
const msg = (name) => {
  const m = file.messages.find((d) => d.name === name);
  if (!m) throw new Error(`no message ${name}`);
  return m;
};
const nested = (parent, name) => msg(parent).nestedMessages.find((d) => d.name === name);

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const manual = args.includes("--manual");
if (manual) args.splice(args.indexOf("--manual"), 1);
const reconnectAt = Number(flag("--reconnect-at") ?? 0);
const campaign = BigInt(flag("--campaign") ?? "7495537894870835");
const speed = Number(flag("--speed") ?? 4);
const [baseArg, out] = args;
if (!baseArg || !out) {
  console.error("usage: record-battle.mjs <game server URL> <out file> [--manual] [--reconnect-at N] [--campaign ID] [--speed S]");
  process.exit(2);
}
const base = baseArg.replace(/\/$/, "");

const records = [];
const record = (kind, bytes) => records.push({ kind, bytes: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes });
const save = () => {
  const total = records.reduce((n, r) => n + 5 + r.bytes.length, 0);
  const buf = new Uint8Array(total);
  const dv = new DataView(buf.buffer);
  let o = 0;
  for (const r of records) {
    buf[o] = r.kind;
    dv.setUint32(o + 1, r.bytes.length, true);
    buf.set(r.bytes, o + 5);
    o += 5 + r.bytes.length;
  }
  writeFileSync(out, buf);
  console.log(`wrote ${records.length} records, ${total} bytes to ${out}`);
};

let authToken = "";
let cid = 0n;
const envelope = (rpc, reqName, init) =>
  toBinary(
    msg("RequestEnvelope"),
    create(msg("RequestEnvelope"), {
      rpcName: rpc,
      correlationId: ++cid,
      authToken,
      clientVersion: CLIENT_VERSION,
      payload: toBinary(msg(reqName), create(msg(reqName), init)),
    }),
  );
const payloadOf = (bytes, resName) => {
  const env = fromBinary(msg("ResponseEnvelope"), bytes);
  if (env.responseCode !== 0) throw new Error(`rpc failed: ${env.responseCode} ${env.errorMessage}`);
  return fromBinary(msg(resName), env.payload);
};
const post = async (path, body) => {
  const r = await fetch(`${base}${path}`, { method: "POST", body });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
  return r;
};
const call = async (rpc, reqName, resName, init = {}) =>
  payloadOf(new Uint8Array(await (await post(`/${rpc}`, envelope(rpc, reqName, init))).arrayBuffer()), resName);

const auth = payloadOf(
  new Uint8Array(await (await post("/auth_token", envelope("auth_token", "AuthTokenRequest", { authType: 5, anonId: `record-${randomUUID()}`, clientAppVersion: "29.0" }))).arrayBuffer()),
  "AuthTokenResponse",
);
authToken = auth.authToken;
console.log("account", auth.publicId);
await call("skip_tutorial", "SkipTutorialRequest", "SkipTutorialResponse");
const player = (await call("player", "PlayerRequest", "PlayerResponse")).player;
const units = [...player.unitInventory].sort((a, b) => Number(b.powerRating) - Number(a.powerRating)).slice(0, 5).map((u) => u.definitionId);
const startBody = envelope("pve_battle_start", "PveBattleStartRequest", {
  campaignIdentifier: { campaignId: campaign },
  units,
  spells: player.spellInventory.slice(0, 2).map((s) => s.definitionId),
  leaderUnit: units[0],
});
const j = await (await post("/web/remote/pve_battle_start", startBody)).json();
const start = payloadOf(Uint8Array.from(atob(j.envelope), (c) => c.charCodeAt(0)), "PveBattleStartResponse");
if (!j.battle_id) throw new Error("no battle ticket");
const bootstrap = fromBinary(msg("BattleLib_Bootstrap"), start.bootstrapBytes);
const playerId = Number(start.playerId);
const team = bootstrap.players.find((p) => p.isHuman)?.teamId ?? 0;
record(6, JSON.stringify({ player_id: playerId, team_id: team }));
record(0, start.bootstrapBytes);
console.log("ticket", j.battle_server, j.battle_id, "player", playerId, "team", team);

const PM = msg("BattleLib_PlayerMessage");
const scheme = j.battle_server.endsWith(":443") ? "wss" : "ws";
const url = `${scheme}://${j.battle_server}/?battle_id=${encodeURIComponent(j.battle_id)}&player_token=${encodeURIComponent(j.player_token)}`;

// what --manual needs to pick a cast: living units by team, the player's hand, whose turn it is
const teamOf = new Map();
const dead = new Set();
let hand = [];
let ended = null;
let serverFrames = 0;
const acked = new Set();
const ackedEvents = new Set();

function play() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = "arraybuffer";
    let dropped = false;
    const sendText = (t) => (record(4, t), ws.send(t));
    const sendMsg = (init) => {
      const b = toBinary(PM, create(PM, init));
      record(3, b);
      ws.send(b);
    };
    ws.onopen = () => {
      sendText("rc:1");
      sendText(`rc:5:${playerId}:${speed}:0`);
    };
    ws.onerror = (e) => reject(new Error(`socket error ${e.message ?? ""}`));
    ws.onclose = () => (ended ? resolve() : dropped ? undefined : reject(new Error("socket closed before the end")));
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        record(2, e.data);
        if (e.data === "rc:3" && !manual) sendMsg({ autoBattle: { enabled: true } });
        return;
      }
      const bytes = new Uint8Array(e.data);
      record(1, bytes);
      serverFrames++;
      for (const r of fromBinary(msg("BattleLib_UpdateResultList"), bytes).results) {
        for (const s of r.spawns) (teamOf.set(s.unitId, s.teamId), dead.delete(s.unitId)); // ids are reused
        for (const d of r.deaths) dead.add(d);
        for (const h of r.hands) if (h.playerId === playerId) hand = h.hand;
        for (const enc of r.encountersStarted) {
          if (acked.has(enc)) continue;
          acked.add(enc);
          sendMsg({ cinematicDone: { encounterIndex: enc } });
          sendMsg({ encounterTransitionDone: { encounterIndex: enc } });
        }
        if (r.eventCinematicStart && !ackedEvents.has(r.eventCinematicStart.eventIndex)) {
          ackedEvents.add(r.eventCinematicStart.eventIndex);
          sendMsg({ eventCinematicDone: { eventIndex: r.eventCinematicStart.eventIndex } });
        }
        const target = () => [...teamOf].find(([id, t]) => t !== team && !dead.has(id))?.[0] ?? 0;
        const cast = (card, why) => {
          sendMsg({ casts: [{ sourceType: card.sourceType, sourceId: card.sourceId, abilityId: card.abilityId, targetUnit: target() }] });
          console.log(`${why}: unit ${card.sourceId} casts ${card.abilityId} on ${target()}`);
        };
        if (manual && r.unitTurnStarted && r.unitTurnStarted.playerId === playerId) {
          // the strongest card first (the last one), so the stream shows cooldowns; the basic attack if it fails
          const card = [...hand].reverse().find((c) => c.abilityImpairmentStatus === 0) ?? hand[0];
          if (card) cast(card, "turn");
          else console.log(`turn of unit ${r.unitTurnStarted.unitId}: no card in the hand`);
        }
        for (const u of r.useAbilityResponses) {
          if (manual && u.playerId === playerId && !u.success) {
            console.log(`cast refused (failure ${u.failureCode})`);
            if (hand[0]) cast(hand[0], "retry");
          }
        }
        if (r.battleEnded) ended = r.battleEnded;
      }
      if (ended) {
        ws.close();
        return;
      }
      if (reconnectAt && serverFrames === reconnectAt && !dropped) {
        dropped = true;
        console.log(`dropping the socket after ${serverFrames} frames`);
        ws.close();
        record(5, new Uint8Array());
        play().then(resolve, reject);
      }
    };
  });
}

// a stuck battle still leaves its frames on disk
const stop = () => (save(), process.exit(1));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const deadline = setTimeout(() => (console.error("no end within 5 minutes"), stop()), 300_000);
try {
  await play();
  clearTimeout(deadline);
  console.log(`winner team ${ended.winningTeam} (reason ${ended.reason}), stars`, ended.teamResults.map((t) => `${t.teamId}:${t.starCount}`).join(" "));
} finally {
  save();
}
