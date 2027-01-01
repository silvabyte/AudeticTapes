// Inbox: what the artists a fan follows have released lately, and what they
// have coming. Read live from their sites; nothing is pushed to Tapes.

import { Array, Option } from 'effect'
import { Html, HtmlBuilder } from 'foldkit/html'

import {
  type InboxItem,
  evolutionQueue,
  inboxItems,
  loadedSite,
  songQueue,
} from '../derive'
import { formatDate, plural } from '../format'
import { Message } from '../message'
import { followingRouter, siteHref, tapeHref } from '../route'
import { hostOf } from '../shared/origin'
import { Tape, toRef } from '../shared/tapeRef'
import { findTrack, takeAudioUrl } from '../site'
import { deckView, dockView, emptyView, sectionTitle } from '../ui'
import { type PageModel, isSongPlaying, viewContext } from './context'
import { dottedParts } from './dotted'

type H = HtmlBuilder<Message>

const itemKey = (item: InboxItem): string =>
  Option.match(item.maybeTake, {
    onNone: () => `${item.origin} ${item.songId}`,
    onSome: take => `${item.origin} ${item.songId} ${take.takeId}`,
  })

// A new Evolution take plays from that take on through the rest of the tape.
const itemQueue = (model: PageModel, item: InboxItem) =>
  Option.match(loadedSite(model.sites, item.origin), {
    onNone: () => ({ queue: [], startIndex: 0 }),
    onSome: site =>
      Option.match(item.maybeTake, {
        onNone: () => ({ queue: songQueue(site, item.songId), startIndex: 0 }),
        onSome: take =>
          Option.match(findTrack(site, item.songId), {
            onNone: () => ({ queue: [], startIndex: 0 }),
            onSome: track => {
              const queue = evolutionQueue(site, track)
              return {
                queue,
                startIndex: Option.getOrElse(
                  Array.findFirstIndex(
                    queue,
                    queued =>
                      queued.src === takeAudioUrl(site.origin, take.takeId),
                  ),
                  () => 0,
                ),
              }
            },
          }),
      }),
  })

const playButton = (model: PageModel, item: InboxItem, h: H): Html => {
  const { queue, startIndex } = itemQueue(model, item)
  const isNowPlaying =
    Option.isNone(item.maybeTake) &&
    isSongPlaying(model, item.origin, item.songId)
  return Array.isReadonlyArrayNonEmpty(queue)
    ? h.button(
        [
          h.Type('button'),
          h.Class(
            `key size-10 shrink-0 px-0 ${isNowPlaying ? 'key-signal' : ''}`,
          ),
          h.AriaLabel(
            isNowPlaying ? `Now playing: ${item.title}` : `Play ${item.title}`,
          ),
          h.OnClick(Message.ClickedPlay({ queue, startIndex })),
        ],
        [isNowPlaying ? '♪' : '▶'],
      )
    : h.empty
}

const itemHref = (item: InboxItem): string =>
  Option.match(item.maybeTake, {
    onNone: () => siteHref(item.origin, Option.some(item.songId)),
    onSome: () =>
      tapeHref(
        toRef(Tape.Evolution({ origin: item.origin, songId: item.songId })),
      ),
  })

const itemRow = (model: PageModel, item: InboxItem, h: H): Html =>
  h.keyed('li')(
    itemKey(item),
    [h.Class('flex items-center gap-3 py-2.5')],
    [
      h.span(
        [
          h.Class(
            `size-2 shrink-0 rounded-full ${item.isUnread ? 'bg-signal' : 'bg-transparent'}`,
          ),
          ...(item.isUnread ? [h.AriaLabel('New')] : [h.AriaHidden(true)]),
        ],
        [],
      ),
      h.a(
        [h.Href(itemHref(item)), h.Class('min-w-0 flex-1')],
        [
          h.p(
            [
              h.Class(
                `truncate ${item.isUnread ? 'font-semibold' : 'font-medium'}`,
              ),
            ],
            [item.title],
          ),
          h.p(
            [h.Class('truncate font-mono text-[11px] text-ink-faint')],
            dottedParts(
              [
                item.artist,
                Option.match(item.maybeReleasedAt, {
                  onNone: () => hostOf(item.origin),
                  onSome: formatDate,
                }),
              ],
              h,
            ),
          ),
        ],
      ),
      item.kind === 'ComingSoon'
        ? h.span([h.Class('chip text-ink-soft')], ['Soon'])
        : playButton(model, item, h),
    ],
  )

const itemList = (
  model: PageModel,
  items: ReadonlyArray<InboxItem>,
  h: H,
): Html =>
  h.ul(
    [h.Class('panel divide-y divide-paper-dark/70 px-3')],
    Array.map(items, item => itemRow(model, item, h)),
  )

export const inboxView = (model: PageModel, h: H): Html => {
  const { shelf, isPlayerActive } = viewContext(model)
  const items = inboxItems(shelf, model.sites)
  const released = Array.filter(items, item => item.kind !== 'ComingSoon')
  const comingSoon = Array.filter(items, item => item.kind === 'ComingSoon')
  const unread = Array.length(Array.filter(released, item => item.isUnread))
  return h.div(
    [h.Class('flex flex-1 flex-col')],
    [
      deckView(
        [
          h.p([h.Class('label')], ['Inbox']),
          h.p(
            [h.Class('mt-1 text-lg text-deck-ink')],
            [unread === 0 ? 'All caught up' : `${unread} new`],
          ),
          h.p(
            [h.Class('text-xs text-deck-dim')],
            [
              `Read live from ${plural(shelf.following.length, 'artist site', 'artist sites')}. Nobody sends you anything.`,
            ],
          ),
        ],
        h,
      ),
      Array.match(items, {
        onEmpty: () =>
          h.div(
            [h.Class('mt-6')],
            [
              Array.isReadonlyArrayNonEmpty(shelf.following)
                ? emptyView(
                    'Quiet for now',
                    'Nothing new from the artists you follow in the last month. Refresh any time; Tapes reads their sites directly.',
                    h,
                  )
                : emptyView(
                    'Follow someone first',
                    'New songs from the artists you follow land here.',
                    h,
                    h.a(
                      [h.Href(followingRouter()), h.Class('key key-signal')],
                      ['+ Add an artist'],
                    ),
                  ),
            ],
          ),
        onNonEmpty: () =>
          h.div(
            [],
            [
              Array.match(released, {
                onEmpty: () => h.empty,
                onNonEmpty: rows =>
                  h.div(
                    [],
                    [sectionTitle('Out now', h), itemList(model, rows, h)],
                  ),
              }),
              Array.match(comingSoon, {
                onEmpty: () => h.empty,
                onNonEmpty: rows =>
                  h.div(
                    [],
                    [sectionTitle('Coming soon', h), itemList(model, rows, h)],
                  ),
              }),
            ],
          ),
      }),
      dockView(
        isPlayerActive,
        [
          h.button(
            [
              h.Type('button'),
              h.Class('key flex-1'),
              h.OnClick(Message.ClickedRefreshSites()),
            ],
            ['↻ Refresh'],
          ),
          h.button(
            [
              h.Type('button'),
              h.Class('key key-signal flex-1'),
              h.Disabled(unread === 0),
              h.OnClick(Message.ClickedMarkInboxRead()),
            ],
            ['✓ Mark all read'],
          ),
        ],
        h,
      ),
    ],
  )
}
