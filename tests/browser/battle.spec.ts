import { create, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { BattleLib_BootstrapSchema, BattleLib_UpdateResultListSchema, BattleLib_UpdateResultSchema, type BattleLib_UpdateResult } from "../../src/gen/serverproto_pb";
import type { BattleExposed, TapRect } from "../../src/screens/battle";
import { parseRecording } from "../support/battle-recording";

// The battle screen on a test page (battle.ts): a scripted battle connection fed with update frames, a manual frame
// clock. Synthetic: a one-on-one battle over synthetic views is played to the victory view by tapping a card, as a
// player does; auto battle, speed and the menu's forfeit send what the server expects. Opt-in (ARCANE_CONTENT_DIR and
// ARCANE_BATTLE_RECORDING, a recording written by tools/record-battle.mjs): a recorded battle drives the screen over
// the real content set to its victory view, screenshots saved under test-results/.

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const frame = (...results: MessageInitShape<typeof BattleLib_UpdateResultSchema>[]) =>
  b64(toBinary(BattleLib_UpdateResultListSchema, create(BattleLib_UpdateResultListSchema, { results: results.map((r) => create(BattleLib_UpdateResultSchema, r)) })));

/** player 1 (team 0): unit 3 with a basic on an enemy and a special; the AI's unit 0 */
const bootstrap = b64(
  toBinary(
    BattleLib_BootstrapSchema,
    create(BattleLib_BootstrapSchema, {
      environment: { map: { encounters: [{ id: "0" }] } },
      players: [
        { playerId: 1, teamId: 0, isHuman: true, squads: [{ units: [{ bootstrapUniqueId: 1, level: 7, abilities: [{ id: 0, abilityType: 1, targetEnemy: true, nameKey: "X_ABILBASIC_NAME", descKey: "X_ABILBASIC_DESC", balanceVars: [42] }, { id: 2, abilityType: 3, manaCost: 2, targetEnemy: true }] }] }] },
        { playerId: 0, teamId: 1, squads: [{ units: [{ bootstrapUniqueId: 2, level: 3 }] }] },
      ],
    }),
  ),
);

const start = frame(
  {
    encountersStarted: [0],
    spawns: [
      { unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 2, maxHp: 100, x: 3, y: 0 },
      { unitId: 3, teamId: 0, playerId: 1, bootstrapUniqueId: 1, maxHp: 200, x: -3, y: 0 },
    ],
  },
  { health: [{ unitId: 0, healthPercent: 1, speedBarPercent: 0.4 }, { unitId: 3, healthPercent: 1, speedBarPercent: 1 }], unitTurnInfo: [{ unitId: 3, turnOrder: 0 }, { unitId: 0, turnOrder: 1 }] },
  { clockS: 0.1, unitTurnStarted: { unitId: 3, playerId: 1 }, hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1 }, { sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 3, manaCost: 1 }] }] },
);
/** the cast the player asked for, played out: a crit kills the enemy, the battle is won with 3 stars */
const castAndWin = frame(
  { clockS: 0.2, battleBusy: true, castStarts: [{ castId: 0, sourceType: 1, sourceId: 3, abilityId: 0 }], hands: [{ playerId: 1, hand: [] }] },
  { clockS: 1.2, battleBusy: true, damage: [{ unitId: 0, amount: 120, isCrit: true }], deaths: [0], health: [{ unitId: 0, healthPercent: 0 }] },
  { clockS: 2.0, castEnds: [{ castId: 0, sourceType: 1, sourceId: 3, reason: 1 }] },
  { clockS: 2.1, encountersEnded: [0], battleEnded: { winningTeam: 0, reason: 1, teamResults: [{ teamId: 0, starCount: 3n }, { teamId: 1, starCount: 0n }] } },
);

async function open(page: Page, pending = 0, recorded = 3) {
  await page.goto("/tests/browser/battle.html?e2e");
  await expect(page).toHaveTitle("ready");
  await page.evaluate(([b, p, r]) => window.battlePage.synthetic(b as string, p as number, r as number), [bootstrap, pending, recorded] as const);
  await expect.poll(() => page.evaluate(() => window.battlePage.ready())).toBe(true);
}

