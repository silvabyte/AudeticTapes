// One tape, as a J-card: an artist's album, single or Evolution tape, or a
// mixtape (which a mix link, /m#<code>, also opens).

import { Array, Option, Record, Result } from 'effect'
import { AsyncData } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'

import { tapesUrl } from '../appOrigin'
import {
  type TapeSnapshot,
  albumQueue,
  albumTape,
  evolutionQueue,
  evolutionTape,
  loadedSite,
  mixPointers,
  mixTape,
  pointerArtist,
  pointerQueue,
  pointerState,
  pointerTitle,
  savedSongs,
  shellHue,
  songQueue,
  songTape,
  unsavedTracks,
} from '../derive'
import { takeLabel } from '../evolution'
import {
  formatBytes,
  formatDate,
  formatDuration,
  indexLabel,
  plural,
} from '../format'
import { Message } from '../message'
import { Download, LinkShare } from '../model'
import { type Track } from '../player'
import { mixLinkHref, shelfRouter, siteHref } from '../route'
import { type Mix, fromCode } from '../shared/mix'
import { hostOf } from '../shared/origin'
import { isCollected } from '../shared/shelf'
import { Tape, type TapeRef, toRef } from '../shared/tapeRef'
import {
  type Site,
  type SiteTrack,
  findAlbum,
  findTrack,
  takeAudioUrl,
} from '../site'
import { dockView, emptyView, qrView } from '../ui'
import { type PageModel, viewContext } from './context'
import { dotted, isolated } from './dotted'

type H = HtmlBuilder<Message>

interface CardRow {
  readonly key: string
  readonly title: string
  readonly detail: string
  readonly maybeDurationMs: Option.Option<number>
  readonly isPlayable: boolean
  readonly origin: string
  readonly songId: string
  // Set when the row is one recording among several of the same song (an
  // Evolution take, a saved copy): rows then match the queue by URL.
  readonly maybeSrc: Option.Option<string>
}

const rowMatches = (row: CardRow, track: Track): boolean =>
  Option.match(row.maybeSrc, {
    onNone: () => track.origin === row.origin && track.songId === row.songId,
    onSome: src => track.src === src,
  })

const jcardView = (
  seed: string,
  isClear: boolean,
  spine: string,
  header: ReadonlyArray<Html>,
  rows: ReadonlyArray<CardRow>,
  queue: ReadonlyArray<Track>,
  model: PageModel,
  h: H,
): Html => {
  const { maybeCurrentTrack, isPlaying } = viewContext(model)
  return h.article(
    [
      h.Class(`jcard cassette mt-1 ${isClear ? 'cassette-clear' : ''}`),
      h.Style({ '--shell': `${shellHue(seed)}` }),
    ],
    [
      h.div(
        [h.Class('jcard-spine'), h.AriaHidden(true)],
        [h.span([], [spine]), h.span([], ['AUDETIC'])],
      ),
      h.div(
        [h.Class('min-w-0 p-4')],
        [
          ...header,
          h.ol(
            [h.Class('mt-3 divide-y divide-dashed divide-paper-dark')],
            Array.map(rows, (row, index) => {
              const startIndex = Array.findFirstIndex(queue, track =>
                rowMatches(row, track),
              )
              const isNow =
                isPlaying &&
                Option.exists(maybeCurrentTrack, track =>
                  rowMatches(row, track),
                )
              return h.keyed('li')(
                row.key,
                [],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class(
                        'group flex w-full items-center gap-3 py-2 text-left disabled:opacity-50',
                      ),
                      h.Disabled(!row.isPlayable || Option.isNone(startIndex)),
                      ...(isNow ? [h.AriaCurrent('true')] : []),
                      h.OnClick(
                        Message.ClickedPlay({
                          queue,
                          startIndex: Option.getOrElse(startIndex, () => 0),
                        }),
                      ),
                    ],
                    [
                      h.span(
                        [
                          h.Class(
                            `w-6 font-mono text-xs ${isNow ? 'text-signal' : 'text-ink-faint'}`,
                          ),
                          h.AriaHidden(true),
                        ],
                        [isNow ? '▶' : indexLabel(index)],
                      ),
                      h.span(
                        [h.Class('min-w-0 flex-1')],
                        [
                          h.span(
                            [h.Class('block truncate group-hover:text-signal')],
                            [row.title],
                          ),
                          row.detail === ''
                            ? h.empty
                            : h.span(
                                [
                                  h.Class(
                                    'block truncate text-xs text-ink-soft',
                                  ),
                                ],
                                dotted(row.detail, h),
                              ),
                        ],
                      ),
                      h.span(
                        [h.Class('font-mono text-xs text-ink-faint')],
                        [
                          Option.match(row.maybeDurationMs, {
                            onNone: () => '',
                            onSome: formatDuration,
                          }),
                        ],
                      ),
                    ],
                  ),
                ],
              )
            }),
          ),
        ],
      ),
    ],
  )
}

