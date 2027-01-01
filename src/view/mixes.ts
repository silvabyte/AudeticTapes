// Mixes: the fan's own mixtapes and the ones they collected, and the mix
// editor ("pass the aux" opens it on a copy of someone else's mix).

import { Array, Option, Result } from 'effect'
import { Html, HtmlBuilder } from 'foldkit/html'

import {
  type SavedSongs,
  type SongPointer,
  libraryPointers,
  mixPointers,
  pointerArtist,
  pointerState,
  pointerTitle,
  savedSongs,
} from '../derive'
import { formatDate, plural } from '../format'
import { Message } from '../message'
import { type LinkShare } from '../model'
import { libraryRouter, mixEditorRouter, tapeHref } from '../route'
import {
  MAX_CURATOR_LENGTH,
  MAX_ENTRIES,
  MAX_TITLE_LENGTH,
  type Mix,
  fromCode,
  toCode,
} from '../shared/mix'
import { Tape, parseRef, toRef } from '../shared/tapeRef'
import {
  cassetteView,
  deckView,
  dockView,
  emptyView,
  sectionTitle,
} from '../ui'
import { type PageModel, viewContext } from './context'
import { dotted } from './dotted'
import { sharePanel } from './tape'

type H = HtmlBuilder<Message>

const mixTitle = (mix: Mix): string =>
  mix.title === '' ? 'Untitled mix' : mix.title

const mixCard = (
  key: string,
  href: string,
  mix: Mix,
  meta: string,
  h: H,
): Html =>
  h.keyed('li')(
    key,
    [],
    [
      h.a(
        [h.Href(href), h.Class('tape-card block')],
        [
          cassetteView(
            { seed: key, isClear: true, isPlaying: false },
            mixTitle(mix),
            h,
          ),
          h.p([h.Class('marker mt-2 truncate text-lg')], [mixTitle(mix)]),
          h.p([h.Class('truncate text-xs text-ink-soft')], dotted(meta, h)),
        ],
      ),
    ],
  )

export const mixesView = (model: PageModel, h: H): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const own = Array.getSomes(
    Array.map(shelf.mixes, ownMix =>
      Result.match(fromCode(ownMix.code), {
        onFailure: () => Option.none(),
        onSuccess: mix => Option.some({ ownMix, mix }),
      }),
    ),
  )
  const collected = Array.getSomes(
    Array.map(shelf.tapes, tape =>
      Option.flatMap(parseRef(tape.ref), parsed =>
        parsed._tag === 'Mix'
          ? Result.match(fromCode(parsed.code), {
              onFailure: () => Option.none(),
              onSuccess: mix =>
                Option.some({
                  ref: tape.ref,
                  mix,
                  collectedAt: tape.collectedAt,
                }),
            })
          : Option.none(),
      ),
    ),
  )
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p([h.Class('label')], ['Mixtapes']),
          h.p(
            [h.Class('mt-1 text-lg text-deck-ink')],
            [
              `${plural(own.length, 'mix', 'mixes')} made · ${collected.length} collected`,
            ],
          ),
          h.p(
            [h.Class('text-xs text-deck-dim')],
            ['A mix is a link: send it, print its QR, and anyone can play it.'],
          ),
        ],
        h,
      ),
      sectionTitle('Made by you', h),
      Array.match(own, {
        onEmpty: () =>
          emptyView(
            'No mixes yet',
            'Save songs with ♡ on artists’ pages, then make a mix from your Library. Mixes can cross artists.',
            h,
            h.a(
              [h.Href(libraryRouter()), h.Class('key')],
              ['Open your Library'],
            ),
          ),
        onNonEmpty: mixes =>
          h.ul(
            [
              h.Class(
                'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4',
              ),
            ],
            Array.map(mixes, ({ ownMix, mix }) =>
              mixCard(
                ownMix.mixId,
                mixEditorRouter({ maybeMixId: Option.some(ownMix.mixId) }),
                mix,
                `${plural(mix.entries.length, 'song', 'songs')} · ${formatDate(ownMix.updatedAt)}`,
                h,
              ),
            ),
          ),
      }),
      Array.match(collected, {
        onEmpty: () => h.empty,
        onNonEmpty: mixes =>
          h.section(
            [],
            [
              sectionTitle('Collected', h),
              h.ul(
                [
                  h.Class(
                    'grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4',
                  ),
                ],
                Array.map(mixes, ({ ref, mix, collectedAt }) =>
                  mixCard(
                    ref,
                    tapeHref(ref),
                    mix,
                    `${mix.curator === '' ? 'A mixtape' : mix.curator} · ${formatDate(collectedAt)}`,
                    h,
                  ),
                ),
              ),
            ],
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key key-signal flex-1'),
              h.OnClick(Message.ClickedNewMix({ songs: [] })),
            ],
            ['+ New mix'],
          ),
        ],
        h,
      ),
    ],
  )
}

