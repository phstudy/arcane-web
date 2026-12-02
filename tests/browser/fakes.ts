// The stand-in connection and assets of the browser tests' sessions. Each is typed over the real class's whole public
// surface, so a method the session starts calling (or a class gaining one) fails the typecheck here instead of
// breaking a test page at run time. A method a test does not stub rejects, saying which one.
import { create, type DescMessage, type MessageShape } from "@bufbuild/protobuf";
import type { Assets } from "../../src/content/assets";
import { PlayerResponseSchema, type Player } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";

/** the public members of a class (what a stand-in can implement) */
type Public<T> = { [K in keyof T]: T[K] };

const unstubbed = (what: string) => async (): Promise<never> => {
  throw new Error(`the test's stand-in has no ${what}`);
};

/**
 * A connection whose calls answer the empty message of their response type (the badge feeds and the other reads a
 * session makes get no data), except "player", which answers `player` when given; `over` gives what a test needs.
 */
export function fakeConnection(over: Partial<Public<Connection>> = {}, player?: Player): Connection {
  const all: Public<Connection> = {
    server: "http://localhost",
    meta: unstubbed("meta"),
    login: unstubbed("login"),
    onPush: () => () => {},
    onNetworkFailure: () => () => {},
    retry: () => {},
    close: () => {},
    gamedataDelta: async () => null,
    serverStatus: async () => null,
    call: (async <S extends DescMessage>(rpc: string, _req: unknown, schema: S) =>
      rpc === "player" && player ? (create(PlayerResponseSchema, { player }) as unknown as MessageShape<S>) : create(schema)) as Connection["call"],
    remoteBattleStart: unstubbed("remoteBattleStart"),
    ...over,
  };
  return all as unknown as Connection;
}

/** an asset channel with no content: no tables, every other call rejects */
export function fakeAssets(over: Partial<Public<Assets>> = {}): Assets {
  const all: Public<Assets> = {
    close: () => {},
    call: unstubbed("call") as Public<Assets>["call"],
    tables: async () => ({}),
    seasonWindows: async () => [],
    stamps: async () => ({ killSwitch: true, autoSlideS: 0, configs: [], cards: [] }),
    read: unstubbed("read"),
    playerObject: unstubbed("playerObject"),
    spriteAsset: unstubbed("spriteAsset"),
    primaryFont: async () => null,
    playerPrefabRoot: unstubbed("playerPrefabRoot"),
    image: unstubbed("image"),
    imageBitmap: unstubbed("imageBitmap"),
    cinematic: unstubbed("cinematic"),
    viewData: unstubbed("viewData"),
    viewAudio: async () => null,
    viewValue: async () => undefined,
    named: unstubbed("named"),
    unit: unstubbed("unit"),
    unitStage: unstubbed("unitStage"),
    arena: unstubbed("arena"),
    prefabPart: unstubbed("prefabPart"),
    effectObject: unstubbed("effectObject"),
    postShaders: unstubbed("postShaders"),
    campaignBackdrop: unstubbed("campaignBackdrop"),
    raidShowcase: unstubbed("raidShowcase"),
    squadScene: unstubbed("squadScene"),
    towerScene: unstubbed("towerScene"),
    clubWarScene: unstubbed("clubWarScene"),
    homeScene: unstubbed("homeScene"),
    expeditionBoard: unstubbed("expeditionBoard"),
    expeditionFloorScene: unstubbed("expeditionFloorScene"),
    prefab: unstubbed("prefab"),
    hasPlayerData: async () => false,
    playerPrefab: unstubbed("playerPrefab"),
    playerShader: unstubbed("playerShader"),
    fontAsset: unstubbed("fontAsset"),
    uiMaterial: unstubbed("uiMaterial"),
    fontFile: unstubbed("fontFile"),
    audioClip: unstubbed("audioClip"),
    audioGroup: unstubbed("audioGroup"),
    audioMixer: unstubbed("audioMixer"),
    ...over,
  };
  return all as unknown as Assets;
}