const cardHeader = (
  kind: string,
  title: string,
  byline: Html,
  corner: Html,
  h: H,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('flex items-start justify-between gap-3')],
    [
      // Each part of "Evolution · 3 takes" stays whole when a narrow phone
      // wraps the label beside the corner chip.
      h.p(
        [h.Class('label min-w-0 pt-1')],
        [
          Array.join(
            Array.map(kind.split(' · '), part =>
              part.replaceAll(' ', '\u00a0'),
            ),
            ' · ',
          ),
        ],
      ),
      corner,
    ],
  ),
  h.h1([h.Class('marker mt-1 text-3xl leading-tight break-words')], [title]),
  byline,
]

// `canCollect` false: the tape isn't known well enough to collect yet.
const collectToggle = (
  model: PageModel,
  snapshot: TapeSnapshot,
  h: H,
  canCollect = true,
): Html => {
  const { shelf } = viewContext(model)
  const collected = isCollected(shelf, snapshot.ref)
  return h.button(
    [
      h.Type('button'),
      h.Class(`key flex-1 ${collected ? '' : 'key-signal'}`),
      h.AriaPressed(collected ? 'true' : 'false'),
      h.Disabled(!collected && !canCollect),
      h.OnClick(
        collected
          ? Message.ClickedUncollectTape({ ref: snapshot.ref })
          : Message.ClickedCollectTape(snapshot),
      ),
    ],
    [collected ? '✓ On shelf' : '+ Collect'],
  )
}

const playButton = (
  queue: ReadonlyArray<Track>,
  h: H,
  label = '▶ Play',
): Html =>
  h.button(
    [
      h.Type('button'),
      h.Class('key key-ink flex-1'),
      h.Disabled(Array.isReadonlyArrayEmpty(queue)),
      h.OnClick(Message.ClickedPlay({ queue, startIndex: 0 })),
    ],
    [label],
  )

const collectedDate = (model: PageModel, snapshot: TapeSnapshot): string =>
  Option.match(
    Array.findFirst(
      viewContext(model).shelf.tapes,
      tape => tape.ref === snapshot.ref,
    ),
    {
      onNone: () => '',
      onSome: tape => ` · collected ${formatDate(tape.collectedAt)}`,
    },
  )

const siteState = (model: PageModel, origin: string, h: H): Html =>
  Option.match(Record.get(model.sites, origin), {
    onNone: () => h.empty,
    onSome: data =>
      AsyncData.match(data, {
        onIdle: () => h.empty,
        onLoading: () => h.p([h.Class('label mt-3')], ['Tuning in…']),
        onRefreshing: () => h.empty,
        onStale: () => h.empty,
        onSuccess: () => h.empty,
        onFailure: error =>
          h.div(
            [h.Class('mt-3 flex items-center gap-3')],
            [
              h.p(
                [h.Class('text-xs text-signal')],
                [`${error} Showing what you collected.`],
              ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('chip'),
                  h.OnClick(Message.ClickedRetrySite({ origin })),
                ],
                ['Retry'],
              ),
            ],
          ),
      }),
  })