// EDITOR

const entryRow = (
  model: PageModel,
  saved: SavedSongs,
  pointer: SongPointer,
  index: number,
  count: number,
  h: H,
): Html => {
  const state = pointerState(model.sites, pointer)
  const title = pointerTitle(model.sites, pointer, saved)
  return h.keyed('li')(
    `${index} ${pointer.origin} ${pointer.songId}`,
    [h.Class('flex items-center gap-1 py-1.5')],
    [
      h.span(
        [h.Class('w-6 font-mono text-xs text-ink-faint')],
        [String(index + 1).padStart(2, '0')],
      ),
      h.div(
        [h.Class('min-w-0 flex-1')],
        [
          h.p([h.Class('truncate')], [title]),
          h.p(
            [h.Class('truncate text-xs text-ink-soft')],
            [
              `${pointerArtist(model.sites, pointer, saved)}${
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
      h.button(
        [
          h.Type('button'),
          h.Class('key size-9 px-0'),
          h.AriaLabel(`Move ${title} up`),
          h.Disabled(index === 0),
          h.OnClick(Message.ClickedMoveInMix({ index, offset: -1 })),
        ],
        ['↑'],
      ),
      h.button(
        [
          h.Type('button'),
          h.Class('key size-9 px-0'),
          h.AriaLabel(`Move ${title} down`),
          h.Disabled(index === count - 1),
          h.OnClick(Message.ClickedMoveInMix({ index, offset: 1 })),
        ],
        ['↓'],
      ),
      h.button(
        [
          h.Type('button'),
          h.Class('key size-9 px-0'),
          h.AriaLabel(`Remove ${title}`),
          h.OnClick(Message.ClickedRemoveFromMix({ index })),
        ],
        ['✕'],
      ),
    ],
  )
}

export const mixEditorView = (
  model: PageModel,
  maybeMixId: Option.Option<string>,
  draft: Mix,
  isDirty: boolean,
  share: LinkShare,
  h: H,
): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const saved = savedSongs(model.downloads)
  const inMix = (origin: string, songId: string) =>
    Array.some(
      draft.entries,
      entry => entry.site === origin && entry.song === songId,
    )
  const addable = Array.filter(
    libraryPointers(shelf),
    pointer => !inMix(pointer.origin, pointer.songId),
  )
  const isFull = draft.entries.length >= MAX_ENTRIES
  const code = toCode(draft)
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p(
            [h.Class('label')],
            [Option.isSome(maybeMixId) ? 'Your mix' : 'New mix'],
          ),
          h.input([
            h.Class(
              'marker mt-1 w-full bg-transparent text-3xl text-deck-ink placeholder:text-deck-dim focus:outline-none',
            ),
            h.Placeholder('Name your mix'),
            h.AriaLabel('Mix title'),
            h.Maxlength(MAX_TITLE_LENGTH),
            h.Value(draft.title),
            h.OnInput(value => Message.UpdatedMixTitle({ value })),
          ]),
          h.label(
            [h.Class('mt-2 flex items-center gap-2 text-xs text-deck-dim')],
            [
              'Mixed by',
              h.input([
                h.Class(
                  'min-w-0 flex-1 border-b border-deck-dim/40 bg-transparent py-1 text-deck-ink focus:border-signal focus:outline-none',
                ),
                h.Placeholder('your name (optional)'),
                h.Maxlength(MAX_CURATOR_LENGTH),
                h.Value(draft.curator),
                h.OnInput(value => Message.UpdatedMixCurator({ value })),
              ]),
            ],
          ),
          Array.isReadonlyArrayEmpty(draft.passedBy)
            ? h.empty
            : h.p(
                [h.Class('mt-2 text-xs text-deck-dim')],
                [`Passed on by ${Array.join(draft.passedBy, ' → ')}`],
              ),
        ],
        h,
      ),
      sectionTitle(
        `Side A · ${plural(draft.entries.length, 'song', 'songs')}`,
        h,
        isFull
          ? h.span([h.Class('label text-signal')], [`Full (${MAX_ENTRIES})`])
          : h.empty,
      ),
      Array.match(draft.entries, {
        onEmpty: () =>
          h.p(
            [h.Class('panel px-4 py-6 text-center text-sm text-ink-soft')],
            ['Add songs from your Library below.'],
          ),
        onNonEmpty: entries =>
          h.ol(
            [h.Class('panel divide-y divide-paper-dark/70 px-3')],
            Array.map(mixPointers({ ...draft, entries }), (pointer, index) =>
              entryRow(model, saved, pointer, index, entries.length, h),
            ),
          ),
      }),
      sectionTitle('Add from your Library', h),
      Array.match(addable, {
        onEmpty: () =>
          h.p(
            [h.Class('text-sm text-ink-soft')],
            [
              Array.isReadonlyArrayEmpty(shelf.library)
                ? 'Save songs with ♡ on an artist’s page and they show up here.'
                : 'Every saved song is already in this mix.',
            ],
          ),
        onNonEmpty: pointers =>
          h.ul(
            [h.Class('panel divide-y divide-paper-dark/70 px-3')],
            Array.map(pointers, pointer =>
              h.keyed('li')(
                `${pointer.origin} ${pointer.songId}`,
                [],
                [
                  h.button(
                    [
                      h.Type('button'),
                      h.Class(
                        'group flex w-full items-center gap-3 py-2 text-left disabled:opacity-50',
                      ),
                      h.Disabled(isFull),
                      h.OnClick(
                        Message.ClickedAddToMix({
                          site: pointer.origin,
                          song: pointer.songId,
                        }),
                      ),
                    ],
                    [
                      h.span([h.Class('w-6 text-signal')], ['+']),
                      h.span(
                        [h.Class('min-w-0 flex-1')],
                        [
                          h.span(
                            [h.Class('block truncate group-hover:text-signal')],
                            [pointerTitle(model.sites, pointer, saved)],
                          ),
                          h.span(
                            [h.Class('block truncate text-xs text-ink-soft')],
                            [pointerArtist(model.sites, pointer, saved)],
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
      }),
      Option.isSome(maybeMixId) &&
      !isDirty &&
      Array.isReadonlyArrayNonEmpty(draft.entries)
        ? sharePanel(code, draft, share, h)
        : h.empty,
      Option.match(maybeMixId, {
        onNone: () => h.empty,
        onSome: mixId =>
          h.div(
            [h.Class('mt-6 flex justify-between gap-2')],
            [
              h.a(
                [
                  h.Href(tapeHref(toRef(Tape.Mix({ code })))),
                  h.Class('label hover:text-signal'),
                ],
                ['Open as a tape →'],
              ),
              h.button(
                [
                  h.Type('button'),
                  h.Class('label hover:text-signal'),
                  h.OnClick(Message.ClickedDeleteMix({ mixId })),
                ],
                ['Delete mix'],
              ),
            ],
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key key-signal flex-1'),
              h.Disabled(!isDirty || Array.isReadonlyArrayEmpty(draft.entries)),
              h.OnClick(Message.ClickedSaveMix()),
            ],
            [isDirty || Option.isNone(maybeMixId) ? 'Save mix' : '✓ Saved'],
          ),
        ],
        h,
      ),
    ],
  )
}
