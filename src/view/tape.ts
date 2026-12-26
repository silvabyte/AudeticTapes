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
  loadedSite,
  mixPointers,
  mixTape,
  pointerArtist,
  pointerQueue,
  pointerState,
  pointerTitle,
  shellHue,
  songQueue,
  songTape,
} from '../derive'
import { formatDate, formatDuration, indexLabel, plural } from '../format'
import { Message } from '../message'
import { LinkShare, type Model } from '../model'
import { type Track } from '../player'
import { mixLinkHref, shelfRouter, siteHref } from '../route'
import { type Mix, fromCode } from '../shared/mix'
import { hostOf } from '../shared/origin'
import { isCollected } from '../shared/shelf'
import { Tape, toRef } from '../shared/tapeRef'
import { findAlbum, findTrack } from '../site'
import { dockView, emptyView, qrView } from '../ui'
import { viewContext } from './context'

type H = HtmlBuilder<Message>

interface CardRow {
  readonly key: string
  readonly title: string
  readonly detail: string
  readonly maybeDurationMs: Option.Option<number>
  readonly isPlayable: boolean
  readonly origin: string
  readonly songId: string
}

const jcardView = (
  seed: string,
  isClear: boolean,
  spine: string,
  header: ReadonlyArray<Html>,
  rows: ReadonlyArray<CardRow>,
  queue: ReadonlyArray<Track>,
  model: Model,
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
              const startIndex = Array.findFirstIndex(
                queue,
                track =>
                  track.origin === row.origin && track.songId === row.songId,
              )
              const isNow =
                isPlaying &&
                Option.exists(
                  maybeCurrentTrack,
                  track =>
                    track.origin === row.origin && track.songId === row.songId,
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
                                [row.detail],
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
  h: H,
): ReadonlyArray<Html> => [
  h.p([h.Class('label')], [kind]),
  h.h1([h.Class('marker mt-1 text-3xl leading-tight break-words')], [title]),
  byline,
]

const collectToggle = (model: Model, snapshot: TapeSnapshot, h: H): Html => {
  const { shelf } = viewContext(model)
  const collected = isCollected(shelf, snapshot.ref)
  return h.button(
    [
      h.Type('button'),
      h.Class(`key flex-1 ${collected ? '' : 'key-signal'}`),
      h.AriaPressed(collected ? 'true' : 'false'),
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

const collectedDate = (model: Model, snapshot: TapeSnapshot): string =>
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

const siteState = (model: Model, origin: string, h: H): Html =>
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

// ARTIST TAPES

const artistTapeView = (
  model: Model,
  tape: Tape,
  origin: string,
  h: H,
): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const maybeSite = loadedSite(model.sites, origin)
  const ref = toRef(tape)
  const snapshotFromShelf = Array.findFirst(
    shelf.tapes,
    item => item.ref === ref,
  )
  const fallback: TapeSnapshot = Option.match(snapshotFromShelf, {
    onNone: () => ({
      ref,
      title: 'A tape',
      artist: hostOf(origin),
      trackCount: 0,
    }),
    onSome: item => ({
      ref,
      title: item.title,
      artist: item.artist,
      trackCount: item.trackCount,
    }),
  })

  const content: {
    readonly kind: string
    readonly snapshot: TapeSnapshot
    readonly rows: ReadonlyArray<CardRow>
    readonly queue: ReadonlyArray<Track>
    readonly note: string
  } = Option.match(maybeSite, {
    onNone: () => ({
      kind: 'Tape',
      snapshot: fallback,
      rows: [],
      queue: [],
      note: '',
    }),
    onSome: site =>
      Tape.match(tape, {
        Album: ({ albumId }) =>
          Option.match(findAlbum(site, albumId), {
            onNone: () => ({
              kind: 'Album',
              snapshot: fallback,
              rows: [],
              queue: [],
              note: 'This album isn’t public on the artist’s site any more.',
            }),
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
              })),
              queue: albumQueue(site, album),
              note: '',
            }),
          }),
        Song: ({ songId }) =>
          Option.match(findTrack(site, songId), {
            onNone: () => ({
              kind: 'Single',
              snapshot: fallback,
              rows: [],
              queue: [],
              note: 'This song isn’t public on the artist’s site any more.',
            }),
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
                },
              ],
              queue: songQueue(site, songId),
              note: '',
            }),
          }),
        Evolution: ({ songId }) =>
          Option.match(findTrack(site, songId), {
            onNone: () => ({
              kind: 'Evolution',
              snapshot: fallback,
              rows: [],
              queue: [],
              note: 'This song isn’t public on the artist’s site any more.',
            }),
            onSome: track => ({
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
                  songId,
                },
              ],
              queue: songQueue(site, songId),
              note: site.evolution
                ? ''
                : 'The demo takes behind this song appear here, TK 01 onwards, once the artist shares them.',
            }),
          }),
        Mix: () => ({
          kind: 'Tape',
          snapshot: fallback,
          rows: [],
          queue: [],
          note: '',
        }),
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
                  [content.snapshot.artist],
                ),
                `${collectedDate(model, content.snapshot)}`,
              ],
            ),
            h,
          ),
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
          collectToggle(model, content.snapshot, h),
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

export const mixRows = (model: Model, mix: Mix): ReadonlyArray<CardRow> =>
  Array.map(mixPointers(mix), (pointer, index) => {
    const state = pointerState(model.sites, pointer)
    return {
      key: `${index} ${pointer.origin} ${pointer.songId}`,
      title: pointerTitle(model.sites, pointer),
      detail: `${pointerArtist(model.sites, pointer)}${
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
    }
  })

export const mixCardView = (
  model: Model,
  code: string,
  mix: Mix,
  share: LinkShare,
  h: H,
): Html => {
  const { isPlayerActive } = viewContext(model)
  const queue = pointerQueue(model.sites, mixPointers(mix))
  const snapshot = mixTape(code, mix)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      jcardView(
        code,
        true,
        `Mixtape · ${snapshot.title}`,
        cardHeader(
          `Mixtape · ${plural(mix.entries.length, 'song', 'songs')}`,
          snapshot.title,
          h.p(
            [h.Class('mt-1 text-sm text-ink-soft')],
            [
              mix.curator === '' ? 'A mixtape' : `Mixed by ${mix.curator}`,
              Array.isReadonlyArrayEmpty(mix.passedBy)
                ? ''
                : ` · passed on by ${Array.join(mix.passedBy, ' → ')}`,
            ],
          ),
          h,
        ),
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

export const tapeView = (model: Model, tape: Tape, h: H): Html =>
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
