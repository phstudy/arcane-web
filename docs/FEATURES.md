# Feature map

Each feature a player operates in the browser client, where it is from the player's point of view, and the one name
we use for it (in code, docs, tests, reports and when talking about it). The name is the game's own on-screen English
label where it has one; the client draws the game's own views, so a screen has the same name and place as in the game.

The tables are rendered from one list, [tools/web/features.ts](../tools/web/features.ts): edit the list, then
`npm run web -- doc --write`. `tests/unit/features.test.ts` fails when a screen of the client has no feature in the list
(the screens are read from the sources: [tools/web/registry.ts](../tools/web/registry.ts)), or when this file and the
list disagree.

- **Screen**: the screen's class on the page (`.screen.<class>`, `data-ready="true"` once drawn); empty when the feature
  is part of another feature's screen (a tab, a window drawn in it).
- **Drive it**: `goto "<name>"` of the verification CLI (below) taps there from the home screen, as a player does
  ("(link)": it opens the page with the feature's deep link instead); `--scenario <spec>`: the server's quick-entry
  scenario that puts the account right before it (the server keeps the list: `npm run web -- scenarios`); the
  end-to-end specs that test it.
- **(not yet)**: a feature of the game this client does not have yet.

## The verification CLI

`npm run web -- <command>` ([tools/web/cli.ts](../tools/web/cli.ts)) drives the client the way a player does; tests,
skills and agents use it instead of ad-hoc browser scripts.

```sh
ARCANE_DATA_DIR=<server data folder> npm run web -- start   # server (tools/e2e-server.sh, new database) + browser + new account, home
npm run web -- start --url http://127.0.0.1:18590/play/     # or a server already running
npm run web -- start --scenario raid-reward:raid=ursula     # a server quick-entry state for the new account (single-player)
npm run web -- scenario expedition-treasure-room            # the same for the session's account, then Connect again
npm run web -- goto "Store"                                 # a feature by its name (taps from home)
npm run web -- state                                        # screens shown, top screen's feature, its labels (JSON)
npm run web -- tap --label "GEMS"                           # a label shown; or tap "<node path>" [--tree N]; or tap X Y
npm run web -- shot out.png
npm run web -- stop                                         # browser, server and profile clone gone
```

The browser runs on a clone of the end-to-end profile (`ARCANE_E2E_PROFILE`, default
`test-results-persistent/e2e-chromium`), which keeps the content set per origin: the server takes port 18590 (the one
that profile has the set for) unless `--port` says otherwise, and `ARCANE_E2E_CONTENT_ZIP` is imported when the clone
has no set for the origin. Pages opened with `?e2e` expose what the CLI reads: `window.__arcaneShown` (the top screen's
views and labels) and `window.__arcaneLocate` (where a node is drawn).

<!-- features:begin (rendered from tools/web/features.ts: npm run web -- doc --write) -->

## Before the game (web only: page elements, not game views)

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Connect screen** | the page itself (`/play/`) in a new tab; it goes on into the game by itself when opened with `?connect` (the desktop program) and when a tab already playing is reloaded (a refresh, or the game's start over: a linked account, RETRY) | `connect` | [content.setup.ts](../tests/e2e/content.setup.ts), [home.spec.ts](../tests/e2e/home.spec.ts), [served-content.spec.ts](../tests/e2e/served-content.spec.ts), [link-device.spec.ts](../tests/e2e/link-device.spec.ts) |
| **Content set import** | Connect screen → Content set: **Import a content set (.zip)**, checked against the release of the server in the Server field when it answers (else on Connect); the status line says whether the browser has one for this server |  | [content.setup.ts](../tests/e2e/content.setup.ts), [content-update.spec.ts](../tests/e2e/content-update.spec.ts), [content-release.spec.ts](../tests/e2e/content-release.spec.ts) |
| **App package import** | Connect screen → Content set: **Import your app package (.apk)**, after the content set (the global backdrop, the title) |  |  |
| **Account id** | Connect screen → Account: the id this browser keeps per server, **Copy**; another account's id entered here plays that account |  | [link-device.spec.ts](../tests/e2e/link-device.spec.ts) |
| **Connect** | Connect screen, the **Connect** button: checks the content set against the server's release (another release's set is refused; a language not as the server pins it shows in English), logs in, then the Title screen over the first screen |  | [home.spec.ts](../tests/e2e/home.spec.ts), [content-release.spec.ts](../tests/e2e/content-release.spec.ts) |
| **Entry deep link** | the page opened with `?link=app://deeplink/<location>[?param]`: home follows it once entered |  | [home-entry.spec.ts](../tests/e2e/home-entry.spec.ts) |

## Starting the game

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Title screen** | over the first screen after Connect (TAP TO UNLOCK THE MAGIC); Settings → INTRO plays it again | `title` | [title.spec.ts](../tests/e2e/title.spec.ts) |
| **Tutorial battle** | a new account's first screen after Connect | `tutorial` | [tutorial.spec.ts](../tests/e2e/tutorial.spec.ts) |
| **Name prompt** | the next change of screen once the server asks for the player's name (during the tutorial) | `name-prompt` | [tutorial.spec.ts](../tests/e2e/tutorial.spec.ts) |
| **Home screen** | after the Title screen; the home icon (top right) of every screen | `home` | `goto "Home screen"`, [home.spec.ts](../tests/e2e/home.spec.ts), [home-sync.spec.ts](../tests/e2e/home-sync.spec.ts), [home-entry.spec.ts](../tests/e2e/home-entry.spec.ts) |
| **Daily Login** | over the home screen after login while today's reward is unclaimed; home → Inbox → DAILY LOGIN tab | `daily-login` | `goto "Daily Login"`, [daily-login.spec.ts](../tests/e2e/daily-login.spec.ts) |
| **Streak reward** | Daily Login → a streak calendar → CLAIM | `streak-reward` | [daily-login.spec.ts](../tests/e2e/daily-login.spec.ts) |
| **Card unlock tracker** | over the home screen on entry when a card became unlockable | `card-unlock-tracker` | [home-entry.spec.ts](../tests/e2e/home-entry.spec.ts) |
| **Special offer** | over the home screen on entry (a placement's offer) | `special-offer` | [special-offers.spec.ts](../tests/e2e/special-offers.spec.ts) |
| **Passholder upsell** | over the home screen near a season's end (a placement) | `passport-upsell` | [passport-upsell.spec.ts](../tests/e2e/passport-upsell.spec.ts) |

## Home screen

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Player profile** | home, top left (PLAYER LEVEL) | `profile` | `goto "Player profile"`, [social-settings.spec.ts](../tests/e2e/social-settings.spec.ts) |
| **VIP** | home, top (JOIN NOW, or the VIP's time left; from level 12): the store on its VIP tab (on its first tab while the server's store has no VIP tab) |  | `goto "VIP"`, [vip.spec.ts](../tests/e2e/vip.spec.ts) |
| **Inbox** | home, top (envelope) | `inbox` | `goto "Inbox"`, [inbox-quests.spec.ts](../tests/e2e/inbox-quests.spec.ts) |
| **News page** | home → Inbox → NEWS | `news` | `goto "News page"`, [news.spec.ts](../tests/e2e/news.spec.ts) |
| **Settings** | home, top right (gear) | `settings` | `goto "Settings"`, [settings-privacy.spec.ts](../tests/e2e/settings-privacy.spec.ts), [social-settings.spec.ts](../tests/e2e/social-settings.spec.ts), [sound.spec.ts](../tests/e2e/sound.spec.ts) |
| **Collection** | home, left column | `roster` | `goto "Collection"`, [collection.spec.ts](../tests/e2e/collection.spec.ts), [collection-tabs.spec.ts](../tests/e2e/collection-tabs.spec.ts) |
| **Store** | home, left column | `store` | `goto "Store"`, [store.spec.ts](../tests/e2e/store.spec.ts), [store-groups.spec.ts](../tests/e2e/store-groups.spec.ts) |
| **Exchange** | home, left column (the store's exchange tab; locked until its feature opens); a purchase whose items were converted (tokens past a unit's last star) opens what they became | `item-conversion` | `goto "Exchange"`, [exchange.spec.ts](../tests/e2e/exchange.spec.ts) |
| **Passholder** | home, left column (also the big card on the right) | `passport` | `goto "Passholder"`, [passport.spec.ts](../tests/e2e/passport.spec.ts) |
| **Sorcerer's Tournament** | home, island tile | `koth` | `goto "Sorcerer's Tournament"`, [koth-challenge.spec.ts](../tests/e2e/koth-challenge.spec.ts), [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Towers of Endurance** | home, island tile | `towers` | `goto "Towers of Endurance"`, [towers.spec.ts](../tests/e2e/towers.spec.ts), [tower-event-instant.spec.ts](../tests/e2e/tower-event-instant.spec.ts) |
| **Club adventures** | home, island tile (the running raid's name); INFO: the raid rules; a raid's REWARDS tab, a tier's chest: its contents | `raids` `raid-info` `loot-info` | `goto "Club adventures"`, [raids.spec.ts](../tests/e2e/raids.spec.ts) |
| **Event** | home, island tile (the running event, with its ENDS countdown) | `events` | `goto "Event"`, [events.spec.ts](../tests/e2e/events.spec.ts), [events-auto-win-all.spec.ts](../tests/e2e/events-auto-win-all.spec.ts) |
| **Summoner Challenges** | home, island tile (the daily events) |  | `goto "Summoner Challenges"`, [events.spec.ts](../tests/e2e/events.spec.ts), [instant-battles.spec.ts](../tests/e2e/instant-battles.spec.ts) |
| **Social** | home, island tile: the club lobby in a club, else the club list |  | `goto "Social"`, [clubs.spec.ts](../tests/e2e/clubs.spec.ts), [social-settings.spec.ts](../tests/e2e/social-settings.spec.ts) |
| **Club Conquest** | home, island tile (locked outside a club) | `club-war` | `goto "Club Conquest"`, [club-war.spec.ts](../tests/e2e/club-war.spec.ts), [club-war-chests.spec.ts](../tests/e2e/club-war-chests.spec.ts), [club-war-defenses.spec.ts](../tests/e2e/club-war-defenses.spec.ts), [club-war-defense-prefill.spec.ts](../tests/e2e/club-war-defense-prefill.spec.ts) |
| **Chat** | home, the chat preview bottom left; Social → CHAT tab | `club-chat` | [chat-misc.spec.ts](../tests/e2e/chat-misc.spec.ts), [clubs.spec.ts](../tests/e2e/clubs.spec.ts) |
| **Daily Quests** | home, right (DAILY QUESTS) | `quests` | `goto "Daily Quests"`, [inbox-quests.spec.ts](../tests/e2e/inbox-quests.spec.ts) |
| **BATTLE** | home, bottom right: the BATTLE menu over home | `battle-select` | `goto "BATTLE"`, [battle.spec.ts](../tests/e2e/battle.spec.ts) |

## Settings (home → Settings gear)

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Time settings** | Settings → TIME SETTINGS (shown once its feature unlocks) | `time-settings` | `goto "Time settings"`, [social-settings.spec.ts](../tests/e2e/social-settings.spec.ts) |
| **Link Accounts** | Settings → LINK ACCOUNTS (GENERATE CODE / ENTER CODE): links another browser to this account |  | `goto "Link Accounts"`, [link-device.spec.ts](../tests/e2e/link-device.spec.ts) |
| **Privacy settings** | Settings → PRIVACY SETTINGS | `privacy-settings` | `goto "Privacy settings"`, [settings-privacy.spec.ts](../tests/e2e/settings-privacy.spec.ts) |
| **Privacy / Terms** | Settings → PRIVACY / TERMS | `privacy-links` | `goto "Privacy / Terms"`, [settings-privacy.spec.ts](../tests/e2e/settings-privacy.spec.ts) |
| **Language** | Settings → LANGUAGE (a list in the settings popup) |  |  |
| **About** | Settings → ABOUT (credits, in the settings popup) |  |  |
| **Email** | Settings → EMAIL (UPDATE EMAIL once an address is verified; shown once its feature unlocks): an address and the opt-in → SUBMIT, the PIN sent to it → ENTER PIN; the first time the sign-up gift goes to the inbox | `email-connect` | `goto "Email"`, [email.spec.ts](../tests/e2e/email.spec.ts) |
| **Redeem code** | Settings → REDEEM CODE (the field and SUBMIT under the buttons): what the code grants opens as a pack |  | [redeem-code.spec.ts](../tests/e2e/redeem-code.spec.ts) |

## Collection (home → Collection)

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Unit details** | Collection → a character card | `unit-details` | `goto "Unit details"` (link), `--scenario unit-star-up`, [collection.spec.ts](../tests/e2e/collection.spec.ts), [enemy-details.spec.ts](../tests/e2e/enemy-details.spec.ts) |
| **Gear** | Collection → a character → GEAR | `unit-gear` | [collection.spec.ts](../tests/e2e/collection.spec.ts) |
| **Ability upgrade** | Collection → a character → an ability; Collection → SPELLS → a spell (spell upgrade) | `ability-upgrade` | `goto "Ability upgrade"` (link), [collection-tabs.spec.ts](../tests/e2e/collection-tabs.spec.ts) |
| **Sorcerer stones** | Collection → a character → SORCERER STONES | `sorcerer-stone` | `goto "Sorcerer stones"` (link), [sorcerer-stones.spec.ts](../tests/e2e/sorcerer-stones.spec.ts) |
| **Where to find** | FIND on an item (a character's tokens, a skin, an ability's ingredient) | `item-find` | [collection.spec.ts](../tests/e2e/collection.spec.ts), [sorcerer-stones.spec.ts](../tests/e2e/sorcerer-stones.spec.ts) |

## Store and Exchange

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Pack opening** | after a pack is bought or granted (store, chests, rewards, a claimed raid / expedition chest) | `pack-opening` | `--scenario expedition-floor-chest`, `--scenario raid-reward:raid=ursula`, [store.spec.ts](../tests/e2e/store.spec.ts), [special-offers.spec.ts](../tests/e2e/special-offers.spec.ts) |
| **Friend gift** | Store → a gift pack: who gets it | `friend-gift` | [store.spec.ts](../tests/e2e/store.spec.ts) |
| **Friend gift pack for a friend** | Friends → a friend's gift pack button: the pack's details with the friend's card | `friend-gift-details` | [store.spec.ts](../tests/e2e/store.spec.ts) |
| **Stamps info** | Store → the stamp card's (i) | `stamps-info` | [stamps.spec.ts](../tests/e2e/stamps.spec.ts) |
| **Passholder season preview** | Passholder → the season's preview | `passport-preview` |  |
| **Passholder tier reached** | after Passholder points reach a tier (over home, a pack opening or the Passholder) | `passport-level-up` | [passport.spec.ts](../tests/e2e/passport.spec.ts) |

## BATTLE menu (home → BATTLE)

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Adventures** | home → BATTLE → Adventures: the Campaigns list (Main / Side tabs) | `campaigns` | `goto "Adventures"`, [campaign-more.spec.ts](../tests/e2e/campaign-more.spec.ts), [campaign-elite.spec.ts](../tests/e2e/campaign-elite.spec.ts) |
| **Campaign map** | Adventures → a campaign card | `campaign` | [campaign-more.spec.ts](../tests/e2e/campaign-more.spec.ts), [battle.spec.ts](../tests/e2e/battle.spec.ts) |
| **Bonus loot details** | Campaign map → the bonus loot info button (shown while a bonus loot runs there; tiles that drop the boosted item wear BONUS); also the club expedition's | `bonus-loot` |  |
| **Campaign entry requirements** | Adventures → a locked campaign (LOCKED: TAP FOR INFO) | `campaign-requirements` | [home-entry.spec.ts](../tests/e2e/home-entry.spec.ts) |
| **Node details** | Campaign map → a battle node (1-A, 2-B…); also a tower floor | `node-details` | [battle.spec.ts](../tests/e2e/battle.spec.ts), [enemy-details.spec.ts](../tests/e2e/enemy-details.spec.ts) |
| **PvP Modes** | home → BATTLE → PvP Modes | `pvp-modes` | `goto "PvP Modes"`, [pvp.spec.ts](../tests/e2e/pvp.spec.ts) |
| **Arena rank rewards** | PvP Modes → the arena's battle result (a rank payout) | `pvp-rank-rewards` | [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Summoner Showdown celebration** | PvP Modes → a Summoner Showdown tile → its rank reward | `lta-celebrate` | [lta.spec.ts](../tests/e2e/lta.spec.ts) |
| **Friendly Brawls** | home → BATTLE → Friendly Brawls | `brawl-mode` | `goto "Friendly Brawls"`, [brawls.spec.ts](../tests/e2e/brawls.spec.ts) |
| **Squad select** | before every battle (a node's BATTLE, an event tier, the arena, a tower floor…) | `squad` | [battle.spec.ts](../tests/e2e/battle.spec.ts), [battle-defaults.spec.ts](../tests/e2e/battle-defaults.spec.ts) |
| **Battle screen** | Squad select → BATTLE; its victory / defeat views over it | `battle` | [battle.spec.ts](../tests/e2e/battle.spec.ts), [battle-ui.spec.ts](../tests/e2e/battle-ui.spec.ts), [battle-world.spec.ts](../tests/e2e/battle-world.spec.ts) |

## Events, towers and the tournament

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Tower** | Towers of Endurance → a tower: its floors | `tower` | [towers.spec.ts](../tests/e2e/towers.spec.ts) |
| **Milestone rewards** | a tower's, a contest's, a raid's or an expedition's milestone rewards | `milestones` | [towers.spec.ts](../tests/e2e/towers.spec.ts), [contest-contributions.spec.ts](../tests/e2e/contest-contributions.spec.ts) |
| **Leaderboard contest** | Event → its contest (also on login while one runs) | `contest` | [contest-contributions.spec.ts](../tests/e2e/contest-contributions.spec.ts), [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Club contributions** | Leaderboard contest → a club's row | `contributions` | [contest-contributions.spec.ts](../tests/e2e/contest-contributions.spec.ts) |
| **Tournament defense log** | Sorcerer's Tournament → DEFENSE LOG | `koth-defense-log` | [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Tournament leaderboard** | Sorcerer's Tournament → LEADERBOARD | `koth-leaderboard` | [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Tournament rank rewards** | Sorcerer's Tournament → its rank rewards | `koth-rank-rewards` | [rank-boards.spec.ts](../tests/e2e/rank-boards.spec.ts) |
| **Raid details** | Club adventures → a raid (SUMMARY / DETAILS / REWARDS / UNITS tabs) | `raid-summary` `raid-details` `raid-rewards` `raid-units` | `--scenario raid-in-progress:raid=titans,tier=2,health=40,defeated=1`, [raids.spec.ts](../tests/e2e/raids.spec.ts) |
| **Raid aura** | Club adventures → a raid with bosses to choose (Titans) → SUMMARY → a boss card's aura icon (top right); a recommended unit opens its details | `raid-aura` | `--scenario raid-in-progress:raid=titans` |
| **Raid tier select** | Club adventures → a raid → SUMMARY → START: its tiers | `raid-tiers` | [raids.spec.ts](../tests/e2e/raids.spec.ts) |
| **Raid rewards** | Club adventures → a raid → a pending reward: its chest (after the Raid cinematic); CLAIM opens its items as a Pack opening | `raid-chest` | `--scenario raid-reward:raid=ursula` |
| **Raid cinematic** | Club adventures → a raid → a pending reward: its cinematic, before the Raid rewards | `raid-cinematic` | `--scenario raid-reward:raid=ursula` |
| **Raid leaderboards** | Club adventures → a raid → LEADERBOARDS | `raid-leaderboard` | [raids.spec.ts](../tests/e2e/raids.spec.ts), [club-dungeon.spec.ts](../tests/e2e/club-dungeon.spec.ts) |
| **Club dungeon** | Club adventures / the club lobby → the dungeon: its nodes, players and doors | `club-dungeon` `club-dungeon-node` `club-dungeon-players` `club-dungeon-doors` | `goto "Club dungeon"` (link), [club-dungeon.spec.ts](../tests/e2e/club-dungeon.spec.ts) |
| **Club expedition** | Club adventures → an expedition: floor select, difficulty, board, rewards, INFO, room INFO; a boss room's mutator: the active mutators (also the Summoner Showdown lobby's mutator icon) | `expedition-floors` `expedition-difficulty` `expedition-board` `expedition-chest` `expedition-info` `expedition-room-info` `active-mutators` | `goto "Club expedition"` (link), `--scenario expedition-floor-chest`, `--scenario expedition-treasure-room`, [expeditions.spec.ts](../tests/e2e/expeditions.spec.ts) |
| **Beacon chamber** | Club expedition → the board → a beacon chamber | `deploy-room` | [expeditions.spec.ts](../tests/e2e/expeditions.spec.ts) |

## Social and clubs

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Clubs** | Social without a club; the club lobby's FIND CLUB | `clubs` | `goto "Clubs"` (link), [clubs.spec.ts](../tests/e2e/clubs.spec.ts) |
| **Club lobby** | Social in a club (CLUB tab) | `club-hub` | [clubs.spec.ts](../tests/e2e/clubs.spec.ts), [koth-challenge.spec.ts](../tests/e2e/koth-challenge.spec.ts) |
| **Club requests** | Social → REQUESTS tab; home's club requests gift box (in a club, while a clubmate's request waits) | `club-requests` | `goto "Club requests"` (link), [clubs.spec.ts](../tests/e2e/clubs.spec.ts), [club-support-box.spec.ts](../tests/e2e/club-support-box.spec.ts) |
| **Club invites** | Social → INVITES tab | `club-invites` | [clubs.spec.ts](../tests/e2e/clubs.spec.ts) |
| **Friends** | Social → FRIENDS tab (also its brawls tab) | `friends` | `goto "Friends"` (link), [clubs.spec.ts](../tests/e2e/clubs.spec.ts), [brawls.spec.ts](../tests/e2e/brawls.spec.ts) |
| **Club quests** | Daily Quests → CLUB tab | `club-quests` | [clubs.spec.ts](../tests/e2e/clubs.spec.ts) |
| **Achievements** | Daily Quests → ACHIEVEMENTS tab | `achievements` | `goto "Achievements"` (link), [inbox-quests.spec.ts](../tests/e2e/inbox-quests.spec.ts) |

## Over any screen

| Name | Where | Screen | Drive it |
|---|---|---|---|
| **Level up** | after a reward levels the player up | `level-up` | [passport.spec.ts](../tests/e2e/passport.spec.ts) |
| **Trophy celebration** | a trophy just earned, over the screen that earned it | `trophy-celebration` |  |
| **Message bubble** | the game's message bubble with its text and OK over a screen (a locked store item says what unlocks it) | `message-bubble` |  |
| **Alert** | an OK alert over any screen (a locked feature a link leads to, a refusal) | `alert` | [link-device.spec.ts](../tests/e2e/link-device.spec.ts), [exchange.spec.ts](../tests/e2e/exchange.spec.ts) |
| **Maintenance** | the server's maintenance or a failed content update: the dialog over everything, RETRY | `maintenance` |  |

<!-- features:end -->
