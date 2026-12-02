import { describe, expect, test } from "vitest";
import { parseDeepLinkUri } from "../../src/screens/entry-deep-link";

describe("entry deep link", () => {
  test("host deeplink, the path names the location, the query is its parameter", () => {
    expect(parseDeepLinkUri("app://deeplink/Campaign")).toEqual({ location: 3, param: "" });
    expect(parseDeepLinkUri("app://DeepLink/Campaign?next")).toEqual({ location: 3, param: "next" });
    expect(parseDeepLinkUri("https://deeplink/Inbox")).toEqual({ location: 22, param: "" });
    expect(parseDeepLinkUri("app://deeplink/22")).toEqual({ location: 22, param: "" });
    expect(parseDeepLinkUri("app://deeplink/SocialPvp")).toEqual({ location: 32, param: "" });
  });

  test("not a deep link", () => {
    expect(parseDeepLinkUri("app://other/Campaign")).toBeNull();
    expect(parseDeepLinkUri("app://deeplink/")).toBeNull();
    expect(parseDeepLinkUri("app://deeplink/campaign")).toBeNull(); // the location's name is matched as written
    expect(parseDeepLinkUri("not a uri")).toBeNull();
  });
});
