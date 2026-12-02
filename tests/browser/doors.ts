// Test page for the club dungeon's door select over the real content set (ARCANE_CONTENT_DIR, served by the dev
// server's test route): the real screen on a scripted server that holds `failed` as the doors the club found wrong
// and `correct` as the right one. Opened with ?e2e, the screen publishes its hook (window.__arcaneClubDungeon).
import { create } from "@bufbuild/protobuf";
import { App, Session } from "../../src/app";
import { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { ClubDungeonDoorsResponseSchema, SelectClubDungeonDoorResponseSchema } from "../../src/gen/serverproto_pb";
import { clubDungeonDoorsScreen } from "../../src/screens/club-dungeon-doors";
import { Nav } from "../../src/screens/nav";
import "../../src/style.css";
import { fakeConnection } from "./fakes";

const root = document.getElementById("app")!;
const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc: new Loc(new Map()) });
/** the doors chosen, in order */
const selected: number[] = [];

function open(failed: number[], correct: number): void {
  const conn = fakeConnection({
    call: (async (rpc: string, req: { selectedDoor?: bigint }) => {
      if (rpc === "club_dungeon_doors") return create(ClubDungeonDoorsResponseSchema, { failedDoors: failed.map(BigInt), mapPrefab: "cmp_dungeon/dungeon_map_01" });
      if (rpc === "select_club_dungeon_door") {
        selected.push(Number(req.selectedDoor));
        return create(SelectClubDungeonDoorResponseSchema, { correctDoor: Number(req.selectedDoor) === correct });
      }
      throw new Error(`no ${rpc} here`);
    }) as never,
  });
  const app = new App(root);
  app.begin(new Session(conn, assets, new Loc(new Map())));
  new Nav(app).start((nav) => clubDungeonDoorsScreen(nav));
}

declare global {
  interface Window {
    doors: { open: typeof open; selected: number[] };
  }
}
window.doors = { open, selected };
document.title = "ready";
