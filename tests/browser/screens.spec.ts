import { expect, test, type Page } from "@playwright/test";

// The screens' lifecycles on a test page: the connect screen's import (picker locked while it runs, failures shown,
// the account id per server) and the home screen left while it loads.

async function open(page: Page, query = "") {
  await page.goto(`/tests/browser/screens.html${query}`);
  await expect(page).toHaveTitle("ready");
}

test("the file picker is locked while an import runs, and an import that throws says so", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.connect());
  const picker = page.locator("input[name=content]");
  await expect(page.locator(".content-status")).toHaveText("None yet: import the content set first.");
  await picker.setInputFiles({ name: "set.zip", mimeType: "application/zip", buffer: Buffer.from("PK") });
  await expect(picker).toBeDisabled();
  await expect(page.getByRole("button", { name: "Connect" })).toBeDisabled();
  await page.evaluate(() => window.screens.importFails("the worker could not start"));
  await expect(page.locator(".content-status")).toHaveText("Not imported: the worker could not start");
  await expect(picker).toBeEnabled();
  await picker.setInputFiles({ name: "set.zip", mimeType: "application/zip", buffer: Buffer.from("PK") });
  await page.evaluate(() => window.screens.importDone({ ok: true, bundles: 3, persisted: false }));
  await expect(page.locator(".content-status")).toHaveText("Imported.");
  await expect(page.locator(".storage-note")).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect" })).toBeEnabled();
});

test("the account id shown is the one kept for the server in the address field", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("arcane.anonId:http://one.test", "id-one");
    localStorage.setItem("arcane.server", "http://one.test");
    window.screens.connect();
  });
  const account = page.locator("input[name=account]");
  await expect(account).toHaveValue("id-one");
  await expect(page.getByRole("button", { name: "Copy" })).toBeEnabled();
  await page.locator("input[name=server]").fill("http://two.test/");
  await expect(account).toHaveValue("");
  await expect(page.getByRole("button", { name: "Copy" })).toBeDisabled();
  await page.locator("input[name=server]").fill("http://one.test");
  await expect(account).toHaveValue("id-one");
  await page.evaluate(() => localStorage.clear());
});

test("leaving the home screen while it loads frees what the load brings and shows nothing", async ({ page }) => {
  await open(page);
  const got = await page.evaluate(() => window.screens.homeLeftEarly());
  expect(got).toEqual({ bitmapWidth: 0, ready: false, exposed: false, closed: ["conn", "assets"], status: "Loading…" });
});

test("the home screen publishes what it draws only on a page opened with ?e2e", async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.screens.homeShown())).toEqual({ ready: true, exposed: false, status: "" });
  await open(page, "?e2e");
  expect(await page.evaluate(() => window.screens.homeShown())).toEqual({ ready: true, exposed: true, status: "" });
});

// The roster over synthetic views (screens.ts): a 1000 × 500 reference canvas on the 1280 × 720 page, 1.28 px per unit.
const PX = 1.28;
/** ChatChannelType.GLOBAL_CHANNEL */
const CHAT_GLOBAL = 1;
const at = (x: number, y: number) => [x * PX, y * PX] as const;

