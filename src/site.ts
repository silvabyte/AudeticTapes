// An artist's Takes site, as Tapes reads it through Open Doors: the manifest
// (name, neighbors) and the public catalog. Older sites without a manifest
// still work from their catalog alone. Everything here is public data the
// artist's own page already shows.

import { Array, Duration, Effect, Option, Schema } from 'effect'

import {
  type Catalog,
  type Manifest,
  type Track as WireTrack,
  catalogPath,
  decodeCatalog,
  decodeManifest,
  isAudeticTakes,
  manifestPath,
  songAudioPath,
  songPagePath,
  takeAudioPath,
} from '@audetic/open-doors'

import { isBlocked } from './blocklist'
import { normalizeOrigin } from './shared/origin'

// MODEL

export const SiteTrack = Schema.Struct({
  songId: Schema.String,
  title: Schema.String,
  // None for a teaser (listed, not playable yet).
  maybeTakeId: Schema.Option(Schema.String),
  maybeDurationMs: Schema.Option(Schema.Number),
  maybeReleasedAt: Schema.Option(Schema.Number),
})
export type SiteTrack = typeof SiteTrack.Type

export const SiteAlbum = Schema.Struct({
  albumId: Schema.String,
  title: Schema.String,
  tracks: Schema.Array(SiteTrack),
})
export type SiteAlbum = typeof SiteAlbum.Type

export const Neighbor = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
})
export type Neighbor = typeof Neighbor.Type

export const Site = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  tagline: Schema.String,
  neighbors: Schema.Array(Neighbor),
  evolution: Schema.Boolean,
  maybeSoftwareVersion: Schema.Option(Schema.String),
  albums: Schema.Array(SiteAlbum),
  singles: Schema.Array(SiteTrack),
})
export type Site = typeof Site.Type

// READING

const toTrack = (track: WireTrack): SiteTrack =>
  track._tag === 'Playable'
    ? {
        songId: track.songId,
        title: track.title,
        maybeTakeId: Option.some(track.takeId),
        maybeDurationMs: Option.fromNullishOr(track.maybeDurationMs),
        maybeReleasedAt: Option.fromNullishOr(track.maybeReleasedAt),
      }
    : {
        songId: track.songId,
        title: track.title,
        maybeTakeId: Option.none(),
        maybeDurationMs: Option.none(),
        maybeReleasedAt: Option.none(),
      }

const sameOriginNeighbors = (manifest: Manifest): ReadonlyArray<Neighbor> =>
  Array.getSomes(
    Array.map(manifest.neighbors, neighbor =>
      Option.map(normalizeOrigin(neighbor.origin), origin => ({
        origin,
        name: neighbor.name,
      })),
    ),
  )

export const toSite = (
  origin: string,
  maybeManifest: Option.Option<Manifest>,
  catalog: Catalog,
): Site => ({
  origin,
  name: Option.match(maybeManifest, {
    onNone: () => catalog.profile.name,
    onSome: manifest => manifest.name,
  }),
  tagline: catalog.profile.tagline,
  neighbors: Option.match(maybeManifest, {
    onNone: () => [],
    onSome: sameOriginNeighbors,
  }),
  evolution: Option.exists(maybeManifest, manifest => manifest.evolution),
  maybeSoftwareVersion: Option.map(
    maybeManifest,
    manifest => manifest.software.version,
  ),
  albums: Array.map(catalog.albums, ({ album, tracks }) => ({
    albumId: album.id,
    title: album.title,
    tracks: Array.map(tracks, toTrack),
  })),
  singles: Array.map(catalog.singles, toTrack),
})

const FETCH_TIMEOUT = Duration.seconds(12)

const getJson = (url: string) =>
  Effect.tryPromise({
    try: signal =>
      fetch(url, {
        signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: { accept: 'application/json' },
      }).then(response =>
        response.ok
          ? response.json()
          : Promise.reject(new Error(`HTTP ${response.status}`)),
      ),
    catch: error => (error instanceof Error ? error.message : String(error)),
  }).pipe(
    Effect.timeoutOrElse({
      duration: FETCH_TIMEOUT,
      orElse: () => Effect.fail('timed out'),
    }),
  )

const readManifest = (origin: string) =>
  getJson(`${origin}${manifestPath}`).pipe(
    Effect.flatMap(json =>
      Effect.try({
        try: () => decodeManifest(json),
        catch: () => 'bad manifest',
      }),
    ),
    Effect.map(manifest =>
      isAudeticTakes(manifest) ? Option.some(manifest) : Option.none(),
    ),
    Effect.orElseSucceed(() => Option.none<Manifest>()),
  )

// NOTE: The catalog URL a manifest names must be on the site's own origin, so
// one site can't make Tapes read (and attribute to it) another's catalog.
const catalogUrl = (origin: string, maybeManifest: Option.Option<Manifest>) =>
  Option.getOrElse(
    Option.filter(
      Option.map(maybeManifest, manifest => manifest.catalog),
      url => url.startsWith(`${origin}/`),
    ),
    () => `${origin}${catalogPath}`,
  )

export const loadSite = (origin: string): Effect.Effect<Site, string> =>
  isBlocked(origin)
    ? Effect.fail('Tapes doesn’t open this site.')
    : Effect.gen(function* () {
        const maybeManifest = yield* readManifest(origin)
        const json = yield* getJson(catalogUrl(origin, maybeManifest)).pipe(
          Effect.mapError(
            () =>
              'This doesn’t look like an Audetic Takes site, or it is offline.',
          ),
        )
        const catalog = yield* Effect.try({
          try: () => decodeCatalog(json),
          catch: () => 'This site’s catalog couldn’t be read.',
        })
        return toSite(origin, maybeManifest, catalog)
      })

// QUERIES

export const siteTracks = (site: Site): ReadonlyArray<SiteTrack> => [
  ...Array.flatMap(site.albums, album => album.tracks),
  ...site.singles,
]

export const findTrack = (
  site: Site,
  songId: string,
): Option.Option<SiteTrack> =>
  Array.findFirst(siteTracks(site), track => track.songId === songId)

export const findAlbum = (
  site: Site,
  albumId: string,
): Option.Option<SiteAlbum> =>
  Array.findFirst(site.albums, album => album.albumId === albumId)

export const isPlayable = (track: SiteTrack): boolean =>
  Option.isSome(track.maybeTakeId)

// The audio URL a fan's player streams, always from the artist's own site:
// the take when the catalog named it (long-cached), else the song's stable
// URL, which redirects to whatever its primary take is now.
export const audioUrl = (origin: string, track: SiteTrack): string =>
  Option.match(track.maybeTakeId, {
    onNone: () => `${origin}${songAudioPath(track.songId)}`,
    onSome: takeId => `${origin}${takeAudioPath(takeId)}`,
  })

export const songAudioUrl = (origin: string, songId: string): string =>
  `${origin}${songAudioPath(songId)}`

export const joinUrl = (origin: string): string => `${origin}/join`
export const songPageUrl = (origin: string, songId: string): string =>
  `${origin}${songPagePath(songId)}`