const exposed = (page: Page) => page.evaluate(() => window.__arcaneBattle as BattleExposed);
/** lets frames pass (half a second per poll: the result follows the end's answer by 3 s) until the screen reaches
 *  `phase` (the result shows once the wipe covers the battle) */
const untilPhase = (page: Page, phase: BattleExposed["phase"], timeout = 5000) =>
  expect
    .poll(
      async () => {
        await page.evaluate(() => window.battlePage.step(0.5));
        return (await exposed(page)).phase;
      },
      { timeout },
    )
    .toBe(phase);
const tap = (page: Page, r: TapRect | undefined) => {
  if (!r) throw new Error("nothing to tap there");
  return page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
};

test("a card tapped on the player's turn casts on the only enemy; the battle plays out to the victory view with its stars; CONTINUE leaves to the map", async ({ page }) => {
  await open(page, 2);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4)); // the turn starts at 0.1 s; the hand shows 0.25 s later
  let b = await exposed(page);
  expect(b.phase).toBe("battle");
  expect(b.hud).toMatchObject({ bars: 2, cards: 2, ready: [true, false], turnOrder: ["L7", "L3"], round: "1 / 1" });
  await tap(page, b.taps.cards[1]); // not ready: nothing goes out
  await tap(page, b.taps.cards[0]);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ casts: [{ sourceType: 1, sourceId: 3, abilityId: 0, targetUnit: 0, spawnIndex: 0 }] }]);

  await page.evaluate((f) => window.battlePage.frame(f), castAndWin);
  await page.evaluate(() => window.battlePage.step(1.25));
  b = await exposed(page);
  expect(b.hud!.flying).toEqual(["120"]); // the crit, flying over the enemy
  expect(b.hud!.cards).toBe(0);
  // the end, then the game server asked (twice pending, then answered) and the victory view
  await page.evaluate(() => window.battlePage.step(3));
  await untilPhase(page, "result");
  expect(await page.evaluate(() => window.battlePage.ends())).toBe(3);
  b = await exposed(page);
  expect(b.result).toEqual({ title: "VICTORY!", stars: 3, rewards: ["250"], continue: "CONTINUE", won: true });
  await page.evaluate(() => window.battlePage.step(0.1));
  await tap(page, (await exposed(page)).taps.continue);
  await expect.poll(() => page.evaluate(() => window.battlePage.shown())).toBe("screen campaign-map");
  expect(await page.evaluate(() => window.battlePage.control())).toContain("close");
});

test("the victory view shows the stars the game server recorded, not the engine's own count", async ({ page }) => {
  await open(page, 0, 1); // the battle server reported one star: the node's progress says 1
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate((f) => window.battlePage.frame(f), castAndWin); // the engine here counts 3
  await page.evaluate(() => window.battlePage.step(4));
  await untilPhase(page, "result");
  expect((await exposed(page)).result).toMatchObject({ won: true, stars: 1 });
});

test("the end is asked for as soon as the battle ends; the result covers the battle 3 s after its answer", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate((f) => window.battlePage.frame(f), castAndWin);
  await page.evaluate(() => window.battlePage.step(2.3)); // the end is at 2.1 s of the battle's clock
  await expect.poll(() => page.evaluate(() => window.battlePage.ends())).toBe(1);
  // answered at once: the battle stays for 3 s of frames, its units playing their victory
  await page.evaluate(() => window.battlePage.step(2.8));
  expect((await exposed(page)).phase).toBe("ending");
  await untilPhase(page, "result");
});

test("the hand shows only on the player's own turn and without auto battle", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.1));
  let b = await exposed(page);
  expect(b.handShown).toBe(false); // not yet: it shows 0.25 s after the turn starts (at 0.1 s)
  await page.evaluate(() => window.battlePage.step(0.3));
  b = await exposed(page);
  expect(b.handShown).toBe(true);
  expect(b.hud!.cards).toBe(2);
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 0.3, unitTurnStarted: { unitId: 0, playerId: 0 } }));
  await page.evaluate(() => window.battlePage.step(0.3));
  b = await exposed(page);
  expect(b.handShown).toBe(false);
  expect(b.hud!.cards).toBe(0);
});