test("the roster scrolls with the wheel and by dragging, within its content; a flung list glides on and stops; dragged past its start it springs back", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.roster());
  const roster = page.locator(".roster");
  await expect(roster).toHaveAttribute("data-ready", "true");
  await expect(roster).toHaveAttribute("data-scroll", "0");
  await page.mouse.move(...at(500, 300));
  await page.mouse.wheel(0, 100);
  await expect(roster).toHaveAttribute("data-scroll", String(100 / PX));
  // the content follows the pointer: dragging up 64 px moves it up 50 units while dragged; let go, it keeps moving
  // (the scroll rect's inertia) and comes to rest further on, within the content
  await page.mouse.down();
  await page.mouse.move(at(500, 300)[0], at(500, 300)[1] - 64, { steps: 4 });
  await expect(roster).toHaveAttribute("data-scroll", String(100 / PX + 50));
  await page.mouse.up();
  const offset = async () => Number(await roster.getAttribute("data-scroll"));
  let last = -1;
  await expect.poll(async () => { const now = await offset(); const still = now === last; last = now; return still; }, { intervals: [250] }).toBe(true);
  expect(last).toBeGreaterThan(100 / PX + 50);
  expect(last).toBeLessThanOrEqual(290);
  // 3 rows of 200 (20 apart) in a 350 high viewport: 290 at most
  await page.mouse.wheel(0, 5000);
  await expect(roster).toHaveAttribute("data-scroll", "290");
  await page.mouse.move(...at(500, 120));
  await page.mouse.down();
  await page.mouse.move(at(500, 120)[0], at(500, 120)[1] + 500, { steps: 5 });
  // held past the start, the elastic list stands there with a rubber band (it follows the pointer less and less)
  const held = await offset();
  expect(held).toBeLessThan(0);
  expect(held).toBeGreaterThan(-350);
  await page.mouse.up();
  // let go, it springs back to its start
  await expect(roster).toHaveAttribute("data-scroll", "0");
  await expect(page.locator(".stub")).toHaveCount(0); // a drag is no tap
});

test("a roster card opens its unit; the header's back and its home button go back", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.roster());
  await expect(page.locator(".roster")).toHaveAttribute("data-ready", "true");
  // card 6: row 2, column 2 of the grid at (100, 100)
  await page.mouse.click(...at(100 + 170 + 75, 100 + 220 + 100));
  // the details get the list's units in the order shown (their prev / next follow it) and the tapped one
  await expect(page.locator(".stub")).toHaveText("unit 6 of 1 2 3 4 5 6 7 8 9 10 11 12");

  for (const [name, x, y] of [
    ["back", 50, 40],
    ["home", 950, 40],
  ] as const) {
    await page.evaluate(() => window.screens.roster());
    await expect(page.locator(".roster")).toHaveAttribute("data-ready", "true");
    await page.mouse.click(...at(x, y));
    await expect(page.locator(".stub"), name).toHaveText("home");
    await expect(page.locator(".roster")).toHaveCount(0);
  }
  // a tap on the panel but between cards does nothing
  await page.evaluate(() => window.screens.roster());
  await expect(page.locator(".roster")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(100 + 160, 100 + 100));
  await expect(page.locator(".roster")).toHaveCount(1);
});

test("the filter / sort button opens the popup; options are checked there and the list follows when it closes", async ({ page }) => {
  await open(page);
  const roster = page.locator(".roster");
  const openPopup = async () => {
    await page.mouse.click(...at(50, 130));
    await expect(roster).toHaveAttribute("data-popup", "true");
  };
  await page.evaluate(() => window.screens.roster());
  await expect(roster).toHaveAttribute("data-popup", "false");
  await openPopup();
  // "odd ids" and "reversed": checked, the list unchanged until the popup closes
  await page.mouse.click(...at(250, 185));
  await page.mouse.click(...at(650, 185));
  await expect(roster).toHaveAttribute("data-popup", "true");
  await page.mouse.click(...at(500, 400)); // in the window, off its options (the scrim is under it too): stays open
  await expect(roster).toHaveAttribute("data-popup", "true");
  await page.mouse.click(...at(500, 470)); // the scrim
  await expect(roster).toHaveAttribute("data-popup", "false");
  await page.mouse.click(...at(100 + 75, 100 + 100));
  await expect(page.locator(".stub")).toHaveText("unit 11 of 11 9 7 5 3 1");
  // "ids up to 4", closed with the close button: one row of four cards, nothing below
  await page.evaluate(() => window.screens.roster());
  await expect(roster).toHaveAttribute("data-ready", "true");
  await openPopup();
  await page.mouse.click(...at(250, 245));
  await page.mouse.click(...at(930, 50));
  await expect(roster).toHaveAttribute("data-popup", "false");
  const row2 = at(100 + 75, 100 + 220 + 100);
  await page.mouse.click(...row2);
  await expect(page.locator(".stub")).toHaveCount(0);
  // ALL again: the full list (unit 5 starts the second row)
  await openPopup();
  await page.mouse.click(...at(250, 125));
  await page.mouse.click(...at(930, 50));
  await page.mouse.click(...row2);
  await expect(page.locator(".stub")).toHaveText("unit 5 of 1 2 3 4 5 6 7 8 9 10 11 12");
});

