import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { create } from "@bufbuild/protobuf";
import { expect, test, type Page } from "@playwright/test";
import {
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  ClubWarNodeDetailRequestSchema,
  ClubWarNodeDetailResponseSchema,
  ClubWarRegisterMemberRequestSchema,
  ClubWarRegisterMemberResponseSchema,
  ClubWarRequestSchema,
  ClubWarResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  SkipTutorialRequestSchema,
  SkipTutorialResponseSchema,
} from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { anonIdKey } from "../../src/screens/connect";
import { NODE, REGISTER, REWARDS, SQUAD_BATTLE, TIERS, MEMBER_GIFT, MEMBERS, WAR } from "../../src/screens/club-war-bindings";
import { HUD_BACK } from "../../src/screens/home-bindings";
import { HOME_CLUB_WAR } from "../../src/screens/home-club-war";
import { skipTutorialFirst } from "./new-account";
import { admin } from "./admin";
import { fillClub } from "./club";
import { launchProfile } from "./profile";
import { tapContinue } from "./battle-continue";
import { ensureContent } from "../support/content";
import { turnAutoOn } from "../support/battle-taps";

// A club war end to end under the standard rules (wars on their schedule, a club takes part only with enough registered
// members), as a club plays it: a new account creates a club over the protocol and the server's admin API (audited)
// gives it six level-35 units. In the war's registration phase the leader opens the war from the home Club War tile
// (opening it registers nobody): MEMBERS says how many members the club still needs; REGISTER, UNREGISTER, REGISTER
// again, and MEMBERS lists the leader, one fewer needed; new players join the club and register too until it has the
// members a war asks for. Then the war's time passes to its attack phase
// (ARCANE_E2E_CLUB_WAR_TO_BATTLE), the club having been matched against a server-played club. From the home tile the leader opens the war again: the attack phase, both clubs, the bases on the 3D map; an
// attackable enemy base's popup with its defenses; BATTLE on a standing defense, the attack's squad select, the battle on
// auto to its result (the club war's own: both clubs and their scores) and back to the map, which shows the server's
// scores; then SET DEFENSES, REWARDS, REWARDS INFO and MEMBERS (the registered members, no members-needed line, a
// member's GIFT GEMS opening the store at the friend gift pack). Steps are screenshotted to
// ARCANE_E2E_SHOTS.
//
// Opt-in: ARCANE_E2E_SERVER is the client's /play/ address on a running arcane-server of the multiplayer profile (its
// club war rules as they are, its population on) with its battle server and its admin API on, whose calendar stands in
// a war's registration phase (ARCANE_GAME_EPOCH=1701720000 ARCANE_GAME_FROZEN=1: a Monday noon, Pacific).
// ARCANE_E2E_CLUB_WAR_TO_BATTLE is a shell command that moves that server's calendar on to the same war's attack phase
// and returns once it answers again (e.g. restarts it on the same database with ARCANE_GAME_EPOCH=1701892800, the
// Wednesday noon after; tools/e2e-server.sh with ARCANE_E2E_DB keeps the database for that, with ARCANE_PROFILE=multiplayer,
// ARCANE_POPULATION_SEED, ARCANE_ADMIN_ENABLED=1, ARCANE_GAME_EPOCH and ARCANE_GAME_FROZEN=1). The persistent Chromium profile (ARCANE_E2E_PROFILE) has the content set imported for that
// origin, else ARCANE_E2E_CONTENT_ZIP is imported.

const SERVER = process.env.ARCANE_E2E_SERVER;
const TO_BATTLE = process.env.ARCANE_E2E_CLUB_WAR_TO_BATTLE;
/** the registered players a club needs to take part in a war (the war definition's minimum club members) */
const MIN_MEMBERS = 10;
/** the level the war opens at (its lockable feature): registering needs it */
const WAR_LEVEL = 20;
const SHOTS = process.env.ARCANE_E2E_SHOTS ?? "test-results/e2e/club-war";
const BATTLE_TIMEOUT = 15 * 60_000;

test.skip(!SERVER || !TO_BATTLE, "needs ARCANE_E2E_SERVER (arcane-server in a club war's registration phase, battle server, admin API) and ARCANE_E2E_CLUB_WAR_TO_BATTLE");

async function tap(page: Page, tree: number, path: string): Promise<void> {
  await expect.poll(() => page.evaluate(([t, p]) => window.__arcaneLocate?.(t, p)?.onScreen ?? false, [tree, path] as const), { message: `${tree}:${path} on screen` }).toBe(true);
  const at = (await page.evaluate(([t, p]) => window.__arcaneLocate!(t, p), [tree, path] as const))!;
  await page.mouse.click(at.x, at.y);
}

