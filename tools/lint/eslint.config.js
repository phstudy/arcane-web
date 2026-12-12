// ESLint for arcane-web: `npm run lint` (all of src and tests) and the pre-commit hook (the staged files).
//
// Besides the usual TypeScript rules, the client's boundaries are lint rules ("arcane/…"): each names what to use
// instead and why, so a mistake made once cannot be made again.
import { builtinRules } from "eslint/use-at-your-own-risk";
import tseslint from "typescript-eslint";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

// Each boundary is ESLint's no-restricted-syntax under its own name, so each has its own files and exceptions.
const restricted = builtinRules.get("no-restricted-syntax");
const arcane = { rules: { "send-once": restricted, "tap-outside": restricted, "shared-bitmap": restricted, motion: restricted, shaders: restricted, "text-metrics": restricted, "settled-rewards": restricted, frames: restricted, "persistent-profile": restricted, gpu: restricted, underlay: restricted, "frame-step": restricted, "poll-hook": restricted, "battle-continue": restricted, "content-set": restricted, "required-filters": restricted, "server-time": restricted, notice: restricted, "drag-into-view": restricted, "press-connect": restricted } };

const REQUIRED_FILTERS =
  "Read a restriction's required unit / spell filters with requiredUnitFilters / requiredSpellFilters (src/screens/required-filters.ts): " +
  "the list wins over the single filter, and a list entry counts only with a category and a count other than 0, as the game reads them " +
  "everywhere; reading the fields directly counts entries the game leaves out (or the single filter beside the list).";

const SERVER_TIME =
  "Compare server timestamps with serverNow() from src/net/server-clock.ts (the server's time: its last player response's sync " +
  "time moved on by the real time since), as the game does. The device's clock (Date.now, new Date()) is not the server's: on a " +
  "server whose calendar is its own (a test server frozen on a date) or whose clock is off, expiries, cooldowns and event " +
  "windows read from it are wrong (requests drop out of lists, countdowns jump). For a real duration use performance.now().";

const SEND_ONCE =
  "Send through src/server-requests.ts: read(session, rpc, …) for an RPC on READ_ONLY_RPCS, sendOnce(session, key, (send) => send.call(…)) " +
  "for one that changes the player. sendOnce takes the session's send-once lock, so a second tap, or the screen opened again, sends nothing " +
  "while the first request is out; a raw call (or a screen's own busy flag) skips it and can spend or claim twice.";

const NOTICE =
  "A screen says nothing in its own words over the views: a refusal or a message the game shows is the alert text " +
  "(refuse(assets, view, text, look) from src/screens/refusal.ts, the look the game's call uses), a question is the confirm " +
  "dialog (confirm-dialog.ts), and a failure goes to nav.log(e): the game only logs a request the server refused, and a " +
  "request the connection failed to carry shows the connection failure dialog (app.ts log). A place this client has not " +
  "built is logged too (nav.log(new Error(…))), never shown as text the game does not have.";

const FRAMES =
  "Ask for an animation frame with nextFrame / cancelFrame from src/frame-rate.ts. It keeps the app at the graphics level's " +
  "frame rate (60 on high and medium, 30 on low, as the game sets it) and runs every waiting canvas in the same frame; a raw " +
  "requestAnimationFrame draws at the display's rate (120 Hz on some) and out of step with the others.";

const FRAME_STEP =
  "Take a frame's step from frameStep(seconds) in src/motion/clock.ts (the real seconds since the last frame in). It moves by " +
  "the engine's longest frame step (a third of a second) at most and never by nothing: a clamp of your own (0.1 s, 0.25 s) or a " +
  "long gap dropped as idle time makes tweens, sequences and models crawl or stop on a loaded machine, where the game moves on.";

const POLL_HOOK =
  "A poll that waits for a value to change must not pass while the page has not published its hook yet: an optional chain " +
  "(hook?.field) gives undefined, which is not the value it waits to leave, so the poll passes at once and the next line reads " +
  "a hook that is not there. End the value with ?? <the value it waits to leave> (or ?? null before not.toBeNull()).";

