// Pure views over the shelf and the sites the app has read: the Inbox, the
// webring walk, play queues and tape snapshots. Nothing here is stored; it is
// all recomputed from the op log and public catalogs.

import { Array, HashSet, Option, Order, Record } from 'effect'
import { AsyncData } from 'foldkit'

import { type EvolutionTake, takeLabel } from './evolution'
import { type CardData, type Download, type SiteData } from './model'
import { type Track } from './player'
import { type Mix, sitesOf } from './shared/mix'
import { type Collected, type Shelf } from './shared/shelf'
import { Tape, type TapeRef, originOf, parseRef, toRef } from './shared/tapeRef'
import {
  type Site,
  type SiteAlbum,
  type SiteCard,
  type SiteTrack,
  audioUrl,
  findTrack,
  isPlayable,
  songAudioUrl,
  takeAudioUrl,
} from './site'

export type Sites = Readonly<Record<string, SiteData>>
export type Cards = Readonly<Record<string, CardData>>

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

// An Evolution tape: every take the artist shared of one song, TK 01 first.
export const evolutionQueue = (
  site: Site,
  track: SiteTrack,
): ReadonlyArray<Track> =>
  Array.map(track.evolution, take => ({
    src: takeAudioUrl(site.origin, take.takeId),
    origin: site.origin,
    songId: track.songId,
    title: `${track.title} · ${takeLabel(take)}`,
    detail: `${site.name} · Evolution`,
    maybeDurationMs: take.maybeDurationMs,
  }))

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

// SAVED SONGS: copies on this device, so a mix or the Library still plays
// (and still names its songs) when an artist's site can't be read.

export interface SavedSong {
  readonly track: Track
  readonly artist: string
}

// By `${origin} ${songId}`.
export type SavedSongs = Readonly<Record<string, SavedSong>>

const songKey = (origin: string, songId: string): string =>
  `${origin} ${songId}`

// The songs of a tape as it is now that a copy saved earlier doesn't have:
// the artist has added songs (or shared new takes) since.
export const unsavedTracks = (
  download: Download,
  tracks: ReadonlyArray<Track>,
): ReadonlyArray<Track> =>
  download._tag === 'Saved'
    ? Array.filter(
        tracks,
        track => !Array.some(download.tracks, saved => saved.src === track.src),
      )
    : []

// Every song in a tape saved on this device. Evolution tapes are left out:
// their tracks are demo takes, not the song as released. When a song is in
// both a mix and an artist's tape, the artist's tape names it: a mix saved
// before its sites were read only knows placeholder names.
export const savedSongs = (
  downloads: Readonly<Record<string, Download>>,
): SavedSongs => {
  const entries = Array.flatMap(
    Record.toEntries(downloads),
    ([ref, download]) => {
      const kind = Option.map(parseRef(ref), tape => tape._tag)
      return download._tag !== 'Saved' || Option.contains(kind, 'Evolution')
        ? []
        : Array.map(download.tracks, track => ({
            isMix: Option.contains(kind, 'Mix'),
            key: songKey(track.origin, track.songId),
            song: {
              track,
              // A mix's tracks carry their own artist; an artist's tape
              // names its artist once.
              artist: Option.contains(kind, 'Mix')
                ? track.detail
                : download.artist,
            },
          }))
    },
  )
  const fromMixes = Array.filter(entries, ({ isMix }) => isMix)
  const fromArtists = Array.filter(entries, ({ isMix }) => !isMix)
  return Record.fromEntries(
    Array.map([...fromMixes, ...fromArtists], ({ key, song }) => [key, song]),
  )
}

const savedSong = (
  saved: SavedSongs,
  pointer: SongPointer,
): Option.Option<SavedSong> =>
  Record.get(saved, songKey(pointer.origin, pointer.songId))

const loadedTrack = (
  sites: Sites,
  pointer: SongPointer,
): Option.Option<SiteTrack> =>
  Option.flatMap(loadedSite(sites, pointer.origin), site =>
    findTrack(site, pointer.songId),
  )

export const pointerTitle = (
  sites: Sites,
  pointer: SongPointer,
  saved: SavedSongs,
): string =>
  Option.match(loadedTrack(sites, pointer), {
    onSome: track => track.title,
    onNone: () =>
      Option.match(savedSong(saved, pointer), {
        onNone: () => pointer.fallbackTitle,
        onSome: ({ track }) => track.title,
      }),
  })

