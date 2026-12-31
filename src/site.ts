// An artist's Takes site, as Tapes reads it through Open Doors: the manifest
// (name, friends) and the public catalog. Older sites without a manifest
// still work from their catalog alone. Everything here is public data the
// artist's own page already shows.

import { Array, Duration, Effect, Option, Schema } from 'effect'

import {
  type Catalog,
  SOFTWARE_NAME,
  type Track as WireTrack,
  catalogPath,
  decodeCatalog,
  isPrivateNetworkUrl,
  manifestPath,
  siteName,
  songAudioPath,
  songPagePath,
  takeAudioPath,
} from '@audetic/open-doors'

import { isPrivateTapes } from './appOrigin'
import { isBlocked } from './blocklist'
import { EvolutionTake, readCatalogEvolution } from './evolution'
import { normalizeOrigin } from './shared/origin'

// MODEL

export const SiteTrack = Schema.Struct({
  songId: Schema.String,
  title: Schema.String,
  // None for a teaser (listed, not playable yet).
  maybeTakeId: Schema.Option(Schema.String),
  maybeDurationMs: Schema.Option(Schema.Number),
  maybeReleasedAt: Schema.Option(Schema.Number),
  // The takes the artist shared in this song's Evolution (Takes v0.5), TK 01
  // first. Empty for most songs, and for every song on older sites.
  evolution: Schema.Array(EvolutionTake),
})
export type SiteTrack = typeof SiteTrack.Type

export const SiteAlbum = Schema.Struct({
  albumId: Schema.String,
  title: Schema.String,
  tracks: Schema.Array(SiteTrack),
})
export type SiteAlbum = typeof SiteAlbum.Type

export const Friend = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
})
export type Friend = typeof Friend.Type

export const Site = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  tagline: Schema.String,
  friends: Schema.Array(Friend),
  evolution: Schema.Boolean,
  maybeSoftwareVersion: Schema.Option(Schema.String),
  albums: Schema.Array(SiteAlbum),
  singles: Schema.Array(SiteTrack),
})
export type Site = typeof Site.Type

// READING

type Evolutions = ReadonlyMap<string, ReadonlyArray<EvolutionTake>>

const toTrack = (track: WireTrack, evolutions: Evolutions): SiteTrack =>
  track._tag === 'Playable'
    ? {
        songId: track.songId,
        title: track.title,
        maybeTakeId: Option.some(track.takeId),
        maybeDurationMs: Option.fromNullishOr(track.maybeDurationMs),
        maybeReleasedAt: Option.fromNullishOr(track.maybeReleasedAt),
        evolution: evolutions.get(track.songId) ?? [],
      }
    : {
        songId: track.songId,
        title: track.title,
        maybeTakeId: Option.none(),
        maybeDurationMs: Option.none(),
        maybeReleasedAt: Option.none(),
        evolution: [],
      }

// What a site's manifest (/.well-known/audetic.json) says about it, read
// leniently: only the software name and the site's name are required, so a
// site that predates a field, or sends one Tapes can't read, still counts.
// A site with no manifest at all (older than Takes v0.4) has no card.
export const SiteCard = Schema.Struct({
  origin: Schema.String,
  name: Schema.String,
  tagline: Schema.String,
  maybeCatalogUrl: Schema.Option(Schema.String),
  friends: Schema.Array(Friend),
  evolution: Schema.Boolean,
  maybeSoftwareVersion: Schema.Option(Schema.String),
})
export type SiteCard = typeof SiteCard.Type

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  !globalThis.Array.isArray(value)

const text = (value: unknown): Option.Option<string> =>
  typeof value === 'string' ? Option.some(value) : Option.none()

