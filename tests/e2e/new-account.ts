// The account an end-to-end test of another feature connects with: past the tutorial and every guide step.
//
// A new account's first screen is the tutorial battle (screens/tutorial.ts), and the server sends guide steps to the
// player (after a skip, a pointer at DAILY QUESTS; after a level reached or a feature unlocked, others) that, as in the
// original, hold back every other tap until followed. A test of another feature makes its account here, over the
// protocol, before each Connect: a new account (none kept for the server yet) skips the tutorial, and every guide step
// the server has for the player (now or unlocked by finishing another) is dismissed, as a player who followed them.
// Home's special offer popups are used up for the account's current window (as after two popups), so home takes taps
// at once; a test of the popups keeps them (`keepOffers`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { create, toBinary } from "@bufbuild/protobuf";
import { expect, type Page } from "@playwright/test";
import { ClaimDailyLoginRequestSchema, ClaimDailyLoginResponseSchema, DismissContextualMessageRequestSchema, DismissContextualMessageResponseSchema, PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, SpellSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { admin } from "./admin";
import { expectForm } from "../support/connect";

/** at most this many rounds of guide steps (each round may unlock the next steps) */
const ROUNDS = 20;

/**
 * Makes the page's account ready for Connect to go home (see the file comment); `keepGuide`: leaves the guide steps
 * (the tutorial's own tests); `keepDailyLogin`: leaves today's daily login unclaimed (home opens its calendar by
 * itself); `keepOffers`: leaves home's special offer popups to show; `keepGroups`: the guide groups left to show (the
 * others are dismissed). Returns the account's anonymous id.
 */
export async function skipTutorialFirst(page: Page, { keepGuide = false, keepDailyLogin = false, keepOffers = false, keepGroups = [] as readonly bigint[] } = {}): Promise<string> {
  await expectForm(page, "skipTutorialFirst");
  const origin = new URL(page.url()).origin;
  const kept = await page.evaluate((key) => localStorage.getItem(key), anonIdKey(origin));
  const anonId = kept ?? crypto.randomUUID();
  if (!kept) await page.evaluate(([key, id]) => localStorage.setItem(key, id), [anonIdKey(origin), anonId] as const);
  const conn = new Connection(origin);
  try {
    await conn.login(anonId);
    if (!kept) await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
    // the server unlocks steps after answering a request (the next answer shows them): done once an answer that
    // follows another shows none
    let empty = 0;
    for (let round = 0; !keepGuide && round < ROUNDS && empty < 2; round++) {
      const ids = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.unlockedContextualMessageGroupIds.filter((id) => !keepGroups.includes(id));
      empty = ids.length ? 0 : empty + 1;
      for (const id of ids) await conn.call("dismiss_contextual_message", create(DismissContextualMessageRequestSchema, { messageGroupId: id }), DismissContextualMessageResponseSchema);
    }
    const login = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.dailyLoginStatus;
    if (!keepDailyLogin && login && !login.todayClaimed && login.definitionId) await conn.call("claim_daily_login", create(ClaimDailyLoginRequestSchema, {}), ClaimDailyLoginResponseSchema);
    if (!keepOffers) {
      const id = String((await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id);
      await page.evaluate(([key, prefs]) => localStorage.setItem(key, prefs), [`arcane.specialOffers.${id}`, JSON.stringify({ count: 1e6, windowStart: Math.floor(Date.now() / 1000), seen: {} })] as const);
    }
  } finally {
    conn.close();
  }
  return anonId;
}

/**
 * Gives an account (not online: before Connect) what fields a full squad in battles whose restrictions ask for one, as
 * an event's tiers do (their unit filter asks a level, 21 and up on the first tiers; a full squad is five units and two
 * spells, and a new account owns one spell): its units at level 35, rarity 3, gear tier 3 (admin API), and a second
 * obtainable spell from the content set's gamedata (ARCANE_CONTENT_DIR), merged in through the admin import.
 */
export async function fieldFullSquad(origin: string, anonId: string, contentDir: string): Promise<void> {
  const conn = new Connection(origin);
  await conn.login(anonId);
  const res = await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema);
  conn.close();
  const p = res.player!;
  const gd = JSON.parse(readFileSync(join(contentDir, "gamedata", "gamedata-static.json"), "utf8")) as { spell: { id: number; obtainable?: boolean; isHidden?: boolean }[] };
  for (const s of gd.spell) {
    if (p.spellInventory.length >= 2) break;
    if (s.obtainable && !s.isHidden && !p.spellInventory.some((x) => x.definitionId === BigInt(s.id))) p.spellInventory.push(create(SpellSchema, { definitionId: BigInt(s.id), level: 1n }));
  }
  const api = await admin(origin, "full-squad");
  const bin = toBinary(PlayerResponseSchema, create(PlayerResponseSchema, { ...res, player: p }));
  // the import takes an account that is not online: the socket just closed may linger a moment
  await expect.poll(() => api.merge(String(p.id), bin), { message: "the admin import takes the account once it is offline", timeout: 30_000 }).toBe(200);
  await api.level(String(p.id), 30);
  await api.post(`players/${p.id}/units`, { units: p.unitInventory.map((u) => Number(u.definitionId)), rarity: 3, level: 35, gear_tier: 3 });
}