async function ready(page: Page, screen: string): Promise<void> {
  const shown = page.locator(`.screen.${screen}[data-ready="true"]`);
  const failed = page.locator(".screen .status", { hasText: /^Could not/ });
  await expect(shown.or(failed)).toBeVisible({ timeout: 180_000 });
  if (await failed.count()) throw new Error(await failed.innerText());
}

const war = (page: Page) => page.evaluate(() => window.__arcaneClubWar);
const texts = async (page: Page) => (await war(page))?.texts as Record<string, unknown> | undefined;

test("a club registers for the club conquest with enough members; in its attack phase the leader opens it from home, attacks a defense of an enemy base on auto and comes back to the map; the popups show what the server holds", async ({ browserName }) => {
  test.skip(browserName !== "chromium", "desktop Chromium first");
  test.setTimeout(BATTLE_TIMEOUT + 15 * 60_000);
  mkdirSync(SHOTS, { recursive: true });
  let shot = 0;
  const snap = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${String(shot++).padStart(2, "0")}_${name}.png` });
  const context = await launchProfile({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  const log: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => (log.push(`${m.type()}: ${m.text()}`), m.type() === "error" && errors.push(m.text())));
  try {
    const url = new URL(SERVER!);
    url.searchParams.set("e2e", "");
    await page.goto(url.href);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await ensureContent(page);
    await skipTutorialFirst(page); // past the tutorial and the guide steps
    await page.getByRole("button", { name: "Connect" }).click();
    await ready(page, "home");

    const anonId = (await page.evaluate((key) => localStorage.getItem(key), anonIdKey(url.origin)))!;
    let conn = new Connection(url.origin);
    await conn.login(anonId);
    const reconnect = async () => {
      await page.reload();
      await skipTutorialFirst(page); // past the tutorial and the guide steps
      await page.getByRole("button", { name: "Connect" }).click();
      await ready(page, "home");
    };
    try {
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema).catch(() => undefined);
      const club = (await conn.call("create_club", create(CreateClubRequestSchema, { name: `Conquerors ${crypto.randomUUID().slice(0, 5)}` }), CreateClubResponseSchema)).club!;
      // six level-35 units to attack with
      const api = await admin(url.origin, "club-war-e2e");
      const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
      const playable = ((await api.get("units")) as { units: { id: number }[] }).units.map((u) => u.id);
      const own = me.unitInventory.map((u) => Number(u.definitionId)).filter((id) => playable.includes(id));
      const squad = [...own, ...playable.filter((id) => !own.includes(id))].slice(0, 6);
      await api.post(`players/${me.id}/level`, { level: 35 }); // the war's lockable feature opens at level 20
      await api.post(`players/${me.id}/units`, { units: squad, rarity: 3, level: 35, gear_tier: 3 });
      await reconnect();

      // the war's registration: from the home tile into the war, REGISTER
      const registered = async () => (await conn.call("club_war", create(ClubWarRequestSchema, {}), ClubWarResponseSchema)).war!.registeredPlayerIds;
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.clubWar ?? null), { timeout: 60_000 }).not.toMatch(/^(locked|ATTACK PHASE)?$/);
      await snap(page, "home_registration");
      await tap(page, 0, HOME_CLUB_WAR.tile);
      await ready(page, "club-war");
      // opening the war registers nobody: REGISTER does; UNREGISTER takes the leader off, REGISTER on again
      const offered = (path: string) => page.evaluate((p) => window.__arcaneLocate?.(0, p)?.onScreen ?? false, path);
      const membersPopup = async (shot: string) => {
        await tap(page, 0, WAR.members);
        await expect.poll(async () => (await texts(page))?.popup).toBe("members");
        const { names, needed, gifts } = (await texts(page))!.members as { names: string[]; needed: string | null; gifts: boolean[] };
        expect(gifts).toEqual(names.map(() => true)); // GIFT GEMS on every row
        const m = { names, needed };
        await snap(page, shot);
        await tap(page, 6, MEMBERS.close);
        await expect.poll(async () => (await texts(page))?.popup ?? null).toBeNull();
        return m;
      };
      await expect.poll(() => offered(WAR.register)).toBe(true);
      expect(await registered()).toEqual([]);
      await snap(page, "unregistered");
      // the members popup in the registration phase says how many more members the club needs
      expect(await membersPopup("members_none")).toEqual({ names: [], needed: `Additional Members Needed to Join a Club Conquest: ${MIN_MEMBERS}` });
      // REGISTER asks in its popup: closed, nobody registers; its own REGISTER registers
      const registerPopup = async () => {
        await tap(page, 0, WAR.register);
        await expect.poll(async () => (await texts(page))?.popup).toBe("register");
        return (await texts(page))!.register as { title: string; text: string; button: string; autoRegister: boolean };
      };
      const asked = await registerPopup();
      expect(asked.autoRegister).toBe(false);
      expect(asked.title).not.toBe("");
      await snap(page, "register_popup");
      await tap(page, 8, REGISTER.close);
      await expect.poll(async () => (await texts(page))?.popup ?? null).toBeNull();
      expect(await registered()).toEqual([]);
      await registerPopup();
      await tap(page, 8, REGISTER.register);
      await expect.poll(async () => (await texts(page))?.popup ?? null).toBeNull();
      await expect.poll(registered).toEqual([me.id]);
      await expect.poll(() => offered(WAR.unregister)).toBe(true);
      await tap(page, 0, WAR.unregister);
      await expect.poll(registered).toEqual([]);
      await expect.poll(() => offered(WAR.register)).toBe(true);
      await registerPopup();
      await tap(page, 8, REGISTER.register);
      await expect.poll(registered).toEqual([me.id]);
      await expect.poll(() => offered(WAR.unregister)).toBe(true);
      await snap(page, "registered");
      expect(await membersPopup("members_registration")).toEqual({ names: [me.username], needed: `Additional Members Needed to Join a Club Conquest: ${MIN_MEMBERS - 1}` });
      // the club's other members join and register until the club has the members a war asks for
      const joined = await fillClub(url.origin, club.id, async () => (await registered()).length >= MIN_MEMBERS, {
        level: WAR_LEVEL,
        then: async (member) => void (await member.call("club_war_register_member", create(ClubWarRegisterMemberRequestSchema, {}), ClubWarRegisterMemberResponseSchema)),
      });
      expect(joined).toBe(MIN_MEMBERS - 1);

      // the war's time passes to its attack phase (matchmaking and planning on the way)
      conn.close();
      const beforeRestart = errors.length;
      execSync(TO_BATTLE!, { stdio: "inherit" });
      // the server answers again (a kept-alive connection to it from before fails first, and is dropped)
      await expect.poll(() => fetch(url.href).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
      conn = new Connection(url.origin);
      await conn.login(anonId);
      await reconnect();
      // while the server restarted, the page's own socket was refused (the browser logs it): expected here, nothing else
      errors.push(...errors.splice(beforeRestart).filter((e) => !/^WebSocket connection to .* failed: .*ERR_CONNECTION_REFUSED$/.test(e)));
      await expect.poll(() => page.evaluate(() => window.__arcaneHome?.clubWar ?? ""), { timeout: 60_000 }).toBe("ATTACK PHASE");
      await snap(page, "home");

      // the war: the attack phase, both clubs, the bases on the map
      await tap(page, 0, HOME_CLUB_WAR.tile);
      await ready(page, "club-war");
      await expect.poll(async () => ((await texts(page))?.bases as string[] | undefined)?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
      const t0 = (await texts(page))!;
      expect(t0.phase).toBe("ATTACK PHASE");
      expect((t0.clubs as string[]).length).toBe(2);
      await snap(page, "war");

      // an attackable enemy base: its popup with its defenses (a defended one when the opponent placed defenses)
      const w = (await war(page))!;
      const held = (await conn.call("club_war", create(ClubWarRequestSchema, {}), ClubWarResponseSchema)).war!;
      const defended = (id: string) => held.nodes.some((n) => n.gdNodeId === id && n.numDefenders > n.numDefendersDefeated);
      const onScreen = (id: string) => w.bases.find((b) => b.id === id && b.x > 40 && b.x < 1240 && b.y > 90 && b.y < 680);
      test.info().annotations.push({ type: "attackable", description: JSON.stringify(w.attackable.map((id) => [id, defended(id)])) });
      const target = onScreen(w.attackable.find((id) => defended(id) && onScreen(id)) ?? "");
      expect(target, "an attackable base with standing defenses on screen (a matched club defends its bases)").toBeTruthy();
      await tap(page, 0, `${WAR.overlays}/${target!.id}/Button`);
      await expect.poll(async () => (await texts(page))?.popup).toBe("node");
      const node = (await texts(page))!.node as { id: string; count: string; rows: { name: string; battle: boolean }[] };
      const detail = await conn.call("club_war_node_detail", create(ClubWarNodeDetailRequestSchema, { nodeId: target!.id }), ClubWarNodeDetailResponseSchema);
      expect(node.id).toBe(target!.id);
      expect(node.rows.length).toBe(detail.defenses.length);
      await snap(page, "base");
      const i = detail.defenses.findIndex((d) => !d.squad?.dead);
      expect(i, "a standing defense").toBeGreaterThanOrEqual(0);
      {
        expect(node.rows[i]!.battle).toBe(true);
        // BATTLE: the attack's squad select, the battle on auto, its result
        await tap(page, 2, `${NODE.content}/#${i}/${SQUAD_BATTLE}`);
        await ready(page, "squad");
        await snap(page, "squad");
        await tap(page, 0, "Overlay Canvas/Battle Button");
        await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: 300_000 }).toMatch(/^(battle|failed)$/);
        expect(await page.evaluate(() => window.__arcaneBattle?.phase), await page.evaluate(() => window.__arcaneBattle?.notice ?? "")).toBe("battle");
        await snap(page, "battle_start");
        await turnAutoOn(page);
        await expect.poll(() => page.evaluate(() => window.__arcaneBattle?.phase), { timeout: BATTLE_TIMEOUT, intervals: [2_000] }).toMatch(/^(result|failed)$/);
        const battle = (await page.evaluate(() => window.__arcaneBattle!))!;
        await snap(page, "result");
        test.info().annotations.push({ type: "result", description: JSON.stringify(battle.result) });
        expect(battle.phase, battle.notice).toBe("result");
        // the club war's own result: the attacking club (the player's) and the defending club, their scores after it
        const result = battle.result as unknown as { view: string; clubs: string[]; scores: string[]; reason: string; alert: string | null };
        expect(result.view).toMatch(/^clubWar(Victory|Defeat)$/);
        expect(result.alert).toBeNull();
        expect(result.clubs.every((c) => c.length > 0)).toBe(true);
        // CONTINUE: back on the map; the server holds the attack's characters as used this round
        await tapContinue(page);
        await ready(page, "club-war");
        const after = (await conn.call("club_war", create(ClubWarRequestSchema, {}), ClubWarResponseSchema)).war!;
        expect(after.playerState?.usedAttackUnitIds.length ?? 0).toBeGreaterThan(0);
        await expect.poll(async () => (await texts(page))?.scores).toEqual([...after.clubs].sort((a, b) => Number(a.gdTeamId - b.gdTeamId)).map((c) => c.score.toLocaleString("en-US")));
        await snap(page, "war_after");
      }

      // SET DEFENSES, REWARDS, REWARDS INFO, MEMBERS
      await tap(page, 0, WAR.roster);
      await expect.poll(async () => (await texts(page))?.popup).toBe("roster");
      await snap(page, "defenses");
      // outside the popup's window (the scrim's centre is under the window: that tap does not close it)
      await page.mouse.click(8, 400);
      await expect.poll(async () => (await texts(page))?.popup ?? null).toBeNull();
      await tap(page, 0, WAR.rewards);
      await expect.poll(async () => (await texts(page))?.popup).toBe("rewards");
      await snap(page, "rewards");
      await tap(page, 4, REWARDS.close);
      await tap(page, 0, WAR.tiers);
      await expect.poll(async () => (await texts(page))?.popup).toBe("tiers");
      expect(((await texts(page))?.tiers as { tiers: number }).tiers).toBeGreaterThan(0);
      await snap(page, "reward_tiers");
      await tap(page, 5, TIERS.close);
      await tap(page, 0, WAR.members);
      await expect.poll(async () => (await texts(page))?.popup).toBe("members");
      // the registered members: the leader and those who joined
      const listed = (await texts(page))?.members as { names: string[]; needed: string | null; gifts: boolean[] };
      expect(listed.names).toHaveLength(MIN_MEMBERS);
      expect(listed.names).toContain(me.username);
      expect(listed.needed).toBeNull(); // past the registration phase the popup says nothing about members needed
      expect(listed.gifts).toEqual(listed.names.map(() => true)); // GIFT GEMS on every row
      await snap(page, "members");
      // a member's GIFT GEMS: the store at the friend gift pack; back to the war
      await tap(page, 6, `${MEMBERS.content}/#1/${MEMBER_GIFT}`);
      await ready(page, "store");
      await expect.poll(() => page.evaluate(() => window.__arcaneStore?.gifts.includes(true) ?? false)).toBe(true);
      await snap(page, "members_gift_store");
      await tap(page, 2, HUD_BACK);
      await ready(page, "club-war");
      expect(errors).toEqual([]);
    } finally {
      conn.close();
    }
  } finally {
    writeFileSync(`${SHOTS}/page.log`, log.join("\n"));
    await context.close();
  }
});