// OFFLINE: save a tape on this device. Explicit, per tape, never automatic.

const savedTracks = (download: Download): ReadonlyArray<Track> =>
  download.tracks

// One status line and one button, in every state: the button stays the same
// element while its job changes (Save, cancel, Retry, Remove), so the fan's
// focus stays on it, and the status line tells a screen reader when the tape
// is saved.
//
// NOTE: The button's parts are worked out as data and it is built in one
// place. Foldkit never patches an element built by one function into one
// built by another, so a button per state would be a new element each time
// and drop the focus.
interface OfflineButton {
  readonly text: string
  readonly className: string
  readonly maybeName: Option.Option<string>
  readonly maybeTitle: Option.Option<string>
  readonly isDisabled: boolean
  readonly message: Message
}

const OFFLINE_CHIP = 'chip tap shrink-0'

const offlineButton = (
  maybeDownload: Option.Option<Download>,
  snapshot: TapeSnapshot,
  queue: ReadonlyArray<Track>,
): OfflineButton =>
  Option.match(maybeDownload, {
    onNone: (): OfflineButton => ({
      text: '⤓ Save offline',
      className: `${OFFLINE_CHIP} text-ink hover:text-signal-ink`,
      maybeName: Option.none(),
      maybeTitle: Option.some(
        'Keep this tape on this device to play without a connection',
      ),
      isDisabled: Array.isReadonlyArrayEmpty(queue),
      message: Message.ClickedSaveOffline({
        ref: snapshot.ref,
        title: snapshot.title,
        artist: snapshot.artist,
        tracks: queue,
      }),
    }),
    onSome: download =>
      Download.match<OfflineButton>(download, {
        Saving: ({ done, tracks }) => ({
          text: `⤓ ${done}/${tracks.length} · ✕`,
          className: `${OFFLINE_CHIP} text-signal-ink`,
          maybeName: Option.some(
            `Cancel saving. ${done} of ${tracks.length} songs saved so far.`,
          ),
          maybeTitle: Option.none(),
          isDisabled: false,
          message: Message.ClickedRemoveOffline({ ref: snapshot.ref }),
        }),
        // NOTE: A tape saved before its artist added songs offers those;
        // the shelf's "On this device" panel still removes it.
        Saved: () =>
          Array.match(unsavedTracks(download, queue), {
            onEmpty: (): OfflineButton => ({
              text: 'Remove download',
              className:
                'tap font-mono text-[10px] uppercase tracking-widest text-ink-soft hover:text-signal-ink',
              maybeName: Option.none(),
              maybeTitle: Option.none(),
              isDisabled: false,
              message: Message.ClickedRemoveOffline({ ref: snapshot.ref }),
            }),
            onNonEmpty: (unsaved): OfflineButton => ({
              text: `⤓ Save ${unsaved.length} new`,
              className: `${OFFLINE_CHIP} text-ink hover:text-signal-ink`,
              maybeName: Option.some(
                `Save ${plural(unsaved.length, 'new song', 'new songs')} offline`,
              ),
              maybeTitle: Option.some(
                'Added since you saved this tape. Saves only what’s new.',
              ),
              isDisabled: false,
              message: Message.ClickedSaveOffline({
                ref: snapshot.ref,
                title: snapshot.title,
                artist: snapshot.artist,
                tracks: queue,
              }),
            }),
          }),
        Failed: ({ done, tracks }) => ({
          text: `↻ Retry ${done}/${tracks.length}`,
          className: `${OFFLINE_CHIP} text-signal-ink`,
          maybeName: Option.some(
            `Retry saving. ${done} of ${tracks.length} songs saved so far.`,
          ),
          maybeTitle: Option.none(),
          isDisabled: false,
          message: Message.ClickedRetrySave({ ref: snapshot.ref }),
        }),
      }),
  })

