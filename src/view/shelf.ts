// The Shelf and its two siblings: Tapes (the home screen), Following and the
// Library.

import { Array, Option, Record } from 'effect'
import { AsyncData } from 'foldkit'
import { Html, HtmlBuilder } from 'foldkit/html'

import {
  libraryPointers,
  pointerArtist,
  pointerQueue,
  pointerState,
  pointerTitle,
  savedSongs,
} from '../derive'
import { formatBytes, formatDate, plural } from '../format'
import { Message } from '../message'
import { Download } from '../model'
import {
  followingRouter,
  libraryRouter,
  lockerRouter,
  shelfRouter,
  siteHref,
  tapeHref,
} from '../route'
import { hostOf } from '../shared/origin'
import { type Collected } from '../shared/shelf'
import { Tape, parseRef } from '../shared/tapeRef'
import { cassetteView, deckView, dockView, emptyView, heartButton } from '../ui'
import {
  type PageModel,
  isTapePlaying,
  tapeTitle,
  viewContext,
} from './context'
import { dotted, dottedParts } from './dotted'

type H = HtmlBuilder<Message>

// TABS

type ShelfTab = 'Tapes' | 'Following' | 'Library'

const shelfTabs = (active: ShelfTab, model: PageModel, h: H): Html => {
  const { shelf } = viewContext(model)
  const tab = (name: ShelfTab, label: string, count: number, href: string) =>
    h.a(
      [
        h.Href(href),
        h.Class(
          `label flex-1 rounded-md px-2 py-2 text-center transition-colors ${
            active === name ? 'bg-ink text-deck-ink' : 'hover:text-ink'
          }`,
        ),
        ...(active === name ? [h.AriaCurrent('page')] : []),
      ],
      [`${label} ${count}`],
    )
  return h.nav(
    [h.AriaLabel('Shelf'), h.Class('panel mt-3 flex gap-1 p-1')],
    [
      tab('Tapes', 'Tapes', shelf.tapes.length, shelfRouter()),
      tab('Following', 'Artists', shelf.following.length, followingRouter()),
      tab('Library', 'Songs', shelf.library.length, libraryRouter()),
    ],
  )
}

// DECK

const lockerChip = (model: PageModel, h: H): Html =>
  h.a(
    [
      h.Href(lockerRouter()),
      h.Class(
        `chip absolute top-3 right-3 ${model.locker._tag === 'Linked' ? 'text-go' : 'text-deck-dim'}`,
      ),
    ],
    [
      model.locker._tag === 'Linked'
        ? model.locker.sync._tag === 'Syncing'
          ? '◌ Syncing'
          : model.locker.sync._tag === 'Failed'
            ? '! Locker'
            : '● Locker'
        : '○ This device',
    ],
  )

const shelfDeck = (model: PageModel, h: H): Html => {
  const { shelf, maybeCurrentTrack, isPlaying } = viewContext(model)
  return deckView(
    [
      lockerChip(model, h),
      h.div(
        [h.Class('flex items-center gap-4')],
        [
          h.div(
            [h.Class('w-28 shrink-0 sm:w-36')],
            [
              cassetteView(
                {
                  seed: Option.match(maybeCurrentTrack, {
                    onNone: () => 'audetic',
                    onSome: track => track.origin,
                  }),
                  isClear: Option.isNone(maybeCurrentTrack),
                  isPlaying,
                },
                Option.match(maybeCurrentTrack, {
                  onNone: () => 'Side A',
                  onSome: track => track.title,
                }),
                h,
              ),
            ],
          ),
          h.div(
            [h.Class('min-w-0')],
            Option.match(maybeCurrentTrack, {
              onNone: () => [
                h.p([h.Class('label')], ['Your shelf']),
                h.p(
                  [h.Class('mt-1 text-lg text-deck-ink')],
                  [plural(shelf.tapes.length, 'tape', 'tapes')],
                ),
                h.p(
                  [h.Class('text-xs text-deck-dim')],
                  [
                    `${plural(shelf.following.length, 'artist', 'artists')} · ${plural(
                      shelf.library.length,
                      'song',
                      'songs',
                    )} · ${plural(shelf.mixes.length, 'mix', 'mixes')}`,
                  ],
                ),
              ],
              onSome: track => [
                h.p(
                  [h.Class('label text-signal!')],
                  [isPlaying ? '▶ Now playing' : '❚❚ Paused'],
                ),
                h.p(
                  [h.Class('mt-1 truncate text-lg text-deck-ink')],
                  [track.title],
                ),
                h.p(
                  [h.Class('truncate text-xs text-deck-dim')],
                  dotted(track.detail, h),
                ),
              ],
            }),
          ),
        ],
      ),
    ],
    h,
    'pt-9',
  )
}

