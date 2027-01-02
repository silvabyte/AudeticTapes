# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: false

## Project Notes

Audetic Tapes is the fan app of the Audetic suite: one deployment (`tapes.audetic.link`) for every fan, reading every artist's Audetic Takes site through Open Doors. Audio always streams from the artist's site; Tapes never hosts, copies or proxies music.

### Vocabulary

- **Shelf**: everything a fan keeps: Following (artists, by site origin), Library (saved songs), Tapes (collected), Mixes (made or received). Stored as an op log on the device (`src/shared/shelf.ts`).
- **Op**: one change to one shelf key (`follow <origin>`, `save <origin> <songId>`, `tape <ref>`, `seen <ref>` (an Evolution tape's takes marked seen), `mix <id>`, `pref <name>`), stamped with a hybrid logical clock (`src/shared/hlc.ts`). Merging keeps the newest op per key; ties break by device id.
- **Tape**: a collected album, single, Evolution tape (TK 01 → TK n, Takes v0.5) or mix, named by a **tape ref** (`src/shared/tapeRef.ts`). Shown as a cassette with a **J-card** (artist, title, track list, shell colour).
- **Mix**: a fan's playlist across sites, encoded as an M1 **mix code** carried in the URL fragment (`/m#<code>`, `src/shared/mix.ts`). It names songs, never takes.
- **Locker**: E2E-encrypted sync. One random secret per Locker; lockerId, write token and encryption key derive from it (`src/shared/lockerCrypto.ts`).
- **Relay**: the Worker routes at `/l/*` that store a Locker's encrypted batches and snapshot (`src/worker/relay.ts`, protocol in `src/shared/locker.ts`).
- **Slot**: a passkey's copy of the Locker secret, wrapped with that passkey's WebAuthn PRF output, stored on the relay under the passkey's user handle.
- **Locker card**: the printable recovery code (Crockford base32 + check symbol).

### Layout

- `src/shared/` is pure code shared by the app and the Worker: op log, clock, mix codec, tape refs, origins, Locker protocol and crypto. Change the relay protocol here first.
- `src/worker/` is the Cloudflare Worker: static assets with the SPA fallback, the relay (`/l/*`, D1) and `/.well-known/apple-app-site-association` + `assetlinks.json`. It is not Foldkit code.
- `packages/open-doors/` is `@audetic/open-doors`, vendored byte-for-byte from Audetic Takes. Never edit it here (`bun run check:open-doors` fails); see `packages/README.md`.
- `android/` and `ios/` are the Capacitor shells. Android plays natively (Media3 `PlaybackService`, `TapesAudioPlugin`); iOS keeps the WebView's `<audio>` + Media Session, per the Phase 0 spike. Keep audio behind the `AudioOutput` ManagedResource so update logic never knows which one runs.
- `migrations/` holds the relay's D1 SQL.
- `src/audio/` is the player's audio seam: `AudioOutput` (`output.ts`) with a web implementation (`<audio>` + Media Session) and a native one that talks to the `TapesAudio` Capacitor plugin (Android, Media3). `player.ts` only sees `AudioEvent`s; lock-screen buttons arrive as `Remote*` events. A stream that runs dry sends `Waiting` (the player says buffering) until `Playing` comes again.
- `src/offline/store.ts` keeps saved tapes: track lists in IndexedDB, audio in IndexedDB (web/iOS) or app files via the plugin (Android). Downloads only start from a fan's tap, one tape at a time (`update.ts`, `continueSaving`). Removing a song stops its download if one is under way. When the app starts, `listTapes` clears out audio no saved tape lists (a save cut short, or a tape saved again after its songs changed), and only when every tape record could be read. It never takes a song a save has asked for since the app started, and a save waits for a sweep or a removal of its song that is under way.
- Names and titles come from artists and fans in any script. Where one sits on a line beside a number, a date or a `·`, draw it with `isolated`, or the whole line with `dotted` (`src/view/dotted.ts`), so right-to-left text doesn't reorder what's beside it.
- Foldkit's build stamps every view function's result with that function's identity, and never patches an element built by one function into one built by another. A control that must stay the same element across states (to keep focus) is built in one place from computed parts: see `offlineControl` in `src/view/tape.ts`.
- The page (`pageView` in `src/view/layout.ts`) is drawn through a lazy slot from `PageModel` (`src/view/context.ts`), which leaves out the player's position, so a playing song doesn't redraw it. A view that needs another part of the Model adds it to `PageModel` and the slot's arguments.
- `src/evolution.ts` and `readCard` in `src/site.ts` read Takes v0.5 fields leniently and outside the contract's strict decode (see `withoutLenientFields`): a malformed take or friend costs only itself.
- `bun run dev:takes` (`scripts/fake-takes.ts`) serves three fake Takes v0.5 sites on :8701–8703 for trying Evolution, friends and offline saves. Their friends (and so Explore) only show in a browser on localhost: the native shells skip friends on loopback and private hosts (`isPrivateTapes`). `bun run test:e2e` (Playwright, `e2e/`) runs the built app against them; build first. `scripts/ios-sim.sh` runs the iOS app in the Simulator.

### Running

- `bun run dev` runs `alchemy dev` with local state (no Cloudflare account) at http://localhost:1337, with `TAPES_DOMAIN` empty. Alchemy needs Node 24.11+ or 22.22+.
- `bun run deploy` deploys the `production` stage (state in Cloudflare), the same one the Deploy workflow updates.
- `bun run cap:sync` builds the web app and copies it into the native shells.

### Shipping rules

- **Keep `main` releasable.** Every push to `main` deploys tapes.audetic.link (it doesn't wait for CI), and every one that passes CI cuts a release (`scripts/release.ts`). Never bump the version or tag by hand.
- **Put fan-facing notes under `## [Unreleased]`** in `CHANGELOG.md` in the same change. `### Added`, `### Changed`, `### Deprecated` or `### Removed` make a minor release, anything else a patch.
- **Migrations are append-only.** `bun run check:migrations` enforces it against the last tag.
- **Relay protocol changes are additive.** Old app versions stay installed on phones for months. Add routes and fields; never change what an existing one means. Bump `PROTOCOL_VERSION` in `src/shared/locker.ts` when a client may need to detect a new capability.
- **Never store plaintext fan data on the relay.** Everything about a shelf is encrypted on the device before it is sent. The relay must not log locker ids, bodies or IPs (per-request invocation logs are off in `alchemy.run.ts`).
- **Mix codes and shelf values are forward-compatible.** Readers skip unknown mix record kinds, shelf keys and JSON fields instead of failing; keep it that way.
- **Open Doors is read leniently.** Treat fields an older Takes site doesn't send as absent, not as errors. Contract changes go to Audetic Takes first.

### One domain

Everything lives on **`tapes.audetic.link`**: the app, the relay at `/l/*` and the app link files. Never move the relay to another host (no `locker.` subdomain): passkeys are bound to their RP ID, and the RP ID is permanent once fans have created passkeys.

## Layout rules (Teenage Engineering-style device face)

Carried over from Audetic Takes. Every screen is laid out like a device: a **display** (dark `lcd` panel, here the tape deck) at the top holds identity and status and takes the spare height; the **content** scrolls in the middle (the shelf of spines, a tape's tracks); the **primary action** (▶ or **Collect**) stays docked at the bottom in thumb reach (sticky, and it steps aside when the player bar is showing). Secondary actions (Share, Mix +) go in the display's top corner. Keep type small and dense, labels in mono caps, no decorative space that pushes actions below the fold. Never use a native `<select>` for pickers: use `@foldkit/ui/listbox` styled as an `lcd` panel.
