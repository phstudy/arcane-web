import { describe, expect, test } from "vitest";
import { newsUrl } from "../../src/screens/news";

describe("the news page", () => {
  test("the server's page of the player's language, named in camel case", () => {
    expect(newsUrl("http://h:1", "English")).toBe("http://h:1/news/english");
    expect(newsUrl("http://h:1/", "PortugueseBrazilian")).toBe("http://h:1/news/portugueseBrazilian");
    expect(newsUrl("http://h:1", "")).toBe("http://h:1/news/english");
  });
});
