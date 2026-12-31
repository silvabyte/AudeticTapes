// The frame every screen sits in: the header nav, the notice line, the page
// and the player bar.

import { Match } from 'effect'
import { Document, Html, HtmlBuilder, createLazy } from 'foldkit/html'

import { unreadCount } from '../derive'
import { Message } from '../message'
import { MixLinkState, type Model, Page } from '../model'
import * as Player from '../player'
import {
  exploreRouter,
  inboxRouter,
  lockerRouter,
  mixesRouter,
  shelfRouter,
} from '../route'
import { noticeView } from '../ui'
import { type PageModel, viewContext } from './context'
import { exploreView } from './explore'
import { inboxView } from './inbox'
import { lockerView } from './locker'
import { mixEditorView, mixesView } from './mixes'
import { followingView, libraryView, shelfView } from './shelf'
import { badSiteView, siteView } from './site'
import { badMixView, badTapeView, mixCardView, tapeView } from './tape'

type H = HtmlBuilder<Message>

// NAV

const navLink = (
  label: string,
  href: string,
  isActive: boolean,
  h: H,
  badge: Html = h.empty,
): Html =>
  h.a(
    [
      h.Href(href),
      h.Class(
        `label relative flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1.5 tracking-[0.08em] transition-colors hover:text-ink min-[400px]:px-2 min-[400px]:tracking-[0.12em] sm:px-2.5 ${
          isActive ? 'bg-ink text-deck-ink hover:text-deck-ink' : ''
        }`,
      ),
      ...(isActive ? [h.AriaCurrent('page')] : []),
    ],
    [label, badge],
  )

const unreadBadge = (count: number, h: H): Html =>
  count === 0
    ? h.empty
    : h.span(
        [
          h.Class(
            'rounded-full bg-signal px-1.5 text-[10px] leading-4 font-bold text-white',
          ),
          h.AriaLabel(`${count} new`),
        ],
        [count > 99 ? '99+' : `${count}`],
      )

const navView = (model: Model, h: H): Html => {
  const { shelf } = viewContext(model)
  const route = model.route
  const isShelf =
    route._tag === 'Shelf' ||
    route._tag === 'Following' ||
    route._tag === 'Library' ||
    route._tag === 'Tape'
  const isMixes =
    route._tag === 'Mixes' ||
    route._tag === 'MixEditor' ||
    route._tag === 'MixLink'
  return h.header(
    [
      h.Class(
        'no-print sticky top-0 z-20 border-b border-paper-dark/70 bg-paper/90 pt-[env(safe-area-inset-top)] backdrop-blur',
      ),
    ],
    [
      h.nav(
        [
          h.AriaLabel('Main'),
          h.Class(
            'mx-auto flex max-w-5xl items-center gap-0.5 overflow-x-auto px-3 py-2.5 min-[400px]:gap-1 sm:gap-2 sm:px-4',
          ),
        ],
        [
          h.a(
            [
              h.Href(shelfRouter()),
              h.Class(
                'marker mr-auto shrink-0 pr-1 text-lg text-ink min-[400px]:pr-2 min-[400px]:text-xl',
              ),
              h.AriaLabel('Audetic Tapes, your shelf'),
            ],
            ['Tapes'],
          ),
          navLink('Shelf', shelfRouter(), isShelf, h),
          navLink(
            'Inbox',
            inboxRouter(),
            route._tag === 'Inbox',
            h,
            unreadBadge(unreadCount(shelf, model.sites), h),
          ),
          navLink('Mixes', mixesRouter(), isMixes, h),
          navLink('Explore', exploreRouter(), route._tag === 'Explore', h),
          navLink(
            model.locker._tag === 'Linked' ? 'Locker ●' : 'Locker',
            lockerRouter(),
            route._tag === 'Locker',
            h,
          ),
        ],
      ),
    ],
  )
}

// PAGES

const notFoundView = (h: H): Html =>
  h.div(
    [
      h.Class(
        'flex flex-1 flex-col items-center justify-center gap-4 py-16 text-center',
      ),
    ],
    [
      h.p([h.Class('marker text-4xl')], ['Side C?']),
      h.p(
        [h.Class('max-w-sm text-sm text-ink-soft')],
        ['There’s nothing recorded at this address.'],
      ),
      h.a(
        [h.Href(shelfRouter()), h.Class('key key-signal')],
        ['Back to your shelf'],
      ),
    ],
  )

