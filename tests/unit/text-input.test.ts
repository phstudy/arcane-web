import { describe, expect, test } from "vitest";
import { fieldLimit } from "../../src/screens/text-input";
import { build, other } from "../support/ui-tree";

describe("text input", () => {
  test("a field takes as many characters as its prefab's input component says; none: no limit", () => {
    const root = build("View", { "Chat/Input": [other("Marker"), other("TMP_InputField", { characterLimit: 280 })], Search: [other("TMP_InputField")] });
    expect(fieldLimit(root.find("Chat/Input"))).toBe(280);
    expect(fieldLimit(root.find("Search"))).toBeUndefined();
  });
});