const DRAG_INTO_VIEW =
  "Drag a list until a node shows with dragIntoView(page, tree, path) from tests/support/still-tap.ts. A drag leaves the list " +
  "gliding on (its inertia): a loop that checks right after its drag sees the node pass by on screen, then taps it once the glide " +
  "has carried it off again; dragIntoView lets the list come to rest before it looks, and drags back when the glide went past.";

const BATTLE_CONTINUE =
  "Tap a battle result's CONTINUE with tapContinue(page) from tests/e2e/battle-continue.ts. The result's buttons come in after the " +
  "result shows, so the place the hook gives first can be beside the button by the time of the tap (the tap is lost, the test waits " +
  "for a screen that never comes); tapContinue taps once the place holds still.";

const UNDERLAY =
  "Put a canvas under a screen's views with view.underlay(canvas) (src/screens/view-canvas.ts). It marks the screen layered, so " +
  "every canvas in it fills the screen with the views' canvas on top; a canvas prepended by hand stays in the flow and pushes the " +
  "views' canvas out of the screen (its 2D view is then neither drawn on screen nor tapped).";

const GPU =
  "Launch the tests' Chromium with the machine's GPU: wrap its options in withGpu(options) from tests/support/gpu.ts (or add " +
  "GPU_ARGS to its args; a Playwright project takes them as launchOptions in playwright.config.ts). Without them headless Chromium " +
  "draws WebGL with its software renderer: parallel workers' frames starve each other and a page's main thread waits seconds on each " +
  "frame's copy, so waits on frames time out on a busy machine.";

const PERSISTENT_PROFILE =
  "Open the end-to-end tests' browser with launchProfile(options, profile?) from tests/e2e/profile.ts. A profile folder can be open " +
  "in one browser only, so tests in parallel workers that open it directly shut each other out; launchProfile opens a copy-on-write " +
  "clone of it per test (deleted when the browser closes). Content imports go into the profile itself first (prepareProfile, run by the e2e-content setup project).";

const CONTENT_SET =
  "Check or import the content set with ensureContent(page) from tests/support/content.ts (contentSeen(page) to read what the connect screen shows). " +
  "The browser keeps the set per origin (scheme, host and port): a profile with the set for one server port has none for another. " +
  "ensureContent uses the profile's set when the client accepts it, else imports ARCANE_E2E_CONTENT_ZIP, else fails naming that " +
  "variable; a check written by hand stops at 'None yet', skips the test, or imports into the test's clone (lost with it).";

const PRESS_CONNECT =
  "Connect with pressConnect(page) from tests/support/connect.ts. The connect screen connects by itself when the page was opened with " +
  "the connect flag or reloaded in a tab already playing on the server (data-connect=\"auto\"); Connect is then disabled while it " +
  "connects, so pressing it by hand waits on a disabled button. pressConnect waits for the screen's decision and presses only on the form.";

const TAP_OUTSIDE =
  "Close a popup on a tap outside it with tappedOutside(hits, scrim, ...windows) from src/ui/hit.ts. The hit test returns every node " +
  "under the tap, the prefab's root and the scrim included (the scrim covers the screen), so a check that the scrim was hit is true for " +
  "taps inside the window too, and one that something other than the scrim was hit is always true (the root).";
const ASSETS_ONLY =
  "Bundles are read in the asset worker only (src/content, src/unity): screens, the UI and the 3D code get what they need through the " +
  "Assets API (src/content/assets.ts: prefab, image, unit, arena, tables, named). The performance pass swaps baked browser-ready assets " +
  "in behind that API, so a direct read of a bundle, the World or the content store bypasses it (and loads bundle data on the main thread).";
