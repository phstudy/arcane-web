// The connect screen: the server's address, the content set (imported once into the browser's storage, checked
// against the release pins of the server in the address field when it answers them, and again on every connect:
// content/release.ts), then login
// with an anonymous id this browser keeps per server (shown, so the player can note it down, and editable, so an
// account can be restored on another browser). The first screen after login is the tutorial battle for a player who
// still owes it (tutorial.ts), else home; the session's guide starts with it. The screen connects by itself when the
// page was opened to (the desktop program's connect flag) and when a tab playing on a server is reloaded
// (connectsAtOnce): a refresh, or the game's start over, goes back into the game; a new tab shows the form.
import { serverGraphics } from "../graphics-quality";
import { showTitle } from "./title";
import { Session, type App, type Screen } from "../app";
import { Assets } from "../content/assets";
import { Loc, servedLoc } from "../content/loc";
import { fetchReleasePins, releaseFit, type ReleaseFit, type ReleasePins, type SetHashes } from "../content/release";
import { readPrefs } from "../prefs";
import { ContentStore } from "../content/store";
import { CONTENT_STATUS } from "./connect-status";
import { Connection } from "../net/connection";
import { startGuide } from "./guide-runner";
import { Nav } from "./nav";
import { firstScreen } from "./tutorial";
import { fatalScreen, fatalTexts, maintenanceScreen } from "./maintenance";
import { sendKothPayout } from "./home-koth";
import { ContentUpdates } from "../content-update";
import { startToasts } from "./toasts";
import { leaderboardScreen } from "./leaderboard";
import { startBrawlInvites } from "./brawl-invites";
import { exposeForTests } from "./view-canvas";
import { serverNow } from "../net/server-clock";

/** where this browser keeps its anonymous id for a server (by its base URL) */
export const anonIdKey = (base: string) => `arcane.anonId:${base}`;
const SERVER_KEY = "arcane.server";

/** The server this browser last connected to (its base URL), if any. */
export function currentServer(storage: Storage): string | undefined {
  return storage.getItem(SERVER_KEY) ?? undefined;
}

/** The anonymous id this browser keeps for a server, if any. */
export function accountId(storage: Storage, base: string): string | undefined {
  return storage.getItem(anonIdKey(base)) ?? undefined;
}

/** This browser's anonymous id for a server, made (crypto.randomUUID) and kept on first use. */
export function anonAccount(storage: Storage, base: string, uuid: () => string = () => crypto.randomUUID()): { anonId: string; isNew: boolean } {
  const kept = accountId(storage, base);
  if (kept) return { anonId: kept, isNew: false };
  const anonId = uuid();
  storage.setItem(anonIdKey(base), anonId);
  return { anonId, isNew: true };
}

/** Uses an existing account's id (entered by the player) for a server from now on. */
export function restoreAccount(storage: Storage, base: string, anonId: string): void {
  storage.setItem(anonIdKey(base), anonId.trim());
}

/** Logs in. */
export async function enter(conn: Pick<Connection, "login">, anonId: string): Promise<string> {
  const { publicId } = await conn.login(anonId);
  return publicId;
}

/**
 * Logs in with the id the player entered, or else with this browser's id (made on first use). An entered id that differs
 * from the kept one replaces it only once its login succeeded: a mistyped id leaves this browser's account as it
 * was. Returns the id logged in with.
 */
export async function signIn(
  conn: Pick<Connection, "login">,
  storage: Storage,
  base: string,
  entered: string,
  uuid?: () => string,
): Promise<string> {
  const typed = entered.trim();
  if (typed && typed !== accountId(storage, base)) {
    await enter(conn, typed);
    restoreAccount(storage, base, typed);
    return typed;
  }
  const { anonId } = anonAccount(storage, base, uuid);
  await enter(conn, anonId);
  return anonId;
}

const MB = 1 << 20;

const baseOf = (url: string) => url.trim().replace(/\/+$/, "");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** what the app package's player data adds (player-import.ts), as the connect screen tells the player */
export const PLAYER_ADDS = "the backdrop behind the menus and the loading screens are the original's";

/** the content store as the connect screen uses it (a test stands in for it with exactly these) */
export type ConnectStore = Pick<ContentStore, "hasContent" | "contentProblem" | "importZip" | "linkServed" | "readFile" | "setHashes"> & { playerData(): Pick<ContentStore, "hasContent"> };

