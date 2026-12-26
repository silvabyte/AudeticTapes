# Audetic Tapes

One fan app for every [Audetic Takes](https://github.com/silvabyte/AudeticTakes) site. Part of the Audetic suite. Live at **[tapes.audetic.link](https://tapes.audetic.link)**.

Every artist on Audetic Takes runs their own site, on their own Cloudflare account. Tapes is where a fan keeps all of them together: the artists they follow, the songs they love, the tapes they've collected and the mixes they've made. Audio always streams from the artist's own site. Tapes never hosts, copies or proxies music.

## Your Shelf

| On the shelf  | What it is                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Following** | Artists you follow. Paste a site's address, tap **+ Tapes** on an artist's page, or find them through other artists.                                                 |
| **Library**   | Songs you saved with ♥, from any artist.                                                                                                                             |
| **Tapes**     | Albums and singles you collected, each a cassette with its own J-card: artist, title, track list, and a shell colour of its own. It still shows when a site is down. |
| **Mixes**     | Mixtapes you made or were sent. They mix songs from any artists you like.                                                                                            |
| **Inbox**     | What's new from the artists you follow: new releases, and teasers that just went live. Worked out on your device from their catalogs.                                |
| **Explore**   | Artists list their neighbors (a webring). Explore walks two hops out from the artists you follow, on your device, with no central index.                             |

### Links

- **Collect links** come from artists' sites: `https://tapes.audetic.link/c?site=<artist site>` opens that artist, ready to follow, and `&song=<songId>` opens one song, ready to save.
- **Mix links** carry the whole mix: `https://tapes.audetic.link/m#<code>`. The mix lives in the part after `#`, which browsers never send to any server, so nobody stores it, Tapes included. Share it as a link or a QR code. Whoever opens it can play it, collect it, or make their own copy ("pass the aux"); the copy remembers who handed it on.

A mix names songs, not recordings, so it keeps playing the artist's current version of each song. Everything resolves when you press play: a song the artist takes down stops playing in every mix.

## The Locker: your shelf on all your devices

Your shelf lives on your device. To have it on your phone and your laptop too, open a **Locker**:

- **Unlock with Face ID, Touch ID or your phone's passkey.** Your passkey (synced by iCloud Keychain or Google Password Manager) unlocks the Locker on a new device.
- **Pair by QR.** A device that's already unlocked shows a code; scan it with the new one.
- **Print your Locker card.** A recovery code on a card styled like a J-card. Keep it somewhere safe.

The Locker is end-to-end encrypted. Your devices encrypt every change before it leaves them, with a key only they hold. The relay that passes changes between your devices (at `tapes.audetic.link/l/`) stores ciphertext it cannot read, under a random id it cannot link to you. There is no account, email or password, and the relay keeps no logs of who synced when.

That has an honest cost: **nobody can recover your shelf for you.** If you lose every device, every passkey and your Locker card, the shelf is gone. Tapes says so when you open a Locker.

What the relay stores, all of it:

| Stored                      | What it is                                                                       |
| --------------------------- | -------------------------------------------------------------------------------- |
| Locker id                   | Random-looking, derived from your secret. Not linked to any person or device.    |
| Write-token hash            | SHA-256 of a token derived from your secret, so only your devices can write.     |
| Encrypted batches, snapshot | Your shelf changes, AES-256-GCM encrypted on your device.                        |
| Passkey slots               | Your secret, encrypted by a passkey's PRF output, so that passkey can unlock it. |

Artists never see who follows them. An artist's own fan list (sign-ups on their site) stays on their site, untouched.

## How it fits together

```
  Artists' sites (one per artist)              Audetic Tapes (tapes.audetic.link)
  ┌─────────────────────────────┐              ┌──────────────────────────────────┐
  │ Audetic Takes Worker        │  Open Doors  │ Tapes app (Foldkit PWA, and the  │
  │  /.well-known/audetic.json  │◀─────────────│  Capacitor Android / iOS shells) │
  │  /api/catalog   (CORS)      │  public GETs │  Shelf = op log on the device    │
  │  /listen/:song/audio        │◀── audio ────│  player queue across sites       │
  │  /feed.xml                  │   direct     │                                  │
  │  neighbors (webring)        │              │ Locker relay  /l/*  (D1)         │
  └─────────────────────────────┘              │  ciphertext only, no accounts    │
                                               └──────────────────────────────────┘
                                                        ▲ encrypted op batches
                                                        │
                                             a fan's phone, laptop, tablet
```

- **The Shelf is an op log.** Each change sets or clears one key (`follow <site>`, `save <site> <song>`, `tape <ref>`, `mix <id>`). Merging keeps the newest change per key, stamped with a hybrid logical clock, so devices agree whatever order changes arrive in, and a phone with a wrong clock doesn't lose edits.
- **Keys come from one secret.** A Locker is a random 256-bit secret. The locker id, the write token and the encryption key are all derived from it with HKDF (WebCrypto). A passkey's WebAuthn PRF output wraps the secret for that passkey.
- **One domain.** The app, the relay (`/l/*`) and the native app link files (`/.well-known/apple-app-site-association`, `/.well-known/assetlinks.json`) are all served by one Cloudflare Worker on `tapes.audetic.link`. Passkeys are bound to that name, so the relay is never moved to another host.
- **Open Doors** is the public contract between Takes sites and Tapes (see [below](#the-open-doors-contract)).

## Repository layout

| Path                   | What                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `src/`                 | The Foldkit app: shelf, tapes, mixes, inbox, explore, Locker screens and the player.      |
| `src/shared/`          | Pure code shared by the app and the relay: op log, mix codec, Locker protocol and crypto. |
| `src/worker/`          | The Cloudflare Worker: static assets, the Locker relay and the app link files.            |
| `migrations/`          | D1 SQL for the relay. Append-only.                                                        |
| `packages/open-doors/` | `@audetic/open-doors`, vendored from Audetic Takes ([details](packages/README.md)).       |
| `android/`, `ios/`     | The Capacitor shells.                                                                     |
| `alchemy.run.ts`       | Infrastructure: the Worker, its custom domain and the D1 database.                        |
| `scripts/`             | Release, deploy preflight, migration and contract checks.                                 |

## Develop

You need [Bun](https://bun.sh) and Node 24.11+ (or 22.22+), which Alchemy needs.

```sh
bun install
bun run dev        # app + relay at http://localhost:1337, no Cloudflare account needed
```

`bun run dev` keeps its state on disk and serves everything from one local Worker, the same way production does. To try it with real music, run an Audetic Takes site locally too and paste its address (`http://localhost:…`) into **Follow**.

The checks CI runs:

```sh
bun run typecheck
bun run lint
bun run test
bun run build
bunx oxfmt --check
bun run check:migrations
bun run check:open-doors
```

## Deploy

Pushes to `main` deploy `tapes.audetic.link` automatically (the **Deploy** workflow), once these are set up:

1. **A Cloudflare API token** ([dashboard → API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Custom Token**) with:

   | Scope                                       | Permission                                                  |
   | ------------------------------------------- | ----------------------------------------------------------- |
   | Account                                     | Workers Scripts → Edit                                      |
   | Account                                     | D1 → Edit                                                   |
   | Account                                     | Secrets Store → Edit (Alchemy keeps its deploy state there) |
   | Account                                     | Account Settings → Read                                     |
   | Zone (`audetic.link`, under Zone Resources) | Zone → Read                                                 |
   | Zone (`audetic.link`)                       | DNS → Edit                                                  |
   | Zone (`audetic.link`)                       | Workers Routes → Edit                                       |

2. **Repository secrets** (_Settings → Secrets and variables → Actions → Secrets_):

   | Secret                  | Value                                                                                   |
   | ----------------------- | --------------------------------------------------------------------------------------- |
   | `CLOUDFLARE_API_TOKEN`  | the token from step 1                                                                   |
   | `CLOUDFLARE_ACCOUNT_ID` | the account that holds the `audetic.link` zone (dashboard: **⌘ K** → `copy account id`) |

3. **Repository variables** (all optional, on the **Variables** tab):

   | Variable                      | Value                                                                                         |
   | ----------------------------- | --------------------------------------------------------------------------------------------- |
   | `TAPES_DOMAIN`                | the hostname to serve on; default `tapes.audetic.link`                                        |
   | `APPLE_TEAM_ID`               | the Apple developer team ID, to list the iOS app in `apple-app-site-association`              |
   | `ANDROID_SHA256_FINGERPRINTS` | the Android signing certificate SHA-256 fingerprints (comma-separated), for `assetlinks.json` |

4. Run **Deploy** from the Actions tab (or push to `main`).

The first deploy creates the D1 database, the Worker, and the custom domain: Cloudflare adds the `tapes` DNS record and its certificate on its own, so there's nothing to set up in DNS by hand. If the token is missing a permission, the run stops at **Check Cloudflare** and says which one. When it's done, the run checks `https://tapes.audetic.link/l/v1/health` and the app link files, and its summary links them.

From a laptop, with the same two variables in the environment: `bun run deploy`. Errors land in Workers Logs (`bun run logs`); per-request logs are off, so the relay keeps no record of who synced when.

Every push to `main` that passes CI also cuts a release (`Release vX.Y.Z`, tag and GitHub Release) from the CHANGELOG's Unreleased notes.

## Native apps

`android/` and `ios/` are [Capacitor](https://capacitorjs.com) shells around the same app. Music plays through the WebView's `<audio>`, with Media Session for the lock screen: the Phase 0 spike found this keeps playing in the background and while locked (iOS Simulator), and Android plays WebM/Opus natively. There is no native audio code.

- **Android:** `bun run cap:sync`, then open `android/` in Android Studio, or `cd android && ./gradlew assembleDebug`. CI builds a debug APK on every push (the `audetic-tapes-debug-apk` artifact).
- **iOS:** needs a Mac with Xcode and a paid Apple developer team (associated domains can't be signed by a personal team). `bun run cap:sync`, open `ios/App/App.xcodeproj`, pick the team, run. The **iOS (manual)** workflow builds an unsigned Simulator build on demand.
- **Universal links and shared passkeys** (`/m`, `/c` and `/locker` open the app; passkeys work in both) need `APPLE_TEAM_ID` and `ANDROID_SHA256_FINGERPRINTS` set before the next deploy. Until then the files are served, listing no app.

## The Open Doors contract

Tapes reads each Takes site through **Open Doors**: `/.well-known/audetic.json`, `/api/catalog`, `/feed.xml` and public audio, all with `Access-Control-Allow-Origin: *`. The schemas and fixtures are the [`@audetic/open-doors`](packages/open-doors/README.md) package, owned by Audetic Takes. Tapes vendors it byte-for-byte so it builds on its own; `bun run check:open-doors` keeps the copy honest. Changes are additive only, and Tapes treats fields an older site doesn't send as absent, not as errors.

## Privacy

- No accounts, no emails, no passwords, no analytics.
- Your shelf lives on your devices. The Locker relay holds only ciphertext.
- Tapes never tells an artist, or anyone else, who follows whom. Artists see what the web already shows them: requests for their audio.
- Mix links keep the mix after the `#`, which never reaches a server.

## License

[MIT](LICENSE)
