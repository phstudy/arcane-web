import { expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { maintenanceText } from "../../src/screens/maintenance";

const loc = new Loc(new Map([["SERVER_MAINTENANCE_TEXT", "Down for about {0}."], ["SERVER_DOWN_CUSTOM", "Back soon ({0})."]]));
const push = (over: Partial<Parameters<typeof maintenanceText>[0]>) => ({ underMaintenance: true, rawMessageOverride: "", messageOverride: "", maintenanceDuration: "30 minutes", ...over });

test("the maintenance dialog says the server's own text, else its text key's, else the default with the duration; none when not under maintenance", () => {
  expect(maintenanceText(push({}), loc)).toBe("Down for about 30 minutes.");
  expect(maintenanceText(push({ messageOverride: "SERVER_DOWN_CUSTOM" }), loc)).toBe("Back soon (30 minutes).");
  expect(maintenanceText(push({ rawMessageOverride: "Upgrading.", messageOverride: "SERVER_DOWN_CUSTOM" }), loc)).toBe("Upgrading.");
  expect(maintenanceText(push({ underMaintenance: false }), loc)).toBeNull();
});