const offlineControl = (
  model: PageModel,
  snapshot: TapeSnapshot,
  queue: ReadonlyArray<Track>,
  h: H,
): Html => {
  const maybeDownload = Record.get(model.downloads, snapshot.ref)
  const status = Option.match(maybeDownload, {
    onNone: () => '',
    onSome: download =>
      download._tag !== 'Saved'
        ? ''
        : Array.match(unsavedTracks(download, queue), {
            onEmpty: () => `✓ Offline · ${formatBytes(download.bytes)}`,
            onNonEmpty: unsaved => `Offline · ${unsaved.length} new not saved`,
          }),
  })
  const button = offlineButton(maybeDownload, snapshot, queue)
  return h.div(
    [h.Class('flex shrink-0 flex-col items-end gap-1')],
    [
      h.span(
        [
          h.Role('status'),
          h.Class('chip text-go-ink empty:hidden'),
          h.Title(status === '' ? '' : 'Plays without a connection'),
        ],
        [status],
      ),
      h.button(
        [
          h.Type('button'),
          h.Class(button.className),
          h.Title(Option.getOrElse(button.maybeTitle, () => '')),
          h.AriaLabel(Option.getOrElse(button.maybeName, () => button.text)),
          h.Disabled(button.isDisabled),
          h.OnClick(button.message),
        ],
        [button.text],
      ),
    ],
  )
}

const offlineNote = (model: PageModel, ref: string, h: H): Html =>
  Option.match(Record.get(model.downloads, ref), {
    onNone: () => h.empty,
    onSome: download =>
      Download.match(download, {
        Saving: () => h.empty,
        Saved: () => h.empty,
        Failed: ({ reason }) =>
          h.p(
            [h.Role('alert'), h.Class('mt-2 text-xs text-signal-ink')],
            [`Saving stopped: ${reason}`],
          ),
      }),
  })

const savedRows = (download: Download): ReadonlyArray<CardRow> =>
  Array.map(savedTracks(download), track => ({
    key: track.src,
    title: track.title,
    detail: track.detail,
    maybeDurationMs: track.maybeDurationMs,
    isPlayable: true,
    origin: track.origin,
    songId: track.songId,
    maybeSrc: Option.some(track.src),
  }))

// ARTIST TAPES

interface TapeContent {
  readonly kind: string
  readonly snapshot: TapeSnapshot
  readonly rows: ReadonlyArray<CardRow>
  readonly queue: ReadonlyArray<Track>
  readonly note: string
}

const evolutionContent = (
  site: Site,
  track: SiteTrack,
  origin: string,
  ref: TapeRef,
  fallback: TapeSnapshot,
  seenTakes: ReadonlyArray<string>,
): TapeContent => {
  if (Array.isReadonlyArrayEmpty(track.evolution)) {
    return {
      kind: 'Evolution',
      snapshot: { ...songTape(site, track), ref },
      rows: [
        {
          key: track.songId,
          title: `${track.title} · primary take`,
          detail: '',
          maybeDurationMs: track.maybeDurationMs,
          isPlayable: Option.isSome(track.maybeTakeId),
          origin,
          songId: track.songId,
          maybeSrc: Option.none(),
        },
      ],
      queue: songQueue(site, track.songId),
      note: Array.isReadonlyArrayNonEmpty(seenTakes)
        ? 'The artist isn’t sharing the takes behind this song right now.'
        : 'The demo takes behind this song appear here, TK 01 onwards, once the artist shares them.',
    }
  }
  const shared = Array.map(track.evolution, take => take.takeId)
  const gone = Array.filter(
    seenTakes,
    takeId => !Array.contains(shared, takeId),
  )
  return {
    kind: `Evolution · ${plural(track.evolution.length, 'take', 'takes')}`,
    snapshot: evolutionTape(site, track),
    rows: Array.map(track.evolution, take => ({
      key: take.takeId,
      title: `${takeLabel(take)}${take.isPrimary ? ' · the released take' : ''}`,
      detail: Option.getOrElse(take.maybeLinerNote, () =>
        Option.match(take.maybeRecordedAt, {
          onNone: () => '',
          onSome: at => `Recorded ${formatDate(at)}`,
        }),
      ),
      maybeDurationMs: take.maybeDurationMs,
      isPlayable: true,
      origin,
      songId: track.songId,
      maybeSrc: Option.some(takeAudioUrl(origin, take.takeId)),
    })),
    queue: evolutionQueue(site, track),
    note: Array.isReadonlyArrayNonEmpty(gone)
      ? `${plural(gone.length, 'take you collected is', 'takes you collected are')} no longer shared.`
      : '',
  }
}

