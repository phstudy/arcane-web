# arcane-web

A browser client for [arcane-server](https://github.com/phstudy/arcane-server): play against an arcane-server from a
browser. Desktop Chromium-based browsers come first; the browser tests also run WebKit.

Work in progress. The client's code is written for this project; it contains no files from the game. Each player
imports their own content set in the browser, which converts what it needs locally; a server sends no game files to
other devices (on your own computer, arcane-server hands its browser the set you imported into it).

Questions and help: [the community Discord](https://discord.gg/KCTzcPcZcz).

Battles run on the arcane-server battle server, so the browser always connects to a server: one you start on your
own computer (open it on `localhost`), or one someone hosts over HTTPS.

## Players

You need your own **content set** of the v29 client (a folder or a zip: see arcane-server's
[What you need](https://github.com/phstudy/arcane-server#what-you-need)). Neither this repository nor its releases
hold any of the game's files.

- **On your own computer:** download [Arcane Play](https://github.com/phstudy/arcane-server#arcane-play-download-and-play)
  from arcane-server's releases. It runs the game server, its battle server and this client in one program; the
  first time it asks for your APK and your content set, then opens the game at `http://localhost:18080/play/`. You
  import nothing in the browser: the client reads the set Arcane Play imported.
- **On a server someone hosts:** open the address they give you (`https://<their host>/play/`) in a desktop
  Chromium-based browser. On the connect screen, **Import a content set (.zip)** (the browser converts what it needs
  locally and keeps it for that server), then **Connect**. Importing your app package (.apk) as well adds the game's
  global backdrop and title screen.

## Hosts

arcane-server serves this client at `/play/` (its README's
[Browser client](https://github.com/phstudy/arcane-server#browser-client) section):

- **A release build:** `python -m arcane_server.local --fetch-web-client` downloads the build of the arcane-web
  release that server version names, checks its sha256 and unpacks it into `var/web_client/` (see
  [From a checkout](https://github.com/phstudy/arcane-server#from-a-checkout)).
- **Your own build:** `npm ci && npm run build` writes `dist/` (base path `/play/`); pass
  `--web-client /path/to/arcane-web/dist` to `python -m arcane_server.local`, or point `ARCANE_WEB_CLIENT_DIR` at
  it (in Docker, copy `dist/` to `var/web_client`).

Browsers on other devices need the server behind HTTPS: see
[Players on other devices](https://github.com/phstudy/arcane-server#players-on-other-devices). Each of those players
imports their own content set on the connect screen; the server sends no game files.

## Development

```sh
npm install
npm test && npm run typecheck   # unit tests
npx playwright test             # browser tests (Chromium and WebKit)
```

arcane-server serves the build (`npm run build`, base path `/play/`) when `ARCANE_WEB_CLIENT_DIR` points at `dist/`.
The end-to-end test runs only when given a content set: `ARCANE_E2E_CONTENT_ZIP` (the set as a zip, imported through
the connect screen) and `ARCANE_DATA_DIR` (the server's data folder with the same set). It starts arcane-server from
the checkout next to this one (`tools/e2e-server.sh`, or `ARCANE_SERVER_REPO`) with a new database, logs in and checks
the home screen. Its browser profiles stay in `test-results-persistent/`, so later runs reuse the imported set.
The other end-to-end tests run against a running server (`ARCANE_E2E_SERVER`, its `/play/` address). Before them, a
setup step (`tests/e2e/content.setup.ts`) makes sure the persistent profile (`ARCANE_E2E_PROFILE`, default
`test-results-persistent/e2e-chromium`) has the content set for that server's origin, importing
`ARCANE_E2E_CONTENT_ZIP` into it when it does not. The browser keeps the set per origin (scheme, host and port), so a
server on a new port needs the zip once. Make the zip from the server's own data with arcane-server's
`tools/data_zip.py`, so it is the set the server serves.

The client keeps no copy of the content pins: it asks the server it plays on (`GET /web/release`, from the server's
release file) and checks the imported set against them, on import when the server answers and on every connect
(`src/content/release.ts`). A language whose file is not as the server pins it shows in English, as the server serves
it to a phone; another release's bundle list or gamedata is refused.

### Feature map and the verification CLI

[docs/FEATURES.md](docs/FEATURES.md) names every feature (the game's own on-screen labels), where a player finds it and
what drives it. `npm run web -- <command>` drives the client the way a player does, for tests, scripts and agents
alike: `start` (a server from `tools/e2e-server.sh` on `ARCANE_DATA_DIR`, or `--url` a running one; a browser on a clone
of the end-to-end profile; a new account at the home screen), `goto "<feature>"`, `tap`, `state`, `shot <file>`,
`stop`. Both read one list, `tools/web/features.ts`; a unit test fails when a screen has no feature there or the doc
differs from it.

## Release

A version tag `v<version>` (the version in `package.json`) runs `.github/workflows/release.yml`: unit tests, types,
lint and the public-text check, `npm ci && npm run build`, then `dist/` as `arcane-web-<version>.zip` (index.html at
its top) with `arcane-web-<version>.zip.sha256` (`<sha256>  <file name>`), attached to the tag's GitHub release.
arcane-server's `python -m arcane_server.local --fetch-web-client <version>` and its Arcane Play build download those
two files, check the sha256 and unpack the zip.

## License

GPL-3.0-only. See `LICENSE`.