export const pointerArtist = (
  sites: Sites,
  pointer: SongPointer,
  saved: SavedSongs,
): string =>
  Option.match(loadedSite(sites, pointer.origin), {
    onSome: site => site.name,
    onNone: () =>
      Option.match(savedSong(saved, pointer), {
        onNone: () => pointer.fallbackArtist,
        onSome: ({ artist }) => artist,
      }),
  })

// What plays for each pointer. A loaded catalog decides; when it isn't
// loaded, a copy saved on this device plays (its URL is the key the player
// finds it by), else the stable song URL streams it.
export const pointerQueue = (
  sites: Sites,
  pointers: ReadonlyArray<SongPointer>,
  saved: SavedSongs,
): ReadonlyArray<Track> =>
  Array.getSomes(
    Array.map(pointers, pointer => {
      const state = pointerState(sites, pointer)
      const maybeTrack = loadedTrack(sites, pointer)
      const maybeSaved = Option.isNone(maybeTrack)
        ? savedSong(saved, pointer)
        : Option.none()
      return state === 'Teaser' || state === 'Gone'
        ? Option.none()
        : Option.some({
            src: Option.match(maybeTrack, {
              onNone: () =>
                Option.match(maybeSaved, {
                  onNone: () => songAudioUrl(pointer.origin, pointer.songId),
                  onSome: ({ track }) => track.src,
                }),
              onSome: track => audioUrl(pointer.origin, track),
            }),
            origin: pointer.origin,
            songId: pointer.songId,
            title: pointerTitle(sites, pointer, saved),
            detail: pointerArtist(sites, pointer, saved),
            maybeDurationMs: Option.match(maybeTrack, {
              onSome: track => track.maybeDurationMs,
              onNone: () =>
                Option.flatMap(
                  maybeSaved,
                  ({ track }) => track.maybeDurationMs,
                ),
            }),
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
  // NewTake: a take the artist shared in an Evolution tape the fan collected,
  // after they collected it.
  readonly kind: 'Released' | 'ComingSoon' | 'NewTake'
  readonly maybeReleasedAt: Option.Option<number>
  readonly isUnread: boolean
  readonly maybeTake: Option.Option<EvolutionTake>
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

const unreadFirst = Order.combine(
  Order.flip(Order.mapInput(Order.Boolean, (item: InboxItem) => item.isUnread)),
  byNewest,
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
                maybeTake: Option.none(),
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
  return Array.sort([...items, ...newTakeItems(shelf, sites)], unreadFirst)
}

const evolutionTapes = (
  shelf: Shelf,
): ReadonlyArray<{
  readonly collected: Collected
  readonly origin: string
  readonly songId: string
}> =>
  Array.getSomes(
    Array.map(shelf.tapes, collected =>
      Option.flatMap(parseRef(collected.ref), tape =>
        tape._tag === 'Evolution'
          ? Option.some({
              collected,
              origin: tape.origin,
              songId: tape.songId,
            })
          : Option.none(),
      ),
    ),
  )

// The takes on a collected Evolution tape the fan hasn't seen yet, for tapes
// collected by an app that remembers the takes it saw (older ones can't tell
// new takes from old). Needs the artist's site loaded.
const unseenTakes = (
  shelf: Shelf,
  sites: Sites,
): ReadonlyArray<{
  readonly collected: Collected
  readonly origin: string
  readonly site: Site
  readonly track: SiteTrack
  readonly unseen: ReadonlyArray<EvolutionTake>
}> =>
  Array.flatMap(evolutionTapes(shelf), ({ collected, origin, songId }) =>
    collected.tracksTakes
      ? Option.match(
          Option.flatMap(loadedSite(sites, origin), site =>
            Option.map(findTrack(site, songId), track => ({ site, track })),
          ),
          {
            onNone: () => [],
            onSome: ({ site, track }) => {
              const unseen = Array.filter(
                track.evolution,
                take => !Array.contains(collected.seenTakes, take.takeId),
              )
              return Array.isReadonlyArrayEmpty(unseen)
                ? []
                : [{ collected, origin, site, track, unseen }]
            },
          },
        )
      : [],
  )

// NOTE: A take is new until the fan marks the Inbox read, which marks it
// seen (takesToMarkSeen). Its date is when it was recorded, often long
// before it was shared, so it can't decide what's unread.
const newTakeItems = (shelf: Shelf, sites: Sites): ReadonlyArray<InboxItem> =>
  Array.flatMap(unseenTakes(shelf, sites), ({ origin, site, track, unseen }) =>
    Array.map(unseen, (take): InboxItem => ({
      origin,
      artist: site.name,
      songId: track.songId,
      title: `${takeLabel(take)} added to ${track.title}`,
      kind: 'NewTake',
      maybeReleasedAt: Option.orElse(
        take.maybeSharedAt,
        () => take.maybeRecordedAt,
      ),
      isUnread: true,
      maybeTake: Option.some(take),
    })),
  )

// What marking the Inbox read records for Evolution tapes: every take shared
// so far, seen.
export const takesToMarkSeen = (
  shelf: Shelf,
  sites: Sites,
): ReadonlyArray<{
  readonly tape: Collected
  readonly seenTakes: ReadonlyArray<string>
}> =>
  Array.map(unseenTakes(shelf, sites), ({ collected, track }) => ({
    tape: collected,
    seenTakes: Array.dedupe([
      ...collected.seenTakes,
      ...Array.map(track.evolution, take => take.takeId),
    ]),
  }))

export const unreadCount = (shelf: Shelf, sites: Sites): number =>
  Array.length(Array.filter(inboxItems(shelf, sites), item => item.isUnread))

// EXPLORE: walk the webring two hops from the artists a fan follows, on the
// device. No index server; each site lists its own friends in its
// manifest, and Tapes reads those manifests (cards) one hop at a time.

export type ExploreStatus = 'Reading' | 'Ok' | 'Unreachable'

export interface ExploreSite {
  readonly origin: string
  readonly name: string
  readonly tagline: string
  readonly hop: 1 | 2
  readonly via: ReadonlyArray<string>
  // They list each other: the site lists (one of) who led here back.
  readonly isMutual: boolean
  readonly status: ExploreStatus
}

export const MAX_EXPLORE_SITES = 40

const loadedCard = (cards: Cards, origin: string): Option.Option<SiteCard> =>
  Option.flatMap(Record.get(cards, origin), AsyncData.getData)

const friendsOf = (sites: Sites, cards: Cards, origin: string) =>
  Option.getOrElse(
    Option.orElse(
      Option.map(loadedSite(sites, origin), site => site.friends),
      () => Option.map(loadedCard(cards, origin), card => card.friends),
    ),
    () => [],
  )

const listsOrigin = (
  sites: Sites,
  cards: Cards,
  from: string,
  to: string,
): boolean =>
  Array.some(friendsOf(sites, cards, from), friend => friend.origin === to)

const statusOf = (sites: Sites, cards: Cards, origin: string): ExploreStatus =>
  Option.isSome(loadedSite(sites, origin)) ||
  Option.isSome(loadedCard(cards, origin))
    ? 'Ok'
    : Option.exists(Record.get(cards, origin), data => data._tag === 'Failure')
      ? 'Unreachable'
      : 'Reading'

const statusRank = (status: ExploreStatus): number =>
  status === 'Ok' ? 0 : status === 'Reading' ? 1 : 2

export const exploreSites = (
  shelf: Shelf,
  sites: Sites,
  cards: Cards,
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
      Array.map(friendsOf(sites, cards, origin), friend => ({
        friend,
        via: origin,
      })),
    )
    const fresh = Array.filter(
      found,
      ({ friend }) => !HashSet.has(seen, friend.origin),
    )
    const grouped = Array.groupBy(fresh, ({ friend }) => friend.origin)
    return Array.map(Record.values(grouped), group => {
      const [first] = group
      const origin = first.friend.origin
      const via = Array.dedupe(Array.map(group, ({ via: from }) => from))
      const maybeCard = Option.orElse(loadedCard(cards, origin), () =>
        Option.map(loadedSite(sites, origin), site => ({
          name: site.name,
          tagline: site.tagline,
        })),
      )
      return {
        origin,
        name: Option.match(maybeCard, {
          onNone: () => first.friend.name,
          onSome: card => card.name,
        }),
        tagline: Option.match(maybeCard, {
          onNone: () => '',
          onSome: card => card.tagline,
        }),
        hop,
        via,
        isMutual: Array.some(via, from =>
          listsOrigin(sites, cards, origin, from),
        ),
        status: statusOf(sites, cards, origin),
      }
    })
  }
  const byRank = Order.combine(
    Order.flip(
      Order.mapInput(Order.Boolean, (site: ExploreSite) => site.isMutual),
    ),
    Order.mapInput(Order.Number, (site: ExploreSite) =>
      statusRank(site.status),
    ),
  )
  // NOTE: Which sites make the walk is settled in the order they were found
  // (the fan's follows, then each artist's own order), before sorting for
  // show. Cutting after the sort would let every site that fails pull one
  // more in to be read, and a long list of dead friends would have Tapes
  // fetch them all.
  const hopOne = Array.take(
    step(
      Array.map(shelf.following, follow => follow.origin),
      followed,
      1,
    ),
    MAX_EXPLORE_SITES,
  )
  const seenAfterOne = HashSet.union(
    followed,
    HashSet.fromIterable(Array.map(hopOne, site => site.origin)),
  )
  const hopTwo = Array.take(
    step(
      Array.map(
        Array.filter(hopOne, site => site.status === 'Ok'),
        site => site.origin,
      ),
      seenAfterOne,
      2,
    ),
    MAX_EXPLORE_SITES - hopOne.length,
  )
  return [...Array.sort(hopOne, byRank), ...Array.sort(hopTwo, byRank)]
}

// The sites Explore needs read, as whole sites: everyone the fan follows.
export const exploreOrigins = (shelf: Shelf): ReadonlyArray<string> =>
  Array.map(shelf.following, follow => follow.origin)

// The sites Explore needs read, as cards (manifests only): every site on the
// walk so far, and everyone the fan follows. Reading a hop-one card reveals
// hop two; reading hop two's cards tells whether they list back (mutual) and
// their names.
export const exploreCardOrigins = (
  shelf: Shelf,
  sites: Sites,
  cards: Cards,
): ReadonlyArray<string> =>
  // NOTE: A site whose catalog is loading or loaded already gives its name
  // and friends. One that failed still needs its card: a row would stay
  // "Reading" for good, and a followed artist whose catalog can't be read
  // would take their friends off Explore with it.
  Array.filter(
    [
      ...exploreOrigins(shelf),
      ...Array.map(exploreSites(shelf, sites, cards), site => site.origin),
    ],
    origin =>
      !Option.exists(
        Record.get(sites, origin),
        data => data._tag !== 'Failure',
      ),
  )

// TAPES

export interface TapeSnapshot {
  readonly ref: TapeRef
  readonly title: string
  readonly artist: string
  readonly trackCount: number
  readonly seenTakes: ReadonlyArray<string>
}

export const albumTape = (site: Site, album: SiteAlbum): TapeSnapshot => ({
  ref: toRef(Tape.Album({ origin: site.origin, albumId: album.albumId })),
  title: album.title,
  artist: site.name,
  trackCount: album.tracks.length,
  seenTakes: [],
})

export const songTape = (site: Site, track: SiteTrack): TapeSnapshot => ({
  ref: toRef(Tape.Song({ origin: site.origin, songId: track.songId })),
  title: track.title,
  artist: site.name,
  trackCount: 1,
  seenTakes: [],
})

export const evolutionTape = (site: Site, track: SiteTrack): TapeSnapshot => ({
  ref: toRef(Tape.Evolution({ origin: site.origin, songId: track.songId })),
  title: track.title,
  artist: site.name,
  trackCount: track.evolution.length,
  seenTakes: Array.map(track.evolution, take => take.takeId),
})

export const mixTape = (code: string, mix: Mix): TapeSnapshot => ({
  ref: toRef(Tape.Mix({ code })),
  title: mix.title === '' ? 'Untitled mix' : mix.title,
  artist: mix.curator === '' ? 'A mixtape' : `Mixed by ${mix.curator}`,
  trackCount: mix.entries.length,
  seenTakes: [],
})

// The cassette's shell colour: derived from the site, so one artist's tapes
// look alike on a shelf. Mixes get the clear shell.
export const shellHue = (seed: string): number =>
  Array.reduce(
    Array.fromIterable(seed),
    7,
    (hash, char) => (hash * 31 + char.charCodeAt(0)) % 3607,
  ) % 360