const BUNDLE_ACCESS = ["**/content/world", "**/content/handlers", "**/content/importer", "**/content/zip", "**/content/layout", "**/content/*.worker", "**/content/prefab"];
// the src/content modules the main thread may use as values (no decoder code in them or what they import); the others
// (unit, arena, scenes, images, …) carry the decoders and are named as types only
const MAIN_THREAD_CONTENT = ["assets", "gamedata", "loc", "lockable-features", "release", "served-seasons", "animator", "plain", "post-stack"];
const CONTENT_TYPES_ONLY = {
  group: ["**/content/*", ...[...MAIN_THREAD_CONTENT, "store"].map((m) => `!**/content/${m}`), ...BUNDLE_ACCESS.map((g) => `!${g}`)],
  allowTypeImports: true,
  message: ASSETS_ONLY,
};

const SHARED_BITMAP =
  "Close a sprite from Assets.image with img.close(), not img.bitmap.close(): its bitmap is its texture's (an atlas), shared by every " +
  "sprite of that texture in use, and closing it blanks them all. img.close() lets go of this sprite; the texture is closed when the " +
  "last one is. For a bitmap of its own (e.g. for the 3D drawing) use Assets.imageBitmap.";

const MOTION =
  "Views move by the motion engine (src/motion): a prefab's own tweens play by themselves (motion/prefab-tweens.ts), a " +
  "sequence the original builds in code goes in motion/recipes.ts with its timings and eases as the original has them, " +
  "and a view field that holds a timing is read from the prefab (numberRefs). A duration or an ease typed in a screen " +
  "is a guess the next change copies; the engine has every ease and the punch (motion/ease.ts, motion/ui.ts).";
const SHADERS =
  "Everything 3D and on the canvas draws with the content's own shader programs: give the material (its Shader, " +
  "keywords and properties) to the runtime (three/unity-material.ts: unityMaterials for scene, unit, particle and line " +
  "materials, passMaterial for the pipeline's full-screen passes) and set what the game's code sets as material " +
  "properties or globals (UnityEnv.globals). A hand-written shader is a look-alike that drifts from the original.";
const SETTLED_REWARDS =
  "Read the limited time events with fetchScheduledEvents (src/screens/scheduled-events.ts) and the expedition status with " +
  "fetchExpeditionStatus (src/screens/expedition-status.ts). The server sends milestone rewards it settled by itself once, " +
  "with whichever of these answers comes first; those readers apply them to the player (and hand them on to be shown), " +
  "a raw read drops them.";
const TEXT_METRICS =
  "Lay text out with the font's own metrics, as the engine does: a TMP label with its font asset's glyph advances and " +
  "face (ui/draw.ts penWalk), a legacy text or a dynamic glyph with its font file's (ui/font-metrics.ts: advances, " +
  "glyph boxes, vertical metrics). The browser's measureText measures with its own shaping and kerning, which the " +
  "engine does not apply, so widths, wraps and glyph boxes drift from the original.";
// drawing code still on hand-written shaders while it moves to the content's programs (take one off when it does)
const SHADERS_PENDING = [];
// the engine's own built-in shaders the content set does not hold (the canvas's default UI material), written from the
// engine's shader source in the compiled form the content's programs come in
const ENGINE_SHADERS = ["src/ui/gl/builtin.ts"];
// timings typed in screens that are not motion yet (each a known gap; take one off when it is read or moved)
const MOTION_PENDING = [
  // battle: the hand's delay
  "SHOW_HAND_DELAY_S",
  // VS view: the controller's delays (read from its code, still timed by the screen)
  "HIDE_CARDS_S", "FADE_OUT_S", "LOADING_AFTER_S",
  // input thresholds and the price button's confirmation timeout (a prefab field not read yet), not motion
  "UNIT_HOLD_S", "LONG_PRESS_S", "CONFIRM_MS", "REFRESH_OPPONENTS_REST_S", "MARQUEE_TURN_S",
];