// TAPES

const tapeCard = (tape: Collected, model: PageModel, h: H): Html => {
  const maybeTape = parseRef(tape.ref)
  const isMix = Option.exists(maybeTape, parsed => parsed._tag === 'Mix')
  const seed = Option.match(maybeTape, {
    onNone: () => tape.ref,
    onSome: parsed =>
      Tape.match(parsed, {
        Album: ({ origin }) => origin,
        Song: ({ origin }) => origin,
        Evolution: ({ origin }) => origin,
        Mix: ({ code }) => code,
      }),
  })
  const kind = Option.match(maybeTape, {
    onNone: () => 'Tape',
    onSome: parsed =>
      Tape.match(parsed, {
        Album: () => 'Album',
        Song: () => 'Single',
        Evolution: () => 'Evolution',
        Mix: () => 'Mixtape',
      }),
  })
  const isOffline = isSavedOffline(model, tape.ref)
  return h.keyed('li')(
    tape.ref,
    [],
    [
      h.a(
        [
          h.Href(tapeHref(tape.ref)),
          h.Class('tape-card block'),
          h.AriaLabel(
            `${tapeTitle(tape)}, ${tape.artist}, ${kind}${isOffline ? ', saved offline' : ''}`,
          ),
        ],
        [
          cassetteView(
            { seed, isClear: isMix, isPlaying: isTapePlaying(model, tape.ref) },
            tapeTitle(tape),
            h,
          ),
          h.p(
            [h.Class('mt-2 truncate text-sm font-medium')],
            [tapeTitle(tape)],
          ),
          h.p(
            [h.Class('truncate text-xs text-ink-soft')],
            [
              isOffline
                ? h.span([h.Title('Saved on this device')], ['⤓ '])
                : h.empty,
              ...dottedParts([tape.artist, kind], h),
            ],
          ),
        ],
      ),
    ],
  )
}

const isSavedOffline = (model: PageModel, ref: string): boolean =>
  Option.exists(
    Record.get(model.downloads, ref),
    download => download._tag === 'Saved',
  )

// OFFLINE: what this device keeps for listening without a connection.

const downloadStatus = (download: Download): ReadonlyArray<string> =>
  Download.match(download, {
    Saving: ({ done, tracks }) => [`Saving ${done}/${tracks.length}…`],
    Saved: ({ bytes, tracks }) => [
      plural(tracks.length, 'song', 'songs'),
      formatBytes(bytes),
    ],
    Failed: ({ done, tracks }) => [`Stopped at ${done}/${tracks.length}`],
  })

const downloadTitle = (download: Download): string =>
  download.title === '' ? 'Untitled' : download.title

const offlinePanel = (model: PageModel, h: H): Html =>
  Array.match(Record.toEntries(model.downloads), {
    onEmpty: () => h.empty,
    onNonEmpty: entries => {
      const totalBytes = Array.reduce(
        entries,
        0,
        (sum, [, download]) => sum + download.bytes,
      )
      return h.section(
        [h.Class('mt-8'), h.AriaLabel('On this device')],
        [
          h.div(
            [h.Class('flex items-baseline justify-between gap-3 px-1')],
            [
              h.h2([h.Class('label')], ['On this device']),
              h.p(
                [h.Class('font-mono text-[11px] text-ink-soft')],
                [`${formatBytes(totalBytes)} · plays offline`],
              ),
            ],
          ),
          h.ul(
            [h.Class('panel mt-2 divide-y divide-paper-dark/70 px-3')],
            Array.map(entries, ([ref, download]) =>
              h.keyed('li')(
                ref,
                [h.Class('flex items-center gap-3 py-2')],
                [
                  h.a(
                    [h.Href(tapeHref(ref)), h.Class('min-w-0 flex-1')],
                    [
                      h.p(
                        [h.Class('truncate text-sm font-medium')],
                        [downloadTitle(download)],
                      ),
                      h.p(
                        [
                          h.Class(
                            'truncate font-mono text-[11px] text-ink-soft',
                          ),
                        ],
                        dottedParts(
                          [download.artist, ...downloadStatus(download)],
                          h,
                        ),
                      ),
                    ],
                  ),
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('chip tap shrink-0 hover:text-signal-ink'),
                      h.AriaLabel(
                        download._tag === 'Saving'
                          ? `Cancel saving ${downloadTitle(download)}`
                          : `Remove ${downloadTitle(download)} from this device`,
                      ),
                      h.OnClick(Message.ClickedRemoveOffline({ ref })),
                    ],
                    [download._tag === 'Saving' ? 'Cancel' : 'Remove'],
                  ),
                ],
              ),
            ),
          ),
        ],
      )
    },
  })