test("units stand on their battle positions facing the other side; a visual runs the caster up to its target, another jumps it back; a position update snaps", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(2));
  let b = await exposed(page);
  // scene x is the battle's mirrored: the player's unit at battle (-3, 0) stands at scene (3, 0, 0) and faces scene -x
  expect(b.scene[3]!.at).toEqual([3, 0, 0]);
  expect(b.scene[3]!.facing[0]).toBeCloseTo(-1, 3);
  expect(b.scene[0]!.facing[0]).toBeCloseTo(1, 3);
  // the run up: 6 m apart, it stops 2 m short, at 10 m/s
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 0.4, visualsOnUnits: [{ visualId: 1n, casterUnitId: 3, targetUnitId: 0, expireTime: 3, sourceId: 1 }] }));
  await page.evaluate(() => window.battlePage.step(1));
  b = await exposed(page);
  expect(b.scene[3]!.at[0]).toBeCloseTo(-1, 2);
  // the jump back to its own spot (a world visual at its battle position)
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 1.5, visualsOnWorld: [{ visualId: 2n, casterUnitId: 3, targetPosX: -3, targetPosY: 0, targetPosVerticality: -1, expireTime: 2, sourceId: 1 }] }));
  await page.evaluate(() => window.battlePage.step(1.35)); // the battle clock reaches it after 1.1 s; half way through
  b = await exposed(page);
  expect(b.scene[3]!.at[1]).toBeGreaterThan(0.5); // in the air
  await page.evaluate(() => window.battlePage.step(1));
  b = await exposed(page);
  expect(b.scene[3]!.at.map((v) => +v.toFixed(3))).toEqual([3, 0, 0]);
  // a position update snaps
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 2.5, positions: [{ unitId: 0, x: 4, y: 1 }] }));
  await page.evaluate(() => window.battlePage.step(1));
  expect((await exposed(page)).scene[0]!.at).toEqual([-4, 0, 1]);
});

test("an enemy tapped beforehand is where the next enemy ability goes", async ({ page }) => {
  await open(page);
  const two = frame(
    {
      encountersStarted: [0],
      spawns: [
        { unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 2, maxHp: 100, x: 3, y: -2 },
        { unitId: 1, teamId: 1, playerId: 0, bootstrapUniqueId: 2, maxHp: 100, x: 3, y: 2 },
        { unitId: 3, teamId: 0, playerId: 1, bootstrapUniqueId: 1, maxHp: 200, x: -3, y: 0 },
      ],
    },
    { clockS: 0.1, unitTurnStarted: { unitId: 3, playerId: 1 }, hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1 }] }] },
  );
  await page.evaluate((f) => window.battlePage.frame(f), two);
  await page.evaluate(() => window.battlePage.step(0.4));
  let b = await exposed(page);
  expect(b.target).toBe(0); // the first enemy
  const u = b.taps.units[1]!;
  await page.mouse.click(u.x, u.y);
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect(b.lastTap).toBe("target");
  expect(b.target).toBe(1);
  await tap(page, b.taps.cards[0]);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ casts: [{ sourceType: 1, sourceId: 3, abilityId: 0, targetUnit: 1, spawnIndex: 0 }] }]);
});