const startingView = (h: H): Html =>
  h.p(
    [h.Class('label py-16 text-center'), h.AriaLive('polite')],
    ['Rewinding…'],
  )

const pageView = (model: PageModel, h: H): Html =>
  Page.match(model.page, {
    Starting: () => startingView(h),
    Shelf: () => shelfView(model, h),
    Following: ({ input, maybeError }) =>
      followingView(model, input, maybeError, h),
    Library: () => libraryView(model, h),
    Inbox: () => inboxView(model, h),
    Explore: () => exploreView(model, h),
    Mixes: () => mixesView(model, h),
    Site: ({ origin, maybeSongId }) => siteView(model, origin, maybeSongId, h),
    BadSite: ({ input }) => badSiteView(input, h),
    Tape: ({ tape }) => tapeView(model, tape, h),
    BadTape: () => badTapeView(h),
    MixLink: ({ state, share }) =>
      MixLinkState.match(state, {
        Ok: ({ code, mix }) => mixCardView(model, code, mix, share, h),
        Bad: ({ reason }) => badMixView(reason, h),
      }),
    MixEditor: ({ maybeMixId, draft, isDirty, share }) =>
      mixEditorView(model, maybeMixId, draft, isDirty, share, h),
    Locker: ({ flow, codeInput }) => lockerView(model, flow, codeInput, h),
    NotFound: () => notFoundView(h),
  })

const pageTitle = (model: Model): string =>
  Match.value(model.page).pipe(
    Match.tagsExhaustive({
      Starting: () => 'Your shelf',
      Shelf: () => 'Your shelf',
      Following: () => 'Following',
      Library: () => 'Library',
      Inbox: () => 'Inbox',
      Explore: () => 'Explore',
      Mixes: () => 'Mixes',
      Site: () => 'Artist',
      BadSite: () => 'Can’t open site',
      Tape: () => 'Tape',
      BadTape: () => 'Unknown tape',
      MixLink: ({ state }) =>
        MixLinkState.match(state, {
          Ok: ({ mix }) => (mix.title === '' ? 'A mixtape' : mix.title),
          Bad: () => 'Broken mix link',
        }),
      MixEditor: () => 'Make a mix',
      Locker: () => 'Locker',
      NotFound: () => 'Not found',
    }),
  )

// A playing song reports its position several times a second, and every
// report renders the app again. The page reads none of it, so it is kept and
// only drawn again when something it reads has changed.
const lazyPage = createLazy()

const pageFromParts = (
  page: PageModel['page'],
  ops: PageModel['ops'],
  isStorageDurable: PageModel['isStorageDurable'],
  locker: PageModel['locker'],
  sites: PageModel['sites'],
  cards: PageModel['cards'],
  downloads: PageModel['downloads'],
  queue: PageModel['player']['queue'],
  index: PageModel['player']['index'],
  playback: PageModel['player']['playback'],
  h: H,
): Html =>
  pageView(
    {
      page,
      ops,
      isStorageDurable,
      locker,
      sites,
      cards,
      downloads,
      player: { queue, index, playback },
    },
    h,
  )

// VIEW

export const view = (model: Model, h: H): Document => {
  const { isPlayerActive } = viewContext(model)
  return {
    title: `${pageTitle(model)} · Audetic Tapes`,
    body: h.div(
      [h.Class('flex min-h-dvh flex-col')],
      [
        navView(model, h),
        noticeView(model.maybeNotice, h, Message.ClickedDismissNotice()),
        // NOTE: main fills the screen below the nav, so a page can dock its
        // primary action at the bottom and let its deck take the spare height.
        h.main(
          [
            h.Class(
              `mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pt-4 ${
                isPlayerActive ? 'pb-36' : 'pb-0'
              }`,
            ),
          ],
          [
            lazyPage(pageFromParts, [
              model.page,
              model.ops,
              model.isStorageDurable,
              model.locker,
              model.sites,
              model.cards,
              model.downloads,
              model.player.queue,
              model.player.index,
              model.player.playback,
              h,
            ]),
          ],
        ),
        h.submodel({
          slotId: 'player',
          model: model.player,
          view: Player.view,
          toParentMessage: message => Message.GotPlayerMessage({ message }),
        }),
      ],
    ),
  }
}