const isEvolutionKnown = (
  maybeSite: Option.Option<Site>,
  tape: Tape,
): boolean =>
  tape._tag === 'Evolution' &&
  Option.isSome(Option.flatMap(maybeSite, site => findTrack(site, tape.songId)))

const artistTapeView = (
  model: PageModel,
  tape: Tape,
  origin: string,
  h: H,
): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const maybeSite = loadedSite(model.sites, origin)
  const ref = toRef(tape)
  const maybeSavedCopy = Record.get(model.downloads, ref)
  const snapshotFromShelf = Array.findFirst(
    shelf.tapes,
    item => item.ref === ref,
  )
  const fallback: TapeSnapshot = Option.match(snapshotFromShelf, {
    onNone: () => ({
      ref,
      title: Option.match(maybeSavedCopy, {
        onNone: () => 'A tape',
        onSome: download => download.title,
      }),
      artist: Option.match(maybeSavedCopy, {
        onNone: () => hostOf(origin),
        onSome: download => download.artist,
      }),
      trackCount: Option.match(maybeSavedCopy, {
        onNone: () => 0,
        onSome: download => download.tracks.length,
      }),
      seenTakes: [],
    }),
    onSome: item => ({
      ref,
      title: item.title,
      artist: item.artist,
      trackCount: item.trackCount,
      seenTakes: item.seenTakes,
    }),
  })

  const seenTakes = Option.match(snapshotFromShelf, {
    onNone: () => [],
    onSome: item => item.seenTakes,
  })
  const unavailable = (kind: string, note: string): TapeContent =>
    Option.match(maybeSavedCopy, {
      onNone: () => ({ kind, snapshot: fallback, rows: [], queue: [], note }),
      onSome: download => ({
        kind,
        snapshot: fallback,
        rows: savedRows(download),
        queue: savedTracks(download),
        note: 'Playing the copy saved on this device.',
      }),
    })

  const content: TapeContent = Option.match(maybeSite, {
    onNone: () => unavailable('Tape', ''),
    onSome: site =>
      Tape.match(tape, {
        Album: ({ albumId }) =>
          Option.match(findAlbum(site, albumId), {
            onNone: () =>
              unavailable(
                'Album',
                'This album isn’t public on the artist’s site any more.',
              ),
            onSome: album => ({
              kind: 'Album',
              snapshot: albumTape(site, album),
              rows: Array.map(album.tracks, track => ({
                key: track.songId,
                title: track.title,
                detail: Option.isSome(track.maybeTakeId) ? '' : 'Coming soon',
                maybeDurationMs: track.maybeDurationMs,
                isPlayable: Option.isSome(track.maybeTakeId),
                origin,
                songId: track.songId,
                maybeSrc: Option.none(),
              })),
              queue: albumQueue(site, album),
              note: '',
            }),
          }),
        Song: ({ songId }) =>
          Option.match(findTrack(site, songId), {
            onNone: () =>
              unavailable(
                'Single',
                'This song isn’t public on the artist’s site any more.',
              ),
            onSome: track => ({
              kind: 'Single',
              snapshot: songTape(site, track),
              rows: [
                {
                  key: track.songId,
                  title: track.title,
                  detail: '',
                  maybeDurationMs: track.maybeDurationMs,
                  isPlayable: Option.isSome(track.maybeTakeId),
                  origin,
                  songId,
                  maybeSrc: Option.none(),
                },
              ],
              queue: songQueue(site, songId),
              note: '',
            }),
          }),
        Evolution: ({ songId }) =>
          Option.match(findTrack(site, songId), {
            onNone: () =>
              unavailable(
                'Evolution',
                'This song isn’t public on the artist’s site any more.',
              ),
            onSome: track =>
              evolutionContent(site, track, origin, ref, fallback, seenTakes),
          }),
        Mix: () => unavailable('Tape', ''),
      }),
  })

  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      jcardView(
        origin,
        false,
        `${content.snapshot.artist} · ${content.snapshot.title}`,
        [
          ...cardHeader(
            content.kind,
            content.snapshot.title,
            h.p(
              [h.Class('mt-1 text-sm text-ink-soft')],
              [
                h.a(
                  [
                    h.Href(siteHref(origin)),
                    h.Class(
                      'underline-offset-4 hover:text-signal hover:underline',
                    ),
                  ],
                  [isolated(content.snapshot.artist, h)],
                ),
                `${collectedDate(model, content.snapshot)}`,
              ],
            ),
            offlineControl(model, content.snapshot, content.queue, h),
            h,
          ),
          offlineNote(model, ref, h),
          siteState(model, origin, h),
          content.note === ''
            ? h.empty
            : h.p([h.Class('mt-3 text-xs text-ink-soft')], [content.note]),
        ],
        content.rows,
        content.queue,
        model,
        h,
      ),
      dockView(
        isPlayerActive,
        [
          playButton(content.queue, h),
          // An Evolution tape remembers the takes shared when it's
          // collected, so the Inbox can tell later ones apart: wait for the
          // artist's site to say which they are.
          collectToggle(
            model,
            content.snapshot,
            h,
            tape._tag !== 'Evolution' || isEvolutionKnown(maybeSite, tape),
          ),
        ],
        h,
      ),
    ],
  )
}