test("auto battle and speed send what the server expects; the menu's forfeit asks the server to end the battle", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.battlePage.allReady());
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.2));
  let b = await exposed(page);
  await tap(page, b.taps.auto);
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect(b.hud!.auto).toBe(true);
  await tap(page, b.taps.speed);
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.speed).toBe("1.5x");
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ autoBattle: { enabled: true } }]);
  await tap(page, b.taps.menu);
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  await tap(page, b.taps.forfeit); // asked first, in the game's dialog: YES FORFEIT where the cancel button stands
  const shown = async () => (await page.evaluate(() => window.battlePage.step(0.05)), await exposed(page));
  await expect.poll(async () => (await shown()).dialog?.text).toBe("ARE YOU SURE YOU WANT TO FORFEIT?");
  expect((await exposed(page)).dialog!.button).toBe("YES FORFEIT");
  expect(await page.evaluate(() => window.battlePage.control())).toEqual(["speed 1.5"]);
  await tap(page, (await exposed(page)).taps.question!.no); // DON'T FORFEIT: the menu stays
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect([b.dialog, !!b.menu]).toEqual([null, true]);
  await tap(page, b.taps.forfeit);
  await expect.poll(async () => (await shown()).taps.question).toBeTruthy();
  await tap(page, (await exposed(page)).taps.question!.yes);
  expect(await page.evaluate(() => window.battlePage.control())).toEqual(["speed 1.5", "forfeit"]);
});

test("the wipe covers the screen until the first encounter starts, then slides away", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.battlePage.step(0.1));
  expect((await exposed(page)).wipe).toBe("covered");
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.3));
  expect((await exposed(page)).wipe).toBe("out");
  await page.evaluate(() => window.battlePage.step(1));
  expect((await exposed(page)).wipe).toBe("gone");
});

test("holding a card shows its tooltip (name, description with its value); letting go casts nothing; a quick tap casts", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  const card = (await exposed(page)).taps.cards[0]!;
  await page.mouse.move(card.x + card.w / 2, card.y + card.h / 2);
  await page.mouse.down();
  await page.evaluate(() => window.battlePage.step(0.2));
  expect((await exposed(page)).tooltip).toMatchObject({ name: "Slash", description: "Deals 42 damage." });
  await page.mouse.up();
  await page.evaluate(() => window.battlePage.step(0.05));
  let b = await exposed(page);
  expect(b.tooltip).toBeUndefined();
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([]);
  await tap(page, b.taps.cards[0]);
  expect(await page.evaluate(() => window.battlePage.sent())).toHaveLength(1);
});

test("a hold that drifts off into a drag (no tap follows) does not swallow the next tap", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  const card = (await exposed(page)).taps.cards[0]!;
  await page.mouse.move(card.x + card.w / 2, card.y + card.h / 2);
  await page.mouse.down();
  await page.evaluate(() => window.battlePage.step(0.3));
  expect((await exposed(page)).tooltip).toBeDefined();
  await page.mouse.move(card.x + card.w / 2 - 60, card.y + card.h / 2 - 60, { steps: 4 }); // a drag: no tap follows the release
  await page.mouse.up();
  await page.evaluate(() => window.battlePage.step(0.05));
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([]);
  await tap(page, (await exposed(page)).taps.cards[0]);
  expect(await page.evaluate(() => window.battlePage.sent())).toHaveLength(1);
});

test("a reconnect while the wipe covers the loading: the catch-up of the battle under way sends the wipe away", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.battlePage.step(0.1));
  expect((await exposed(page)).wipe).toBe("covered");
  await page.evaluate((f) => window.battlePage.frame(f, true), start);
  await page.evaluate(() => window.battlePage.step(0.2));
  expect((await exposed(page)).wipe).toBe("out");
  await page.evaluate(() => window.battlePage.step(1));
  expect((await exposed(page)).wipe).toBe("gone");
});

test("a card that cannot be cast says why where it was tapped, and the alert fades", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  await tap(page, (await exposed(page)).taps.cards[1]); // one charge of two
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).alert).toBe("AVAILABLE NEXT TURN");
  await page.evaluate(() => window.battlePage.step(1.5));
  expect((await exposed(page)).alert).toBeNull();
  // a cast the battle server refuses says its failure code's text
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 0.3, useAbilityResponses: [{ playerId: 1, sourceType: 1, sourceId: 3, abilityId: 0, success: false, failureCode: 3 }] }));
  await page.evaluate(() => window.battlePage.step(0.25)); // the battle clock reaches 0.3 s
  expect((await exposed(page)).alert).toBe("No Valid Target");
});

