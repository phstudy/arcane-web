// Before the Chromium end-to-end tests (the e2e-content project they depend on, playwright.config.ts): the persistent
// profile gets the content set for ARCANE_E2E_SERVER's origin, once, so every test's clone has it. The browser keeps a
// set per origin (scheme, host and port): a profile warmed for one server port has nothing for a server on another.
// Uses the profile's set when the client accepts it, else imports ARCANE_E2E_CONTENT_ZIP, else fails naming it.
import { test } from "@playwright/test";
import { IMPORT_TIMEOUT } from "../support/content";
import { E2E_PROFILE, prepareProfile } from "./profile";

const SERVER = process.env.ARCANE_E2E_SERVER;

test(`the profile has the content set for the server's origin`, async () => {
  test.skip(!SERVER, "needs ARCANE_E2E_SERVER (no end-to-end test runs without it)");
  test.setTimeout(IMPORT_TIMEOUT + 5 * 60_000);
  await prepareProfile(SERVER!, E2E_PROFILE);
});