// MIXTAPES

const shareStatus = (share: LinkShare, url: string, h: H): Html =>
  LinkShare.match(share, {
    Idle: () => h.empty,
    Sharing: () => h.empty,
    Shared: () =>
      h.p(
        [h.Role('status'), h.Class('mt-2 text-xs text-ink-soft')],
        ['Shared.'],
      ),
    Copied: () =>
      h.p(
        [h.Role('status'), h.Class('mt-2 text-xs text-ink-soft')],
        [
          'Link copied. Anyone with it can play this mix; nothing is stored anywhere.',
        ],
      ),
    Failed: ({ reason }) =>
      h.div(
        [h.Role('alert'), h.Class('mt-2 text-xs text-signal')],
        [
          reason,
          h.input([
            h.Class('field mt-1 font-mono text-xs'),
            h.Readonly(true),
            h.Value(url),
          ]),
        ],
      ),
  })

export const sharePanel = (
  code: string,
  mix: Mix,
  share: LinkShare,
  h: H,
): Html => {
  const url = `${tapesUrl}${mixLinkHref(code)}`
  return h.details(
    [h.Class('panel mt-4 px-4 py-3')],
    [
      h.summary(
        [h.Class('label cursor-pointer')],
        ['Share as QR code or link'],
      ),
      h.div(
        [h.Class('mt-3 grid gap-4 sm:grid-cols-[12rem_1fr]')],
        [
          qrView(url, `QR code for the mix ${mix.title}`, h),
          h.div(
            [h.Class('flex min-w-0 flex-col gap-2')],
            [
              h.p(
                [h.Class('text-sm text-ink-soft')],
                [
                  'The whole mix lives in this link: song names and sites, nothing else. Whoever opens it streams each song from its artist.',
                ],
              ),
              h.input([
                h.Class('field font-mono text-xs'),
                h.Readonly(true),
                h.AriaLabel('Mix link'),
                h.Value(url),
              ]),
              h.button(
                [
                  h.Type('button'),
                  h.Class('key'),
                  h.Disabled(share._tag === 'Sharing'),
                  h.OnClick(
                    Message.ClickedShareMix({
                      code,
                      title: mix.title || 'A mixtape',
                    }),
                  ),
                ],
                ['↗ Share link'],
              ),
              shareStatus(share, url, h),
            ],
          ),
        ],
      ),
    ],
  )
}