test("the menu stops an adventure battle while open, keeps its toggles, and shows FORFEIT disabled while the battle says so", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  await tap(page, (await exposed(page)).taps.menu);
  await page.evaluate(() => window.battlePage.step(0.05));
  let b = await exposed(page);
  expect(b.paused).toBe(true);
  expect(b.menu).toMatchObject({ toggles: { music: true, sfx: true, damageNumbers: true, abilityCameras: true }, forfeit: true, forfeitPressable: true, quitDisabled: null });
  await tap(page, b.taps.toggles!.damageNumbers);
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).menu!.toggles.damageNumbers).toBe(false);
  // results wait while the battle is stopped
  await page.evaluate((f) => window.battlePage.frame(f), frame({ clockS: 0.45, forfeitEnabled: [{ playerId: 1, enabled: false }] }));
  await page.evaluate(() => window.battlePage.step(0.5));
  expect((await exposed(page)).menu!.forfeitPressable).toBe(true);
  await tap(page, (await exposed(page)).taps.resume);
  await page.evaluate(() => window.battlePage.step(0.4)); // the battle clock reaches 0.45 s
  b = await exposed(page);
  expect(b.paused).toBe(false);
  await tap(page, b.taps.menu);
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).menu).toMatchObject({ toggles: { damageNumbers: false }, forfeitPressable: false, quitDisabled: "FORFEIT IS CURRENTLY DISABLED" });
  // kept for the next battle
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("arcane.prefs") ?? "{}").damageNumbers)).toBe(false);
});

test("auto battle turned on before the battle server is ready goes out once it is (rc:3); a change while reconnecting goes out after the next rc:3", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.battlePage.step(0.2));
  let b = await exposed(page);
  await tap(page, b.taps.auto); // the battle server is still bootstrapping: it drops player messages
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.auto).toBe(true);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([]);
  await page.evaluate(() => window.battlePage.allReady());
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ autoBattle: { enabled: true } }]);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.2));

  // the connection drops; auto is turned off meanwhile; the battle server keeps the battle's auto state
  await page.evaluate(() => window.battlePage.status("reconnecting"));
  b = await exposed(page);
  await tap(page, b.taps.auto);
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.auto).toBe(false);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ autoBattle: { enabled: true } }]);
  await page.evaluate(() => window.battlePage.status("open"));
  await page.evaluate(() => window.battlePage.allReady());
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ autoBattle: { enabled: true } }, { autoBattle: { enabled: false } }]);
  // another reconnect with nothing changed sends nothing again
  await page.evaluate(() => window.battlePage.status("reconnecting"));
  await page.evaluate(() => window.battlePage.status("open"));
  await page.evaluate(() => window.battlePage.allReady());
  expect(await page.evaluate(() => window.battlePage.sent())).toHaveLength(2);
});

test("back after the page was hidden 2 s or more: the catch-up indicator shows and the auto toggle waits until the player casts; 10 s or more recovers the connection", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  await page.evaluate(() => window.battlePage.away(1.9));
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.catchingUp).toBe(false);
  await page.evaluate(() => window.battlePage.away(2));
  await page.evaluate(() => window.battlePage.step(0.05));
  let b = await exposed(page);
  expect(b.hud!.catchingUp).toBe(true);
  await tap(page, b.taps.auto);
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.auto).toBe(false);
  await tap(page, b.taps.cards[0]);
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect(b.hud!.catchingUp).toBe(false);
  expect(await page.evaluate(() => window.battlePage.control())).not.toContain("recover");
  await page.evaluate(() => window.battlePage.away(10));
  expect(await page.evaluate(() => window.battlePage.control())).toContain("recover");
});

test("a dropped connection shows the reconnect notice until the socket is back", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.status("reconnecting"));
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.reconnecting).toBe(true);
  await page.evaluate(() => window.battlePage.status("open"));
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).hud!.reconnecting).toBe(false);
});