export const shelfView = (model: PageModel, h: H): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      shelfDeck(model, h),
      shelfTabs('Tapes', model, h),
      Array.match(shelf.tapes, {
        onEmpty: () =>
          h.div(
            [h.Class('mt-6')],
            [
              emptyView(
                'An empty shelf',
                'Follow an artist who runs Audetic Takes, then collect their albums and songs as tapes. Their music always streams from their own site.',
                h,
              ),
            ],
          ),
        onNonEmpty: tapes =>
          h.ul(
            [
              h.Class(
                'mt-5 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4',
              ),
            ],
            Array.map(tapes, tape => tapeCard(tape, model, h)),
          ),
      }),
      offlinePanel(model, h),
      dockView(
        isPlayerActive,
        [
          h.a(
            [h.Href(followingRouter()), h.Class('key key-signal flex-1')],
            ['+ Add an artist'],
          ),
        ],
        h,
      ),
    ],
  )
}

// FOLLOWING

const siteStatus = (model: PageModel, origin: string): string =>
  Option.match(Record.get(model.sites, origin), {
    onNone: () => '',
    onSome: data =>
      AsyncData.match(data, {
        onIdle: () => '',
        onLoading: () => 'tuning in…',
        onRefreshing: () => '',
        onStale: () => '',
        onSuccess: () => '',
        onFailure: () => 'offline',
      }),
  })

export const followingView = (
  model: PageModel,
  input: string,
  maybeError: Option.Option<string>,
  h: H,
): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p([h.Class('label')], ['Following']),
          h.p(
            [h.Class('mt-1 text-lg text-deck-ink')],
            [plural(shelf.following.length, 'artist', 'artists')],
          ),
          h.p(
            [h.Class('text-xs text-deck-dim')],
            ['Tapes never tells an artist who follows them.'],
          ),
        ],
        h,
      ),
      shelfTabs('Following', model, h),
      Array.match(shelf.following, {
        onEmpty: () =>
          h.div(
            [h.Class('mt-6')],
            [
              emptyView(
                'Nobody yet',
                'Paste the address of an artist’s Audetic Takes site below, or tap “+ Tapes” on their page.',
                h,
              ),
            ],
          ),
        onNonEmpty: following =>
          h.ul(
            [h.Class('panel mt-4 divide-y divide-paper-dark/70 px-3')],
            Array.map(following, follow =>
              h.keyed('li')(
                follow.origin,
                [h.Class('flex items-center gap-3 py-2.5')],
                [
                  h.a(
                    [
                      h.Href(siteHref(follow.origin)),
                      h.Class('min-w-0 flex-1'),
                    ],
                    [
                      h.p([h.Class('truncate font-medium')], [follow.name]),
                      h.p(
                        [
                          h.Class(
                            'truncate font-mono text-[11px] text-ink-faint',
                          ),
                        ],
                        [
                          `${hostOf(follow.origin)} · since ${formatDate(follow.followedAt)} ${siteStatus(model, follow.origin)}`,
                        ],
                      ),
                    ],
                  ),
                  h.button(
                    [
                      h.Type('button'),
                      h.Class('label px-2 py-2 hover:text-signal'),
                      h.AriaLabel(`Unfollow ${follow.name}`),
                      h.OnClick(
                        Message.ClickedUnfollow({ origin: follow.origin }),
                      ),
                    ],
                    ['Unfollow'],
                  ),
                ],
              ),
            ),
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.form(
            [
              h.Class('flex w-full flex-col gap-1'),
              h.OnSubmit(Message.SubmittedSiteInput()),
            ],
            [
              h.div(
                [h.Class('flex gap-2')],
                [
                  h.input([
                    h.Type('url'),
                    h.Class('field flex-1'),
                    h.Placeholder('Paste an artist’s site, e.g. wrens.example'),
                    h.AriaLabel('Artist site address'),
                    h.Autocapitalize('none'),
                    h.Autocomplete('url'),
                    h.InputMode('url'),
                    h.Value(input),
                    h.OnInput(value => Message.UpdatedSiteInput({ value })),
                  ]),
                  h.button(
                    [h.Type('submit'), h.Class('key key-signal')],
                    ['Open'],
                  ),
                ],
              ),
              Option.match(maybeError, {
                onNone: () => h.empty,
                onSome: error =>
                  h.p(
                    [h.Role('alert'), h.Class('text-xs text-signal')],
                    [error],
                  ),
              }),
            ],
          ),
        ],
        h,
      ),
    ],
  )
}

