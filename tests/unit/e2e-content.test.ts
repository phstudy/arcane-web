// The end-to-end tests' content check (tests/support/content.ts): what it does with the connect screen's status.
import { describe, expect, it } from "vitest";
import { CONTENT_STATUS } from "../../src/screens/connect-status";
import { CONTENT_ZIP_ENV, contentStep, importResult } from "../support/content";

const seen = (status: string, english: string[] = []) => ({ status, english });

const where = { origin: "http://localhost:20280", profile: "test-results-persistent/e2e-chromium" };
const ZIP = "/sets/content.zip";

describe("contentStep", () => {
  it("uses the profile's set when the client accepts it, with or without a zip", () => {
    expect(contentStep(seen(CONTENT_STATUS.imported), where, undefined)).toEqual({ kind: "ready" });
    expect(contentStep(seen(CONTENT_STATUS.imported), where, ZIP)).toEqual({ kind: "ready" });
    expect(contentStep(seen(CONTENT_STATUS.served), where, ZIP)).toEqual({ kind: "ready" }); // the server's own set
  });

  // a profile warmed for another port has nothing for this origin; a set made for another client version is refused
  // with its reason; storage the browser refused: each is imported from the zip when there is one
  const refused = [CONTENT_STATUS.none, "The imported web pack was made for another version of this client (a, this client b): import …", "Storage unavailable: denied"];

  it.each(refused)("imports the zip when the client shows %j", (status) => {
    expect(contentStep(seen(status), where, ZIP)).toEqual({ kind: "import", zip: ZIP });
  });

  it.each(refused)("fails without a zip when the client shows %j, naming the variable, the origin, the profile and the status", (status) => {
    const step = contentStep(seen(status), where, undefined);
    expect(step.kind).toBe("fail");
    const message = (step as { message: string }).message;
    expect(message).toContain(CONTENT_ZIP_ENV);
    expect(message).toContain(where.origin);
    expect(message).toContain(where.profile);
    expect(message).toContain(status);
  });

  it("imports the zip again over a set whose languages are not all the server's (they show in English); keeps it without a zip", () => {
    expect(contentStep(seen(CONTENT_STATUS.imported, ["Japanese"]), where, ZIP)).toEqual({ kind: "import", zip: ZIP });
    expect(contentStep(seen(CONTENT_STATUS.imported, ["Japanese"]), where, undefined)).toEqual({ kind: "ready" });
  });

  it("treats an empty variable as unset", () => {
    expect(contentStep(seen(CONTENT_STATUS.none), where, "").kind).toBe("fail");
  });

  it("refuses a status read before the screen finished checking", () => {
    expect(() => contentStep(seen(CONTENT_STATUS.checking), where, ZIP)).toThrow(/checking/i);
  });
});

describe("importResult", () => {
  it("refuses an import that still leaves languages in English (the zip is older than the server's set)", () => {
    expect(importResult(seen(CONTENT_STATUS.imported, ["Japanese", "German"]), where, ZIP)).toMatch(/Japanese, German.*ARCANE_E2E_CONTENT_ZIP/);
  });

  it("passes an import the client took", () => {
    expect(importResult(seen(CONTENT_STATUS.imported), where, ZIP)).toBeNull();
  });

  it("names the zip, the origin and the client's reason for an import it refused", () => {
    const message = importResult(seen(`${CONTENT_STATUS.notImported}gamedata does not match the release`), where, ZIP);
    expect(message).toContain(ZIP);
    expect(message).toContain(where.origin);
    expect(message).toContain("gamedata does not match the release");
  });
});