export const mixRows = (model: PageModel, mix: Mix): ReadonlyArray<CardRow> => {
  const saved = savedSongs(model.downloads)
  return Array.map(mixPointers(mix), (pointer, index) => {
    const state = pointerState(model.sites, pointer)
    return {
      key: `${index} ${pointer.origin} ${pointer.songId}`,
      title: pointerTitle(model.sites, pointer, saved),
      detail: `${pointerArtist(model.sites, pointer, saved)}${
        state === 'Teaser'
          ? ' · coming soon'
          : state === 'Gone'
            ? ' · no longer public'
            : ''
      }`,
      maybeDurationMs: Option.flatMap(
        Option.flatMap(loadedSite(model.sites, pointer.origin), site =>
          findTrack(site, pointer.songId),
        ),
        track => track.maybeDurationMs,
      ),
      isPlayable: state === 'Playable' || state === 'Unknown',
      origin: pointer.origin,
      songId: pointer.songId,
      maybeSrc: Option.none(),
    }
  })
}

export const mixCardView = (
  model: PageModel,
  code: string,
  mix: Mix,
  share: LinkShare,
  h: H,
): Html => {
  const { isPlayerActive } = viewContext(model)
  const queue = pointerQueue(
    model.sites,
    mixPointers(mix),
    savedSongs(model.downloads),
  )
  const snapshot = mixTape(code, mix)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      jcardView(
        code,
        true,
        `Mixtape · ${snapshot.title}`,
        [
          ...cardHeader(
            `Mixtape · ${plural(mix.entries.length, 'song', 'songs')}`,
            snapshot.title,
            h.p(
              [h.Class('mt-1 text-sm text-ink-soft')],
              [
                ...(mix.curator === ''
                  ? ['A mixtape']
                  : ['Mixed by ', isolated(mix.curator, h)]),
                ...Array.match(mix.passedBy, {
                  onEmpty: () => [],
                  onNonEmpty: passedBy => [
                    ' · passed on by ',
                    ...Array.intersperse(
                      Array.map(passedBy, name => isolated(name, h)),
                      ' → ',
                    ),
                  ],
                }),
              ],
            ),
            offlineControl(model, snapshot, queue, h),
            h,
          ),
          offlineNote(model, snapshot.ref, h),
        ],
        mixRows(model, mix),
        queue,
        model,
        h,
      ),
      sharePanel(code, mix, share, h),
      dockView(
        isPlayerActive,
        [
          playButton(queue, h),
          collectToggle(model, snapshot, h),
          h.button(
            [
              h.Type('button'),
              h.Class('key flex-1'),
              h.Title('Make your own copy of this mix'),
              h.OnClick(Message.ClickedPassTheAux({ code })),
            ],
            ['Pass the aux'],
          ),
        ],
        h,
      ),
    ],
  )
}

export const tapeView = (model: PageModel, tape: Tape, h: H): Html =>
  Tape.match(tape, {
    Album: ({ origin }) => artistTapeView(model, tape, origin, h),
    Song: ({ origin }) => artistTapeView(model, tape, origin, h),
    Evolution: ({ origin }) => artistTapeView(model, tape, origin, h),
    Mix: ({ code }) =>
      Result.match(fromCode(code), {
        onFailure: reason => badMixView(reason, h),
        onSuccess: mix => mixCardView(model, code, mix, LinkShare.Idle(), h),
      }),
  })

export const badMixView = (reason: string, h: H): Html =>
  h.div(
    [h.Class('mt-6')],
    [
      emptyView(
        'This tape won’t play',
        `${reason} Ask whoever sent it for a fresh link.`,
        h,
        h.a([h.Href(shelfRouter()), h.Class('key')], ['Your shelf']),
      ),
    ],
  )

export const badTapeView = (h: H): Html =>
  badMixView('This isn’t a tape Tapes knows.', h)
