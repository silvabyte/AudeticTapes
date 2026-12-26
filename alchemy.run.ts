import * as Alchemy from 'alchemy'
import { Config } from 'effect'
import * as Effect from 'effect/Effect'

import * as Cloudflare from '@alchemy.run/cloudflare'

// Audetic Tapes is one deployment for every fan: one Worker on
// tapes.audetic.link serves the PWA, the Locker relay at /l/* (ciphertext
// only, in D1) and the native app link files. Audio never passes through it:
// fans stream straight from each artist's own Takes site.

export const Database = Cloudflare.D1.Database('Locker', {
  migrations: './migrations',
})

// The hostname to serve on. Empty deploys to workers.dev only, which is what
// `bun run dev` and a fork without the audetic.link zone want.
const domain = process.env.TAPES_DOMAIN ?? 'tapes.audetic.link'

export default Alchemy.Stack(
  'AudeticTapes',
  {
    providers: Cloudflare.providers(),
    // NOTE: `bun run dev` keeps state on disk so local development needs no
    // Cloudflare account; deploys keep state in Cloudflare so any machine
    // (and the Deploy workflow) updates the same stack.
    state:
      process.env.AUDETIC_LOCAL_STATE === '1'
        ? Alchemy.localState()
        : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const database = yield* Database

    const site = yield* Cloudflare.Website.Foldkit('Tapes', {
      main: 'src/worker/index.ts',
      ...(domain === '' ? {} : { domain }),
      env: {
        DB: database,
        // Native app links. Empty until the Apple team and the Android
        // signing key exist; the files are still served, listing no app.
        APPLE_TEAM_ID: Config.String('APPLE_TEAM_ID').pipe(
          Config.withDefault(''),
        ),
        ANDROID_SHA256_FINGERPRINTS: Config.String(
          'ANDROID_SHA256_FINGERPRINTS',
        ).pipe(Config.withDefault('')),
      },
      // Errors go to Workers Logs (`bun run logs`). Per-request invocation
      // logs stay off: relay URLs carry locker ids, and the relay keeps no
      // record of who synced when.
      observability: {
        enabled: true,
        headSamplingRate: 1,
        logs: { enabled: true, invocationLogs: false, headSamplingRate: 1 },
        issues: { enabled: true },
      },
      assets: {
        runWorkerFirst: ['/l/*', '/.well-known/*'],
      },
    })

    return { url: site.url.as<string>() }
  }),
)