/** the page address's flag that connects at once once the content set is ready (the desktop program opens the game so) */
export const CONNECT_FLAG = "connect";

/** where a tab keeps (sessionStorage) the server it is playing on: a reload, and every start over (the linked account,
 *  RETRY, maintenance: they reload the page), goes back into the game there; a new tab shows this screen */
export const TAB_SERVER_KEY = "arcane.tabServer";

declare global {
  interface Window {
    /** whether this page's connect screen connected by itself or showed its form, on pages opened with ?e2e; kept
     * after the screen is gone (one that connects by itself can be gone before a test looks for it) */
    __arcaneConnect?: "auto" | "form";
  }
}

/**
 * Whether the screen connects by itself as it opens, once the content set is ready: the page opened with the connect
 * flag (the desktop program), or reloaded in a tab already playing on this server with the account this browser keeps
 * for it (a reload, or a start over, as the game starts over into the game).
 */
export function connectsAtOnce(o: { contentReady: boolean; flag: boolean; tabServer: string | undefined; base: string; keptAccount: string | undefined }): boolean {
  if (!o.contentReady) return false;
  return o.flag || (o.tabServer === o.base && !!o.keptAccount);
}

/**
 * How the imported set fits the release of the server the player connects to (its pins); throws, saying what to do,
 * when it cannot be played there. A language not as pinned shows in English (logged), as the server serves it.
 */
export function checkRelease(hashes: SetHashes, pins: ReleasePins, log: (text: string) => void = console.info): ReleaseFit {
  const fit = releaseFit(hashes, pins);
  if (fit.problems.length) throw new Error(`the imported content set is not this server's release (${fit.problems.join("; ")}): import the content set of the server's release`);
  const english = shownInEnglish(fit, pins);
  if (english.length) log(`shown in English (the content set's files are not this server's): ${english.join(", ")}; import the server's content set again to get them`);
  return fit;
}

/** the server's languages the set does not have as the server pins them (they show in English) */
export const shownInEnglish = (fit: ReleaseFit, pins: ReleasePins): string[] => Object.keys(pins.localizationSha256).filter((language) => !fit.languages.has(language));

/**
 * The content section's line about languages (empty when every one is the server's): the player sees which show in
 * English before connecting, and how to get them; the tests read the list (data-english, comma separated).
 */
export function showLanguages(el: HTMLElement, english: readonly string[]): void {
  el.dataset.english = english.join(",");
  el.textContent = english.length ? `Shown in English (the set's files are not this server's): ${english.join(", ")}. Import the server's content set again to get them.` : "";
}