test("a card tapped while the connection is down is not cast: the card is dropped and a short notice says why", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.4));
  await page.evaluate(() => window.battlePage.status("reconnecting"));
  await page.evaluate(() => window.battlePage.step(0.05));
  let b = await exposed(page);
  await tap(page, b.taps.cards[0]);
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect(b.lastTap).toBe("notSent");
  expect(b.notice).toMatch(/not connected/i);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([]);
  // back: the same card casts
  await page.evaluate(() => window.battlePage.status("open"));
  await page.evaluate(() => window.battlePage.step(0.05));
  b = await exposed(page);
  expect(b.notice).toBe("");
  await tap(page, b.taps.cards[0]);
  expect(await page.evaluate(() => window.battlePage.sent())).toEqual([{ casts: [{ sourceType: 1, sourceId: 3, abilityId: 0, targetUnit: 0, spawnIndex: 0 }] }]);
});

test("a reconnect's catch-up rebuilds the scene: units without a model leave no capsule behind", async ({ page }) => {
  await open(page);
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate(() => window.battlePage.step(0.2));
  expect((await exposed(page)).models).toBe(2); // both placeholders (the synthetic set has no models)
  // the socket came back: its first frame holds the whole battle and replaces the state
  await page.evaluate((f) => window.battlePage.frame(f, true), start);
  await page.evaluate(() => window.battlePage.step(0.2));
  await page.evaluate((f) => window.battlePage.frame(f, true), start);
  await page.evaluate(() => window.battlePage.step(0.2));
  expect((await exposed(page)).models).toBe(2);
});

test("a connection lost while the result is being asked for: a tap leaves the battle", async ({ page }) => {
  await open(page, -1); // the game server never answers the end
  await page.evaluate((f) => window.battlePage.frame(f), start);
  await page.evaluate((f) => window.battlePage.frame(f), castAndWin);
  await page.evaluate(() => window.battlePage.step(4));
  expect((await exposed(page)).phase).toBe("ending");
  await page.evaluate(() => window.battlePage.status("lost"));
  await page.evaluate(() => window.battlePage.step(0.05));
  expect((await exposed(page)).notice).toMatch(/tap to leave/);
  await page.mouse.click(640, 360);
  await expect.poll(() => page.evaluate(() => window.battlePage.shown())).toBe("screen campaign-map");
});

const dir = process.env.ARCANE_CONTENT_DIR;
const recording = process.env.ARCANE_BATTLE_RECORDING;

test("a recorded battle plays over the real content set to its victory view", async ({ page, browserName }) => {
  test.skip(!dir || !recording || !existsSync(recording), "needs ARCANE_CONTENT_DIR and ARCANE_BATTLE_RECORDING");
  test.skip(browserName !== "chromium", "one browser is enough for the real render");
  test.setTimeout(300_000);
  const rec = parseRecording(readFileSync(recording!));
  await page.goto("/tests/browser/battle.html?e2e");
  await expect(page).toHaveTitle("ready");
  await page.evaluate((b) => window.battlePage.real(b), b64(toBinary(BattleLib_BootstrapSchema, rec.bootstrap)));
  await expect.poll(() => page.evaluate(() => window.battlePage.ready()), { timeout: 240_000 }).toBe(true);
  const results = (r: BattleLib_UpdateResult[]) => b64(toBinary(BattleLib_UpdateResultListSchema, create(BattleLib_UpdateResultListSchema, { results: r })));
  mkdirSync("test-results", { recursive: true });
  let shot = false;
  for (const f of rec.frames) {
    await page.evaluate(([r, c]) => window.battlePage.frame(r as string, c as boolean), [results(f.results), f.catchUp]);
    await page.evaluate(() => window.battlePage.step(4, 0.1));
    if (!shot && (await exposed(page)).hud?.turnOrder.length) {
      await page.screenshot({ path: "test-results/battle_real.png" });
      shot = true;
    }
  }
  const b = await exposed(page);
  console.log(`arena: ${b.arena}`);
  await page.evaluate(() => window.battlePage.step(3, 0.1));
  await untilPhase(page, "result", 60_000);
  await page.evaluate(() => window.battlePage.step(0.2, 0.1));
  await page.screenshot({ path: "test-results/battle_real_victory.png" });
  expect((await exposed(page)).result).toMatchObject({ won: true, stars: 3 });
});