// LIBRARY

export const libraryView = (model: PageModel, h: H): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const pointers = libraryPointers(shelf)
  const savedCopies = savedSongs(model.downloads)
  const queue = pointerQueue(model.sites, pointers, savedCopies)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p([h.Class('label')], ['Library']),
          h.p(
            [h.Class('mt-1 text-lg text-deck-ink')],
            [plural(shelf.library.length, 'saved song', 'saved songs')],
          ),
          h.p(
            [h.Class('text-xs text-deck-dim')],
            ['Every song streams from its artist’s own site.'],
          ),
        ],
        h,
      ),
      shelfTabs('Library', model, h),
      Array.match(pointers, {
        onEmpty: () =>
          h.div(
            [h.Class('mt-6')],
            [
              emptyView(
                'No songs saved',
                'Tap ♡ next to any song on an artist’s page to keep it here.',
                h,
              ),
            ],
          ),
        onNonEmpty: saved =>
          h.ol(
            [h.Class('panel mt-4 divide-y divide-paper-dark/70 px-3')],
            Array.map(saved, (pointer, index) => {
              const state = pointerState(model.sites, pointer)
              const title = pointerTitle(model.sites, pointer, savedCopies)
              const queueIndex = Array.findFirstIndex(
                queue,
                track =>
                  track.origin === pointer.origin &&
                  track.songId === pointer.songId,
              )
              return h.keyed('li')(
                `${pointer.origin} ${pointer.songId}`,
                [h.Class('flex items-center gap-2 py-1.5')],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class(
                        'group flex min-w-0 flex-1 items-center gap-3 py-1.5 text-left disabled:opacity-60',
                      ),
                      h.Disabled(Option.isNone(queueIndex)),
                      h.OnClick(
                        Message.ClickedPlay({
                          queue,
                          startIndex: Option.getOrElse(queueIndex, () => 0),
                        }),
                      ),
                    ],
                    [
                      h.span(
                        [
                          h.Class(
                            'w-6 font-mono text-xs text-ink-faint group-hover:text-signal',
                          ),
                        ],
                        [String(index + 1).padStart(2, '0')],
                      ),
                      h.span(
                        [h.Class('min-w-0 flex-1')],
                        [
                          h.span(
                            [h.Class('block truncate group-hover:text-signal')],
                            [title],
                          ),
                          h.span(
                            [h.Class('block truncate text-xs text-ink-soft')],
                            [
                              `${pointerArtist(model.sites, pointer, savedCopies)}${
                                state === 'Teaser'
                                  ? ' · coming soon'
                                  : state === 'Gone'
                                    ? ' · no longer public'
                                    : ''
                              }`,
                            ],
                          ),
                        ],
                      ),
                    ],
                  ),
                  heartButton(
                    true,
                    title,
                    Message.ClickedUnsaveSong({
                      origin: pointer.origin,
                      songId: pointer.songId,
                    }),
                    h,
                  ),
                ],
              )
            }),
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key key-signal flex-1'),
              h.Disabled(Array.isReadonlyArrayEmpty(queue)),
              h.OnClick(Message.ClickedPlay({ queue, startIndex: 0 })),
            ],
            ['▶ Play all'],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('key flex-1'),
              h.Disabled(Array.isReadonlyArrayEmpty(pointers)),
              h.OnClick(
                Message.ClickedNewMix({
                  songs: Array.map(pointers, pointer => ({
                    site: pointer.origin,
                    song: pointer.songId,
                  })),
                }),
              ),
            ],
            ['Make a mix'],
          ),
        ],
        h,
      ),
    ],
  )
}
