// Pure views over the shelf and the sites the app has read: the Inbox, the
// webring walk, play queues and tape snapshots. Nothing here is stored; it is
// all recomputed from the op log and public catalogs.

import { Array, HashSet, Option, Order, Record, pipe } from 'effect'
import { AsyncData } from 'foldkit'

import { type SiteData } from './model'
import { type Track } from './player'
import { type Mix, sitesOf } from './shared/mix'
import { type Shelf } from './shared/shelf'
import { Tape, type TapeRef, originOf, parseRef, toRef } from './shared/tapeRef'
import {
  type Site,
  type SiteAlbum,
  type SiteTrack,
  audioUrl,
  findTrack,
  isPlayable,
  songAudioUrl,
} from './site'

export type Sites = Readonly<Record<string, SiteData>>

export const loadedSite = (sites: Sites, origin: string): Option.Option<Site> =>
  Option.flatMap(Record.get(sites, origin), AsyncData.getData)

// QUEUES

const toQueueTrack = (
  site: Site,
  track: SiteTrack,
  detail: string,
): Option.Option<Track> =>
  isPlayable(track)
    ? Option.some({
        src: audioUrl(site.origin, track),
        origin: site.origin,
        songId: track.songId,
        title: track.title,
        detail,
        maybeDurationMs: track.maybeDurationMs,
      })
    : Option.none()

export const albumQueue = (
  site: Site,
  album: SiteAlbum,
): ReadonlyArray<Track> =>
  Array.getSomes(
    Array.map(album.tracks, track =>
      toQueueTrack(site, track, `${site.name} · ${album.title}`),
    ),
  )

export const siteQueue = (site: Site): ReadonlyArray<Track> => [
  ...Array.flatMap(site.albums, album => albumQueue(site, album)),
  ...Array.getSomes(
    Array.map(site.singles, track =>
      toQueueTrack(site, track, `${site.name} · Single`),
    ),
  ),
]

export const songQueue = (site: Site, songId: string): ReadonlyArray<Track> =>
  Option.match(findTrack(site, songId), {
    onNone: () => [],
    onSome: track =>
      Option.match(toQueueTrack(site, track, site.name), {
        onNone: () => [],
        onSome: Array.of,
      }),
  })

// A song named by origin and id, as mixes and the Library hold them. When the
// site's catalog is loaded it says whether the song is playable; when it
// isn't (yet), the stable song URL still plays it.
export interface SongPointer {
  readonly origin: string
  readonly songId: string
  readonly fallbackTitle: string
  readonly fallbackArtist: string
}

export type PointerState = 'Playable' | 'Teaser' | 'Gone' | 'Unknown'

export const pointerState = (
  sites: Sites,
  pointer: SongPointer,
): PointerState =>
  Option.match(Record.get(sites, pointer.origin), {
    onNone: () => 'Unknown',
    onSome: data =>
      Option.match(AsyncData.getData(data), {
        onNone: () => 'Unknown',
        onSome: site =>
          Option.match(findTrack(site, pointer.songId), {
            onNone: () => 'Gone',
            onSome: track => (isPlayable(track) ? 'Playable' : 'Teaser'),
          }),
      }),
  })

export const pointerTitle = (sites: Sites, pointer: SongPointer): string =>
  Option.getOrElse(
    Option.map(
      Option.flatMap(loadedSite(sites, pointer.origin), site =>
        findTrack(site, pointer.songId),
      ),
      track => track.title,
    ),
    () => pointer.fallbackTitle,
  )

export const pointerArtist = (sites: Sites, pointer: SongPointer): string =>
  Option.getOrElse(
    Option.map(loadedSite(sites, pointer.origin), site => site.name),
    () => pointer.fallbackArtist,
  )

export const pointerQueue = (
  sites: Sites,
  pointers: ReadonlyArray<SongPointer>,
): ReadonlyArray<Track> =>
  Array.getSomes(
    Array.map(pointers, pointer => {
      const state = pointerState(sites, pointer)
      const maybeTrack = Option.flatMap(
        loadedSite(sites, pointer.origin),
        site => findTrack(site, pointer.songId),
      )
      return state === 'Teaser' || state === 'Gone'
        ? Option.none()
        : Option.some({
            src: Option.match(maybeTrack, {
              onNone: () => songAudioUrl(pointer.origin, pointer.songId),
              onSome: track => audioUrl(pointer.origin, track),
            }),
            origin: pointer.origin,
            songId: pointer.songId,
            title: pointerTitle(sites, pointer),
            detail: pointerArtist(sites, pointer),
            maybeDurationMs: Option.flatMap(
              maybeTrack,
              track => track.maybeDurationMs,
            ),
          })
    }),
  )