// the time since the last frame: now − last (a frame time, performance.now() or a clock's now minus the last frame's)
const LAST = "/^(last|lastT|lastTime|lastReal|lastFrame|prev|previous|then|at)$/";
const GAP = "/^(gap|dt|delta|elapsed|step)$/";
const NOW = "/^(now|t|time|ts|ms|stamp)$/";
const SINCE_LAST = `BinaryExpression[operator='-']:matches([left.name=${NOW}], [left.callee.property.name='now']):matches([right.name=${LAST}], [right.property.name=${LAST}])`;

// the scrim: by its name in a bindings table (X.scrim, SCRIM) or by its path ("…/Scrim")
const SCRIM = ":matches(MemberExpression[property.name=/^(scrim|SCRIM)$/], Identifier[name='SCRIM'], Literal[value=/(^|\\/)Scrim$/], TemplateElement[value.raw=/\\/Scrim$/])";

export default tseslint.config(
  { basePath: root, ignores: ["src/gen/**", "dist/**", "tools/**", "node_modules/**", "test-results*/**"] },
  {
    basePath: root,
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: root },
    },
    plugins: { "@typescript-eslint": tseslint.plugin, arcane },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/no-import-type-side-effects": "error",
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // src/net is the connection itself; the connect screen signs in before a session (and its lock) exists
    ignores: ["src/net/**", "src/server-requests.ts", "src/screens/connect.ts"],
    rules: {
      "arcane/send-once": [
        "error",
        { selector: "MemberExpression[property.name=/^(call|remoteBattleStart)$/][object.property.name='conn']", message: SEND_ONCE },
        { selector: "MemberExpression[property.name=/^(call|remoteBattleStart)$/][object.name='conn']", message: SEND_ONCE },
        { selector: "MemberExpression[property.name=/^(begin|end)$/][object.property.name='requests']", message: SEND_ONCE },
        // the session's conn has no call by type; a cast or a computed access would get one back
        { selector: "MemberExpression[computed=true][property.value='conn']", message: SEND_ONCE },
        { selector: ":matches(TSAsExpression, TSTypeAssertion)[expression.type='MemberExpression'][expression.property.name='conn']", message: SEND_ONCE },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    ignores: ["src/content/**", "src/unity/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: [...BUNDLE_ACCESS, "**/content/store"], message: ASSETS_ONLY },
            CONTENT_TYPES_ONLY,
            // the decoders' plain data types (a vector, a sprite's shape) may be named; their code runs in the worker
            { group: ["**/unity/*"], allowTypeImports: true, message: ASSETS_ONLY },
          ],
        },
      ],
    },
  },
  {
    basePath: root,
    // the connect screen imports the content set into the browser's storage (before any asset worker runs)
    files: ["src/screens/connect.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [{ group: BUNDLE_ACCESS, message: ASSETS_ONLY }, CONTENT_TYPES_ONLY, { group: ["**/unity/*"], allowTypeImports: true, message: ASSETS_ONLY }] },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    ignores: ["src/ui/hit.ts"],
    rules: {
      "arcane/tap-outside": [
        "error",
        // the scrim in a hit check: hits.includes(…scrim…), a hit helper (at, hit, within, under, …) given the scrim, a comparison with it
        { selector: `CallExpression[callee.property.name='includes'] ${SCRIM}`, message: TAP_OUTSIDE },
        { selector: `CallExpression[callee.name=/^(at|hit|hits|within|under|onScrim|isHit)$/]:not(CallExpression[callee.name='tappedOutside'] > CallExpression) ${SCRIM}`, message: TAP_OUTSIDE },
        { selector: `BinaryExpression[operator=/^[!=]==?$/] ${SCRIM}`, message: TAP_OUTSIDE },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/screens/**/*.ts", "src/ui/**/*.ts"],
    rules: {
      "arcane/motion": [
        "error",
        // a duration constant (…_S / …_MS) typed as a number
        { selector: `VariableDeclarator[id.name=/_(S|MS)$/]:not([id.name=/^(${MOTION_PENDING.join("|")})$/])[init.type=/^(Literal|UnaryExpression|BinaryExpression)$/]`, message: MOTION },
        // an ease written by hand
        { selector: "VariableDeclarator[id.name=/^(ease|ease[A-Z]\\w*|eased|easing|outQuad|inQuad|inOutQuad|smoothstep|(in|out|inOut)(Sine|Quad|Cubic|Quart|Quint|Expo|Circ|Back|Elastic|Bounce))$/]", message: MOTION },
        { selector: "FunctionDeclaration[id.name=/^(ease|ease[A-Z]\\w*|eased|easing|outQuad|inQuad|smoothstep|(in|out|inOut)(Sine|Quad|Cubic|Quart|Quint|Expo|Circ|Back|Elastic|Bounce))$/]", message: MOTION },
        // the screens' old punch / ease helpers (src/screens/tween.ts): the engine's punch and eases instead
        { selector: "ImportDeclaration[source.value=/tween$/] ImportSpecifier[imported.name=/^(punchPath|punchAt|outQuad)$/]", message: MOTION },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // frameStep itself
    ignores: ["src/motion/clock.ts"],
    rules: {
      "arcane/frame-step": [
        "error",
        // a clamp on the time since the last frame: Math.min(<a number>, … now − last …) (either order)
        {
          selector: `CallExpression[callee.object.name='Math'][callee.property.name='min']:has(> :matches(Literal, BinaryExpression[left.type='Literal'][right.type='Literal'], Identifier[name=/STEP|MAX_D(T|ELTA)/])):has(${SINCE_LAST})`,
          message: FRAME_STEP,
        },
        // a gap kept only under a bound (else nothing): gap <= MAX ? gap : 0
        { selector: `ConditionalExpression[consequent.name=${GAP}][alternate.value=0]:has(BinaryExpression[operator=/^<=?$/][left.name=${GAP}])`, message: FRAME_STEP },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // the 3D worlds close bitmaps they own (Assets.imageBitmap's)
    ignores: ["src/three/**"],
    rules: {
      "arcane/shared-bitmap": ["error", { selector: "CallExpression[callee.property.name='close'][callee.object.property.name='bitmap']", message: SHARED_BITMAP }],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // the runtime that runs the content's shader programs (and builds their skinning and texture lookups)
    ignores: ["src/three/unity-material.ts", ...ENGINE_SHADERS, ...SHADERS_PENDING],
    rules: {
      "arcane/shaders": [
        "error",
        { selector: "NewExpression[callee.property.name=/^(ShaderMaterial|RawShaderMaterial)$/]", message: SHADERS },
        { selector: "Property[key.name=/^(vertexShader|fragmentShader)$/]", message: SHADERS },
        { selector: "TemplateElement[value.raw=/(void\\s+main\\s*\\(|gl_FragColor|gl_Position)/]", message: SHADERS },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // the readers that apply the settled rewards, and the read-only list naming the RPCs
    ignores: ["src/screens/scheduled-events.ts", "src/screens/expedition-status.ts", "src/server-requests.ts"],
    rules: { "arcane/settled-rewards": ["error", { selector: "Literal[value=/^(get_scheduled_events|get_expedition_status)$/]", message: SETTLED_REWARDS }] },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    rules: { "arcane/text-metrics": ["error", { selector: "MemberExpression[property.name='measureText']", message: TEXT_METRICS }] },
  },
  {
    basePath: root,
    files: ["src/screens/**/*.ts"],
    // the view's own line (view-canvas.ts); the battle and the pack opening still use it (their own changes move them)
    ignores: ["src/screens/view-canvas.ts", "src/screens/battle.ts", "src/screens/pack-opening.ts"],
    rules: { "arcane/notice": ["error", { selector: "CallExpression[callee.property.name='notice'][callee.object.name='view']", message: NOTICE }] },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // the one place that asks the browser for display frames
    ignores: ["src/frame-rate.ts"],
    rules: { "arcane/frames": ["error", { selector: "Identifier[name=/^(request|cancel)AnimationFrame$/]", message: FRAMES }] },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    // the clone helper itself, the import test (its own profile per browser, which it imports into and keeps) and the
    // perf profile (one browser, serial, it measures its own warm profile)
    ignores: ["tests/e2e/profile.ts", "tests/e2e/home.spec.ts", "tests/e2e/perf.spec.ts"],
    rules: { "arcane/persistent-profile": ["error", { selector: "CallExpression[callee.property.name='launchPersistentContext']", message: PERSISTENT_PROFILE }] },
  },
  {
    basePath: root,
    files: ["tests/**/*.ts"],
    rules: {
      "arcane/gpu": [
        "error",
        {
          selector: "CallExpression[callee.object.name='chromium'][callee.property.name=/^(launch|launchPersistentContext)$/]:not(:has(CallExpression[callee.name='withGpu'])):not(:has(Identifier[name='GPU_ARGS']))",
          message: GPU,
        },
      ],
    },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    rules: { "arcane/drag-into-view": ["error", { selector: "FunctionDeclaration[id.name=/^scroll/]:has(CallExpression[callee.property.name='down'][callee.object.property.name='mouse'])", message: DRAG_INTO_VIEW }] },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    // the helper that taps CONTINUE once its place holds
    ignores: ["tests/e2e/battle-continue.ts"],
    rules: { "arcane/battle-continue": ["error", { selector: "MemberExpression[property.name='continue'][object.property.name='taps']", message: BATTLE_CONTINUE }] },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "arcane/press-connect": [
        "error",
        { selector: "CallExpression[callee.property.name='getByRole'][arguments.1.properties.0.value.value='Connect']", message: PRESS_CONNECT },
      ],
    },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "arcane/content-set": [
        "error",
        { selector: "Literal[value=/content-status|input\\[name=content\\]/]", message: CONTENT_SET },
        { selector: "TemplateElement[value.raw=/content-status|input\\[name=content\\]/]", message: CONTENT_SET },
      ],
    },
  },
  {
    basePath: root,
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "arcane/poll-hook": [
        "error",
        // expect.poll(() => hook?.field).not.… and expect.poll(() => page.evaluate(() => hook?.field)).not.…
        { selector: "MemberExpression[property.name!='toBeUndefined'] > MemberExpression.object[property.name='not'] > CallExpression.object[callee.property.name='poll'] > ArrowFunctionExpression > ChainExpression.body", message: POLL_HOOK },
        {
          selector: "MemberExpression[property.name!='toBeUndefined'] > MemberExpression.object[property.name='not'] > CallExpression.object[callee.property.name='poll'] > ArrowFunctionExpression > CallExpression.body[callee.property.name='evaluate'] > ArrowFunctionExpression > ChainExpression.body",
          message: POLL_HOOK,
        },
      ],
    },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    ignores: ["src/screens/view-canvas.ts"],
    rules: { "arcane/underlay": ["error", { selector: "CallExpression[callee.property.name='prepend'][callee.object.property.name='el']", message: UNDERLAY }] },
  },
  {
    basePath: root,
    files: ["src/**/*.ts"],
    // the server clock itself (the device's time until the server has said its own)
    ignores: ["src/net/server-clock.ts"],
    rules: {
      "arcane/server-time": [
        "error",
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: SERVER_TIME },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: SERVER_TIME },
      ],
    },
  },
  {
    // a restriction's required filters are read in one place
    files: ["src/**/*.ts"],
    ignores: ["src/screens/required-filters.ts", "src/gen/**"],
    rules: { "arcane/required-filters": ["error", { selector: "MemberExpression[property.name=/^required(Unit|Spell)Filters?(Count)?$/]:not(AssignmentExpression > MemberExpression.left)", message: REQUIRED_FILTERS }] },
  },
);