const hostOf = (origin: string): string => origin.replace(/^https?:\/\//, '')

// NOTE: A site's friends are other sites, named by origin. Entries Tapes
// can't read, and the site listing itself, are skipped; duplicates count once.
// Friends on loopback or a private network are skipped too, so a hostile
// list can't make the fan's device fetch addresses on their own network.
// Only a Tapes that runs on such a host itself (local dev) keeps them.
const readFriends = (
  origin: string,
  value: unknown,
  privateHostsAllowed: boolean,
): ReadonlyArray<Friend> => {
  const entries: ReadonlyArray<unknown> = globalThis.Array.isArray(value)
    ? value
    : []
  return Array.dedupeWith(
    Array.getSomes(
      Array.map(entries, entry =>
        isRecord(entry)
          ? Option.map(
              Option.filter(
                Option.flatMap(text(entry['origin']), normalizeOrigin),
                friendOrigin =>
                  friendOrigin !== origin &&
                  (privateHostsAllowed || !isPrivateNetworkUrl(friendOrigin)),
              ),
              friendOrigin => ({
                origin: friendOrigin,
                name: siteName(
                  Option.getOrElse(text(entry['name']), () => ''),
                  hostOf(friendOrigin),
                ),
              }),
            )
          : Option.none(),
      ),
    ),
    (a, b) => a.origin === b.origin,
  )
}

// NOTE: The contract's schemas check Takes v0.5's `evolution` (per track) and
// `friends` strictly. Tapes reads those leniently itself (readCatalogEvolution,
// the manifest's friends), so they're dropped before the strict decode: one
// malformed take must cost that take, not the whole site. The band page's
// profile fields (bio, links, photo) go too: Tapes shows none of them, so a
// bad one mustn't cost the site either.
const omit = (
  record: Readonly<Record<string, unknown>>,
  keys: ReadonlyArray<string>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record).filter(([key]) => !keys.includes(key)),
  )

const withoutKeys = (value: unknown, keys: ReadonlyArray<string>): unknown =>
  isRecord(value) ? omit(value, keys) : value

const withoutEvolution = (tracks: unknown): unknown =>
  globalThis.Array.isArray(tracks)
    ? tracks.map(track => withoutKeys(track, ['evolution']))
    : tracks

export const withoutLenientFields = (json: unknown): unknown => {
  if (!isRecord(json)) {
    return json
  }
  const albums = json['albums']
  return {
    ...omit(json, ['friends']),
    profile: withoutKeys(json['profile'], ['bio', 'links', 'maybePhotoUrl']),
    albums: globalThis.Array.isArray(albums)
      ? albums.map(entry =>
          isRecord(entry)
            ? { ...entry, tracks: withoutEvolution(entry['tracks']) }
            : entry,
        )
      : albums,
    singles: withoutEvolution(json['singles']),
  }
}

export const readCard = (
  origin: string,
  json: unknown,
  privateHostsAllowed = false,
): Option.Option<SiteCard> => {
  if (!isRecord(json)) {
    return Option.none()
  }
  const software = isRecord(json['software']) ? json['software'] : {}
  if (software['name'] !== SOFTWARE_NAME) {
    return Option.none()
  }
  // NOTE: Names are cleaned (one line, no control or bidi characters) before
  // Tapes shows them: a hostile manifest could otherwise disguise itself.
  return Option.map(text(json['name']), name => ({
    origin,
    name: siteName(name, hostOf(origin)),
    tagline: Option.getOrElse(text(json['tagline']), () => ''),
    maybeCatalogUrl: text(json['catalog']),
    friends: readFriends(origin, json['friends'], privateHostsAllowed),
    evolution: json['evolution'] === true,
    maybeSoftwareVersion: text(software['version']),
  }))
}

export const toSite = (
  origin: string,
  maybeCard: Option.Option<SiteCard>,
  catalog: Catalog,
  evolutions: Evolutions = new Map(),
): Site => ({
  origin,
  name: Option.match(maybeCard, {
    onNone: () => siteName(catalog.profile.name, hostOf(origin)),
    onSome: card => card.name,
  }),
  tagline: catalog.profile.tagline,
  friends: Option.match(maybeCard, {
    onNone: () => [],
    onSome: card => card.friends,
  }),
  evolution:
    Option.exists(maybeCard, card => card.evolution) || evolutions.size > 0,
  maybeSoftwareVersion: Option.flatMap(
    maybeCard,
    card => card.maybeSoftwareVersion,
  ),
  albums: Array.map(catalog.albums, ({ album, tracks }) => ({
    albumId: album.id,
    title: album.title,
    tracks: Array.map(tracks, track => toTrack(track, evolutions)),
  })),
  singles: Array.map(catalog.singles, track => toTrack(track, evolutions)),
})