export const mixPointers = (mix: Mix): ReadonlyArray<SongPointer> =>
  Array.map(mix.entries, entry => ({
    origin: entry.site,
    songId: entry.song,
    fallbackTitle: 'Song',
    fallbackArtist: entry.site.replace(/^https?:\/\//, ''),
  }))

export const libraryPointers = (shelf: Shelf): ReadonlyArray<SongPointer> =>
  Array.map(shelf.library, saved => ({
    origin: saved.origin,
    songId: saved.songId,
    fallbackTitle: saved.title,
    fallbackArtist: saved.artist,
  }))

// WHICH SITES TO READ

export const shelfOrigins = (shelf: Shelf): ReadonlyArray<string> =>
  Array.dedupe([
    ...Array.map(shelf.following, follow => follow.origin),
    ...Array.map(shelf.library, saved => saved.origin),
    ...Array.getSomes(
      Array.map(shelf.tapes, tape =>
        Option.flatMap(parseRef(tape.ref), originOf),
      ),
    ),
  ])

export const mixOrigins = sitesOf

// INBOX: new releases and teasers from followed artists.

export interface InboxItem {
  readonly origin: string
  readonly artist: string
  readonly songId: string
  readonly title: string
  readonly kind: 'Released' | 'ComingSoon'
  readonly maybeReleasedAt: Option.Option<number>
  readonly isUnread: boolean
}

const INBOX_PREF = 'inbox.readAt'
// A follow brings the artist's recent past along, so the Inbox isn't empty
// the day you follow someone.
const BACKFILL_MS = 30 * 24 * 60 * 60 * 1000

export const inboxReadAt = (shelf: Shelf): number =>
  Number(shelf.prefs.get(INBOX_PREF) ?? '0') || 0

export const inboxPref = INBOX_PREF

const byNewest = Order.flip(
  Order.mapInput(Order.Number, (item: InboxItem) =>
    Option.getOrElse(item.maybeReleasedAt, () => 0),
  ),
)

export const inboxItems = (
  shelf: Shelf,
  sites: Sites,
): ReadonlyArray<InboxItem> => {
  const readAt = inboxReadAt(shelf)
  const items = Array.flatMap(shelf.following, follow =>
    Option.match(loadedSite(sites, follow.origin), {
      onNone: () => [],
      onSome: site =>
        Array.getSomes(
          Array.map(
            [
              ...Array.flatMap(site.albums, album => album.tracks),
              ...site.singles,
            ],
            (track): Option.Option<InboxItem> => {
              const base = {
                origin: site.origin,
                artist: site.name,
                songId: track.songId,
                title: track.title,
              }
              if (!isPlayable(track)) {
                return Option.some({
                  ...base,
                  kind: 'ComingSoon',
                  maybeReleasedAt: Option.none(),
                  isUnread: false,
                })
              }
              return Option.flatMap(track.maybeReleasedAt, releasedAt =>
                releasedAt >= follow.followedAt - BACKFILL_MS
                  ? Option.some({
                      ...base,
                      kind: 'Released',
                      maybeReleasedAt: Option.some(releasedAt),
                      isUnread: releasedAt > readAt,
                    })
                  : Option.none(),
              )
            },
          ),
        ),
    }),
  )
  return Array.sort(items, byNewest)
}

export const unreadCount = (shelf: Shelf, sites: Sites): number =>
  Array.length(Array.filter(inboxItems(shelf, sites), item => item.isUnread))

// EXPLORE: walk the webring two hops from the artists a fan follows, on the
// device. No index server; each site lists its own neighbors.

export interface ExploreSite {
  readonly origin: string
  readonly name: string
  readonly hop: 1 | 2
  readonly via: ReadonlyArray<string>
  readonly isMutual: boolean
}

export const MAX_EXPLORE_SITES = 40

const neighborsOf = (sites: Sites, origin: string) =>
  Option.match(loadedSite(sites, origin), {
    onNone: () => [],
    onSome: site => site.neighbors,
  })

const listsOrigin = (sites: Sites, from: string, to: string): boolean =>
  Array.some(neighborsOf(sites, from), neighbor => neighbor.origin === to)

export const exploreSites = (
  shelf: Shelf,
  sites: Sites,
): ReadonlyArray<ExploreSite> => {
  const followed = HashSet.fromIterable(
    Array.map(shelf.following, follow => follow.origin),
  )
  const step = (
    from: ReadonlyArray<string>,
    seen: HashSet.HashSet<string>,
    hop: 1 | 2,
  ): ReadonlyArray<ExploreSite> => {
    const found = Array.flatMap(from, origin =>
      Array.map(neighborsOf(sites, origin), neighbor => ({
        neighbor,
        via: origin,
      })),
    )
    const fresh = Array.filter(
      found,
      ({ neighbor }) => !HashSet.has(seen, neighbor.origin),
    )
    const grouped = Array.groupBy(fresh, ({ neighbor }) => neighbor.origin)
    return Array.map(Record.values(grouped), group => {
      const [first] = group
      const via = Array.dedupe(Array.map(group, ({ via: origin }) => origin))
      return {
        origin: first.neighbor.origin,
        name: Option.getOrElse(
          Option.map(
            loadedSite(sites, first.neighbor.origin),
            site => site.name,
          ),
          () => first.neighbor.name,
        ),
        hop,
        via,
        isMutual: Array.some(via, origin =>
          listsOrigin(sites, first.neighbor.origin, origin),
        ),
      }
    })
  }
  const hopOne = step(Array.fromIterable(followed), followed, 1)
  const seenAfterOne = HashSet.union(
    followed,
    HashSet.fromIterable(Array.map(hopOne, site => site.origin)),
  )
  const hopTwo = step(
    Array.map(hopOne, site => site.origin),
    seenAfterOne,
    2,
  )
  return pipe(
    [...hopOne, ...hopTwo],
    Array.sort(
      Order.combine(
        Order.mapInput(Order.Number, (site: ExploreSite) => site.hop),
        Order.flip(
          Order.mapInput(Order.Boolean, (site: ExploreSite) => site.isMutual),
        ),
      ),
    ),
    Array.take(MAX_EXPLORE_SITES),
  )
}

// The sites Explore needs read: who the fan follows, and their neighbors.
export const exploreOrigins = (
  shelf: Shelf,
  sites: Sites,
): ReadonlyArray<string> =>
  Array.dedupe([
    ...Array.map(shelf.following, follow => follow.origin),
    ...Array.map(
      Array.filter(exploreSites(shelf, sites), site => site.hop === 1),
      site => site.origin,
    ),
  ])

// TAPES

export interface TapeSnapshot {
  readonly ref: TapeRef
  readonly title: string
  readonly artist: string
  readonly trackCount: number
}

export const albumTape = (site: Site, album: SiteAlbum): TapeSnapshot => ({
  ref: toRef(Tape.Album({ origin: site.origin, albumId: album.albumId })),
  title: album.title,
  artist: site.name,
  trackCount: album.tracks.length,
})

export const songTape = (site: Site, track: SiteTrack): TapeSnapshot => ({
  ref: toRef(Tape.Song({ origin: site.origin, songId: track.songId })),
  title: track.title,
  artist: site.name,
  trackCount: 1,
})

export const mixTape = (code: string, mix: Mix): TapeSnapshot => ({
  ref: toRef(Tape.Mix({ code })),
  title: mix.title === '' ? 'Untitled mix' : mix.title,
  artist: mix.curator === '' ? 'A mixtape' : `Mixed by ${mix.curator}`,
  trackCount: mix.entries.length,
})

// The cassette's shell colour: derived from the site, so one artist's tapes
// look alike on a shelf. Mixes get the clear shell.
export const shellHue = (seed: string): number =>
  Array.reduce(
    Array.fromIterable(seed),
    7,
    (hash, char) => (hash * 31 + char.charCodeAt(0)) % 3607,
  ) % 360
