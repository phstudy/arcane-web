// The content set an end-to-end test needs, checked on the connect screen: the browser keeps an imported set per
// origin (scheme, host and port), so a profile that has it for one server port has nothing for another. ensureContent
// uses the profile's set when the client accepts it, else imports ARCANE_E2E_CONTENT_ZIP, else fails naming that
// variable. A set whose languages are not all the server's (an import older than the server's last localization
// rebuild: they show in English) is imported again from the zip when there is one. The e2e-content setup project (playwright.config.ts) runs it on the profile itself before the tests, so the
// tests' clones find the set there; a test's own call is then only the check (or the import into a profile of its own).
import type { Page } from "@playwright/test";
import { CONTENT_STATUS } from "../../src/screens/connect-status.ts";
import { expectForm } from "./connect";

/** the variable naming the content set's zip */
export const CONTENT_ZIP_ENV = "ARCANE_E2E_CONTENT_ZIP";
/** an import of the whole set: minutes on a warm machine, more beside other runs */
export const IMPORT_TIMEOUT = 60 * 60_000;

export interface ContentWhere {
  /** the server's origin, whose storage holds the set */
  origin: string;
  /** the browser profile folder (for the message) */
  profile?: string;
}

export type ContentStep = { kind: "ready" } | { kind: "import"; zip: string } | { kind: "fail"; message: string };

/** what the connect screen shows about the content set once it finished checking */
export interface ContentSeen {
  /** the content status line */
  status: string;
  /** the server's languages the set has not as the server pins them (they show in English) */
  english: readonly string[];
}

/** What to do about the content set, given what the connect screen shows once it finished checking. */
/** `zip`: the content set zip to import (ensureContent passes ARCANE_E2E_CONTENT_ZIP; no default, so a test of this rule is not changed by the variable of the shell it runs in) */
export function contentStep({ status, english }: ContentSeen, where: ContentWhere, zip: string | undefined): ContentStep {
  if (status === CONTENT_STATUS.checking) throw new Error("the connect screen is still checking for the content set: read its status once it is done");
  // the set the server imported (store.ts linkServed): its own, nothing to import
  if (status === CONTENT_STATUS.served) return { kind: "ready" };
  if (status === CONTENT_STATUS.imported && (!english.length || !zip)) return { kind: "ready" };
  if (zip) return { kind: "import", zip };
  const profile = where.profile ? ` in the profile ${where.profile}` : "";
  return {
    kind: "fail",
    message:
      `no usable content set for ${where.origin}${profile}: the client shows "${status}". Set ${CONTENT_ZIP_ENV} to the content set's zip ` +
      "(imported into the profile once, before the tests), or ARCANE_E2E_PROFILE to a profile that has the set for this origin " +
      "(the browser keeps one per origin: scheme, host and port).",
  };
}

/** Why an import did not take, from what the screen shows after it; null when the client took it with every language the server's. */
export function importResult({ status, english }: ContentSeen, where: ContentWhere, zip: string): string | null {
  if (status !== CONTENT_STATUS.imported) return `the content set ${zip} was not imported for ${where.origin}: the client shows "${status}"`;
  if (english.length) return `the content set ${zip} is not the server's at ${where.origin}: its ${english.join(", ")} files are older (they show in English); set ${CONTENT_ZIP_ENV} to the server's current set`;
  return null;
}

const seenOf = async (page: Page): Promise<ContentSeen> => {
  const status = (await page.locator(".content-status").textContent()) ?? "";
  const english = (await page.locator(".content-languages").getAttribute("data-english")) ?? "";
  return { status, english: english ? english.split(",") : [] };
};

/** what the connect screen shows about the content set once it finished checking */
export async function contentSeen(page: Page): Promise<ContentSeen> {
  await page.waitForFunction((checking) => (document.querySelector(".content-status")?.textContent ?? checking) !== checking, CONTENT_STATUS.checking, { timeout: 60_000 });
  return seenOf(page);
}

/**
 * On the connect screen (the page at the server's /play/ address): makes sure the client has a content set it accepts
 * for this origin, importing ARCANE_E2E_CONTENT_ZIP when it has none (or one it refuses, or one whose languages are
 * not all the server's: they would show in English). Throws, naming the variable,
 * when neither works. Returns how long an import took (null: none was needed) and the languages still shown in English
 * (a stale set kept for want of a zip).
 */
export async function ensureContent(page: Page, { profile }: { profile?: string } = {}): Promise<{ importMs: number | null; english: readonly string[] }> {
  await expectForm(page, "ensureContent");
  const where = { origin: new URL(page.url()).origin, profile };
  const seen = await contentSeen(page);
  const step = contentStep(seen, where, process.env[CONTENT_ZIP_ENV]);
  if (step.kind === "ready") return { importMs: null, english: seen.english };
  if (step.kind === "fail") throw new Error(step.message);
  const started = performance.now();
  await chooseFile(page, "input[name=content]", step.zip);
  await page.waitForFunction(
    ([imported, failed]) => {
      const text = document.querySelector(".content-status")?.textContent ?? "";
      return text === imported || text.startsWith(failed);
    },
    [CONTENT_STATUS.imported, CONTENT_STATUS.notImported] as const,
    { timeout: IMPORT_TIMEOUT },
  );
  const problem = importResult(await seenOf(page), where, step.zip);
  if (problem) throw new Error(problem);
  return { importMs: Math.round(performance.now() - started), english: [] };
}

/**
 * Puts the file at `path` into the file input `selector`. A browser reached over its DevTools port (the verification
 * CLI's) takes no file over 50 MB through Playwright: it is on this machine, so the DevTools protocol hands it the path.
 */
async function chooseFile(page: Page, selector: string, path: string): Promise<void> {
  try {
    await page.locator(selector).setInputFiles(path);
  } catch (e) {
    if (!/not co-located/.test(String(e))) throw e;
    const cdp = await page.context().newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
      const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      await cdp.send("DOM.setFileInputFiles", { nodeId, files: [path] });
    } finally {
      await cdp.detach();
    }
  }
}