const FETCH_TIMEOUT = Duration.seconds(12)
const NOT_JSON = 'not JSON'

// The site answered, just not with what was asked for (as opposed to not
// answering at all: offline, timed out, refused).
const isAnswered = (error: string): boolean =>
  error.startsWith('HTTP ') || error === NOT_JSON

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
    catch: error =>
      error instanceof SyntaxError
        ? NOT_JSON
        : error instanceof Error
          ? error.message
          : String(error),
  }).pipe(
    Effect.timeoutOrElse({
      duration: FETCH_TIMEOUT,
      orElse: () => Effect.fail('timed out'),
    }),
  )

// A site's card for Explore: its manifest, or for a site older than Open
// Doors v0.4 (no manifest) its catalog, read leniently like any other. A
// site read from its catalog lists no friends, so the walk stops there.
export const loadCard = (origin: string): Effect.Effect<SiteCard, string> =>
  isBlocked(origin)
    ? Effect.fail('Tapes doesn’t open this site.')
    : getJson(`${origin}${manifestPath}`).pipe(
        Effect.map(json => readCard(origin, json, isPrivateTapes)),
        // NOTE: Only a site that answered without a manifest gets its
        // catalog read; one that doesn't answer isn't asked twice.
        Effect.catch(error =>
          isAnswered(error)
            ? Effect.succeed(Option.none<SiteCard>())
            : Effect.fail('This site can’t be reached right now.'),
        ),
        Effect.flatMap(maybeCard =>
          Option.match(maybeCard, {
            onSome: Effect.succeed,
            onNone: () =>
              readSite(origin, Option.none()).pipe(
                Effect.map(cardOfSite),
                Effect.mapError(
                  () =>
                    'This isn’t an Audetic Takes site, or it can’t be read right now.',
                ),
              ),
          }),
        ),
      )

const readManifest = (origin: string) =>
  getJson(`${origin}${manifestPath}`).pipe(
    Effect.map(json => readCard(origin, json, isPrivateTapes)),
    Effect.orElseSucceed(() => Option.none<SiteCard>()),
  )

// NOTE: The catalog URL a manifest names must be on the site's own origin, so
// one site can't make Tapes read (and attribute to it) another's catalog.
const catalogUrl = (origin: string, maybeCard: Option.Option<SiteCard>) =>
  Option.getOrElse(
    Option.filter(
      Option.flatMap(maybeCard, card => card.maybeCatalogUrl),
      url => url.startsWith(`${origin}/`),
    ),
    () => `${origin}${catalogPath}`,
  )

export const loadSite = (origin: string): Effect.Effect<Site, string> =>
  isBlocked(origin)
    ? Effect.fail('Tapes doesn’t open this site.')
    : readManifest(origin).pipe(
        Effect.flatMap(maybeCard => readSite(origin, maybeCard)),
      )

const readSite = (
  origin: string,
  maybeCard: Option.Option<SiteCard>,
): Effect.Effect<Site, string> =>
  Effect.gen(function* () {
    const json = yield* getJson(catalogUrl(origin, maybeCard)).pipe(
      Effect.mapError(
        () => 'This doesn’t look like an Audetic Takes site, or it is offline.',
      ),
    )
    const catalog = yield* Effect.try({
      try: () => decodeCatalog(withoutLenientFields(json)),
      catch: () => 'This site’s catalog couldn’t be read.',
    })
    return toSite(origin, maybeCard, catalog, readCatalogEvolution(json))
  })

export const cardOfSite = (site: Site): SiteCard => ({
  origin: site.origin,
  name: site.name,
  tagline: site.tagline,
  maybeCatalogUrl: Option.none(),
  friends: site.friends,
  evolution: site.evolution,
  maybeSoftwareVersion: site.maybeSoftwareVersion,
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

export const hasEvolution = (track: SiteTrack): boolean =>
  Array.isReadonlyArrayNonEmpty(track.evolution)

export const takeAudioUrl = (origin: string, takeId: string): string =>
  `${origin}${takeAudioPath(takeId)}`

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