test("on a page opened with ?e2e a 2D screen tells where a node is drawn, so the end-to-end test taps it as a player does", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.homeToRoster());
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  expect(await page.evaluate(() => typeof window.__arcaneLocate)).toBe("undefined");
  await open(page, "?e2e");
  await page.evaluate(() => window.screens.homeToRoster());
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  // BATTLE: 200 × 100 units at (700, 350) of the 1000 × 500 reference, so its centre is at (800, 400)
  const battle = await page.evaluate(() => window.__arcaneLocate!(0, "Overlay Canvas/Battle Button"));
  expect(battle).not.toBeNull();
  expect(battle!.x).toBeCloseTo(at(800, 400)[0], 0);
  expect(battle!.y).toBeCloseTo(at(800, 400)[1], 0);
  expect(battle!.onScreen).toBe(true);
  expect(await page.evaluate(() => window.__arcaneLocate!(0, "Overlay Canvas/No Such Node"))).toBeNull();
  // "#n" picks a node's n-th child (copies of one archetype share their name): BATTLE is the overlay's second child
  expect(await page.evaluate(() => window.__arcaneLocate!(0, "Overlay Canvas/#1"))).toEqual(battle);
  expect(await page.evaluate(() => window.__arcaneLocate!(0, "Overlay Canvas/#9"))).toBeNull();
  await page.mouse.click(battle!.x, battle!.y);
  await expect(page.locator(".stub")).toHaveText("campaigns");
  expect(await page.evaluate(() => typeof window.__arcaneLocate)).toBe("undefined"); // the stub is no 2D screen
});

test("a screen is laid out again after its ready step: once ready, a node is tapped where that step put it", async ({ page }) => {
  await open(page, "?e2e");
  // where the box is the moment the screen says it is ready (a later frame must not be what puts it right)
  const box = await page.evaluate(
    () =>
      new Promise<ReturnType<NonNullable<typeof window.__arcaneLocate>>>((done) => {
        new MutationObserver((_, seen) => {
          if (document.querySelector('.ready-moves[data-ready="true"]')) {
            seen.disconnect();
            done(window.__arcaneLocate!(0, "Overlay Canvas/Box"));
          }
        }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-ready"] });
        window.screens.readyMoves();
      }),
  );
  // the box's centre after the ready step: (200, 350) of the 1000 × 500 reference
  expect(box!.x).toBeCloseTo(at(200, 350)[0], 0);
  expect(box!.y).toBeCloseTo(at(200, 350)[1], 0);
});

test("a home world that cannot be built leaves the plain background: the home screen still takes taps", async ({ page }) => {
  await open(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.evaluate(() => window.screens.homeToRoster(true));
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(800, 400));
  await expect(page.locator(".stub")).toHaveText("campaigns");
  expect(errors).toEqual([]); // no frame threw over the half-built world
});

test("COLLECTION on the home screen opens the roster, BATTLE the campaigns; elsewhere a tap does nothing", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.homeToRoster());
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(400, 250));
  await expect(page.locator(".home")).toHaveCount(1);
  await page.mouse.click(...at(200, 250));
  await expect(page.locator(".stub")).toHaveText("roster");
  await page.evaluate(() => window.screens.homeToRoster());
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(800, 400));
  await expect(page.locator(".stub")).toHaveText("campaigns");
});

test("the home chat preview follows the chat, a tap on it opens the chat on its channel, leaving home stops it listening", async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.screens.homeChat());
  await expect(page.locator(".home")).toHaveAttribute("data-ready", "true");
  expect(await page.evaluate(() => window.homeChatProbe.lines())).toEqual({ shown: true, lines: [] });
  await page.evaluate(() => window.homeChatProbe.say("1", 1, "hello <b>"));
  await expect.poll(() => page.evaluate(() => window.homeChatProbe.lines())).toEqual({ shown: true, lines: ["<color=#00FFCE>[amy] <color=#CFABFF><noparse>hello <b></noparse>"] });
  await page.evaluate(() => window.homeChatProbe.mute());
  await expect.poll(() => page.evaluate(() => window.homeChatProbe.lines())).toEqual({ shown: true, lines: [] });
  expect(await page.evaluate(() => window.homeChatProbe.subscriptions())).toBe(1);
  // a tap on the preview opens the chat on its channel (the global one)
  await page.mouse.click(...at(150, 550));
  await expect(page.locator(".stub")).toHaveText(`chat ${CHAT_GLOBAL}`);
  expect(await page.evaluate(() => window.homeChatProbe.subscriptions())).toBe(0);
});