export function connectScreen(app: App, store: ConnectStore = new ContentStore(), storage: Storage = localStorage, tab: Storage = sessionStorage): Screen {
  const playerStore = store.playerData();
  app.end(); // back here, the previous session is over
  const el = document.createElement("form");
  el.className = "screen connect";
  el.innerHTML = `
    <h1>arcane-web</h1>
    <label>Server <input name="server" type="url" required autocomplete="url"></label>
    <fieldset>
      <legend>Content set</legend>
      <p class="content-status">${CONTENT_STATUS.checking}</p>
      <p class="content-languages"></p>
      <label>Import a content set (.zip) <input name="content" type="file" accept=".zip,application/zip"></label>
      <p class="player-status"></p>
      <label>Import your app package (.apk), after the content set <input name="player" type="file" accept=".apk,application/vnd.android.package-archive"></label>
      <progress hidden></progress>
      <p class="storage-note" hidden></p>
    </fieldset>
    <fieldset>
      <legend>Account</legend>
      <label>Account id <input name="account" autocomplete="off" spellcheck="false" placeholder="a new account is made on connect"></label>
      <button type="button" name="copy">Copy</button>
      <p class="hint">Note it down to play the same account in another browser: enter it there before connecting.</p>
    </fieldset>
    <button type="submit" disabled>Connect</button>
    <p class="status" role="status"></p>`;
  const server = el.querySelector<HTMLInputElement>("input[name=server]")!;
  const file = el.querySelector<HTMLInputElement>("input[name=content]")!;
  const playerFile = el.querySelector<HTMLInputElement>("input[name=player]")!;
  const playerStatus = el.querySelector<HTMLElement>(".player-status")!;
  const contentStatus = el.querySelector<HTMLElement>(".content-status")!;
  const contentLanguages = el.querySelector<HTMLElement>(".content-languages")!;
  const progress = el.querySelector("progress")!;
  const storageNote = el.querySelector<HTMLElement>(".storage-note")!;
  const account = el.querySelector<HTMLInputElement>("input[name=account]")!;
  const copy = el.querySelector<HTMLButtonElement>("button[name=copy]")!;
  const submit = el.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const status = el.querySelector<HTMLElement>(".status")!;
  server.value = storage.getItem(SERVER_KEY) ?? location.origin;
  const showAccount = () => {
    account.value = accountId(storage, baseOf(server.value)) ?? "";
    copy.disabled = !account.value;
  };
  showAccount();
  server.addEventListener("input", showAccount);
  account.addEventListener("input", () => (copy.disabled = !account.value.trim()));
  copy.addEventListener("click", () => {
    account.select();
    void navigator.clipboard?.writeText(account.value.trim()).catch(() => {}); // selected either way, for a manual copy
  });

  let hasContent = false;
  // until the screen has decided whether it connects by itself (data-connect: "auto" or "form"), Connect waits
  let opening = true;
  const decided = (how: "auto" | "form") => {
    el.dataset.connect = how;
    if (exposeForTests()) window.__arcaneConnect = how;
  };
  let busy = false;
  let importing = false;
  const update = () => {
    submit.disabled = opening || busy || importing || !hasContent;
    file.disabled = busy || importing;
    playerFile.disabled = busy || importing || !hasContent;
  };
  const showContent = (has: boolean) => {
    hasContent = has;
    contentStatus.textContent = has ? CONTENT_STATUS.imported : CONTENT_STATUS.none;
    update();
  };
  const checkContent = async (linkServed = false) => {
    // the set this page's own server imported, when this browser has none of its own (the desktop program)
    const served = linkServed && (await store.linkServed());
    const has = await store.hasContent();
    const problem = has ? await store.contentProblem(__ARCANE_CONVERTER__) : null;
    // the languages the server in the Server field would show in English (it may not answer: then none said), before the status
    const pins = has && !problem ? await fetchReleasePins(baseOf(server.value)).catch(() => undefined) : undefined;
    const fit = pins && releaseFit(await store.setHashes(), pins);
    showLanguages(contentLanguages, fit && !fit.problems.length ? shownInEnglish(fit, pins) : []);
    showContent(has && !problem);
    if (problem) contentStatus.textContent = problem;
    else if (served) contentStatus.textContent = CONTENT_STATUS.served;
    playerStatus.textContent = (await playerStore.hasContent()) ? `App package imported: ${PLAYER_ADDS}.` : `No app package: the game plays without it; with it, ${PLAYER_ADDS}.`;
  };
  const opened = () => {
    opening = false;
    update();
  };
  void checkContent(true)
    .then(() => {
      const url = new URL(location.href);
      const flag = url.searchParams.has(CONNECT_FLAG);
      if (flag) {
        url.searchParams.delete(CONNECT_FLAG); // once: a new tab of this address shows this screen
        history.replaceState(history.state, "", url);
      }
      const base = baseOf(server.value);
      const auto = connectsAtOnce({ contentReady: hasContent, flag, tabServer: tab.getItem(TAB_SERVER_KEY) ?? undefined, base, keptAccount: accountId(storage, base) });
      decided(auto ? "auto" : "form");
      opened();
      if (auto) void connect();
    })
    .catch((e: unknown) => {
      contentStatus.textContent = `Storage unavailable: ${message(e)}`;
      decided("form");
      opened();
    });

  file.addEventListener("change", () => void importChosen(file));
  playerFile.addEventListener("change", () => void importChosen(playerFile));
  async function importChosen(input: HTMLInputElement): Promise<void> {
    const f = input.files?.[0];
    if (!f || importing) return;
    importing = true;
    update();
    progress.hidden = false;
    progress.removeAttribute("value");
    contentStatus.textContent = "Importing…";
    try {
      // the server's pins, when it answers them now (else the set is checked on connect)
      const pins = input === file ? await fetchReleasePins(baseOf(server.value)).catch(() => undefined) : undefined;
      const report = await store.importZip(f, pins, (p) => {
        progress.max = p.bytesTotal;
        progress.value = p.bytesDone;
        contentStatus.textContent = `Importing… ${Math.floor(p.bytesDone / MB)} / ${Math.floor(p.bytesTotal / MB)} MB`;
      });
      if (report.ok) {
        await checkContent();
        storageNote.hidden = report.persisted !== false;
        storageNote.textContent = "The browser did not grant persistent storage: it may delete the content set when the device runs short of space.";
      } else contentStatus.textContent = `${CONTENT_STATUS.notImported}${report.problems.join("; ")}`;
    } catch (e) {
      contentStatus.textContent = `${CONTENT_STATUS.notImported}${message(e)}`;
      app.log(e);
    } finally {
      progress.hidden = true;
      importing = false;
      input.value = "";
      update();
    }
  }

  el.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void connect();
  });
  async function connect(): Promise<void> {
    if (busy) return; // one session at a time (a press while the screen connects by itself)
    busy = true;
    update();
    status.textContent = "Connecting…";
    const base = baseOf(server.value);
    const conn = new Connection(base);
    try {
      const meta = await conn.meta();
      // before the account: a set this server cannot play changes nothing
      const { languages } = checkRelease(await store.setHashes(), await fetchReleasePins(base));
      serverGraphics(meta.graphicsSetting, meta.maxGraphicsSetting, storage); // the device's graphics level as the server picks it
      await signIn(conn, storage, base, account.value);
      showAccount();
      storage.setItem(SERVER_KEY, base);
      tab.setItem(TAB_SERVER_KEY, base);
      // the settings' language, else the browser's; one the server's release does not take from this set shows in English
      const loc = await Loc.load(servedLoc((path) => store.readFile(path), languages), readPrefs().language);
      const session = new Session(conn, Assets.start(loc), loc);
      app.begin(session);
      // the server under maintenance: its dialog over everything, once
      let down = false;
      session.onMaintenance((text) => {
        if (down) return;
        down = true;
        app.cover(maintenanceScreen(session, text));
      });
      const nav = new Nav(app);
      // the game's content update on changes of screen; a failed one ends in the fatal dialog
      let fatal = false;
      // a request the connection cannot carry: the connection failure dialog; RETRY connects again and sends what
      // waited (none over the maintenance or a fatal dialog, nor a second one)
      let lost = false;
      conn.onNetworkFailure(() => {
        if (fatal || down || lost) return;
        lost = true;
        const dialog = fatalScreen(session, fatalTexts("connection", session.loc), () => {
          app.uncoverScreen(dialog);
          lost = false;
          conn.retry();
        });
        app.cover(dialog);
      });
      nav.contentUpdates = new ContentUpdates(
        session,
        {
          maintenance: (text) => {
            if (down) return;
            down = true;
            app.cover(maintenanceScreen(session, text));
          },
          fatal: (failure) => {
            if (fatal || down) return;
            fatal = true;
            app.cover(fatalScreen(session, fatalTexts(failure, session.loc)));
          },
          now: () => performance.now() / 1000,
          status: () => conn.serverStatus(),
          log: (e) => app.log(e),
          player: () => session.playerNow(),
          clock: serverNow,
          refreshPlayer: () => session.refresh(),
          kothPayout: () => sendKothPayout(session),
        },
        meta,
      );
      // ends with the session's page; a contest points toast's tap opens its contest (not during a battle)
      startToasts(session, exposeForTests(), undefined, {
        openContest: (id) => nav.push((n) => leaderboardScreen(n, { id })),
        inBattle: () => app.shownScreens().some((s) => s.el.classList.contains("battle")),
      });
      startGuide(nav);
      startBrawlInvites(nav, () => app.shownScreens(), exposeForTests()); // ends with the session's page
      // the title over the screens while the first one loads (the app package's), then its tap to continue
      void showTitle(session, document.body);
      nav.start(firstScreen);
    } catch (e) {
      conn.close();
      status.textContent = `Could not connect: ${message(e)}`;
      app.log(e);
      busy = false;
      update();
    }
  }

  return { el, dispose: () => {} };
}