// The squad select over synthetic views (screens.ts squadScene): slots 150 × 200 at x = 100, 300, … 900 (y 100-300),
// CLEAR at (700, 400), BATTLE at (800, 400).
test("the squad select: BATTLE starts the battle once however often it is tapped, pays its energy, opens the battle", async ({ page }) => {
  await open(page, "?e2e");
  await page.evaluate(() => window.screens.squad());
  await expect(page.locator(".squad")).toHaveAttribute("data-ready", "true");
  // prefilled with the five strongest units (no saved squad), the first one leading
  expect(await page.evaluate(() => window.__arcaneSquad)).toMatchObject({ units: ["1", "2", "3", "4", "5"], leader: 0, picker: false, cost: "6" });
  // a tap on a squad unit makes it the leader
  await page.mouse.click(...at(375, 200));
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.leader)).toBe(1);
  await page.mouse.dblclick(...at(875, 430));
  await page.mouse.click(...at(875, 430));
  await expect.poll(() => page.evaluate(() => window.screens.squadStarts())).toEqual({ count: 1, units: [1, 2, 3, 4, 5] });
  await page.evaluate(() => window.screens.squadStartAnswer("B1"));
  await expect(page.locator(".battle-started")).toHaveAttribute("data-battle-id", "B1");
  await expect(page.locator(".battle-started")).toHaveAttribute("data-back", "3"); // leaving the battle returns to the map
  expect(await page.evaluate(() => window.screens.squadEnergy())).toBe(54);
  expect(await page.evaluate(() => window.screens.squadStarts().count)).toBe(1);
});

test("the squad select: while its battle is starting, the header's back and home do nothing, so the battle opens over it", async ({ page }) => {
  await open(page, "?e2e");
  await page.evaluate(() => window.screens.squad());
  await expect(page.locator(".squad")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(875, 430));
  await expect.poll(() => page.evaluate(() => window.screens.squadStarts().count)).toBe(1);
  await page.mouse.click(...at(50, 40)); // back
  await page.mouse.click(...at(950, 40)); // home
  await expect(page.locator(".squad")).toHaveCount(1);
  await page.evaluate(() => window.screens.squadStartAnswer("B2"));
  await expect(page.locator(".battle-started")).toHaveAttribute("data-battle-id", "B2");
});

test("the squad select: CLEAR empties the squad and BATTLE says why it does not start; an empty slot opens the picker, a card there joins the squad", async ({ page }) => {
  await open(page, "?e2e");
  await page.evaluate(() => window.screens.squad());
  await expect(page.locator(".squad")).toHaveAttribute("data-ready", "true");
  await page.mouse.click(...at(730, 430));
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.units)).toEqual([null, null, null, null, null]);
  await page.mouse.click(...at(875, 430));
  // the refusal alert (refusal.ts) says why
  await expect.poll(() => page.evaluate(() => window.__arcaneRefusal)).toBe("SQUAD_SELECT_EMPTY_SQUAD");
  expect(await page.evaluate(() => window.screens.squadStarts().count)).toBe(0);
  // an empty slot opens the picker; its third card (id 3) joins; the scrim closes it
  await page.mouse.click(...at(175, 200));
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.picker)).toBe(true);
  await page.mouse.click(...at(100 + 170 + 75, 100 + 100)); // second card (strongest first: id 2)
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.units[0])).toBe("2");
  await page.mouse.click(...at(950, 480));
  await expect.poll(() => page.evaluate(() => window.__arcaneSquad?.picker)).toBe(false);
  await expect(page.locator(".notice")).toHaveCount(0);
});
